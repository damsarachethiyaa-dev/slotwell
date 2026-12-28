import { Problem } from "./problem.ts";

/** Reads one field after the other out of what a browser sent, and refuses what does not fit. */
export class Input {
  readonly raw: Record<string, unknown>;

  constructor(raw: unknown) {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Problem(400, "The request could not be read.");
    this.raw = raw as Record<string, unknown>;
  }

  has = (key: string) => this.raw[key] !== undefined;

  text(key: string, what: string, max = 200, needed = true): string {
    const value = this.raw[key] ?? "";
    if (typeof value !== "string") throw new Problem(400, `${what} must be text.`);
    const clean = value.trim();
    if (needed && !clean) throw new Problem(400, `${what} is missing.`);
    if (clean.length > max) throw new Problem(400, `${what} is too long (at most ${max} characters).`);
    return clean;
  }

  whole(key: string, what: string, min: number, max: number): number {
    const value = this.raw[key];
    if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) throw new Problem(400, `${what} must be a whole number from ${min} to ${max}.`);
    return value;
  }

  id(key: string, what: string): number {
    return this.whole(key, what, 1, Number.MAX_SAFE_INTEGER);
  }

  idOrNull(key: string, what: string): number | null {
    return this.raw[key] === null || this.raw[key] === undefined ? null : this.id(key, what);
  }

  moment(key: string, what: string): number {
    return this.whole(key, what, 0, 8_640_000_000_000);
  }

  oneOf<T extends string>(key: string, what: string, values: readonly T[]): T {
    if (!values.includes(this.raw[key] as T)) throw new Problem(400, `${what} is not valid.`);
    return this.raw[key] as T;
  }

  list(key: string, what: string, max = 200): unknown[] {
    const value = this.raw[key];
    if (!Array.isArray(value) || value.length > max) throw new Problem(400, `${what} is not valid.`);
    return value;
  }

  email(key: string, needed: boolean): string {
    const value = this.text(key, "The email address", 200, needed).toLowerCase();
    if (value && !/^[^\s@<>,;:"()]+@[^\s@<>,;:"()]+\.[^\s@<>,;:"()]+$/.test(value)) throw new Problem(400, "This email address does not look right.");
    return value;
  }

  phone(key: string): string {
    const value = this.text(key, "The phone number", 40, false);
    if (value && !/^[+\d][\d\s()./-]{4,}$/.test(value)) throw new Problem(400, "This phone number does not look right.");
    return value;
  }
}
