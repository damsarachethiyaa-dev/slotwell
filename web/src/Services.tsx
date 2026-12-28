import { Plus } from "lucide-react";
import { useState } from "react";
import type { Service } from "../../server/types.ts";
import { api } from "./api.ts";
import type { PageProps } from "./Owner.tsx";
import { Area, ErrorLine, Field, Sheet, useAction, useToast } from "./parts.tsx";
import { length, money } from "./time.ts";

export function Services({ view, reload }: PageProps) {
  const [open, setOpen] = useState<Service | "new" | null>(null);
  const { currency } = view.settings;
  return (
    <div className="page">
      <header><h1>Services</h1><button className="main" onClick={() => setOpen("new")}><Plus size={20} />Add service</button></header>
      {!view.services.length && <p className="empty">Add what customers can book, with its length and price. Then add the people who do it under Team.</p>}
      <ul className="rows">
        {view.services.map((service) => (
          <li key={service.id}>
            <button onClick={() => setOpen(service)}>
              <span><strong>{service.name}</strong><small>{service.about}</small></span>
              <span>{length(service.minutes)}{service.gap > 0 && <small>and {length(service.gap)} after</small>}</span>
              <span className="end">{money(currency, service.price)}</span>
            </button>
          </li>
        ))}
      </ul>
      {open && <Edit service={open === "new" ? null : open} currency={currency} onClose={() => setOpen(null)} reload={reload} />}
    </div>
  );
}

function Edit({ service, currency, onClose, reload }: { service: Service | null; currency: string; onClose: () => void; reload: () => Promise<void> }) {
  const toast = useToast();
  const save = useAction(async (data: FormData) => {
    const body = {
      name: data.get("name"), about: data.get("about"), minutes: Number(data.get("minutes")), gap: Number(data.get("gap") || 0),
      price: Math.round(Number(data.get("price") || 0) * 100),
    };
    await api(service ? "PUT" : "POST", `/owner/services${service ? `/${service.id}` : ""}`, body);
    await reload();
    toast(service ? "Service saved." : "Service added.");
    onClose();
  });
  const remove = useAction(async () => {
    await api("DELETE", `/owner/services/${service!.id}`);
    await reload();
    toast("Service removed. Existing appointments stay.");
    onClose();
  });
  return (
    <Sheet title={service ? "Edit service" : "Add service"} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); void save.run(new FormData(e.currentTarget)); }}>
        <Field label="Name" name="name" required maxLength={80} defaultValue={service?.name} autoFocus />
        <Area label="Description (optional)" name="about" maxLength={300} defaultValue={service?.about} rows={2} />
        <div className="pair">
          <Field label="Length in minutes" name="minutes" type="number" min={5} max={720} step={5} required defaultValue={service?.minutes ?? 30} />
          <Field label="Quiet minutes after" name="gap" type="number" min={0} max={240} step={5} defaultValue={service?.gap ?? 0} />
        </div>
        <Field label={`Price in ${currency}`} name="price" type="number" min={0} max={1000000} step="0.01" defaultValue={service ? service.price / 100 : ""} hint="Leave empty when it is free." />
        <ErrorLine>{save.error || remove.error}</ErrorLine>
        <div className="row">
          <button className="main" disabled={save.busy}>{service ? "Save service" : "Add service"}</button>
          {service && <button type="button" className="danger" disabled={remove.busy} onClick={() => remove.run()}>Remove</button>}
        </div>
      </form>
    </Sheet>
  );
}
