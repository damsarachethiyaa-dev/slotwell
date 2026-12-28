import { api } from "./api.ts";
import { Currencies, Zones, type PageProps } from "./Owner.tsx";
import { Area, ErrorLine, Field, Select, useAction, useToast } from "./parts.tsx";

export function SettingsPage({ view, reload }: PageProps) {
  const { settings } = view;
  const toast = useToast();
  const save = useAction(async (data: FormData) => {
    const number = (key: string) => Number(data.get(key));
    await api("PUT", "/owner/settings", { ...Object.fromEntries(data), noticeHours: number("noticeHours"), aheadDays: number("aheadDays"), changeHours: number("changeHours") });
    await reload();
    toast("Settings saved.");
  });
  const password = useAction(async (form: HTMLFormElement) => {
    await api("PUT", "/owner/password", Object.fromEntries(new FormData(form)));
    form.reset();
    toast("Password changed. Other devices are signed out.");
  });
  return (
    <div className="page narrow">
      <header><h1>Settings</h1></header>
      <form onSubmit={(e) => { e.preventDefault(); void save.run(new FormData(e.currentTarget)); }}>
        <h2>On the booking page</h2>
        <Field label="Business name" name="name" required maxLength={80} defaultValue={settings.name} />
        <Area label="Description" name="about" maxLength={400} rows={2} defaultValue={settings.about} />
        <div className="pair">
          <Field label="Address" name="address" maxLength={200} defaultValue={settings.address} />
          <Field label="Phone" name="phone" type="tel" maxLength={40} defaultValue={settings.phone} />
        </div>
        <h2>Rules for online booking</h2>
        <div className="pair">
          <Select label="Offer a time every" name="step" defaultValue={String(settings.step)}>{[5, 10, 15, 20, 30, 60].map((n) => <option key={n} value={n}>{n} minutes</option>)}</Select>
          <Field label="Days ahead" name="aheadDays" type="number" min={1} max={365} required defaultValue={settings.aheadDays} hint="How far in the future customers can book." />
        </div>
        <div className="pair">
          <Field label="Hours of notice" name="noticeHours" type="number" min={0} max={720} required defaultValue={settings.noticeHours} hint="The shortest time between booking and start." />
          <Field label="Hours to change" name="changeHours" type="number" min={0} max={720} required defaultValue={settings.changeHours} hint="Customers can move or cancel until then." />
        </div>
        <div className="pair">
          <Field label="Time zone" name="tz" list="zones" required defaultValue={settings.tz} />
          <Field label="Currency" name="currency" list="currencies" maxLength={3} required defaultValue={settings.currency} />
        </div>
        <Zones /><Currencies />
        <ErrorLine>{save.error}</ErrorLine>
        <button className="main" disabled={save.busy}>Save settings</button>
      </form>
      <section>
        <h2>Emails</h2>
        <p>{view.mail ? "On. Customers get a confirmation, every change, and a reminder on the day before." : "Off. Start the server with SMTP_URL to send confirmations and reminders. The README shows how."}</p>
      </section>
      <form onSubmit={(e) => { e.preventDefault(); void password.run(e.currentTarget); }}>
        <h2>Password</h2>
        <div className="pair">
          <Field label="Current password" name="old" type="password" autoComplete="current-password" required />
          <Field label="New password" name="password" type="password" autoComplete="new-password" minLength={8} required />
        </div>
        <ErrorLine>{password.error}</ErrorLine>
        <button disabled={password.busy}>Change password</button>
      </form>
    </div>
  );
}
