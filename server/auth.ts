import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type { Db } from "./db.ts";
import { Problem } from "./problem.ts";

const stretch = promisify(scrypt) as (password: string, salt: Buffer, length: number) => Promise<Buffer>;
const DAYS = 24 * 3_600_000;

export async function hashPassword(password: string): Promise<string> {
  if (password.length < 8) throw new Problem(400, "Use a password with at least 8 characters.");
  if (password.length > 200) throw new Problem(400, "This password is too long.");
  const salt = randomBytes(16);
  return `${salt.toString("base64")}:${(await stretch(password, salt, 32)).toString("base64")}`;
}

export async function checkPassword(password: string, stored: string): Promise<boolean> {
  const [salt, hash] = stored.split(":").map((part) => Buffer.from(part, "base64")) as [Buffer, Buffer];
  return timingSafeEqual(await stretch(password.slice(0, 200), salt, 32), hash);
}

const digest = (key: string) => createHash("sha256").update(key).digest("hex");

/** The key goes to the browser. Only its fingerprint stays here, so a stolen database opens no session. */
export function openSession(db: Db): { key: string; seconds: number } {
  const key = randomBytes(32).toString("base64url");
  db.run("delete from sessions where ends < ?", Date.now());
  db.run("insert into sessions (hash, ends) values (?, ?)", digest(key), Date.now() + 30 * DAYS);
  return { key, seconds: (30 * DAYS) / 1000 };
}

export const isSession = (db: Db, key: string | undefined) => !!key && !!db.one("select 1 from sessions where hash = ? and ends > ?", digest(key), Date.now());
export const closeSession = (db: Db, key: string | undefined) => key && db.run("delete from sessions where hash = ?", digest(key));

/** Counts what one visitor does, so nobody can guess passwords or fill the calendar with a script. */
export class Limit {
  readonly most: number;
  readonly span: number;
  #seen = new Map<string, number[]>();

  constructor(most: number, span: number) {
    this.most = most;
    this.span = span;
  }

  #recent(who: string) {
    return (this.#seen.get(who) ?? []).filter((at) => at > Date.now() - this.span);
  }

  check(who: string, message: string) {
    if (this.#recent(who).length >= this.most) throw new Problem(429, message);
  }

  count(who: string) {
    if (this.#seen.size > 10_000) for (const key of this.#seen.keys()) if (!this.#recent(key).length) this.#seen.delete(key);
    this.#seen.set(who, [...this.#recent(who), Date.now()]);
  }

  forget(who: string) {
    this.#seen.delete(who);
  }
}
