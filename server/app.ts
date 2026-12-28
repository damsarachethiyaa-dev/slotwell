import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { extname, join, normalize, sep } from "node:path";
import { checkPassword, closeSession, hashPassword, isSession, Limit, openSession } from "./auth.ts";
import { book, byId, byToken, cancelOnline, change, moveOnline, service, toAppointment, view } from "./book.ts";
import type { Db } from "./db.ts";
import { Input } from "./input.ts";
import { invite, publicUrl } from "./mail.ts";
import * as owner from "./owner.ts";
import { Problem } from "./problem.ts";
import { freeTimes, readSettings, today } from "./slots.ts";
import type { Row } from "./book.ts";
import type { Shop } from "./types.ts";

const DIST = join(import.meta.dirname, "..", "web", "dist");
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml", ".woff2": "font/woff2", ".png": "image/png", ".json": "application/json",
};
const COOKIE = "slotwell";

interface Call {
  req: IncomingMessage;
  res: ServerResponse;
  url: URL;
  match: string[];
  who: string;
  body: () => Promise<Input>;
}
type Answer = unknown | Promise<unknown>;
interface Route {
  method: string;
  path: RegExp;
  open: boolean;
  run: (call: Call) => Answer;
}

export interface App {
  server: Server;
  setupCode: string | undefined;
}

export function createApp(db: Db, options: { setupCode?: string; trustProxy?: boolean } = {}): App {
  const setUp = () => !!db.one("select 1 from settings");
  const code = setUp() ? undefined : (options.setupCode ?? randomBytes(9).toString("base64url"));
  const secure = publicUrl().startsWith("https:");
  const logins = new Limit(8, 15 * 60_000);
  const bookings = new Limit(Number(process.env.BOOKINGS_PER_HOUR ?? 12), 3_600_000);
  const listeners = new Set<ServerResponse>();
  const routes: Route[] = [];

  const add = (open: boolean, method: string, path: string, run: Route["run"]) =>
    routes.push({ method, open, run, path: new RegExp(`^/api${path.replace(":id", "(\\d+)").replace(":token", "([\\w-]{20,40})")}$`) });
  const anyone = (method: string, path: string, run: Route["run"]) => add(true, method, path, run);
  const onlyOwner = (method: string, path: string, run: Route["run"]) => add(false, method, `/owner${path}`, run);

  /** Tells every open calendar that something changed. They then ask for what they show. */
  const tell = (row?: Row, news = "") => {
    const data = JSON.stringify(row && news ? { news, id: row.id, name: row.name, service: row.serviceName, start: row.start } : {});
    for (const listener of listeners) listener.write(`data: ${data}\n\n`);
  };
  const told = <T>(result: T): T => {
    tell();
    return result;
  };

  const signIn = (res: ServerResponse) => {
    const { key, seconds } = openSession(db);
    res.setHeader("set-cookie", `${COOKIE}=${key}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}${secure ? "; Secure" : ""}`);
  };
  const keyOf = (req: IncomingMessage) => req.headers.cookie?.match(new RegExp(`(?:^|; )${COOKIE}=([\\w-]+)`))?.[1];

  // For customers

  anyone("GET", "/shop", (): Shop => {
    if (!setUp()) return { ready: false, name: "", about: "", address: "", phone: "", tz: "UTC", currency: "USD", aheadDays: 0, changeHours: 0, today: "", services: [], staff: [] };
    const { step: _, noticeHours: __, ...settings } = readSettings(db);
    const staff = owner.people(db).filter((person) => person.services.length);
    return { ready: true, ...settings, today: today(settings.tz).toString(), staff, services: owner.services(db).filter((s) => staff.some((person) => person.services.includes(s.id))) };
  });

  anyone("GET", "/times", ({ url }) => {
    const date = (key: string) => {
      try {
        return Temporal.PlainDate.from(url.searchParams.get(key) ?? "");
      } catch {
        throw new Problem(400, "This date is not valid.");
      }
    };
    const from = date("from");
    const to = date("to");
    if (from.until(to).days > 45) throw new Problem(400, "Ask for at most 45 days.");
    const token = url.searchParams.get("moving");
    const moving = token ? byToken(db, token) : undefined;
    const wanted = service(db, Number(url.searchParams.get("service")));
    if (moving?.service === wanted.id) {
      wanted.minutes = (moving.end - moving.start) / 60_000;
      wanted.gap = (moving.busyEnd - moving.end) / 60_000;
    }
    return Object.fromEntries(freeTimes(db, { service: wanted, staff: Number(url.searchParams.get("staff")) || null, from, to, without: moving?.id }));
  });

  anyone("POST", "/book", async ({ body, who }) => {
    const input = await body();
    bookings.check(who, "There were many bookings from your connection. Please try again in an hour.");
    const row = book(db, {
      service: input.id("service", "The service"), staff: input.idOrNull("staff", "The person"), start: input.moment("start", "The time"), online: true,
      who: { name: input.text("name", "Your name", 80), email: input.email("email", true), phone: input.phone("phone"), note: input.text("note", "Your message", 500, false) },
    });
    bookings.count(who);
    tell(row, "booked");
    return view(db, row);
  });

  anyone("GET", "/booking/:token", ({ match }) => view(db, byToken(db, match[0]!)));
  anyone("POST", "/booking/:token/move", async ({ match, body }) => {
    const input = await body();
    const row = moveOnline(db, match[0]!, input.moment("start", "The time"), input.idOrNull("staff", "The person"));
    tell(row, "moved");
    return view(db, row);
  });
  anyone("POST", "/booking/:token/cancel", ({ match }) => {
    const row = cancelOnline(db, match[0]!);
    tell(row, "cancelled");
    return view(db, row);
  });
  anyone("GET", "/booking/:token/appointment.ics", ({ match, res }) => {
    const file = invite(db, byToken(db, match[0]!));
    res.writeHead(200, { "content-type": "text/calendar; charset=utf-8", "content-disposition": 'attachment; filename="appointment.ics"' }).end(file);
    return res;
  });

  // Getting in

  anyone("POST", "/setup", async ({ body, res }) => {
    const input = await body();
    const given = Buffer.from(input.text("code", "The setup code", 100));
    if (setUp() || !code) throw new Problem(409, "Slotwell is already set up. Sign in instead.");
    if (given.length !== code.length || !timingSafeEqual(given, Buffer.from(code))) throw new Problem(403, "This setup link is not valid. Use the one the server printed when it started.");
    const tz = input.text("tz", "The time zone", 60);
    if (!owner.isZone(tz)) throw new Problem(400, "This time zone is not known.");
    const name = input.text("name", "The business name", 80);
    const currency = input.text("currency", "The currency", 3).toUpperCase();
    if (!Intl.supportedValuesOf("currency").includes(currency)) throw new Problem(400, "Use a currency code such as USD, EUR or LKR.");
    const password = await hashPassword(input.text("password", "The password", 200));
    if (setUp()) throw new Problem(409, "Slotwell is already set up. Sign in instead.");
    db.run("insert into settings (id, name, tz, currency, password) values (1, ?, ?, ?, ?)", name, tz, currency, password);
    signIn(res);
    return {};
  });
  anyone("POST", "/login", async ({ body, res, who }) => {
    const input = await body();
    logins.check(who, "Too many tries. Wait 15 minutes, then try again.");
    logins.count(who);
    const stored = db.one<{ password: string }>("select password from settings")?.password;
    if (!stored || !(await checkPassword(input.text("password", "The password", 200), stored))) throw new Problem(401, "This password is not right.");
    logins.forget(who);
    signIn(res);
    return {};
  });
  anyone("POST", "/logout", ({ req, res }) => {
    closeSession(db, keyOf(req));
    res.setHeader("set-cookie", `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
    return {};
  });

  // For the owner

  onlyOwner("GET", "", () => owner.ownerView(db));
  onlyOwner("GET", "/appointments", ({ url }) =>
    db.all<Row>("select * from appointments where start < ? and busyEnd > ? order by start", Number(url.searchParams.get("to")) || 0, Number(url.searchParams.get("from")) || 0).map(toAppointment));
  onlyOwner("POST", "/appointments", async ({ body }) => {
    const input = await body();
    return told(toAppointment(book(db, {
      service: input.id("service", "The service"), staff: input.id("staff", "The person"), start: input.moment("start", "The time"), online: false,
      who: { name: input.text("name", "The name", 80), email: input.email("email", false), phone: input.phone("phone"), note: input.text("note", "The note", 500, false) },
    })));
  });
  onlyOwner("PATCH", "/appointments/:id", async ({ match, body }) => {
    const input = await body();
    return told(toAppointment(change(db, Number(match[0]), {
      ...(input.has("status") && { status: input.oneOf("status", "The state", ["booked", "done", "missed", "cancelled"] as const) }),
      ...(input.has("start") && { start: input.moment("start", "The time") }),
      ...(input.has("staff") && { staff: input.id("staff", "The person") }),
      ...(input.has("note") && { note: input.text("note", "The note", 500, false) }),
    })));
  });
  onlyOwner("GET", "/appointments/:id/link", ({ match }) => ({ link: `${publicUrl()}/b/${byId(db, Number(match[0])).token}` }));

  onlyOwner("PUT", "/settings", async ({ body }) => (owner.saveSettings(db, await body()), told({})));
  onlyOwner("PUT", "/password", async ({ body, res }) => {
    const input = await body();
    if (!(await checkPassword(input.text("old", "The current password"), db.one<{ password: string }>("select password from settings")!.password))) throw new Problem(400, "The current password is not right.");
    const fresh = await hashPassword(input.text("password", "The new password"));
    // A new password also signs out every other device.
    db.together(() => {
      db.run("update settings set password = ?", fresh);
      db.run("delete from sessions");
    });
    signIn(res);
    return {};
  });

  onlyOwner("POST", "/services", async ({ body }) => told({ id: owner.saveService(db, null, await body()) }));
  onlyOwner("PUT", "/services/:id", async ({ match, body }) => told({ id: owner.saveService(db, Number(match[0]), await body()) }));
  onlyOwner("DELETE", "/services/:id", ({ match }) => (owner.removeService(db, Number(match[0])), told({})));
  onlyOwner("POST", "/staff", async ({ body }) => told({ id: owner.saveStaff(db, null, await body()) }));
  onlyOwner("PUT", "/staff/:id", async ({ match, body }) => told({ id: owner.saveStaff(db, Number(match[0]), await body()) }));
  onlyOwner("DELETE", "/staff/:id", ({ match }) => (owner.removeStaff(db, Number(match[0])), told({})));
  onlyOwner("POST", "/away", async ({ body }) => told(owner.addAway(db, await body())));
  onlyOwner("DELETE", "/away/:id", ({ match }) => (db.run("delete from away where id = ?", Number(match[0])), told({})));

  onlyOwner("GET", "/customers", ({ url }) => owner.customers(db, (url.searchParams.get("search") ?? "").slice(0, 100)));
  onlyOwner("GET", "/customers/:id", ({ match }) => {
    const [customer] = owner.customers(db, "", Number(match[0]));
    if (!customer) throw new Problem(404, "This customer does not exist any more.");
    return { customer, appointments: db.all<Row>("select * from appointments where customer = ? order by start desc limit 200", customer.id).map(toAppointment) };
  });
  onlyOwner("PUT", "/customers/:id", async ({ match, body }) => {
    const input = await body();
    const email = input.email("email", false);
    if (email && db.one("select 1 from customers where email = ? and id <> ?", email, Number(match[0]))) throw new Problem(409, "Another customer already has this email address.");
    db.run("update customers set name = ?, email = ?, phone = ?, note = ? where id = ?", input.text("name", "The name", 80), email, input.phone("phone"), input.text("note", "The note", 1000, false), Number(match[0]));
    return {};
  });
  onlyOwner("DELETE", "/customers/:id", ({ match }) => (owner.forgetCustomer(db, Number(match[0])), told({})));

  onlyOwner("GET", "/events", ({ req, res }) => {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", "x-accel-buffering": "no" });
    res.write(": hello\n\n");
    listeners.add(res);
    const pulse = setInterval(() => res.write(": still here\n\n"), 25_000);
    req.on("close", () => {
      clearInterval(pulse);
      listeners.delete(res);
    });
    return res;
  });

  async function readBody(req: IncomingMessage): Promise<Input> {
    // A page of another site can send a form here, but not this content type without asking first.
    if (!req.headers["content-type"]?.startsWith("application/json")) throw new Problem(415, "The request must be JSON.");
    let size = 0;
    const parts: Buffer[] = [];
    for await (const part of req) {
      size += part.length;
      if (size > 100_000) throw new Problem(413, "The request is too large.");
      parts.push(part);
    }
    try {
      return new Input(JSON.parse(Buffer.concat(parts).toString("utf8")));
    } catch {
      throw new Problem(400, "The request could not be read.");
    }
  }

  async function page(url: URL, res: ServerResponse) {
    let path = normalize(join(DIST, decodeURIComponent(url.pathname)));
    if (!path.startsWith(DIST + sep) || !extname(path)) path = join(DIST, "index.html");
    try {
      const file = await readFile(path);
      const lasting = path.includes(`${sep}assets${sep}`);
      res.writeHead(200, { "content-type": TYPES[extname(path)] ?? "application/octet-stream", "cache-control": lasting ? "public, max-age=31536000, immutable" : "no-cache" }).end(file);
    } catch {
      res.writeHead(404, { "content-type": "text/plain" }).end(path.endsWith("index.html") ? "The pages are not built yet. Run: npm run build" : "Not found");
    }
  }

  const server = createServer(async (req, res) => {
    res.setHeader("x-content-type-options", "nosniff");
    res.setHeader("referrer-policy", "same-origin");
    res.setHeader("content-security-policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'self'");
    try {
      const url = new URL(req.url ?? "/", "http://here");
      if (!url.pathname.startsWith("/api/")) return void (await page(url, res));
      res.setHeader("cache-control", "no-store");
      const forwarded = options.trustProxy ? String(req.headers["x-forwarded-for"] ?? "").split(",").at(-1)?.trim() : "";
      const fits = routes.filter((route) => route.path.test(url.pathname));
      const route = fits.find((route) => route.method === req.method);
      if (!route) throw new Problem(fits.length ? 405 : 404, "This does not exist.");
      if (req.method !== "GET" && req.headers.origin && new URL(req.headers.origin).host !== req.headers.host) throw new Problem(403, "This request came from another site.");
      if (!route.open && !isSession(db, keyOf(req))) throw new Problem(401, "Please sign in.");
      if (!setUp() && !["/api/shop", "/api/setup"].includes(url.pathname)) throw new Problem(409, "Slotwell is not set up yet.");
      const result = await route.run({ req, res, url, match: url.pathname.match(route.path)!.slice(1), who: forwarded || req.socket.remoteAddress || "", body: () => readBody(req) });
      if (result !== res) res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(result));
    } catch (error) {
      if (res.headersSent) return void res.end();
      const known = error instanceof Problem;
      if (!known) console.error(error);
      res.writeHead(known ? error.status : 500, { "content-type": "application/json" }).end(JSON.stringify({ error: known ? error.message : "Something went wrong here. Please try again." }));
    }
  });
  return { server, setupCode: code };
}
