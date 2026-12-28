import { randomBytes } from "node:crypto";
import type { Db } from "./db.ts";
import { writeLetter } from "./mail.ts";
import { Problem } from "./problem.ts";
import { freeTimes, readSettings } from "./slots.ts";
import type { Appointment, Booking, Service } from "./types.ts";

const MINUTE = 60_000;
const TAKEN = "Somebody has just taken this time. Please choose another one.";

export type Row = Omit<Appointment, "online"> & { online: number; token: string; created: number; reminded: number };

export interface Contact {
  name: string;
  email: string;
  phone: string;
  note: string;
}

export function service(db: Db, id: number): Service {
  const found = db.one<Service>("select id, name, about, minutes, gap, price from services where id = ? and active = 1", id);
  if (!found) throw new Problem(404, "This service is no longer offered.");
  return found;
}

/** Turns the refusal of the database's own overlap check into words. */
function claim<T>(db: Db, work: () => T): T {
  try {
    return db.together(work);
  } catch (error) {
    if (error instanceof Error && error.message.includes("taken")) throw new Problem(409, TAKEN);
    throw error;
  }
}

/** Finds the customer by email, or remembers a new one. What the owner already wrote about them is never changed from outside. */
function customerFor(db: Db, who: Contact): number {
  const known = who.email
    ? db.one<{ id: number }>("select id from customers where email = ?", who.email)
    : db.one<{ id: number }>("select id from customers where email = '' and name = ? and phone = ?", who.name, who.phone);
  if (known) return known.id;
  return db.run("insert into customers (name, email, phone, created) values (?, ?, ?, ?)", who.name, who.email, who.phone, Date.now());
}

/** Picks among the free people the one with the least to do that day. */
function calmest(db: Db, people: number[], start: number): number {
  const day = 12 * 60 * MINUTE;
  const load = (id: number) =>
    db.one<{ n: number }>("select count(*) n from appointments where staff = ? and status <> 'cancelled' and start between ? and ?", id, start - day, start + day)!.n;
  return people.map((id) => ({ id, load: load(id) })).sort((a, b) => a.load - b.load || a.id - b.id)[0]!.id;
}

function checkFree(db: Db, wanted: Service, staff: number | null, start: number, without?: number): number {
  const date = Temporal.Instant.fromEpochMilliseconds(start).toZonedDateTimeISO(readSettings(db).tz).toPlainDate();
  const times = freeTimes(db, { service: wanted, staff, from: date, to: date, without }).get(date.toString()) ?? [];
  const time = times.find((time) => time.start === start);
  if (!time) throw new Problem(409, TAKEN);
  return calmest(db, time.staff, start);
}

/** Books a time. Customers can only take what is offered; the owner may also book outside the hours, but never twice. */
export function book(db: Db, ask: { service: number; staff: number | null; start: number; who: Contact; online: boolean }): Row {
  return claim(db, () => {
    const wanted = service(db, ask.service);
    let staff = ask.staff;
    if (ask.online) staff = checkFree(db, wanted, staff, ask.start);
    else if (!staff || !db.one("select 1 from staff where id = ? and active = 1", staff)) throw new Problem(400, "Choose who does this appointment.");
    const end = ask.start + wanted.minutes * MINUTE;
    const id = db.run(
      `insert into appointments (token, service, serviceName, staff, customer, start, "end", busyEnd, price, name, email, phone, note, online, created)
       values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      randomBytes(18).toString("base64url"), wanted.id, wanted.name, staff, customerFor(db, ask.who), ask.start, end, end + wanted.gap * MINUTE,
      wanted.price, ask.who.name, ask.who.email, ask.who.phone, ask.who.note, ask.online ? 1 : 0, Date.now(),
    );
    const row = byId(db, id);
    writeLetter(db, "booked", row);
    return row;
  });
}

export function byId(db: Db, id: number): Row {
  const row = db.one<Row>("select * from appointments where id = ?", id);
  if (!row) throw new Problem(404, "This appointment does not exist any more.");
  return row;
}

export function byToken(db: Db, token: string): Row {
  const row = db.one<Row>("select * from appointments where token = ?", token);
  if (!row) throw new Problem(404, "We could not find this appointment. Check that the link is complete.");
  return row;
}

const canChange = (db: Db, row: Row) => row.status === "booked" && row.start - Date.now() > readSettings(db).changeHours * 60 * MINUTE && row.start > Date.now();

function mustBeOpen(db: Db, row: Row) {
  if (row.status === "cancelled") throw new Problem(409, "This appointment is already cancelled.");
  if (canChange(db, row)) return;
  const { changeHours, phone } = readSettings(db);
  if (row.status !== "booked" || row.start <= Date.now()) throw new Problem(409, "This appointment is over.");
  throw new Problem(409, `Appointments can be changed online until ${changeHours} hours before.${phone ? ` Please call ${phone}.` : " Please contact us."}`);
}

export function view(db: Db, row: Row): Booking {
  const person = db.one<{ name: string }>("select name from staff where id = ?", row.staff)!;
  return {
    token: row.token, service: row.service, serviceName: row.serviceName, minutes: (row.end - row.start) / MINUTE, price: row.price,
    staff: row.staff, staffName: person.name, start: row.start, end: row.end, status: row.status,
    name: row.name, email: row.email, note: row.note, canChange: canChange(db, row),
  };
}

/** The customer moves their own appointment: same service, a free time, and the same or another person. */
export function moveOnline(db: Db, token: string, start: number, staff: number | null): Row {
  return claim(db, () => {
    const row = byToken(db, token);
    mustBeOpen(db, row);
    const kept = { ...service(db, row.service), minutes: (row.end - row.start) / MINUTE, gap: (row.busyEnd - row.end) / MINUTE };
    const person = checkFree(db, kept, staff, start, row.id);
    return place(db, row, start, person);
  });
}

function place(db: Db, row: Row, start: number, staff: number): Row {
  if (row.start === start && row.staff === staff) return row;
  const shift = start - row.start;
  db.run(`update appointments set staff = ?, start = ?, "end" = ?, busyEnd = ?, reminded = 0 where id = ?`, staff, start, row.end + shift, row.busyEnd + shift, row.id);
  const moved = byId(db, row.id);
  writeLetter(db, "moved", moved);
  return moved;
}

export function cancelOnline(db: Db, token: string): Row {
  return db.together(() => {
    const row = byToken(db, token);
    mustBeOpen(db, row);
    return cancel(db, row);
  });
}

function cancel(db: Db, row: Row): Row {
  if (row.status === "cancelled") return row;
  db.run("update appointments set status = 'cancelled' where id = ?", row.id);
  const gone = byId(db, row.id);
  if (row.start > Date.now()) writeLetter(db, "cancelled", gone);
  return gone;
}

/** The owner changes anything about an appointment. */
export function change(db: Db, id: number, wish: { status?: Row["status"]; start?: number; staff?: number; note?: string }): Row {
  return claim(db, () => {
    let row = byId(db, id);
    if (wish.note !== undefined) db.run("update appointments set note = ? where id = ?", wish.note, id);
    if (wish.start !== undefined || wish.staff !== undefined) {
      if (row.status === "cancelled") throw new Problem(409, "This appointment is cancelled. Bring it back first.");
      if (wish.staff !== undefined && !db.one("select 1 from staff where id = ? and active = 1", wish.staff)) throw new Problem(400, "This person no longer works here.");
      row = place(db, row, wish.start ?? row.start, wish.staff ?? row.staff);
    }
    if (wish.status === "cancelled") cancel(db, row);
    else if (wish.status) {
      db.run("update appointments set status = ? where id = ?", wish.status, id);
      if (row.status === "cancelled" && row.start > Date.now()) writeLetter(db, "booked", byId(db, id));
    }
    return byId(db, id);
  });
}

export const toAppointment = ({ token: _, created: __, reminded: ___, ...row }: Row): Appointment => ({ ...row, online: !!row.online });
