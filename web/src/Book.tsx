import { useEffect, useRef, useState } from "react";
import type { Booking, Shop } from "../../server/types.ts";
import { api, ApiError } from "./api.ts";
import { go } from "./main.tsx";
import { Area, ErrorLine, Field, useAction } from "./parts.tsx";
import { at, length, longDay, money, wall } from "./time.ts";
import { Timetable } from "./Timetable.tsx";

export function Contact({ shop }: { shop: Shop }) {
  return (
    <address>
      {shop.address && <span>{shop.address}</span>}
      {shop.phone && <a href={`tel:${shop.phone.replace(/[^+\d]/g, "")}`}>{shop.phone}</a>}
    </address>
  );
}

export function Book({ shop }: { shop: Shop }) {
  const [service, setService] = useState(shop.services[0]?.id ?? 0);
  const [staff, setStaff] = useState<number | null>(null);
  const [start, setStart] = useState<number | null>(null);
  const [version, setVersion] = useState(0);
  const form = useRef<HTMLFormElement>(null);
  const chosen = shop.services.find((one) => one.id === service);
  const people = shop.staff.filter((person) => person.services.includes(service));

  useEffect(() => {
    if (start) form.current?.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [start]);

  const booking = useAction(async (data: FormData) => {
    try {
      const made = await api<Booking>("POST", "/book", { service, staff, start, ...Object.fromEntries(data) });
      go(`/b/${made.token}`, { fresh: true });
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        setStart(null);
        setVersion((v) => v + 1);
      }
      throw error;
    }
  });

  if (!chosen) return <main className="lonely"><h1>{shop.name}</h1><p>Online booking is not open yet.</p><Contact shop={shop} /></main>;
  return (
    <main className="book">
      <div className="book-left">
        <header>
          <h1>{shop.name}</h1>
          {shop.about && <p>{shop.about}</p>}
          <Contact shop={shop} />
        </header>
        <fieldset className="services">
          <legend>What would you like?</legend>
          {shop.services.map((one) => (
            <label key={one.id}>
              <input type="radio" name="service" checked={one.id === service} onChange={() => { setService(one.id); setStaff((old) => (shop.staff.find((p) => p.id === old)?.services.includes(one.id) ? old : null)); setStart(null); }} />
              <span><strong>{one.name}</strong>{one.about && <small>{one.about}</small>}</span>
              <span className="numbers"><b>{money(shop.currency, one.price)}</b><small>{length(one.minutes)}</small></span>
            </label>
          ))}
        </fieldset>
        {people.length > 1 && (
          <fieldset className="people">
            <legend>With whom?</legend>
            {[{ id: null, name: "Anyone" }, ...people].map((person) => (
              <label key={person.id ?? 0}>
                <input type="radio" name="staff" checked={staff === person.id} onChange={() => { setStaff(person.id); setStart(null); }} />
                <span>{person.name}</span>
              </label>
            ))}
          </fieldset>
        )}
      </div>
      <div className="book-right">
        <Timetable shop={shop} service={service} staff={staff} picked={start} onPick={(next) => { setStart(next); booking.setError(""); }} version={version} />
        {!start && <ErrorLine>{booking.error}</ErrorLine>}
        {start && (
          <form ref={form} className="details" onSubmit={(e) => { e.preventDefault(); void booking.run(new FormData(e.currentTarget)); }}>
            <h2>{longDay(wall(shop.tz, start).date)}, {at(shop.tz, start)} to {at(shop.tz, start + chosen.minutes * 60_000)}</h2>
            <p>{chosen.name}{staff ? ` with ${people.find((p) => p.id === staff)?.name}` : people.length === 1 ? ` with ${people[0]!.name}` : ""}, {money(shop.currency, chosen.price)}</p>
            <div className="pair">
              <Field label="Name" name="name" required maxLength={80} autoComplete="name" />
              <Field label="Phone (optional)" name="phone" type="tel" maxLength={40} autoComplete="tel" />
            </div>
            <Field label="Email" name="email" type="email" required maxLength={200} autoComplete="email" />
            <Area label="Anything we should know? (optional)" name="note" maxLength={500} rows={2} />
            <ErrorLine>{booking.error}</ErrorLine>
            <button className="main" disabled={booking.busy}>{booking.busy ? "Booking..." : "Book this time"}</button>
            {shop.changeHours > 0 && <small>You can move or cancel it yourself until {shop.changeHours} hours before.</small>}
          </form>
        )}
      </div>
    </main>
  );
}
