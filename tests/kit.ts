import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer as createNet, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const folder = () => {
  const path = mkdtempSync(join(tmpdir(), "slotwell-"));
  return { path, remove: () => rmSync(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) };
};

export const freePort = () =>
  new Promise<number>((resolve) => {
    const probe = createNet().listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => resolve(port));
    });
  });

/** A real Slotwell, started the way people start it. */
export async function start(database: string, env: Record<string, string> = {}) {
  const port = await freePort();
  const child: ChildProcess = spawn(process.execPath, [join(import.meta.dirname, "..", "server", "main.ts")], {
    env: { ...process.env, PORT: String(port), DATABASE: database, SETUP_CODE: "let-me-in", BOOKINGS_PER_HOUR: "100000", PUBLIC_URL: `http://127.0.0.1:${port}`, ...env },
    stdio: ["ignore", "pipe", "inherit"],
  });
  await new Promise<void>((resolve, reject) => {
    child.stdout!.on("data", (text) => String(text).includes("is running") && resolve());
    child.on("exit", (code) => reject(new Error(`Slotwell stopped with ${code}`)));
  });
  return {
    base: `http://127.0.0.1:${port}`,
    stop: () => new Promise<void>((resolve) => {
      child.removeAllListeners("exit").on("exit", () => resolve());
      child.kill();
    }),
  };
}

/** A browser without a screen: keeps its cookie and speaks JSON. */
export class Visitor {
  readonly base: string;
  cookie = "";

  constructor(base: string) {
    this.base = base;
  }

  async raw(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; body: any }> {
    const res = await fetch(`${this.base}/api${path}`, {
      method, headers: { cookie: this.cookie, ...(body !== undefined && { "content-type": "application/json" }), ...headers }, ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    const cookie = res.headers.get("set-cookie");
    if (cookie) this.cookie = cookie.split(";")[0]!;
    const text = await res.text();
    return { status: res.status, body: res.headers.get("content-type")?.includes("json") ? JSON.parse(text) : text };
  }

  async ask<T = any>(method: string, path: string, body?: unknown): Promise<T> {
    const { status, body: answer } = await this.raw(method, path, body);
    if (status !== 200) throw new Error(`${method} ${path}: ${status} ${answer.error}`);
    return answer;
  }
}

/** Takes letters like a real mail server, and keeps them. */
export async function mailServer() {
  const letters: string[] = [];
  let refuse = false;
  const server = createNet((socket) => {
    let data = "";
    let reading = false;
    socket.on("error", () => {});
    socket.write("220 test\r\n");
    socket.on("data", (part) => {
      data += part;
      while (true) {
        const end = data.indexOf(reading ? "\r\n.\r\n" : "\r\n");
        if (end < 0) return;
        const piece = data.slice(0, end);
        data = data.slice(end + (reading ? 5 : 2));
        if (reading) {
          letters.push(piece);
          reading = false;
          socket.write("250 ok\r\n");
        } else if (/^DATA/i.test(piece)) {
          reading = true;
          socket.write("354 go\r\n");
        } else if (/^MAIL/i.test(piece) && refuse) socket.write("451 later\r\n");
        else if (/^QUIT/i.test(piece)) socket.end("221 bye\r\n");
        else socket.write("250 ok\r\n");
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { url: `smtp://127.0.0.1:${(server.address() as AddressInfo).port}`, letters, refuse: (yes: boolean) => (refuse = yes), stop: () => server.close() };
}

export const week = (from: number, to: number, days = [1, 2, 3, 4, 5, 6, 7]) => days.map((day) => ({ day, from: from * 60, to: to * 60 }));

/** A salon with two people, ready to be booked. */
export async function salon(base: string, tz = "Asia/Colombo") {
  const owner = new Visitor(base);
  await owner.ask("POST", "/setup", { code: "let-me-in", name: "Test Salon", tz, currency: "LKR", password: "a good password" });
  const cut = (await owner.ask("POST", "/owner/services", { name: "Haircut", about: "", minutes: 45, gap: 15, price: 250000 })).id as number;
  const beard = (await owner.ask("POST", "/owner/services", { name: "Beard trim", about: "", minutes: 20, gap: 0, price: 100000 })).id as number;
  const nimal = (await owner.ask("POST", "/owner/staff", { name: "Nimal", color: "#ffd21f", hours: week(9, 17), services: [cut, beard] })).id as number;
  const sara = (await owner.ask("POST", "/owner/staff", { name: "Sara", color: "#8fd3ff", hours: week(9, 17), services: [cut] })).id as number;
  return { owner, cut, beard, nimal, sara };
}

export const someone = (n: number | string = 1) => ({ name: `Customer ${n}`, email: `customer${n}@example.com`, phone: "+94 77 000 0000", note: "" });
