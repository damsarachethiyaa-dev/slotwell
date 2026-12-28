import { createTransport, type Transporter } from "nodemailer";
import type { Row } from "./book.ts";
import type { Db } from "./db.ts";
import { readSettings } from "./slots.ts";

const HOUR = 3_600_000;
const url = process.env.SMTP_URL;

/** Letters are only written when the owner has given a mail server. */
export const mailIsOn = () => !!url;
export const publicUrl = () => (process.env.PUBLIC_URL ?? `http://localhost:${process.env.PORT ?? 4600}`).replace(/\/+$/, "");

type Kind = "booked" | "moved" | "cancelled" | "reminder";

export const inWords = (tz: string, at: number) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: tz, weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }).format(at);

/** Puts a letter in the queue, inside the same all-or-nothing step as the change it tells about. */
export function writeLetter(db: Db, kind: Kind, row: Row) {
  if (!url || !row.email) return;
  const shop = readSettings(db);
  const when = inWords(shop.tz, row.start);
  const person = db.one<{ name: string }>("select name from staff where id = ?", row.staff)!.name;
  const [subject, opening] = {
    booked: [`Your appointment on ${when}`, "Your appointment is booked."],
    moved: [`Moved: your appointment is now on ${when}`, "Your appointment has a new time."],
    cancelled: [`Cancelled: your appointment on ${when}`, "Your appointment is cancelled."],
    reminder: [`Reminder: ${row.serviceName} on ${when}`, "This is a reminder of your appointment."],
  }[kind];
  const lines = [`Hello ${row.name},`, "", opening, "", `${row.serviceName} with ${person}`, when];
  if (shop.address) lines.push(shop.address);
  if (kind === "cancelled") lines.push("", `Book a new time: ${publicUrl()}/`);
  else lines.push("", `See, move or cancel it: ${publicUrl()}/b/${row.token}`);
  lines.push("", shop.name, ...(shop.phone ? [shop.phone] : []));
  db.run(`insert into letters ("to", subject, body, invite, due) values (?, ?, ?, ?, ?)`, row.email, subject!, lines.join("\n"), kind === "cancelled" ? "" : invite(db, row), Date.now());
}

const stamp = (at: number) => new Date(at).toISOString().replace(/[-:]|\.\d+/g, "");
const escape = (text: string) => text.replace(/\\/g, "\\\\").replace(/([,;])/g, "\\$1").replace(/\r?\n/g, "\\n");

/** Calendar files allow 75 bytes a line. Longer ones go on in the next line after a space. */
function fold(line: string): string {
  const parts: string[] = [];
  let part = "";
  let size = 0;
  for (const letter of line) {
    const bytes = Buffer.byteLength(letter);
    if (size + bytes > 73) {
      parts.push(part);
      part = "";
      size = 0;
    }
    part += letter;
    size += bytes;
  }
  return [...parts, part].join("\r\n ");
}

/** The appointment as a calendar file. */
export function invite(db: Db, row: Row): string {
  const shop = readSettings(db);
  return [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Slotwell//EN", "METHOD:PUBLISH", "BEGIN:VEVENT",
    `UID:${row.id}-${row.created}@slotwell`, `DTSTAMP:${stamp(Date.now())}`, `DTSTART:${stamp(row.start)}`, `DTEND:${stamp(row.end)}`,
    `SUMMARY:${escape(`${row.serviceName}, ${shop.name}`)}`, ...(shop.address ? [`LOCATION:${escape(shop.address)}`] : []),
    `DESCRIPTION:${escape(`See, move or cancel it: ${publicUrl()}/b/${row.token}`)}`,
    `STATUS:${row.status === "cancelled" ? "CANCELLED" : "CONFIRMED"}`, "END:VEVENT", "END:VCALENDAR", "",
  ].map(fold).join("\r\n");
}

/** Sends waiting letters and writes the reminders for tomorrow. A letter that fails is tried again later, up to eight times. */
export class Postman {
  #db: Db;
  #way: Transporter | undefined;
  #timer: NodeJS.Timeout | undefined;
  #busy = false;

  constructor(db: Db) {
    this.#db = db;
    if (url) this.#way = createTransport(url);
  }

  start(every = 15_000) {
    if (!this.#way) return;
    this.#timer = setInterval(() => void this.round(), every);
    this.#timer.unref();
  }

  stop() {
    clearInterval(this.#timer);
    this.#way?.close();
  }

  async round() {
    if (!this.#way || this.#busy) return;
    this.#busy = true;
    try {
      this.remind();
      const waiting = this.#db.all<{ id: number; to: string; subject: string; body: string; invite: string; tries: number }>(
        "select * from letters where sent is null and tries < 8 and due <= ? order by id limit 20", Date.now(),
      );
      for (const letter of waiting) {
        const { name } = readSettings(this.#db);
        try {
          await this.#way.sendMail({
            from: { name, address: process.env.MAIL_FROM ?? "bookings@localhost" }, to: letter.to, subject: letter.subject, text: letter.body,
            ...(letter.invite && { attachments: [{ filename: "appointment.ics", content: letter.invite, contentType: "text/calendar; charset=utf-8" }] }),
          });
          this.#db.run("update letters set sent = ?, body = '', invite = '' where id = ?", Date.now(), letter.id);
        } catch (error) {
          console.error(`Letter ${letter.id} was not sent: ${error instanceof Error ? error.message : error}`);
          this.#db.run("update letters set tries = tries + 1, due = ? where id = ?", Date.now() + 60_000 * 2 ** letter.tries, letter.id);
        }
      }
    } finally {
      this.#busy = false;
    }
  }

  /** One reminder in the last day before. Whoever booked less than a day ahead has just had the first letter. */
  remind() {
    this.#db.together(() => {
      const now = Date.now();
      const soon = this.#db.all<Row>("select * from appointments where status = 'booked' and reminded = 0 and start > ? and start < ?", now, now + 24 * HOUR);
      for (const row of soon) {
        if (row.start - row.created > 24 * HOUR) writeLetter(this.#db, "reminder", row);
        this.#db.run("update appointments set reminded = 1 where id = ?", row.id);
      }
    });
  }
}
