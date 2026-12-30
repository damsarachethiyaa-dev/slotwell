/** Makes the Windows download: a folder with its own Node.js, so nothing has to be installed. Usage: node tools/windows.mjs <output folder> */
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = join(import.meta.dirname, "..");
const out = resolve(process.argv[2] ?? join(root, "dist"));
const folder = join(out, "Slotwell");
const app = join(folder, "app");
rmSync(folder, { recursive: true, force: true });
mkdirSync(app, { recursive: true });

execFileSync("npm run build", { cwd: root, shell: true, stdio: "inherit" });
for (const part of ["package.json", "LICENSE", "server", "web/dist", "tests/sample.ts", "node_modules/nodemailer"]) cpSync(join(root, part), join(app, part), { recursive: true });

mkdirSync(join(folder, "node"));
cpSync(process.execPath, join(folder, "node", "node.exe"));
const licence = await fetch(`https://raw.githubusercontent.com/nodejs/node/${process.version}/LICENSE`);
if (!licence.ok) throw new Error(`Node.js licence: ${licence.status}`);
writeFileSync(join(folder, "node", "LICENSE"), await licence.text());

const script = (...lines) => ["@echo off", 'cd /d "%~dp0"', ...lines, "echo.", "pause", ""].join("\r\n");
writeFileSync(join(folder, "Start Slotwell.cmd"), script(
  "title Slotwell",
  'set "DATABASE=%LOCALAPPDATA%\\Slotwell\\slotwell.db"',
  'set "OPEN_BROWSER=1"',
  "echo Slotwell runs as long as this window is open.",
  '"node\\node.exe" "app\\server\\main.ts"',
));
writeFileSync(join(folder, "Try the sample shop.cmd"), script(
  "title Slotwell sample shop",
  "echo An invented barber shop. Close this window to stop it.",
  "echo Owner's calendar: http://localhost:4601/owner   Password: sample-password",
  '"node\\node.exe" "app\\tests\\sample.ts"',
));
const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
writeFileSync(join(folder, "READ ME.txt"), [
  `Slotwell ${version}`, "",
  "1. Unpack the whole zip first.",
  "2. Double-click \"Start Slotwell\". Your browser opens and asks you to set up your business.",
  "   Or double-click \"Try the sample shop\" to look around in an invented one.",
  "3. Windows may warn about a file from the internet: More info, then Run anyway.", "",
  "Your appointments are kept in %LOCALAPPDATA%\\Slotwell. A newer version finds them there.",
  "Customers can only reach it from outside when you host it. How: https://github.com/damsarachethiyaa-dev/slotwell", "",
  "Made by Chethiya Rathnasekara. MIT licence.", "",
].join("\r\n"));

const zip = join(out, "Slotwell-Windows.zip");
rmSync(zip, { force: true });
execFileSync(join(process.env.SystemRoot, "System32", "tar.exe"), ["-a", "-cf", zip, "Slotwell"], { cwd: out });
console.log(zip);
