import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { chromium, type Browser, type Page } from "playwright-core";
import { createApp } from "../server/app.ts";
import { Db } from "../server/db.ts";
import { fillSample } from "./sample.ts";

const pictures = join(import.meta.dirname, "..", "private", "shots");

/** Clicks through the real pages in Chrome, as customers and the owner do. */
describe("in the browser", { timeout: 100_000 }, () => {
  let browser: Browser;
  const problems: string[] = [];
  const servers: ReturnType<typeof createApp>["server"][] = [];

  async function serve(db: Db, code?: string) {
    const { server } = createApp(db, { setupCode: code });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }
  async function open(url: string, width = 1440, height = 900): Promise<Page> {
    const context = await browser.newContext({ viewport: { width, height }, timezoneId: "America/New_York", permissions: ["clipboard-read", "clipboard-write"] });
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    page.on("pageerror", (error) => problems.push(String(error)));
    page.on("console", (message) => message.type() === "error" && !/status of 4\d\d/.test(message.text()) && problems.push(message.text()));
    await page.goto(url);
    return page;
  }
  const shot = async (page: Page, name: string, fullPage = false) => {
    await page.waitForTimeout(350);
    await page.screenshot({ path: join(pictures, `${name}.png`), fullPage });
  };
  const fits = async (page: Page) => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${page.url()} is wider than the screen`);
  const freeDay = (page: Page) => page.locator(".month button:not(:disabled)");
  /** Whatever today is, the next month has enough free days. */
  const nextMonth = async (page: Page) => {
    const now = await page.locator(".board h2").textContent();
    await page.getByRole("button", { name: "Next month" }).click();
    await page.waitForFunction((old) => document.querySelector(".board h2")!.textContent !== old && document.querySelector(".hour"), now);
  };

  before(async () => {
    mkdirSync(pictures, { recursive: true });
    browser = await chromium.launch({ channel: "chrome" });
  });
  after(async () => {
    await browser.close();
    for (const server of servers) server.closeAllConnections(), server.close();
    assert.deepEqual(problems, []);
  });

  it("an owner sets everything up from nothing, and a customer can book", async () => {
    const base = await serve(new Db(":memory:"), "abc");
    const owner = await open(`${base}/owner?code=abc`);
    await owner.getByLabel("Business name").fill("Corner Studio");
    await owner.getByLabel("Time zone").fill("Asia/Colombo");
    await owner.getByLabel("Currency").fill("LKR");
    await owner.getByLabel("Password for you").fill("a good password");
    await shot(owner, "setup");
    await owner.getByRole("button", { name: "Create booking page" }).click();
    await owner.getByRole("button", { name: "Add service" }).first().click();
    await owner.getByLabel("Name").fill("Photo session");
    await owner.getByLabel("Length in minutes").fill("60");
    await owner.getByLabel("Price in LKR").fill("4500.50");
    await owner.getByRole("dialog").getByRole("button", { name: "Add service" }).click();
    await owner.getByText("LKR 4,500.50").waitFor();
    await owner.getByRole("link", { name: "Calendar" }).click();
    await shot(owner, "steps");
    await owner.getByRole("button", { name: "Add people" }).click();
    await owner.getByRole("button", { name: "Add person" }).click();
    await owner.getByLabel("Name").fill("Alex");
    await owner.getByLabel("Saturday", { exact: true }).check();
    await owner.getByRole("button", { name: "Add hours after a break" }).first().click();
    await shot(owner, "person");
    await owner.getByRole("dialog").getByRole("button", { name: "Add person" }).click();
    await owner.getByText("Mon 09:00 to 17:00 and 18:00 to 21:00, Tue to Sat 09:00 to 17:00").waitFor();

    const guest = await open(base, 390, 844);
    await freeDay(guest).first().click();
    await guest.locator(".hour button").first().click();
    await guest.getByLabel("Name").fill("Robin");
    await guest.getByLabel("Email").fill("robin@example.com");
    await guest.getByRole("button", { name: "Book this time" }).click();
    await guest.getByRole("heading", { name: "See you then, Robin" }).waitFor();
    await owner.getByText(/Robin booked Photo session/).waitFor();
    await owner.getByRole("link", { name: "Customers" }).click();
    await owner.getByText("robin@example.com").waitFor();
  });

  describe("with a full shop", { concurrency: 3 }, () => {
    let base: string;
    before(async () => {
      const db = new Db(":memory:");
      await fillSample(db);
      base = await serve(db);
    });
    const signIn = async (width?: number, height?: number) => {
      const page = await open(`${base}/owner`, width, height);
      await page.getByLabel("Password").fill("sample-password");
      await page.getByRole("button", { name: "Sign in" }).click();
      await page.getByRole("button", { name: "New appointment" }).waitFor();
      return page;
    };

    it("a customer books, moves and cancels on a phone", async () => {
      const page = await open(base, 390, 844);
      await page.getByRole("radio", { name: /^Beard trim/ }).check();
      await page.getByRole("radio", { name: "Kasun" }).check();
      await nextMonth(page);
      await freeDay(page).nth(3).click();
      await fits(page);
      await shot(page, "phone-book", true);
      const time = page.locator(".hour button").first();
      const label = await time.getAttribute("aria-label");
      await time.click();
      await page.getByLabel("Name").fill("Noor Ali");
      await page.getByLabel("Email").fill("noor@example.com");
      await shot(page, "phone-details");
      await page.getByRole("button", { name: "Book this time" }).click();
      await page.getByRole("heading", { name: "See you then, Noor" }).waitFor();
      assert.equal(await page.locator(".ticket-time").textContent(), label, "the ticket shows the same time as the timetable, also from New York");
      await fits(page);
      await shot(page, "phone-ticket");
      await page.getByRole("button", { name: "Move" }).click();
      await nextMonth(page);
      await freeDay(page).nth(5).click();
      await page.locator(".hour button").last().click();
      await page.getByRole("button", { name: /^Move to/ }).click();
      await page.getByText("Your appointment has a new time.").waitFor();
      await page.reload();
      assert.notEqual(await page.locator(".ticket-day").textContent(), "");
      await page.getByRole("button", { name: "Cancel appointment" }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: "Cancel appointment" }).click();
      await page.getByRole("heading", { name: "This appointment is cancelled" }).waitFor();
    });

    it("tells the second customer when a time has just been taken, and keeps what they typed", async () => {
      const [a, b] = await Promise.all([open(base), open(base)]);
      for (const page of [a, b]) {
        await page.getByRole("radio", { name: "Sara" }).check();
        await nextMonth(page);
        await freeDay(page).nth(4).click();
        await page.locator(".hour button").first().click();
        await page.getByLabel("Name").fill("Quick Person");
        await page.getByLabel("Email").fill("quick@example.com");
      }
      await shot(a, "book", true);
      const taken = await b.locator('.hour button[aria-pressed="true"]').getAttribute("aria-label");
      await a.getByRole("button", { name: "Book this time" }).click();
      await a.getByRole("heading", { name: "See you then, Quick" }).waitFor();
      await b.getByRole("button", { name: "Book this time" }).click();
      await b.getByText("Somebody has just taken this time.").waitFor();
      await b.waitForFunction((label) => !document.querySelector(`.hour button[aria-label="${label}"]`), taken);
    });

    it("the customer's open page follows when the shop moves the appointment", async () => {
      const [guest, owner] = await Promise.all([open(base), signIn()]);
      await guest.getByRole("radio", { name: "Nimal" }).check();
      await nextMonth(guest);
      await freeDay(guest).nth(8).click();
      await guest.locator(".hour button").first().click();
      await guest.getByLabel("Name").fill("Follow Me");
      await guest.getByLabel("Email").fill("follow@example.com");
      await guest.getByRole("button", { name: "Book this time" }).click();
      await guest.getByRole("heading", { name: "See you then, Follow" }).waitFor();
      const [found] = await owner.evaluate(() => fetch("/api/owner/customers?search=follow@").then((res) => res.json()));
      const { appointments } = await owner.evaluate((id) => fetch(`/api/owner/customers/${id}`).then((res) => res.json()), found.id);
      // 21:00 on the clock of the shop is always free.
      const start = appointments[0].start - (appointments[0].start + 5.5 * 3_600_000) % 86_400_000 + 21 * 3_600_000;
      await owner.evaluate(([id, at]) => fetch(`/api/owner/appointments/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ start: at }) }), [appointments[0].id, start]);
      await guest.getByText("The shop has changed this appointment.").waitFor({ timeout: 9000 });
      assert.equal(await guest.locator(".ticket-time").textContent(), "21:00");
    });

    it("ten quick presses on one spot go ten days on, and ten days back", async () => {
      const page = await signIn();
      const title = page.locator(".calendar h1");
      const first = await title.textContent();
      const seen = new Set([first]);
      for (const name of ["Next day", "Day before"]) {
        const box = (await page.getByRole("button", { name }).boundingBox())!;
        for (let i = 0; i < 10; i++) {
          await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
          seen.add(await title.textContent());
        }
        if (name === "Next day") assert.equal(seen.size, 11);
      }
      assert.equal(await title.textContent(), first);
    });

    it("the owner adds, drags, finishes and cancels appointments", async () => {
      const page = await signIn();
      await page.getByRole("button", { name: "Next day" }).click();
      await page.getByRole("button", { name: "Next day" }).click();
      await shot(page, "day");
      // Late evening is always empty in the sample.
      await page.getByRole("button", { name: "New appointment" }).click();
      const sheet = page.getByRole("dialog");
      await sheet.getByLabel("Customer").fill("Maya");
      await sheet.getByRole("button", { name: /Maya Perera/ }).click();
      assert.equal(await sheet.getByLabel("Email (optional)").inputValue(), "maya.perera@example.com");
      await sheet.getByLabel("Customer").fill("Drag Me");
      await sheet.getByLabel("Email (optional)").fill("drag@example.com");
      await sheet.getByLabel("Time").fill("19:00");
      await shot(page, "new");
      await sheet.getByRole("button", { name: "Add appointment" }).click();
      const card = page.getByRole("button", { name: /Drag Me/ });
      await card.scrollIntoViewIfNeeded();
      const from = (await card.boundingBox())!;
      const lane = (await page.locator(".lane").nth(1).boundingBox())!;
      await page.mouse.move(from.x + 30, from.y + 10);
      await page.mouse.down();
      await page.mouse.move(lane.x + 40, from.y + 10 + 16, { steps: 6 });
      await page.mouse.move(lane.x + 40, from.y + 10 + 32, { steps: 6 });
      await page.mouse.up();
      await page.getByText(/Drag Me: .* at 19:30/).waitFor();
      await page.waitForFunction(() => [...document.querySelectorAll(".lane")][1]!.textContent!.includes("19:30 Drag Me"));
      await page.getByRole("button", { name: /Drag Me/ }).click();
      await shot(page, "details");
      await sheet.getByRole("button", { name: "Copy customer link" }).click();
      await page.getByText("Link copied.").waitFor();
      assert.match(await page.evaluate(() => navigator.clipboard.readText()), /\/b\/[\w-]{20,}$/);
      await sheet.getByRole("button", { name: "Cancel appointment" }).click();
      await sheet.getByRole("button", { name: "Cancel for good" }).click();
      await page.getByRole("button", { name: /Drag Me/ }).waitFor({ state: "detached" });
      await page.getByRole("button", { name: "Week", exact: true }).click();
      await shot(page, "week");
    });

    it("every page of the owner fits on a computer and on a phone", async () => {
      for (const [name, width, height] of [["wide", 1440, 900], ["narrow", 390, 844]] as const) {
        const page = await signIn(width, height);
        await fits(page);
        await shot(page, `owner-calendar-${name}`);
        for (const tab of ["Customers", "Services", "Team", "Settings"]) {
          await page.getByRole("link", { name: tab, exact: true }).click();
          await page.getByRole("heading", { level: 1, name: tab }).waitFor();
          await fits(page);
          await shot(page, `owner-${tab.toLowerCase()}-${name}`);
        }
      }
    });

    it("the owner adds time off and opens a customer", async () => {
      const page = await signIn();
      await page.getByRole("link", { name: "Team" }).click();
      await page.getByRole("button", { name: "Add time off" }).click();
      await page.getByLabel("Who", { exact: true }).selectOption({ label: "Sara" });
      await page.getByLabel("Reason").fill("Holiday");
      await page.getByRole("dialog").getByRole("button", { name: "Add time off" }).click();
      await page.getByText("Holiday").waitFor();
      await page.getByRole("button", { name: /^Remove time off/ }).click();
      await page.getByText("Time off removed.").waitFor();
      await page.getByRole("link", { name: "Customers" }).click();
      await page.getByLabel("Search customers").fill("hana");
      await page.getByRole("button", { name: /Hana Sato/ }).click();
      await shot(page, "customer");
      await page.getByLabel("Your notes").fill("Likes it short.");
      await page.getByRole("button", { name: "Save customer" }).click();
      await page.getByText("Customer saved.").waitFor();
    });
  });
});
