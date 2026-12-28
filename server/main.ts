import { join } from "node:path";
import { createApp } from "./app.ts";
import { Db } from "./db.ts";
import { mailIsOn, Postman, publicUrl } from "./mail.ts";

const port = Number(process.env.PORT ?? 4600);
const db = new Db(process.env.DATABASE ?? join(import.meta.dirname, "..", "data", "slotwell.db"));
const { server, setupCode } = createApp(db, { trustProxy: process.env.TRUST_PROXY === "1", setupCode: process.env.SETUP_CODE });
const postman = new Postman(db);

server.listen(port, process.env.HOST ?? "127.0.0.1", () => {
  console.log(`Slotwell is running at ${publicUrl()}`);
  if (setupCode) console.log(`Set it up here: ${publicUrl()}/owner?code=${setupCode}`);
  if (!mailIsOn()) console.log("Emails are off. Set SMTP_URL to send confirmations and reminders.");
  postman.start();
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
