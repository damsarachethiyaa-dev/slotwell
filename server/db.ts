import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";

const SCHEMA = `
create table if not exists settings (
  id integer primary key check (id = 1),
  name text not null, about text not null default '', address text not null default '', phone text not null default '',
  tz text not null, currency text not null,
  step integer not null default 15, noticeHours integer not null default 2,
  aheadDays integer not null default 60, changeHours integer not null default 24,
  password text not null
) strict;

create table if not exists sessions (hash text primary key, ends integer not null) strict;

create table if not exists services (
  id integer primary key, name text not null, about text not null default '',
  minutes integer not null, gap integer not null default 0, price integer not null, active integer not null default 1
) strict;

create table if not exists staff (
  id integer primary key, name text not null, color text not null, active integer not null default 1
) strict;

create table if not exists staff_services (
  staff integer not null references staff, service integer not null references services, primary key (staff, service)
) strict, without rowid;

create table if not exists hours (
  staff integer not null references staff, day integer not null, "from" integer not null, "to" integer not null
) strict;

create table if not exists away (
  id integer primary key, staff integer references staff, "from" integer not null, "to" integer not null, reason text not null default ''
) strict;

create table if not exists customers (
  id integer primary key, name text not null, email text not null default '', phone text not null default '',
  note text not null default '', created integer not null
) strict;
create unique index if not exists customers_email on customers (email) where email <> '';

create table if not exists appointments (
  id integer primary key, token text not null unique,
  service integer not null references services, serviceName text not null,
  staff integer not null references staff, customer integer not null references customers,
  start integer not null, "end" integer not null, busyEnd integer not null,
  price integer not null, status text not null default 'booked',
  name text not null, email text not null, phone text not null, note text not null default '',
  online integer not null, created integer not null, reminded integer not null default 0,
  check ("end" > start and busyEnd >= "end")
) strict;
create index if not exists appointments_time on appointments (staff, start);
create index if not exists appointments_customer on appointments (customer);

-- The promise that nobody is booked twice lives here, in the database itself. Whatever the code above it does,
-- even with several servers on one file, a second appointment in the same time is refused.
create trigger if not exists no_double_insert before insert on appointments
when new.status <> 'cancelled' and exists (
  select 1 from appointments a where a.staff = new.staff and a.status <> 'cancelled' and a.start < new.busyEnd and a.busyEnd > new.start
) begin select raise(abort, 'taken'); end;

create trigger if not exists no_double_update before update of staff, start, busyEnd, status on appointments
when new.status <> 'cancelled' and exists (
  select 1 from appointments a where a.id <> new.id and a.staff = new.staff and a.status <> 'cancelled' and a.start < new.busyEnd and a.busyEnd > new.start
) begin select raise(abort, 'taken'); end;

-- Letters wait here until the mail server has taken them, so a crash or a bad connection loses none.
create table if not exists letters (
  id integer primary key, "to" text not null, subject text not null, body text not null, invite text not null default '',
  tries integer not null default 0, due integer not null, sent integer
) strict;
`;

export class Db {
  readonly sql: DatabaseSync;
  #ready = new Map<string, ReturnType<DatabaseSync["prepare"]>>();

  constructor(file: string) {
    if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
    this.sql = new DatabaseSync(file);
    this.sql.exec("pragma busy_timeout = 5000; pragma journal_mode = wal; pragma synchronous = full; pragma foreign_keys = on;");
    this.sql.exec(SCHEMA);
  }

  #get(query: string) {
    let statement = this.#ready.get(query);
    if (!statement) this.#ready.set(query, (statement = this.sql.prepare(query)));
    return statement;
  }

  all<T>(query: string, ...values: SQLInputValue[]): T[] {
    return this.#get(query).all(...values) as T[];
  }

  one<T>(query: string, ...values: SQLInputValue[]): T | undefined {
    return this.#get(query).get(...values) as T | undefined;
  }

  /** Runs a change and gives back the new row's id. */
  run(query: string, ...values: SQLInputValue[]): number {
    return Number(this.#get(query).run(...values).lastInsertRowid);
  }

  changed(query: string, ...values: SQLInputValue[]): number {
    return Number(this.#get(query).run(...values).changes);
  }

  /** All or nothing. "immediate" takes the write lock first, so what was read cannot change before the write. */
  together<T>(work: () => T): T {
    this.sql.exec("begin immediate");
    try {
      const result = work();
      this.sql.exec("commit");
      return result;
    } catch (error) {
      if (this.sql.isTransaction) this.sql.exec("rollback");
      throw error;
    }
  }

  close() {
    this.sql.close();
  }
}
