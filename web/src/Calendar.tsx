import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as Pointer } from "react";
import type { Appointment, Customer, OwnerView, StaffMember, Status } from "../../server/types.ts";
import { api } from "./api.ts";
import { STATE } from "./Customers.tsx";
import { go } from "./main.tsx";
import type { PageProps } from "./Owner.tsx";
import { Area, ErrorLine, Field, Select, Sheet, useAction, useToast } from "./parts.tsx";
import { at, clock, fromClock, length, longDay, moment, monday, money, monthName, plus, shortDay, wall, weekday } from "./time.ts";

const HOUR = 64;

interface Column {
  key: string;
  title: string;
  date: string;
  staff: StaffMember | null;
}
interface Draft {
  date: string;
  minutes: number;
  staff: number;
}

/** Puts appointments that overlap side by side. */
function lanes(list: Appointment[]): Map<number, { lane: number; of: number }> {
  const places = new Map<number, { lane: number; of: number }>();
  let group: Appointment[] = [];
  let until = 0;
  const close = () => {
    const ends: number[] = [];
    for (const one of group) {
      let lane = ends.findIndex((end) => end <= one.start);
      if (lane < 0) lane = ends.length;
      ends[lane] = one.end;
      places.set(one.id, { lane, of: 0 });
    }
    for (const one of group) places.get(one.id)!.of = ends.length;
    group = [];
  };
  for (const one of [...list].sort((a, b) => a.start - b.start || b.end - a.end)) {
    if (one.start >= until) close();
    group.push(one);
    until = Math.max(until, one.end);
  }
  close();
  return places;
}

export function Calendar({ view, beat }: PageProps) {
  const { tz, currency } = view.settings;
  const [mode, setMode] = useState<"day" | "week">(() => (localStorage.getItem("calendar") === "week" ? "week" : "day"));
  const [date, setDate] = useState(view.today);
  const [who, setWho] = useState(0);
  const [list, setList] = useState<Appointment[]>([]);
  const [open, setOpen] = useState<number | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState("");
  const [now, setNow] = useState(Date.now());
  const toast = useToast();
  const scroller = useRef<HTMLDivElement>(null);

  const first = mode === "week" ? monday(date) : date;
  const days = mode === "week" ? 7 : 1;
  const load = useCallback(async () => {
    try {
      setList(await api<Appointment[]>("GET", `/owner/appointments?from=${moment(tz, first, 0)}&to=${moment(tz, plus(first, days), 0)}`));
      setError("");
    } catch (problem) {
      setError((problem as Error).message);
    }
  }, [tz, first, days]);
  useEffect(() => void load(), [load, beat]);
  useEffect(() => localStorage.setItem("calendar", mode), [mode]);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const shown = list.filter((one) => one.status !== "cancelled" && (mode === "day" || !who || one.staff === who));
  const columns: Column[] = mode === "day"
    ? view.staff.map((person) => ({ key: String(person.id), title: person.name, date, staff: person }))
    : Array.from({ length: 7 }, (_, i) => ({ key: plus(first, i), title: shortDay(plus(first, i)), date: plus(first, i), staff: view.staff.find((p) => p.id === who) ?? null }));

  // Show the working day, and further out when an appointment lies there.
  const [from, to] = useMemo(() => {
    const spans = view.staff.flatMap((person) => person.hours).flatMap((span) => [span.from, span.to]);
    for (const one of shown) {
      const start = wall(tz, one.start).minutes;
      spans.push(start, Math.min(1440, start + (one.end - one.start) / 60_000));
    }
    if (!spans.length) return [8, 18];
    return [Math.max(0, Math.floor(Math.min(...spans) / 60) - 1), Math.min(24, Math.ceil(Math.max(...spans) / 60) + 1)];
  }, [view.staff, shown, tz]);

  const change = async (id: number, wish: object, done: string) => {
    try {
      await api("PATCH", `/owner/appointments/${id}`, wish);
      toast(done);
    } catch (problem) {
      toast((problem as Error).message);
    }
    await load();
  };

  const chosen = list.find((one) => one.id === open);
  const worth = shown.filter((one) => one.status !== "missed").reduce((sum, one) => sum + one.price, 0);

  if (!view.services.length || !view.staff.length) {
    return (
      <div className="page narrow">
        <header><h1>Two steps until customers can book</h1></header>
        <ol className="steps">
          <li data-done={view.services.length > 0 || undefined}><span>Add the services you offer.</span><button className={view.services.length ? "" : "main"} onClick={() => go("/owner/services")}>{view.services.length ? "See services" : "Add services"}</button></li>
          <li data-done={view.staff.length > 0 || undefined}><span>Add who works here, and when. Working alone? Add yourself.</span><button className={view.services.length ? "main" : ""} onClick={() => go("/owner/team")}>Add people</button></li>
        </ol>
      </div>
    );
  }
  return (
    <div className="calendar">
      <header>
        <div>
          <h1>{mode === "day" ? longDay(date) : monthName(plus(first, 3))}</h1>
          <p>{shown.length === 1 ? "1 appointment" : `${shown.length} appointments`}{worth > 0 && `, ${money(currency, worth)}`}</p>
        </div>
        <div className="row">
          <button className="icon" aria-label={mode === "day" ? "Day before" : "Week before"} onClick={() => setDate(plus(date, -days))}><ChevronLeft /></button>
          <button onClick={() => setDate(view.today)}>Today</button>
          <button className="icon" aria-label={mode === "day" ? "Next day" : "Next week"} onClick={() => setDate(plus(date, days))}><ChevronRight /></button>
          <input type="date" aria-label="Go to a day" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
        </div>
        <div className="switch" role="group" aria-label="View">
          <button aria-pressed={mode === "day"} onClick={() => setMode("day")}>Day</button>
          <button aria-pressed={mode === "week"} onClick={() => setMode("week")}>Week</button>
        </div>
        {mode === "week" && view.staff.length > 1 && <select aria-label="Person" value={who} onChange={(e) => setWho(Number(e.target.value))}><option value={0}>Everybody</option>{view.staff.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}
        <button className="main" onClick={() => setDraft({ date, minutes: Math.max(from * 60 + 60, date === view.today ? Math.ceil(wall(tz, now).minutes / 15) * 15 : 0) % 1440, staff: who || view.staff[0]!.id })}><Plus size={20} />New appointment</button>
      </header>
      <ErrorLine>{error}</ErrorLine>
      <div className="grid-scroll" ref={scroller}>
        <div className="grid" style={{ gridTemplateColumns: `56px repeat(${columns.length}, minmax(${mode === "week" ? 108 : 150}px, 1fr))` }}>
          <span className="corner" />
          {columns.map((column) => (
            <div key={column.key} className="col-head" data-today={(mode === "week" && column.date === view.today) || undefined}>
              {mode === "week" ? <button onClick={() => { setDate(column.date); setMode("day"); }}>{column.title}</button> : <><i className="dot" style={{ background: column.staff!.color }} />{column.title}</>}
            </div>
          ))}
          <div className="clock" style={{ height: (to - from) * HOUR }}>{Array.from({ length: to - from - 1 }, (_, i) => <span key={i} style={{ top: (i + 1) * HOUR }}>{clock((from + i + 1) * 60)}</span>)}</div>
          {columns.map((column) => (
            <Lane key={column.key} column={column} view={view} from={from} to={to} now={now} list={shown.filter((one) => wall(tz, one.start).date === column.date && (mode === "week" || one.staff === column.staff!.id))}
              onNew={(minutes) => setDraft({ date: column.date, minutes, staff: column.staff?.id ?? view.staff[0]!.id })} onOpen={setOpen}
              onMove={(one, minutes, key) => {
                const target = columns.find((c) => c.key === key) ?? column;
                const start = moment(tz, target.date, minutes);
                const staff = mode === "day" ? target.staff!.id : one.staff;
                if (start === one.start && staff === one.staff) return;
                setList((all) => all.map((old) => (old.id === one.id ? { ...old, start, end: start + one.end - one.start, staff } : old)));
                void change(one.id, { start, staff }, `${one.name}: ${shortDay(target.date)} at ${clock(minutes)}`);
              }} />
          ))}
        </div>
      </div>
      {chosen && <Details key={chosen.id} one={chosen} view={view} onClose={() => setOpen(null)} reload={load} />}
      {draft && <Create draft={draft} view={view} onClose={() => setDraft(null)} reload={load} />}
    </div>
  );
}

function Lane({ column, view, from, to, now, list, onNew, onOpen, onMove }: {
  column: Column; view: OwnerView; from: number; to: number; now: number; list: Appointment[];
  onNew: (minutes: number) => void; onOpen: (id: number) => void; onMove: (one: Appointment, minutes: number, column: string) => void;
}) {
  const { tz } = view.settings;
  const [drag, setDrag] = useState<{ id: number; x: number; y: number; minutes: number; moved: boolean; key: string; startX: number; startY: number; was: number } | null>(null);
  const place = useMemo(() => lanes(list), [list]);
  const top = (minutes: number) => ((minutes - from * 60) / 60) * HOUR;
  const open = (column.staff ? [column.staff] : view.staff).flatMap((person) => person.hours.filter((span) => span.day === weekday(column.date)));
  const dayStart = moment(tz, column.date, 0);
  const dayEnd = moment(tz, plus(column.date, 1), 0);
  const away = view.away.filter((one) => (one.staff === null || one.staff === column.staff?.id) && one.from < dayEnd && one.to > dayStart);
  const nowAt = wall(tz, now);

  const down = (event: Pointer<HTMLButtonElement>, one: Appointment) => {
    if (event.button !== 0 || event.pointerType === "touch") return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const { minutes } = wall(tz, one.start);
    setDrag({ id: one.id, x: 0, y: 0, minutes, was: minutes, moved: false, key: column.key, startX: event.clientX, startY: event.clientY });
  };
  const move = (event: Pointer<HTMLButtonElement>, one: Appointment) => {
    if (!drag) return;
    const x = event.clientX - drag.startX;
    const y = event.clientY - drag.startY;
    if (!drag.moved && Math.hypot(x, y) < 6) return;
    const size = (one.end - one.start) / 60_000;
    const minutes = Math.max(from * 60, Math.min(to * 60 - size, drag.was + Math.round((y / HOUR) * 4) * 15));
    const under = document.elementsFromPoint(event.clientX, event.clientY).find((el) => el instanceof HTMLElement && el.dataset.column) as HTMLElement | undefined;
    setDrag({ ...drag, x, y, minutes, moved: true, key: under?.dataset.column ?? drag.key });
  };
  const up = (one: Appointment) => {
    if (drag?.moved) onMove(one, drag.minutes, drag.key);
    // The click that follows a drag must not open the details.
    setTimeout(() => setDrag(null));
  };

  return (
    <div className="lane" data-column={column.key} style={{ height: (to - from) * HOUR }} onClick={(event) => {
      if (event.target !== event.currentTarget) return;
      onNew(from * 60 + Math.floor((event.nativeEvent.offsetY / HOUR) * 4) * 15);
    }}>
      {open.map((span, i) => <i key={i} className="open" style={{ top: top(span.from), height: top(span.to) - top(span.from) }} />)}
      {away.map((one) => {
        const start = one.from <= dayStart ? from * 60 : Math.max(from * 60, wall(tz, one.from).minutes);
        const end = one.to >= dayEnd ? to * 60 : Math.min(to * 60, wall(tz, one.to).minutes);
        return end > start && <i key={one.id} className="away" style={{ top: top(start), height: top(end) - top(start) }}><span>{one.reason || "Time off"}</span></i>;
      })}
      {list.map((one) => {
        const spot = place.get(one.id)!;
        const dragging = drag?.id === one.id && drag.moved;
        const minutes = dragging ? drag.minutes : wall(tz, one.start).minutes;
        const size = (one.end - one.start) / 60_000;
        const person = view.staff.find((p) => p.id === one.staff);
        return (
          <button key={one.id} className="event" title={`${clock(minutes)} ${one.name}, ${one.serviceName}`} data-status={one.status} data-dragging={dragging || undefined} data-short={size < 40 || undefined}
            style={{ top: top(minutes), height: (size / 60) * HOUR - 2, left: `${(spot.lane / spot.of) * 100}%`, width: `calc(${100 / spot.of}% - 3px)`, "--tint": person?.color ?? "#d9d9d9", ...(dragging && { transform: `translateX(${drag.x}px)` }) } as CSSProperties}
            onPointerDown={(e) => down(e, one)} onPointerMove={(e) => move(e, one)} onPointerUp={() => up(one)} onPointerCancel={() => setDrag(null)}
            onClick={() => !drag?.moved && onOpen(one.id)}>
            <b>{(column.staff || dragging) && `${clock(minutes)} `}{one.name}</b><span>{one.serviceName}{one.status === "done" ? ", done" : one.status === "missed" ? ", did not come" : ""}</span>
          </button>
        );
      })}
      {nowAt.date === column.date && nowAt.minutes > from * 60 && nowAt.minutes < to * 60 && <i className="now" style={{ top: top(nowAt.minutes) }} />}
    </div>
  );
}

function Details({ one, view, onClose, reload }: { one: Appointment; view: OwnerView; onClose: () => void; reload: () => Promise<void> }) {
  const { tz, currency } = view.settings;
  const { date, minutes } = wall(tz, one.start);
  const toast = useToast();
  const [asking, setAsking] = useState(false);
  const patch = async (wish: object, done: string) => {
    await api("PATCH", `/owner/appointments/${one.id}`, wish);
    await reload();
    toast(done);
    onClose();
  };
  const save = useAction((data: FormData) => {
    const start = moment(tz, String(data.get("date")), fromClock(String(data.get("time"))));
    return patch({ note: data.get("note"), ...((start !== one.start || Number(data.get("staff")) !== one.staff) && { start, staff: Number(data.get("staff")) }) }, "Appointment saved.");
  });
  const mark = useAction((status: Status, done: string) => patch({ status }, done));
  const copy = useAction(async () => {
    const { link } = await api<{ link: string }>("GET", `/owner/appointments/${one.id}/link`);
    await navigator.clipboard.writeText(link);
    toast("Link copied. The customer can see, move or cancel the appointment with it.");
  });
  return (
    <Sheet title={one.name} onClose={onClose}>
      <p className="lead">{one.serviceName}, {length((one.end - one.start) / 60_000)}, {money(currency, one.price)}<br />{longDay(date)}, {at(tz, one.start)} to {at(tz, one.end)}{one.status !== "booked" && <><br /><strong>{STATE[one.status]}</strong></>}</p>
      {(one.phone || one.email) && <p className="contact">{one.phone && <a href={`tel:${one.phone.replace(/[^+\d]/g, "")}`}>{one.phone}</a>}{one.email && <a href={`mailto:${one.email}`}>{one.email}</a>}</p>}
      <div className="row">
        {one.status === "booked"
          ? <><button onClick={() => mark.run("done", "Marked as done.")}>Done</button><button onClick={() => mark.run("missed", "Marked as not come.")}>Did not come</button></>
          : <button onClick={() => mark.run("booked", "Booked again.")}>Back to booked</button>}
        <button onClick={() => copy.run()}>Copy customer link</button>
      </div>
      <form onSubmit={(e) => { e.preventDefault(); void save.run(new FormData(e.currentTarget)); }}>
        <div className="pair">
          <Field label="Day" name="date" type="date" required defaultValue={date} />
          <Field label="Time" name="time" type="time" required defaultValue={clock(minutes)} />
        </div>
        <Select label="Person" name="staff" defaultValue={one.staff}>{view.staff.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>
        <Area label="Note" name="note" maxLength={500} defaultValue={one.note} />
        <ErrorLine>{save.error || mark.error || copy.error}</ErrorLine>
        <div className="row">
          <button className="main" disabled={save.busy}>Save appointment</button>
          <button type="button" className="danger" disabled={mark.busy} onClick={() => (asking ? mark.run("cancelled", "Appointment cancelled.") : setAsking(true))}>{asking ? "Cancel for good" : "Cancel appointment"}</button>
        </div>
        {asking && <p>The time becomes free{one.email && view.mail ? `, and ${one.name} gets an email` : ""}.</p>}
      </form>
    </Sheet>
  );
}

function Create({ draft, view, onClose, reload }: { draft: Draft; view: OwnerView; onClose: () => void; reload: () => Promise<void> }) {
  const { tz, currency } = view.settings;
  const toast = useToast();
  const [person, setPerson] = useState({ name: "", email: "", phone: "" });
  const [known, setKnown] = useState<Customer[]>([]);
  useEffect(() => {
    let current = true;
    if (person.name.length < 2) return setKnown([]);
    const timer = setTimeout(() => api<Customer[]>("GET", `/owner/customers?search=${encodeURIComponent(person.name)}`).then((found) => current && setKnown(found.slice(0, 4)), () => {}), 150);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [person.name]);
  const set = (key: keyof typeof person) => (e: { target: { value: string } }) => setPerson((old) => ({ ...old, [key]: e.target.value }));
  const add = useAction(async (data: FormData) => {
    const start = moment(tz, String(data.get("date")), fromClock(String(data.get("time"))));
    await api("POST", "/owner/appointments", { service: Number(data.get("service")), staff: Number(data.get("staff")), start, note: data.get("note"), ...person });
    await reload();
    toast("Appointment added.");
    onClose();
  });
  const others = known.filter((one) => one.name !== person.name || one.email !== person.email);
  return (
    <Sheet title="New appointment" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); void add.run(new FormData(e.currentTarget)); }}>
        <Field label="Customer" value={person.name} onChange={set("name")} required maxLength={80} autoComplete="off" autoFocus />
        {others.length > 0 && <ul className="known">{others.map((one) => <li key={one.id}><button type="button" onClick={() => setPerson({ name: one.name, email: one.email, phone: one.phone })}>{one.name}<small>{one.email || one.phone}</small></button></li>)}</ul>}
        <div className="pair">
          <Field label="Phone (optional)" type="tel" value={person.phone} onChange={set("phone")} maxLength={40} autoComplete="off" />
          <Field label="Email (optional)" type="email" value={person.email} onChange={set("email")} maxLength={200} autoComplete="off" />
        </div>
        <Select label="Service" name="service">{view.services.map((s) => <option key={s.id} value={s.id}>{s.name}, {length(s.minutes)}, {money(currency, s.price)}</option>)}</Select>
        <div className="pair">
          <Field label="Day" name="date" type="date" required defaultValue={draft.date} />
          <Field label="Time" name="time" type="time" required defaultValue={clock(draft.minutes)} />
        </div>
        <Select label="Person" name="staff" defaultValue={draft.staff}>{view.staff.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>
        <Area label="Note (optional)" name="note" maxLength={500} rows={2} />
        <ErrorLine>{add.error}</ErrorLine>
        <button className="main" disabled={add.busy}>Add appointment</button>
      </form>
    </Sheet>
  );
}
