import { execFile } from "node:child_process";
import { join } from "node:path";
import { createApp } from "./app.ts";
import { Db } from "./db.ts";
import { mailIsOn, Postman, publicUrl } from "./mail.ts";

const port = Number(process.env.PORT ?? 4600);
const db = new Db(process.env.DATABASE ?? join(import.meta.dirname, "..", "data", "slotwell.db"));
const { server, setupCode } = createApp(db, { trustProxy: process.env.TRUST_PROXY === "1", setupCode: process.env.SETUP_CODE });
const postman = new Postman(db);

/** The Windows download has no terminal habits to rely on, so it asks for the page to be opened. */
function openPage(url: string) {
  if (process.env.OPEN_BROWSER === "1" && process.platform === "win32") execFile("rundll32.exe", ["url.dll,FileProtocolHandler", url]);
}

server.on("error", (error: NodeJS.ErrnoException) => {
  if (error.code !== "EADDRINUSE") throw error;
  console.error(`Port ${port} is already in use. Slotwell may be running in another window.`);
  process.exit(1);
});

server.listen(port, process.env.HOST ?? "127.0.0.1", () => {
  console.log(`Slotwell is running at ${publicUrl()}`);
  if (setupCode) console.log(`Set it up here: ${publicUrl()}/owner?code=${setupCode}`);
  if (!mailIsOn()) console.log("Emails are off. Set SMTP_URL to send confirmations and reminders.");
  postman.start();
  openPage(setupCode ? `${publicUrl()}/owner?code=${setupCode}` : `${publicUrl()}/owner`);
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    postman.stop();
    server.closeAllConnections();
    server.close(() => {
      db.close();
      process.exit(0);
    });
  });
}
