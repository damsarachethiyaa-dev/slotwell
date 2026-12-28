import { ExternalLink, LogOut } from "lucide-react";
import { useCallback, useEffect, useState, type MouseEvent } from "react";
import type { OwnerView } from "../../server/types.ts";
import { api, ApiError } from "./api.ts";
import { Calendar } from "./Calendar.tsx";
import { Customers } from "./Customers.tsx";
import { go, usePath } from "./main.tsx";
import { ErrorLine, Field, useAction, useToast } from "./parts.tsx";
import { Services } from "./Services.tsx";
import { SettingsPage } from "./SettingsPage.tsx";
import { Team } from "./Team.tsx";
import { at, shortDay, wall } from "./time.ts";

const PAGES = [["", "Calendar"], ["/customers", "Customers"], ["/services", "Services"], ["/team", "Team"], ["/settings", "Settings"]] as const;

export interface PageProps {
  view: OwnerView;
  reload: () => Promise<void>;
  /** Goes up whenever a booking changes anywhere. */
  beat: number;
}

export function Owner({ ready }: { ready: boolean }) {
  const [isReady, setReady] = useState(ready);
  const [view, setView] = useState<OwnerView | null>(null);
  const [signedOut, setSignedOut] = useState(false);
  const [error, setError] = useState("");
  const [beat, setBeat] = useState(0);
  const page = usePath().slice("/owner".length).replace(/\/$/, "");
  const toast = useToast();

  const reload = useCallback(async () => {
    try {
      setView(await api<OwnerView>("GET", "/owner"));
      setSignedOut(false);
      setError("");
    } catch (problem) {
      if (problem instanceof ApiError && problem.status === 401) setSignedOut(true);
      else setError((problem as Error).message);
    }
  }, []);

  useEffect(() => {
    if (isReady) void reload();
  }, [isReady, reload]);

  const tz = view?.settings.tz;
  useEffect(() => {
    if (!tz) return;
    const events = new EventSource("/api/owner/events");
    events.onmessage = (event) => {
      const data = JSON.parse(event.data) as { news?: string; name?: string; service?: string; start?: number };
      setBeat((n) => n + 1);
      void reload();
      if (data.news && data.start) toast(`${data.name} ${data.news === "booked" ? "booked" : data.news === "moved" ? "moved to" : "cancelled"} ${data.news === "moved" ? "" : `${data.service}, `}${shortDay(wall(tz, data.start).date)} at ${at(tz, data.start)}`);
    };
    // After a lost connection anything may have changed.
    events.onopen = () => setBeat((n) => n + 1);
    return () => events.close();
  }, [tz, reload, toast]);

  if (!isReady) return <Setup done={() => setReady(true)} />;
  if (signedOut) return <SignIn done={reload} />;
  if (error) return <main className="lonely"><h1>Slotwell</h1><ErrorLine>{error}</ErrorLine><button className="main" onClick={reload}>Try again</button></main>;
  if (!view) return null;
  const props: PageProps = { view, reload, beat };
  const visit = (path: string) => (event: MouseEvent) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    go(`/owner${path}`);
  };
  return (
    <div className="owner">
      <nav className="top">
        <strong>{view.settings.name}</strong>
        <div className="tabs">
          {PAGES.map(([path, name]) => <a key={path} href={`/owner${path}`} aria-current={page === path ? "page" : undefined} onClick={visit(path)}>{name}</a>)}
        </div>
        <div className="top-end">
          <a className="button quiet" href="/" target="_blank" rel="noreferrer"><ExternalLink size={18} /><span>Booking page</span></a>
          <button className="icon" aria-label="Sign out" title="Sign out" onClick={async () => { await api("POST", "/logout"); setView(null); setSignedOut(true); }}><LogOut size={20} /></button>
        </div>
      </nav>
      <main>
        {page === "" && <Calendar {...props} />}
        {page === "/customers" && <Customers {...props} />}
        {page === "/services" && <Services {...props} />}
        {page === "/team" && <Team {...props} />}
        {page === "/settings" && <SettingsPage {...props} />}
      </main>
    </div>
  );
}

function SignIn({ done }: { done: () => Promise<void> }) {
  const login = useAction(async (data: FormData) => {
    await api("POST", "/login", Object.fromEntries(data));
    await done();
  });
  return (
    <main className="lonely">
      <h1>Sign in</h1>
      <form onSubmit={(e) => { e.preventDefault(); void login.run(new FormData(e.currentTarget)); }}>
        <Field label="Password" name="password" type="password" autoComplete="current-password" required autoFocus />
        <ErrorLine>{login.error}</ErrorLine>
        <button className="main" disabled={login.busy}>Sign in</button>
      </form>
    </main>
  );
}

const zones = () => Intl.supportedValuesOf("timeZone");
export const Zones = () => <datalist id="zones">{zones().map((zone) => <option key={zone} value={zone} />)}</datalist>;
export const Currencies = () => <datalist id="currencies">{Intl.supportedValuesOf("currency").map((code) => <option key={code} value={code}>{new Intl.DisplayNames("en", { type: "currency" }).of(code)}</option>)}</datalist>;

function Setup({ done }: { done: () => void }) {
  const code = new URLSearchParams(location.search).get("code") ?? "";
  const setup = useAction(async (data: FormData) => {
    await api("POST", "/setup", Object.fromEntries(data));
    go("/owner/services");
    done();
  });
  return (
    <main className="lonely">
      <h1>Set up your booking page</h1>
      <form onSubmit={(e) => { e.preventDefault(); void setup.run(new FormData(e.currentTarget)); }}>
        {code ? <input type="hidden" name="code" value={code} /> : <Field label="Setup code" name="code" required hint="The server printed it when it started." />}
        <Field label="Business name" name="name" required maxLength={80} autoFocus />
        <div className="pair">
          <Field label="Time zone" name="tz" required list="zones" defaultValue={Intl.DateTimeFormat().resolvedOptions().timeZone} />
          <Field label="Currency" name="currency" required list="currencies" maxLength={3} placeholder="USD" />
        </div>
        <Zones /><Currencies />
        <Field label="Password for you" name="password" type="password" minLength={8} required autoComplete="new-password" hint="At least 8 characters." />
        <ErrorLine>{setup.error}</ErrorLine>
        <button className="main" disabled={setup.busy}>Create booking page</button>
      </form>
    </main>
  );
}
