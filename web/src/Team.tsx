import { Plus, X } from "lucide-react";
import { useState } from "react";
import type { Hours, OwnerView, StaffMember } from "../../server/types.ts";
import { api } from "./api.ts";
import type { PageProps } from "./Owner.tsx";
import { ErrorLine, Field, Select, Sheet, useAction, useToast } from "./parts.tsx";
import { at, clock, fromClock, moment, plus, shortDay, wall, WEEKDAYS } from "./time.ts";

const COLORS = { Yellow: "#ffd21f", Blue: "#8fd3ff", Pink: "#ffb3c7", Green: "#b5e8a1", Violet: "#d3c2ff", Orange: "#ffc08a", Mint: "#8fe3d4", Grey: "#d9d9d9" };

/** Days with the same hours share one line: "Mon to Fri 09:00 to 17:00". */
function summary(hours: Hours[]): string {
  const days = WEEKDAYS.map((_, i) => hours.filter((span) => span.day === i + 1).map((span) => `${clock(span.from)} to ${span.to === 1440 ? "24:00" : clock(span.to)}`).join(" and "));
  const lines: string[] = [];
  for (let from = 0; from < 7; ) {
    let to = from;
    while (to < 6 && days[to + 1] === days[from]) to++;
    if (days[from]) lines.push(`${WEEKDAYS[from]!.slice(0, 3)}${to > from ? ` to ${WEEKDAYS[to]!.slice(0, 3)}` : ""} ${days[from]}`);
    from = to + 1;
  }
  return lines.join(", ") || "No working hours yet";
}

export function Team({ view, reload }: PageProps) {
  const [open, setOpen] = useState<StaffMember | "new" | null>(null);
  const [closing, setClosing] = useState(false);
  const toast = useToast();
  const { tz } = view.settings;
  const coming = view.away.filter((away) => away.to > Date.now());
  const remove = async (id: number) => {
    await api("DELETE", `/owner/away/${id}`);
    await reload();
    toast("Time off removed.");
  };
  const span = (from: number, to: number) => {
    const [a, b] = [wall(tz, from), wall(tz, to)];
    if (!a.minutes && !b.minutes) return plus(a.date, 1) === b.date ? shortDay(a.date) : `${shortDay(a.date)} to ${shortDay(plus(b.date, -1))}`;
    return a.date === b.date ? `${shortDay(a.date)}, ${at(tz, from)} to ${at(tz, to)}` : `${shortDay(a.date)}, ${at(tz, from)} to ${shortDay(b.date)}, ${at(tz, to)}`;
  };
  return (
    <div className="page">
      <header><h1>Team</h1><button className="main" onClick={() => setOpen("new")}><Plus size={20} />Add person</button></header>
      {!view.staff.length && <p className="empty">Add everybody who takes appointments. If you work alone, add yourself.</p>}
      <ul className="rows">
        {view.staff.map((person) => (
          <li key={person.id}>
            <button onClick={() => setOpen(person)}>
              <span><strong><i className="dot" style={{ background: person.color }} />{person.name}</strong><small>{summary(person.hours)}</small></span>
              <span className="end">{person.services.length === view.services.length ? "All services" : view.services.filter((s) => person.services.includes(s.id)).map((s) => s.name).join(", ") || "No services"}</span>
            </button>
          </li>
        ))}
      </ul>
      {view.staff.length > 0 && (
        <>
          <header><h2>Time off</h2><button onClick={() => setClosing(true)}><Plus size={20} />Add time off</button></header>
          {!coming.length && <p className="empty">Holidays, sick days and closed days go here. Nobody can book them.</p>}
          <ul className="rows still">
            {coming.map((away) => (
              <li key={away.id}>
                <span><strong>{span(away.from, away.to)}</strong><small>{away.reason}</small></span>
                <span className="end">{away.staff ? view.staff.find((p) => p.id === away.staff)?.name : "Everybody"}</span>
                <button className="icon" aria-label={`Remove time off ${span(away.from, away.to)}`} onClick={() => remove(away.id)}><X size={20} /></button>
              </li>
            ))}
          </ul>
        </>
      )}
      {open && <Edit person={open === "new" ? null : open} view={view} onClose={() => setOpen(null)} reload={reload} />}
      {closing && <TimeOff view={view} onClose={() => setClosing(false)} reload={reload} />}
    </div>
  );
}

function Edit({ person, view, onClose, reload }: { person: StaffMember | null; view: OwnerView; onClose: () => void; reload: () => Promise<void> }) {
  const toast = useToast();
  const unused = Object.values(COLORS).find((color) => !view.staff.some((p) => p.color === color)) ?? "#ffd21f";
  const [color, setColor] = useState(person?.color ?? unused);
  const [hours, setHours] = useState<Hours[]>(person?.hours ?? [1, 2, 3, 4, 5].map((day) => ({ day, from: 540, to: 1020 })));
  const [does, setDoes] = useState(new Set(person?.services ?? view.services.map((s) => s.id)));
  const set = (old: Hours, change: Partial<Hours>) => setHours((all) => all.map((span) => (span === old ? { ...span, ...change } : span)));
  const save = useAction(async (data: FormData) => {
    await api(person ? "PUT" : "POST", `/owner/staff${person ? `/${person.id}` : ""}`, { name: data.get("name"), color, hours, services: [...does] });
    await reload();
    toast(person ? "Saved." : "Person added.");
    onClose();
  });
  const remove = useAction(async () => {
    await api("DELETE", `/owner/staff/${person!.id}`);
    await reload();
    toast("Person removed.");
    onClose();
  });
  return (
    <Sheet title={person ? person.name : "Add person"} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); void save.run(new FormData(e.currentTarget)); }}>
        <Field label="Name" name="name" required maxLength={60} defaultValue={person?.name} autoFocus={!person} />
        <fieldset className="colors">
          <legend>Colour in the calendar</legend>
          {Object.entries(COLORS).map(([name, value]) => <label key={value} title={name}><input type="radio" name="color" aria-label={name} checked={color === value} onChange={() => setColor(value)} /><i style={{ background: value }} /></label>)}
        </fieldset>
        <fieldset className="checks">
          <legend>Does these services</legend>
          {!view.services.length && <p>There are no services yet.</p>}
          {view.services.map((service) => (
            <label key={service.id}><input type="checkbox" checked={does.has(service.id)} onChange={(e) => setDoes((old) => { const next = new Set(old); if (e.target.checked) next.add(service.id); else next.delete(service.id); return next; })} />{service.name}</label>
          ))}
        </fieldset>
        <fieldset className="week">
          <legend>Working hours</legend>
          {WEEKDAYS.map((name, i) => {
            const day = i + 1;
            const spans = hours.filter((span) => span.day === day);
            const last = spans.at(-1);
            return (
              <div key={name}>
                <label><input type="checkbox" checked={!!last} onChange={(e) => setHours((all) => [...all.filter((span) => span.day !== day), ...(e.target.checked ? [{ day, from: 540, to: 1020 }] : [])])} />{name}</label>
                <div>
                  {!last && <span>Free</span>}
                  {spans.map((span, n) => (
                    <p key={n}>
                      <input type="time" aria-label={`${name}, from`} required value={clock(span.from)} onChange={(e) => e.target.value && set(span, { from: fromClock(e.target.value) })} />
                      to
                      <input type="time" aria-label={`${name}, until`} required value={clock(span.to % 1440)} onChange={(e) => e.target.value && set(span, { to: fromClock(e.target.value) || 1440 })} />
                      {n > 0 && <button type="button" className="icon" aria-label="Remove these hours" onClick={() => setHours((all) => all.filter((one) => one !== span))}><X size={18} /></button>}
                    </p>
                  ))}
                  {last && spans.length < 3 && last.to <= 1320 && <button type="button" className="text" onClick={() => setHours((all) => [...all, { day, from: last.to + 60, to: Math.min(1440, last.to + 240) }])}>Add hours after a break</button>}
                </div>
              </div>
            );
          })}
        </fieldset>
        <ErrorLine>{save.error || remove.error}</ErrorLine>
        <div className="row">
          <button className="main" disabled={save.busy}>{person ? "Save" : "Add person"}</button>
          {person && <button type="button" className="danger" disabled={remove.busy} onClick={() => remove.run()}>Remove</button>}
        </div>
      </form>
    </Sheet>
  );
}

function TimeOff({ view, onClose, reload }: { view: OwnerView; onClose: () => void; reload: () => Promise<void> }) {
  const [whole, setWhole] = useState(true);
  const [first, setFirst] = useState(view.today);
  const toast = useToast();
  const { tz } = view.settings;
  const add = useAction(async (data: FormData) => {
    const text = (key: string) => String(data.get(key) ?? "");
    const from = moment(tz, text("first"), whole ? 0 : fromClock(text("from")));
    const to = whole ? moment(tz, plus(text("last"), 1), 0) : moment(tz, text("last"), fromClock(text("to")));
    const { inside } = await api<{ inside: number }>("POST", "/owner/away", { staff: Number(text("staff")) || null, from, to, reason: text("reason") });
    await reload();
    toast(inside ? `Time off added. ${inside === 1 ? "1 appointment is" : `${inside} appointments are`} already in this time: move or cancel ${inside === 1 ? "it" : "them"} in the calendar.` : "Time off added.");
    onClose();
  });
  return (
    <Sheet title="Add time off" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); void add.run(new FormData(e.currentTarget)); }}>
        <Select label="Who" name="staff"><option value="">Everybody</option>{view.staff.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>
        <div className="checks"><label><input type="checkbox" checked={whole} onChange={(e) => setWhole(e.target.checked)} />Whole days</label></div>
        <div className="pair">
          <Field label="First day" name="first" type="date" required min={view.today} value={first} onChange={(e) => setFirst(e.target.value)} />
          <Field key={first} label="Last day" name="last" type="date" required min={first} defaultValue={first} />
        </div>
        {!whole && <div className="pair"><Field label="From" name="from" type="time" required defaultValue="09:00" /><Field label="Until" name="to" type="time" required defaultValue="12:00" /></div>}
        <Field label="Reason (optional)" name="reason" maxLength={100} hint="Only you see it." />
        <ErrorLine>{add.error}</ErrorLine>
        <button className="main" disabled={add.busy}>Add time off</button>
      </form>
    </Sheet>
  );
}
