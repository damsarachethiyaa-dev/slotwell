import { useEffect, useState } from "react";
import type { Appointment, Customer } from "../../server/types.ts";
import { api } from "./api.ts";
import type { PageProps } from "./Owner.tsx";
import { Area, ErrorLine, Field, Sheet, useAction, useToast } from "./parts.tsx";
import { at, money, shortDay, wall } from "./time.ts";

export const STATE = { booked: "Booked", done: "Done", missed: "Did not come", cancelled: "Cancelled" };

export function Customers({ view, beat }: PageProps) {
  const [search, setSearch] = useState("");
  const [list, setList] = useState<Customer[] | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [version, setVersion] = useState(0);
  const [error, setError] = useState("");
  const { tz } = view.settings;

  useEffect(() => {
    let current = true;
    const timer = setTimeout(() => api<Customer[]>("GET", `/owner/customers?search=${encodeURIComponent(search)}`).then((found) => current && (setList(found), setError("")), (e: Error) => current && setError(e.message)), search ? 150 : 0);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [search, beat, version]);

  const day = (moment: number | null) => (moment ? shortDay(wall(tz, moment).date) : "");
  return (
    <div className="page">
      <header><h1>Customers</h1><input type="search" aria-label="Search customers" placeholder="Name, email or phone" value={search} onChange={(e) => setSearch(e.target.value)} /></header>
      <ErrorLine>{error}</ErrorLine>
      {list?.length === 0 && <p className="empty">{search ? "Nobody fits this search." : "Everybody who books appears here by themselves."}</p>}
      <ul className="rows">
        {list?.map((one) => (
          <li key={one.id}>
            <button onClick={() => setOpen(one.id)}>
              <span><strong>{one.name}</strong><small>{[one.email, one.phone].filter(Boolean).join(", ")}</small></span>
              <span>{one.visits === 1 ? "1 visit" : `${one.visits} visits`}{one.missed > 0 && <small>{one.missed} missed</small>}</span>
              <span className="end">{one.next ? `Next ${day(one.next)}` : one.last ? `Last ${day(one.last)}` : ""}</span>
            </button>
          </li>
        ))}
      </ul>
      {open !== null && <Edit id={open} view={view} onClose={() => { setOpen(null); setVersion((v) => v + 1); }} />}
    </div>
  );
}

function Edit({ id, view, onClose }: { id: number; view: PageProps["view"]; onClose: () => void }) {
  const [data, setData] = useState<{ customer: Customer; appointments: Appointment[] } | null>(null);
  const [asking, setAsking] = useState(false);
  const toast = useToast();
  const { tz, currency } = view.settings;
  useEffect(() => {
    api<typeof data>("GET", `/owner/customers/${id}`).then(setData, (e: Error) => { toast(e.message); onClose(); });
  }, [id]);
  const save = useAction(async (form: FormData) => {
    await api("PUT", `/owner/customers/${id}`, Object.fromEntries(form));
    toast("Customer saved.");
    onClose();
  });
  const remove = useAction(async () => {
    await api("DELETE", `/owner/customers/${id}`);
    toast("Customer deleted.");
    onClose();
  });
  if (!data) return null;
  const { customer, appointments } = data;
  return (
    <Sheet title={customer.name} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); void save.run(new FormData(e.currentTarget)); }}>
        <Field label="Name" name="name" required maxLength={80} defaultValue={customer.name} />
        <Field label="Email" name="email" type="email" maxLength={200} defaultValue={customer.email} />
        <Field label="Phone" name="phone" type="tel" maxLength={40} defaultValue={customer.phone} />
        <Area label="Your notes" name="note" maxLength={1000} defaultValue={customer.note} />
        <ErrorLine>{save.error || remove.error}</ErrorLine>
        <div className="row">
          <button className="main" disabled={save.busy}>Save customer</button>
          {asking ? <button type="button" className="danger" disabled={remove.busy} onClick={() => remove.run()}>Delete for good</button> : <button type="button" className="danger" onClick={() => setAsking(true)}>Delete</button>}
        </div>
        {asking && <p>This deletes the name, contact and notes. Past appointments stay without a name.</p>}
      </form>
      <h3>Appointments</h3>
      <ul className="history">
        {appointments.map((one) => (
          <li key={one.id} data-gone={one.status === "cancelled" || undefined}>
            <span>{shortDay(wall(tz, one.start).date)}, {at(tz, one.start)}</span>
            <span>{one.serviceName}{one.status !== "booked" && <small>{STATE[one.status]}</small>}</span>
            <span className="end">{money(currency, one.price)}</span>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}
