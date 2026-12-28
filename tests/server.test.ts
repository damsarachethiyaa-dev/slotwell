import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { join } from "node:path";
import { Db } from "../server/db.ts";
import { plain } from "./words.ts";
import { freeTimes } from "../server/slots.ts";
import type { Booking, Service, Time } from "../server/types.ts";
import { folder, mailServer, salon, someone, start, Visitor, week } from "./kit.ts";

const HOUR = 3_600_000;
const clock = (tz: string, at: number) => Temporal.Instant.fromEpochMilliseconds(at).toZonedDateTimeISO(tz).toPlainTime().toString({ smallestUnit: "minute" });

describe("free times", () => {
  /** A business in memory, with one person and one service. */
  function shop(tz: string, hours: { day: number; from: number; to: number }[], service: Partial<Service> = {}) {
    const db = new Db(":memory:");
    db.run("insert into settings (id, name, tz, currency, password, noticeHours, aheadDays, step) values (1, 'x', ?, 'EUR', '', 0, 365, 30)", tz);
    const wanted: Service = { id: 1, name: "Visit", about: "", minutes: 60, gap: 0, price: 0, ...service };
    db.run("insert into services (id, name, minutes, gap, price) values (1, ?, ?, ?, ?)", wanted.name, wanted.minutes, wanted.gap, wanted.price);
    db.run("insert into staff (id, name, color) values (1, 'Kim', '')");
    db.run("insert into staff_services values (1, 1)");
    db.run("insert into customers (id, name, created) values (1, 'c', 0)");
    for (const span of hours) db.run(`insert into hours values (1, ?, ?, ?)`, span.day, span.from, span.to);
    const on = (date: string, now = date) =>
      (freeTimes(db, { service: wanted, staff: null, from: Temporal.PlainDate.from(date), to: Temporal.PlainDate.from(date), now: Temporal.PlainDate.from(now).toZonedDateTime(tz).epochMilliseconds }).get(date) ?? []).map((t) => t.start);
    const take = (at: number, minutes: number) =>
      db.run(`insert into appointments (token, service, serviceName, staff, customer, start, "end", busyEnd, price, name, email, phone, online, created) values (?, 1, '', 1, 1, ?, ?, ?, 0, '', '', '', 0, 0)`, String(at), at, at + minutes * 60_000, at + minutes * 60_000);
    return { db, on, take };
  }

  it("fit completely into the working hours, with a break", () => {
    const { on } = shop("Europe/Berlin", [{ day: 1, from: 540, to: 720 }, { day: 1, from: 780, to: 900 }]);
    assert.deepEqual(on("2027-01-11").map((at) => clock("Europe/Berlin", at)), ["09:00", "09:30", "10:00", "10:30", "11:00", "13:00", "13:30", "14:00"]);
    assert.deepEqual(on("2027-01-12"), []);
  });

  it("leave room for the quiet time after an appointment", () => {
    const { on, take } = shop("Asia/Colombo", [{ day: 1, from: 540, to: 780 }], { gap: 30 });
    const at = Temporal.ZonedDateTime.from("2027-01-11T11:00[Asia/Colombo]").epochMilliseconds;
    take(at, 60);
    assert.deepEqual(on("2027-01-11").map((at) => clock("Asia/Colombo", at)), ["09:00", "09:30", "12:00"]);
  });

  it("skip the hour that does not exist when clocks go forward", () => {
    const { on } = shop("Europe/Berlin", [{ day: 7, from: 60, to: 300 }]);
    assert.deepEqual(on("2027-03-28").map((at) => clock("Europe/Berlin", at)), ["01:00", "01:30", "03:00", "03:30", "04:00"]);
  });

  it("keep the same clock time on both sides of a clock change", () => {
    const { on } = shop("America/New_York", week(9, 10));
    for (const date of ["2027-03-13", "2027-03-14", "2027-11-06", "2027-11-07"]) assert.deepEqual(on(date).map((at) => clock("America/New_York", at)), ["09:00"], date);
  });

  it("are open until midnight when the hours say so", () => {
    const { on } = shop("Asia/Colombo", [{ day: 1, from: 1320, to: 1440 }]);
    assert.deepEqual(on("2027-01-11").map((at) => clock("Asia/Colombo", at)), ["22:00", "22:30", "23:00"]);
  });

  it("respect days off, for one person and for everybody", () => {
    const { db, on } = shop("Asia/Colombo", [{ day: 1, from: 540, to: 720 }]);
    const at = (time: string) => Temporal.ZonedDateTime.from(`2027-01-11T${time}[Asia/Colombo]`).epochMilliseconds;
    db.run(`insert into away (staff, "from", "to") values (1, ?, ?)`, at("09:00"), at("10:00"));
    assert.deepEqual(on("2027-01-11").map((t) => clock("Asia/Colombo", t)), ["10:00", "10:30", "11:00"]);
    db.run(`insert into away (staff, "from", "to") values (null, ?, ?)`, at("00:00"), at("23:00"));
    assert.deepEqual(on("2027-01-11"), []);
  });

  it("the database itself refuses an overlap", () => {
    const { take } = shop("UTC", []);
    take(HOUR, 60);
    take(2 * HOUR, 60);
    assert.throws(() => take(1.5 * HOUR, 10), /taken/);
    assert.throws(() => take(0.5 * HOUR, 300), /taken/);
  });
});

describe("booking", () => {
  const place = folder();
  const file = join(place.path, "slotwell.db");
  let one: Awaited<ReturnType<typeof start>>;
  let two: Awaited<ReturnType<typeof start>>;
  let mail: Awaited<ReturnType<typeof mailServer>>;
  let shop: Awaited<ReturnType<typeof salon>>;
  let visitor: Visitor;
  let date: string;
  let free: Time[];

  const times = async (query = "", service = shop.cut) => (await visitor.ask<Record<string, Time[]>>("GET", `/times?service=${service}&from=${date}&to=${date}${query}`))[date]!;
  const book = (start: number, n: number | string, more: object = {}) => visitor.raw("POST", "/book", { service: shop.cut, staff: null, start, ...someone(n), ...more });

  before(async () => {
    mail = await mailServer();
    one = await start(file, { SMTP_URL: mail.url });
    shop = await salon(one.base);
    two = await start(file, { SMTP_URL: mail.url });
    visitor = new Visitor(one.base);
    date = Temporal.PlainDate.from((await visitor.ask("GET", "/shop")).today).add({ days: 3 }).toString();
    free = await times();
  });
  after(async () => {
    await Promise.all([one.stop(), two.stop()]);
    mail.stop();
    place.remove();
  });

  it("shows customers no private settings and needs the setup code only once", async () => {
    const seen = await visitor.ask("GET", "/shop");
    assert.equal(seen.ready, true);
    assert.equal(JSON.stringify(seen).includes("password"), false);
    assert.equal((await visitor.raw("POST", "/setup", { code: "let-me-in", name: "Other", tz: "UTC", currency: "USD", password: "another password" })).status, 409);
  });

  it("gives a time to exactly as many customers as there are people, with 60 asking two servers at once", async () => {
    const at = free[0]!.start;
    const answers = await Promise.all(Array.from({ length: 60 }, (_, i) =>
      new Visitor(i % 2 ? one.base : two.base).raw("POST", "/book", { service: shop.cut, staff: null, start: at, ...someone(`race${i}`) })));
    const won = answers.filter((answer) => answer.status === 200);
    assert.equal(won.length, 2);
    assert.deepEqual(won.map((answer) => answer.body.staff).sort(), [shop.nimal, shop.sara].sort());
    assert.ok(answers.filter((answer) => answer.status !== 200).every((answer) => answer.status === 409));
    assert.ok(!(await times()).some((time) => time.start === at));
  });

  it("only takes times that are offered, and only complete contacts", async () => {
    const at = free.at(-1)!.start;
    assert.equal((await book(at + 60_000, 1)).status, 409);
    assert.equal((await book(at + 5 * HOUR, 1)).status, 409);
    assert.equal((await book(Date.now() - HOUR, 1)).status, 409);
    assert.equal((await book(at, 1, { email: "nonsense" })).status, 400);
    assert.equal((await book(at, 1, { name: "  " })).status, 400);
    assert.equal((await book(at, 1, { service: 999 })).status, 404);
    assert.equal((await visitor.raw("POST", "/book", { service: shop.beard, staff: shop.sara, start: at, ...someone() })).status, 409, "Sara does no beards");
  });

  it("lets the customer move and cancel with their link, and frees the old time", async () => {
    const [from, to] = [free.at(-1)!.start, free.at(-9)!.start];
    const mine: Booking = (await book(from, "mover", { staff: shop.sara })).body;
    assert.equal(mine.canChange, true);
    const moved = await visitor.ask<Booking>("POST", `/booking/${mine.token}/move`, { start: to, staff: shop.sara });
    assert.equal(moved.start, to);
    assert.ok((await times(`&staff=${shop.sara}`)).some((time) => time.start === from));
    assert.ok(!(await times(`&staff=${shop.sara}`)).some((time) => time.start === to));
    assert.ok((await times(`&staff=${shop.sara}&moving=${mine.token}`)).some((time) => time.start === to), "their own appointment does not stand in their way");
    assert.equal((await visitor.ask<Booking>("POST", `/booking/${mine.token}/cancel`)).status, "cancelled");
    assert.equal((await visitor.raw("POST", `/booking/${mine.token}/cancel`)).status, 409);
    assert.ok((await times(`&staff=${shop.sara}`)).some((time) => time.start === to));
    assert.equal((await visitor.raw("GET", `/booking/${"x".repeat(24)}`)).status, 404);
  });

  it("closes changes shortly before the appointment", async () => {
    const soon = Date.now() + 5 * HOUR;
    await shop.owner.ask("POST", "/owner/appointments", { service: shop.beard, staff: shop.nimal, start: soon, ...someone("late") });
    const { customer: _, ...found } = (await shop.owner.ask("GET", `/owner/appointments?from=${soon}&to=${soon + 1}`))[0];
    const { link } = await shop.owner.ask("GET", `/owner/appointments/${found.id}/link`);
    const refused = await visitor.raw("POST", `/booking/${link.split("/").at(-1)}/cancel`);
    assert.equal(refused.status, 409);
    assert.match(refused.body.error, /until 24 hours before/);
  });

  it("sends a confirmation, the change and the cancellation, and tries again when the mail server fails", async () => {
    mail.refuse(true);
    const mine: Booking = (await book(free.at(-1)!.start, "letters", { staff: shop.nimal })).body;
    await visitor.ask("POST", `/booking/${mine.token}/cancel`);
    process.env.SMTP_URL = mail.url;
    const { Postman } = await import("../server/mail.ts");
    const db = new Db(file);
    const postman = new Postman(db);
    const mineWaiting = () => db.all<{ tries: number; due: number }>(`select tries, due from letters where sent is null and "to" = 'customerletters@example.com'`);
    while (mineWaiting().some((letter) => letter.tries === 0)) await postman.round();
    assert.equal(mineWaiting().length, 2, "a refused letter stays in the queue");
    assert.ok(mineWaiting().every((letter) => letter.due > Date.now() + 30_000), "and waits before the next try");
    mail.refuse(false);
    db.run("update letters set due = 0 where sent is null");
    while (db.one("select 1 from letters where sent is null")) {
      await postman.round();
      db.run("update letters set due = 0 where sent is null");
    }
    postman.stop();
    const got = mail.letters.map(plain).filter((letter) => letter.includes("customerletters@example.com"));
    assert.equal(got.length, 2);
    assert.match(got[0]!, /Your appointment is booked/);
    assert.match(got[0]!, new RegExp(`/b/${mine.token}`));
    assert.match(got[0]!, /appointment\.ics/);
    assert.match(got[1]!, /Your appointment is cancelled/);
    db.close();
  });

  it("reminds once on the day before, but not somebody who has just booked", async () => {
    const db = new Db(file);
    const { Postman } = await import("../server/mail.ts");
    const postman = new Postman(db);
    const id = db.one<{ id: number }>("select id from appointments where status = 'booked' and email = 'customerlate@example.com'")!.id;
    db.run("update appointments set reminded = 0, created = ? where id = ?", Date.now() - 72 * HOUR, id);
    const count = () => db.one<{ n: number }>("select count(*) n from letters where subject like 'Reminder%'")!.n;
    postman.remind();
    postman.remind();
    assert.equal(count(), 1);
    postman.stop();
    db.close();
  });

  it("makes a calendar file other programs can read", async () => {
    const mine: Booking = (await book(free.at(-1)!.start, "ics", { staff: shop.nimal })).body;
    const { body } = await visitor.raw("GET", `/booking/${mine.token}/appointment.ics`);
    assert.match(body, /^BEGIN:VCALENDAR\r\n/);
    assert.match(body, new RegExp(`DTSTART:${new Date(mine.start).toISOString().replace(/[-:]|\.\d+/g, "")}`));
    assert.match(body, /SUMMARY:Haircut\\, Test Salon/);
    assert.ok((body as string).split("\r\n").every((line) => Buffer.byteLength(line) <= 75));
  });
});

describe("the owner", () => {
  const place = folder();
  let app: Awaited<ReturnType<typeof start>>;
  let shop: Awaited<ReturnType<typeof salon>>;
  const inDays = (days: number, hour = 12) => Temporal.Now.zonedDateTimeISO("Asia/Colombo").add({ days }).withPlainTime({ hour }).epochMilliseconds;

  before(async () => {
    app = await start(join(place.path, "slotwell.db"));
    shop = await salon(app.base);
  });
  after(async () => {
    await app.stop();
    place.remove();
  });

  it("is the only one who sees the calendar", async () => {
    const stranger = new Visitor(app.base);
    for (const [method, path] of [["GET", ""], ["GET", "/appointments?from=0&to=1"], ["GET", "/customers"], ["GET", "/events"], ["DELETE", "/staff/1"]] as const)
      assert.equal((await stranger.raw(method, `/owner${path}`)).status, 401, path);
  });

  it("is protected from other sites and from guessing", async () => {
    assert.equal((await shop.owner.raw("DELETE", "/owner/away/1", undefined, { origin: "https://evil.example" })).status, 403);
    assert.equal((await shop.owner.raw("POST", "/owner/away", undefined, { "content-type": "text/plain" })).status, 415);
    const guesser = new Visitor(app.base);
    const tries = [];
    for (let i = 0; i < 9; i++) tries.push((await guesser.raw("POST", "/login", { password: "wrong password" })).status);
    assert.deepEqual(tries, [...Array(8).fill(401), 429]);
  });

  it("can book outside the hours, but never twice", async () => {
    const at = inDays(5, 21);
    const ask = { service: shop.cut, staff: shop.nimal, start: at, name: "Walk-in", email: "", phone: "", note: "" };
    await shop.owner.ask("POST", "/owner/appointments", ask);
    assert.equal((await shop.owner.raw("POST", "/owner/appointments", { ...ask, start: at + 50 * 60_000 })).status, 409, "the quiet time counts too");
    await shop.owner.ask("POST", "/owner/appointments", { ...ask, start: at + HOUR });
  });

  it("can bring a cancelled appointment back only while the time is free", async () => {
    const at = inDays(6);
    const ask = { service: shop.cut, staff: shop.nimal, start: at, ...someone("back") };
    const first = await shop.owner.ask("POST", "/owner/appointments", ask);
    await shop.owner.ask("PATCH", `/owner/appointments/${first.id}`, { status: "cancelled" });
    const second = await shop.owner.ask("POST", "/owner/appointments", ask);
    assert.equal((await shop.owner.raw("PATCH", `/owner/appointments/${first.id}`, { status: "booked" })).status, 409);
    await shop.owner.ask("PATCH", `/owner/appointments/${second.id}`, { staff: shop.sara });
    assert.equal((await shop.owner.ask("PATCH", `/owner/appointments/${first.id}`, { status: "booked" })).status, "booked");
  });

  it("hears about online bookings at once", async () => {
    const stream = await fetch(`${app.base}/api/owner/events`, { headers: { cookie: shop.owner.cookie } });
    const reader = stream.body!.getReader();
    const day = Temporal.Now.plainDateISO("Asia/Colombo").add({ days: 9 }).toString();
    const visitor = new Visitor(app.base);
    const start = (await visitor.ask<Record<string, Time[]>>("GET", `/times?service=${shop.cut}&from=${day}&to=${day}`))[day]![0]!.start;
    await visitor.ask("POST", "/book", { service: shop.cut, staff: null, start, ...someone("live") });
    let heard = "";
    while (!heard.includes("booked")) heard += new TextDecoder().decode((await reader.read()).value);
    assert.match(heard, /Customer live/);
    await reader.cancel();
  });

  it("is told about appointments inside new time off, and cannot remove a person who still has some", async () => {
    const result = await shop.owner.ask("POST", "/owner/away", { staff: null, from: inDays(5, 0), to: inDays(7, 0), reason: "Holiday" });
    assert.equal(result.inside, 4);
    const refused = await shop.owner.raw("DELETE", `/owner/staff/${shop.nimal}`);
    assert.equal(refused.status, 409);
    assert.match(refused.body.error, /coming appointments/);
  });

  it("finds customers with their history and can delete them", async () => {
    const [found] = await shop.owner.ask("GET", "/owner/customers?search=customerlive");
    assert.equal(found.name, "Customer live");
    assert.ok(found.next);
    assert.equal((await shop.owner.raw("DELETE", `/owner/customers/${found.id}`)).status, 409);
    const { appointments } = await shop.owner.ask("GET", `/owner/customers/${found.id}`);
    await shop.owner.ask("PATCH", `/owner/appointments/${appointments[0].id}`, { status: "cancelled" });
    await shop.owner.ask("DELETE", `/owner/customers/${found.id}`);
    assert.deepEqual(await shop.owner.ask("GET", "/owner/customers?search=customerlive"), []);
    assert.deepEqual(await shop.owner.ask("GET", "/owner/customers?search=%25"), [], "% is a letter, not a wildcard");
  });

  it("refuses impossible working hours and settings", async () => {
    const person = { name: "X", color: "#ffd21f", services: [] };
    assert.equal((await shop.owner.raw("POST", "/owner/staff", { ...person, hours: [{ day: 1, from: 600, to: 540 }] })).status, 400);
    assert.equal((await shop.owner.raw("POST", "/owner/staff", { ...person, hours: [{ day: 1, from: 540, to: 720 }, { day: 1, from: 700, to: 800 }] })).status, 400);
    const { settings } = await shop.owner.ask("GET", "/owner");
    const save = (change: object) => shop.owner.raw("PUT", "/owner/settings", { ...settings, step: String(settings.step), ...change });
    assert.equal((await save({})).status, 200);
    assert.equal((await save({ tz: "Mars/Base" })).status, 400);
    assert.equal((await save({ currency: "ABC" })).status, 400);
  });

  it("signs out every other device with a new password", async () => {
    const other = new Visitor(app.base);
    other.cookie = shop.owner.cookie;
    await shop.owner.ask("PUT", "/owner/password", { old: "a good password", password: "a better password" });
    assert.equal((await other.raw("GET", "/owner")).status, 401);
    assert.equal((await shop.owner.raw("GET", "/owner")).status, 200);
  });
});
