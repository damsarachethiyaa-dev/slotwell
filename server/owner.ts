import type { Db } from "./db.ts";
import type { Input } from "./input.ts";
import { Input as Fields } from "./input.ts";
import { mailIsOn } from "./mail.ts";
import { Problem } from "./problem.ts";
import { readSettings, today } from "./slots.ts";
import type { Away, Customer, Hours, OwnerView, Person, Service, StaffMember } from "./types.ts";

export const COLORS = ["#ffd21f", "#8fd3ff", "#ffb3c7", "#b5e8a1", "#d3c2ff", "#ffc08a", "#8fe3d4", "#d9d9d9"];

export const services = (db: Db) => db.all<Service>("select id, name, about, minutes, gap, price from services where active = 1 order by id");

export function people(db: Db): Person[] {
  const links = db.all<{ staff: number; service: number }>("select l.staff, l.service from staff_services l join services s on s.id = l.service where s.active = 1");
  return db.all<Omit<Person, "services">>("select id, name, color from staff where active = 1 order by id").map((person) => ({
    ...person, services: links.filter((link) => link.staff === person.id).map((link) => link.service),
  }));
}

export function ownerView(db: Db): OwnerView {
  const hours = db.all<Hours & { staff: number }>(`select staff, day, "from", "to" from hours order by day, "from"`);
  const settings = readSettings(db);
  return {
    settings, services: services(db), today: today(settings.tz).toString(), mail: mailIsOn(),
    staff: people(db).map((person): StaffMember => ({ ...person, hours: hours.filter((span) => span.staff === person.id).map(({ staff: _, ...span }) => span) })),
    away: db.all<Away>(`select id, staff, "from", "to", reason from away where "to" > ? order by "from"`, Date.now() - 31 * 86_400_000),
  };
}

export function saveSettings(db: Db, input: Input) {
  const tz = input.text("tz", "The time zone", 60);
  if (!isZone(tz)) throw new Problem(400, "This time zone is not known.");
  const currency = input.text("currency", "The currency", 3).toUpperCase();
  if (!Intl.supportedValuesOf("currency").includes(currency)) throw new Problem(400, "Use a currency code such as USD, EUR or LKR.");
  db.run(
    "update settings set name = ?, about = ?, address = ?, phone = ?, tz = ?, currency = ?, step = ?, noticeHours = ?, aheadDays = ?, changeHours = ?",
    input.text("name", "The business name", 80), input.text("about", "The description", 400, false), input.text("address", "The address", 200, false), input.phone("phone"),
    tz, currency, Number(input.oneOf("step", "The time between slots", ["5", "10", "15", "20", "30", "60"])),
    input.whole("noticeHours", "The notice", 0, 720), input.whole("aheadDays", "The days ahead", 1, 365), input.whole("changeHours", "The time to change", 0, 720),
  );
}

export function isZone(tz: string) {
  try {
    Temporal.Now.zonedDateTimeISO(tz);
    return /^[A-Za-z]/.test(tz);
  } catch {
    return false;
  }
}

export function saveService(db: Db, id: number | null, input: Input): number {
  const values = [
    input.text("name", "The name", 80), input.text("about", "The description", 300, false), input.whole("minutes", "The length", 5, 720),
    input.whole("gap", "The time after", 0, 240), input.whole("price", "The price", 0, 100_000_000),
  ] as const;
  if (id === null) {
    return db.together(() => {
      const made = db.run("insert into services (name, about, minutes, gap, price) values (?, ?, ?, ?, ?)", ...values);
      db.run("insert into staff_services (staff, service) select id, ? from staff where active = 1", made);
      return made;
    });
  }
  if (!db.changed("update services set name = ?, about = ?, minutes = ?, gap = ?, price = ? where id = ? and active = 1", ...values, id)) throw new Problem(404, "This service does not exist any more.");
  return id;
}

/** A removed service disappears from booking. Appointments that already exist stay. */
export function removeService(db: Db, id: number) {
  if (!db.changed("update services set active = 0 where id = ? and active = 1", id)) throw new Problem(404, "This service does not exist any more.");
}

function readHours(input: Input): Hours[] {
  const hours = input.list("hours", "The working hours", 50).map((raw) => {
    const span = new Fields(raw);
    const day = span.whole("day", "The day", 1, 7);
    const from = span.whole("from", "The opening time", 0, 1439);
    const to = span.whole("to", "The closing time", 1, 1440);
    if (to <= from) throw new Problem(400, "Working hours must end after they start.");
    return { day, from, to };
  }).sort((a, b) => a.day - b.day || a.from - b.from);
  hours.forEach((span, i) => {
    const before = hours[i - 1];
    if (before && before.day === span.day && before.to > span.from) throw new Problem(400, "Two working times on one day overlap.");
  });
  return hours;
}

export function saveStaff(db: Db, id: number | null, input: Input): number {
  const name = input.text("name", "The name", 60);
  const color = input.oneOf("color", "The colour", COLORS);
  const hours = readHours(input);
  const does = new Set(input.list("services", "The services").map(Number));
  return db.together(() => {
    if (id === null) id = db.run("insert into staff (name, color) values (?, ?)", name, color);
    else if (!db.changed("update staff set name = ?, color = ? where id = ? and active = 1", name, color, id)) throw new Problem(404, "This person does not exist any more.");
    db.run("delete from hours where staff = ?", id);
    for (const span of hours) db.run(`insert into hours (staff, day, "from", "to") values (?, ?, ?, ?)`, id, span.day, span.from, span.to);
    db.run("delete from staff_services where staff = ?", id);
    for (const service of services(db)) if (does.has(service.id)) db.run("insert into staff_services (staff, service) values (?, ?)", id, service.id);
    return id;
  });
}

export function removeStaff(db: Db, id: number) {
  db.together(() => {
    const { n } = db.one<{ n: number }>("select count(*) n from appointments where staff = ? and status = 'booked' and start > ?", id, Date.now())!;
    if (n) throw new Problem(409, `There ${n === 1 ? "is 1 coming appointment" : `are ${n} coming appointments`} with this person. Move or cancel ${n === 1 ? "it" : "them"} first.`);
    if (!db.changed("update staff set active = 0 where id = ? and active = 1", id)) throw new Problem(404, "This person does not exist any more.");
  });
}

/** Closes a stretch of time and says how many appointments are already inside it. They are not cancelled behind the owner's back. */
export function addAway(db: Db, input: Input): { id: number; inside: number } {
  const staff = input.idOrNull("staff", "The person");
  const from = input.moment("from", "The start");
  const to = input.moment("to", "The end");
  if (to <= from) throw new Problem(400, "The end must be after the start.");
  if (staff && !db.one("select 1 from staff where id = ? and active = 1", staff)) throw new Problem(404, "This person does not exist any more.");
  const id = db.run(`insert into away (staff, "from", "to", reason) values (?, ?, ?, ?)`, staff, from, to, input.text("reason", "The reason", 100, false));
  const { n } = db.one<{ n: number }>(`select count(*) n from appointments where status = 'booked' and (?1 is null or staff = ?1) and start < ?3 and "end" > ?2`, staff, from, to)!;
  return { id, inside: n };
}

export function customers(db: Db, search: string, id?: number): Customer[] {
  const like = `%${search.replace(/[\\%_]/g, "\\$&")}%`;
  return db.all<Customer>(
    `select c.id, c.name, c.email, c.phone, c.note,
       count(a.id) filter (where a.status <> 'cancelled' and a.status <> 'missed' and a.start <= ?1) visits,
       count(a.id) filter (where a.status = 'missed') missed,
       min(a.start) filter (where a.status = 'booked' and a.start > ?1) next,
       max(a.start) filter (where a.status <> 'cancelled' and a.start <= ?1) last
     from customers c left join appointments a on a.customer = c.id
     where (?2 is null or c.id = ?2) and (c.name like ?3 escape '\\' or c.email like ?3 escape '\\' or c.phone like ?3 escape '\\')
     group by c.id order by c.name collate nocase limit 300`,
    Date.now(), id ?? null, like,
  );
}

/** Deletes everything known about a person. Past appointments stay in the books without a name. */
export function forgetCustomer(db: Db, id: number) {
  db.together(() => {
    if (db.one("select 1 from appointments where customer = ? and status = 'booked' and start > ?", id, Date.now())) throw new Problem(409, "This customer has a coming appointment. Cancel it first.");
    const email = db.one<{ email: string }>("select email from customers where id = ?", id)?.email;
    if (email === undefined) throw new Problem(404, "This customer does not exist any more.");
    db.run("update customers set name = 'Deleted customer', email = '', phone = '', note = '' where id = ?", id);
    db.run("update appointments set name = 'Deleted customer', email = '', phone = '', note = '' where customer = ?", id);
    if (email) db.run(`delete from letters where "to" = ?`, email);
  });
}
