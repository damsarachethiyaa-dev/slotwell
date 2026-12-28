import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { Shop, Time } from "../../server/types.ts";
import { api } from "./api.ts";
import { ErrorLine } from "./parts.tsx";
import { clock, longDay, monday, monthName, plus, wall, weekday } from "./time.ts";

const monthOf = (date: string) => date.slice(0, 7);
const lastOf = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).toISOString().slice(0, 10);

interface Props {
  shop: Shop;
  service: number;
  staff: number | null;
  moving?: string;
  picked: number | null;
  onPick: (start: number | null) => void;
  /** Goes up when a time turned out to be taken, to look again. */
  version: number;
}

/** The free times like a timetable at a station: the hours down the side, the minutes beside them. */
export function Timetable({ shop, service, staff, moving, picked, onPick, version }: Props) {
  const [month, setMonth] = useState(monthOf(shop.today));
  const [date, setDate] = useState<string | null>(null);
  const [days, setDays] = useState<Record<string, Time[]> | null>(null);
  const [error, setError] = useState("");
  const end = plus(shop.today, shop.aheadDays);

  useEffect(() => {
    let current = true;
    setError("");
    const from = `${month}-01`;
    const query = new URLSearchParams({ service: String(service), from, to: lastOf(month), ...(staff && { staff: String(staff) }), ...(moving && { moving }) });
    api<Record<string, Time[]>>("GET", `/times?${query}`).then(
      (found) => {
        if (!current) return;
        setDays(found);
        const open = Object.keys(found).filter((day) => found[day]!.length);
        // Nothing left this month: turn the page once, as a person would.
        if (!open.length && month === monthOf(shop.today) && monthOf(end) > month) setMonth(monthOf(plus(lastOf(month), 1)));
        else setDate((old) => (old && found[old]?.length ? old : (open[0] ?? null)));
      },
      (problem: Error) => current && setError(problem.message),
    );
    return () => {
      current = false;
    };
  }, [month, service, staff, moving, version, shop.today, end]);

  const times = (date && days?.[date]) || [];
  const hours = useMemo(() => {
    const rows = new Map<number, { start: number; minutes: number }[]>();
    for (const time of times) {
      const { minutes } = wall(shop.tz, time.start);
      const hour = Math.floor(minutes / 60);
      rows.set(hour, [...(rows.get(hour) ?? []), { start: time.start, minutes }]);
    }
    return [...rows];
  }, [times, shop.tz]);

  const cells: (string | null)[] = [];
  for (let day = monday(`${month}-01`); day <= lastOf(month) || weekday(day) !== 1; day = plus(day, 1)) cells.push(monthOf(day) === month ? day : null);
  const turn = (step: number) => {
    setDays(null);
    onPick(null);
    setMonth(monthOf(step > 0 ? plus(lastOf(month), 1) : plus(`${month}-01`, -1)));
  };

  return (
    <section className="board" aria-label="Free times">
      <div className="board-head">
        <h2>{monthName(`${month}-01`)}</h2>
        <div>
          <button type="button" className="icon" aria-label="Previous month" disabled={month <= monthOf(shop.today)} onClick={() => turn(-1)}><ChevronLeft /></button>
          <button type="button" className="icon" aria-label="Next month" disabled={month >= monthOf(end)} onClick={() => turn(1)}><ChevronRight /></button>
        </div>
      </div>
      <div className="month">
        {["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].map((name) => <span key={name} aria-hidden>{name}</span>)}
        {cells.map((day, i) => day ? (
          <button key={day} type="button" disabled={!days?.[day]?.length} aria-pressed={day === date} aria-label={longDay(day)} onClick={() => { setDate(day); onPick(null); }}>{Number(day.slice(8))}</button>
        ) : <i key={`empty${i}`} />)}
      </div>
      <ErrorLine>{error}</ErrorLine>
      {days && !times.length && !error && <p className="board-empty">No free times in {monthName(`${month}-01`)}.{month < monthOf(end) && " Look at the next month."}</p>}
      {date && times.length > 0 && (
        <>
          <h3>{longDay(date)}</h3>
          <div className="hours">
            {hours.map(([hour, list]) => (
              <div key={hour} className="hour">
                <b aria-hidden>{String(hour).padStart(2, "0")}</b>
                <div>
                  {list.map(({ start, minutes }) => (
                    <button key={start} type="button" aria-pressed={picked === start} aria-label={clock(minutes)} onClick={() => onPick(picked === start ? null : start)}>{clock(minutes).slice(3)}</button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
