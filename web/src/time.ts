/** All times are shown as the clock in the business shows them, wherever the visitor is. */

const formats = new Map<string, Intl.DateTimeFormat>();
function format(locale: string | undefined, options: Intl.DateTimeFormatOptions) {
  const key = (locale ?? "") + JSON.stringify(options);
  let found = formats.get(key);
  if (!found) formats.set(key, (found = new Intl.DateTimeFormat(locale, options)));
  return found;
}

export const DAY = 86_400_000;

/** The date (2026-12-31) and the minutes after midnight on the business's clock. */
export function wall(tz: string, at: number): { date: string; minutes: number } {
  const parts = Object.fromEntries(
    format("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(at).map((part) => [part.type, part.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

/** The moment when the business's clock shows this. Two looks are enough, also around a clock change. */
export function moment(tz: string, date: string, minutes: number): number {
  const wanted = Date.parse(`${date}T00:00Z`) + minutes * 60_000;
  let at = wanted;
  for (let i = 0; i < 2; i++) {
    const seen = wall(tz, at);
    at += wanted - (Date.parse(`${seen.date}T00:00Z`) + seen.minutes * 60_000);
  }
  return at;
}

export const plus = (date: string, days: number) => new Date(Date.parse(`${date}T00:00Z`) + days * DAY).toISOString().slice(0, 10);
export const weekday = (date: string) => new Date(`${date}T00:00Z`).getUTCDay() || 7;
export const monday = (date: string) => plus(date, 1 - weekday(date));

export const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
export const fromClock = (text: string) => Number(text.slice(0, 2)) * 60 + Number(text.slice(3, 5));
export const at = (tz: string, moment: number) => clock(wall(tz, moment).minutes);

const plain = (date: string) => Date.parse(`${date}T12:00Z`);
export const longDay = (date: string) => format("en-GB", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" }).format(plain(date));
export const shortDay = (date: string) => format("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" }).format(plain(date));
export const monthName = (date: string) => format("en-GB", { timeZone: "UTC", month: "long", year: "numeric" }).format(plain(date));
export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export const length = (minutes: number) => {
  const hours = Math.floor(minutes / 60);
  return [hours && `${hours} h`, minutes % 60 && `${minutes % 60} min`].filter(Boolean).join(" ");
};

export const money = (currency: string, price: number) =>
  price === 0 ? "Free" : new Intl.NumberFormat("en", { style: "currency", currency, ...(price % 100 === 0 && { maximumFractionDigits: 0 }) }).format(price / 100);
