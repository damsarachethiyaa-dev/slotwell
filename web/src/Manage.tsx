import { CalendarPlus } from "lucide-react";
import { useEffect, useState } from "react";
import type { Booking, Shop } from "../../server/types.ts";
import { api, ApiError } from "./api.ts";
import { Contact } from "./Book.tsx";
import { go } from "./main.tsx";
import { ErrorLine, useAction, useToast } from "./parts.tsx";
import { at, length, longDay, money, wall } from "./time.ts";
import { Timetable } from "./Timetable.tsx";

/** The customer's own appointment, reached with the secret link. */
export function Manage({ shop, token }: { shop: Shop; token: string }) {
  const [booking, setBooking] = useState<Booking | null>(null);
  const [error, setError] = useState("");
  const [mode, setMode] = useState<"see" | "move" | "cancel">("see");
  const [start, setStart] = useState<number | null>(null);
  const [version, setVersion] = useState(0);
  const fresh = !!history.state?.fresh;
  const toast = useToast();

  useEffect(() => {
    api<Booking>("GET", `/booking/${token}`).then(setBooking, (problem: Error) => setError(problem.message));
  }, [token]);

  // The shop may move or cancel it while this page is open. Nobody should stand in front of the door at the old time.
  const known = booking && `${booking.start} ${booking.staff} ${booking.status}`;
  useEffect(() => {
    if (!known || mode !== "see") return;
    const look = async () => {
      if (document.hidden) return;
      const now = await api<Booking>("GET", `/booking/${token}`).catch(() => null);
      if (!now || `${now.start} ${now.staff} ${now.status}` === known) return;
      setBooking(now);
      toast(now.status === "cancelled" ? "The shop has cancelled this appointment." : "The shop has changed this appointment.");
    };
    const timer = setInterval(look, 5000);
    document.addEventListener("visibilitychange", look);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", look);
    };
  }, [known, mode, token, toast]);

  const move = useAction(async () => {
    try {
      setBooking(await api<Booking>("POST", `/booking/${token}/move`, { start, staff: booking!.staff }));
      setMode("see");
      setStart(null);
      toast("Your appointment has a new time.");
    } catch (problem) {
      if (problem instanceof ApiError && problem.status === 409) {
        setStart(null);
        setVersion((v) => v + 1);
      }
      throw problem;
    }
  });
  const cancel = useAction(async () => {
    setBooking(await api<Booking>("POST", `/booking/${token}/cancel`));
    setMode("see");
  });

  if (error) return <main className="lonely"><h1>{shop.name}</h1><ErrorLine>{error}</ErrorLine><button className="main" onClick={() => go("/")}>Book an appointment</button></main>;
  if (!booking) return null;
  const { date } = wall(shop.tz, booking.start);
  const gone = booking.status === "cancelled";
  return (
    <main className="manage">
      <h1>{gone ? "This appointment is cancelled" : fresh && mode === "see" ? `See you then, ${booking.name.split(" ")[0]}` : "Your appointment"}</h1>
      <article className="ticket" data-gone={gone || undefined}>
        <p className="ticket-time">{at(shop.tz, booking.start)}</p>
        <div>
          <p className="ticket-day">{longDay(date)}</p>
          <p>{booking.serviceName} with {booking.staffName}, {length(booking.minutes)}, {money(shop.currency, booking.price)}</p>
          <p>{shop.name}</p>
          <Contact shop={shop} />
        </div>
      </article>
      {gone && <button className="main" onClick={() => go("/")}>Book a new time</button>}
      {!gone && mode === "see" && (
        <>
          {fresh && <p>Save the link of this page. With it you can move or cancel your appointment later.</p>}
          <div className="row">
            <a className="button" href={`/api/booking/${token}/appointment.ics`} download><CalendarPlus size={20} />Add to calendar</a>
            {booking.canChange && <button onClick={() => setMode("move")}>Move</button>}
            {booking.canChange && <button onClick={() => setMode("cancel")}>Cancel appointment</button>}
          </div>
          {!booking.canChange && booking.status === "booked" && booking.start > Date.now() && <p>It can no longer be changed online.{shop.phone ? ` Please call ${shop.phone}.` : " Please contact us."}</p>}
        </>
      )}
      {mode === "cancel" && (
        <div className="ask" role="alertdialog" aria-label="Cancel appointment">
          <p>Cancel this appointment? The time becomes free for somebody else.</p>
          <ErrorLine>{cancel.error}</ErrorLine>
          <div className="row">
            <button className="danger" disabled={cancel.busy} onClick={() => cancel.run()}>Cancel appointment</button>
            <button autoFocus onClick={() => setMode("see")}>Keep it</button>
          </div>
        </div>
      )}
      {mode === "move" && (
        <>
          <p>Choose a new time with {booking.staffName}.</p>
          <Timetable shop={shop} service={booking.service} staff={booking.staff} moving={token} picked={start} onPick={setStart} version={version} />
          <ErrorLine>{move.error}</ErrorLine>
          <div className="row">
            <button className="main" disabled={!start || move.busy} onClick={() => move.run()}>{start ? `Move to ${longDay(wall(shop.tz, start).date)}, ${at(shop.tz, start)}` : "Choose a time above"}</button>
            <button onClick={() => { setMode("see"); setStart(null); }}>Keep the old time</button>
          </div>
        </>
      )}
    </main>
  );
}
