import type { Db } from "./db.ts";
import type { Hours, Service, Settings, Time } from "./types.ts";

const MINUTE = 60_000;

interface Span {
  from: number;
  to: number;
}

/** The moment a clock on the wall shows this time. Undefined when it never does, as in the hour skipped in spring. */
export function moment(tz: string, date: Temporal.PlainDate, minutes: number): number | undefined {
  if (minutes === 24 * 60) return date.add({ days: 1 }).toZonedDateTime(tz).epochMilliseconds;
  const time = new Temporal.PlainTime(Math.floor(minutes / 60), minutes % 60);
  const at = date.toZonedDateTime({ timeZone: tz, plainTime: time });
  return at.toPlainTime().equals(time) ? at.epochMilliseconds : undefined;
}

export const today = (tz: string, now = Date.now()) => Temporal.Instant.fromEpochMilliseconds(now).toZonedDateTimeISO(tz).toPlainDate();

export function readSettings(db: Db): Settings {
  const row = db.one<Settings & { id?: number; password?: string }>("select * from settings");
  if (!row) throw new Error("not set up");
  const { id: _, password: __, ...settings } = row;
  return settings;
}

/** Every time a customer can still book, day by day. One question to the database answers a whole month. */
export function freeTimes(
  db: Db,
  ask: { service: Service; staff: number | null; from: Temporal.PlainDate; to: Temporal.PlainDate; now?: number; without?: number },
): Map<string, Time[]> {
  const settings = readSettings(db);
  const { tz, step } = settings;
  const now = ask.now ?? Date.now();
  const first = today(tz, now);
  const last = first.add({ days: settings.aheadDays });
  const from = Temporal.PlainDate.compare(ask.from, first) < 0 ? first : ask.from;
  const to = Temporal.PlainDate.compare(ask.to, last) > 0 ? last : ask.to;
  const days = new Map<string, Time[]>();
  if (Temporal.PlainDate.compare(from, to) > 0) return days;

  const earliest = now + settings.noticeHours * 60 * MINUTE;
  const length = ask.service.minutes * MINUTE;
  const blocked = length + ask.service.gap * MINUTE;
  const start = from.toZonedDateTime(tz).epochMilliseconds;
  const end = to.add({ days: 2 }).toZonedDateTime(tz).epochMilliseconds;

  const people = db.all<{ id: number }>(
    `select s.id from staff s join staff_services l on l.staff = s.id
     where s.active = 1 and l.service = ? and (? is null or s.id = ?) order by s.id`,
    ask.service.id, ask.staff, ask.staff,
  );
  const plans = people.map(({ id }) => ({
    id,
    hours: db.all<Hours>(`select day, "from", "to" from hours where staff = ? order by day, "from"`, id),
    busy: db.all<Span>(
      `select start as "from", busyEnd as "to" from appointments
         where staff = ?1 and status <> 'cancelled' and start < ?3 and busyEnd > ?2 and id <> ?4
       union all
       select "from", "to" from away where (staff = ?1 or staff is null) and "from" < ?3 and "to" > ?2
       order by 1`,
      id, start, end, ask.without ?? 0,
    ),
  }));

  for (let date = from; Temporal.PlainDate.compare(date, to) <= 0; date = date.add({ days: 1 })) {
    const free = new Map<number, number[]>();
    for (const plan of plans) {
      for (const span of plan.hours) {
        if (span.day !== date.dayOfWeek) continue;
        const closes = moment(tz, date, span.to) ?? moment(tz, date, span.to + 60)!;
        for (let minute = Math.ceil(span.from / step) * step; minute < span.to; minute += step) {
          const at = moment(tz, date, minute);
          if (at === undefined || at < earliest || at + length > closes) continue;
          if (plan.busy.some((busy) => busy.from < at + blocked && busy.to > at)) continue;
          free.set(at, [...(free.get(at) ?? []), plan.id]);
        }
      }
    }
    days.set(date.toString(), [...free].sort((a, b) => a[0] - b[0]).map(([at, staff]) => ({ start: at, staff })));
  }
  return days;
}
