/** Starts Slotwell with an invented barber shop full of invented people, to look around in. Password: sample-password */
import { rmSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createApp } from "../server/app.ts";
import { book, change } from "../server/book.ts";
import { hashPassword } from "../server/auth.ts";
import { Db } from "../server/db.ts";
import { freeTimes, today } from "../server/slots.ts";
import type { Service } from "../server/types.ts";

const NAMES = ["Maya Perera", "Tom Becker", "Ishan Silva", "Lena Hoffmann", "Ravi Kumar", "Sofia Rossi", "Daniel Osei", "Amara Fernando", "Jonas Weber", "Nadia Rahman", "Leo Martin", "Priya Nair", "Oskar Lind", "Hana Sato", "Marco Bruno", "Elif Kaya"];

export async function fillSample(db: Db, tz = "Asia/Colombo", seed = 7) {
  const random = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
  const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)]!;
  db.run("insert into settings (id, name, about, address, phone, tz, currency, password) values (1, ?, ?, ?, ?, ?, 'LKR', ?)",
    "Harbour Street Barbers", "Haircuts, beards and hot towels. Come a few minutes early, the coffee is free.", "12 Harbour Street", "+94 11 000 0000", tz, await hashPassword("sample-password"));
  const services: Service[] = ([["Haircut", "Wash, cut and finish", 45, 5, 250000], ["Beard trim", "Shaped with a hot towel", 20, 5, 120000], ["Haircut and beard", "Both, in one visit", 60, 5, 340000], ["Kids' cut", "Up to 12 years", 30, 0, 160000]] as const).map(([name, about, minutes, gap, price]) => ({
    id: db.run("insert into services (name, about, minutes, gap, price) values (?, ?, ?, ?, ?)", name, about, minutes, gap, price), name, about, minutes, gap, price,
  }));
  for (const [name, color, does, days] of [["Nimal", "#ffd21f", [0, 1, 2, 3], [1, 2, 3, 4, 5, 6]], ["Sara", "#8fd3ff", [0, 3], [1, 2, 4, 5, 6]], ["Kasun", "#b5e8a1", [0, 1, 2], [2, 3, 4, 5, 6, 7]]] as const) {
    const id = db.run("insert into staff (name, color) values (?, ?)", name, color);
    for (const i of does) db.run("insert into staff_services values (?, ?)", id, services[i]!.id);
    for (const day of days) for (const [from, to] of [[540, 780], [840, 1080]] as const) db.run("insert into hours values (?, ?, ?, ?)", id, day, from, to);
  }
  const first = today(tz);
  for (let back = 21; back >= -14; back--) {
    const date = first.subtract({ days: back });
    // As if it were still that morning, so past days fill up as well.
    const morning = date.toZonedDateTime(tz).epochMilliseconds - 6 * 3_600_000;
    for (let n = 0; n < (back > 0 ? 15 : 15 + back); n++) {
      const service = pick(services);
      const free = freeTimes(db, { service, staff: null, from: date, to: date, now: morning }).get(date.toString()) ?? [];
      if (!free.length) continue;
      const time = pick(free);
      const name = pick(NAMES);
      const row = book(db, { service: service.id, staff: pick(time.staff), start: time.start, online: false, who: { name, email: `${name.toLowerCase().replace(" ", ".")}@example.com`, phone: `+94 70 000 00${10 + NAMES.indexOf(name)}`, note: "" } });
      if (row.end < Date.now()) change(db, row.id, { status: random() < 0.06 ? "missed" : "done" });
      else if (random() < 0.7) db.run("update appointments set online = 1 where id = ?", row.id);
    }
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]!).href) {
  const file = join(import.meta.dirname, "..", "data", "sample.db");
  for (const end of ["", "-wal", "-shm"]) rmSync(file + end, { force: true });
  const db = new Db(file);
  await fillSample(db);
  const port = Number(process.env.PORT ?? 4601);
  createApp(db).server.listen(port, "127.0.0.1", () => console.log(`Booking page: http://localhost:${port}\nCalendar:     http://localhost:${port}/owner  (password: sample-password)`));
}
