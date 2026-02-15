import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ROOT = path.join(__dirname, "..", "..");
const DATA_DIR = path.join(ROOT, "storage");
const DB_PATH = path.join(DATA_DIR, "db.json");

function ensureDb() {
  if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true });
  if (!existsSync(DB_PATH)) {
    writeFileSync(
      DB_PATH,
      JSON.stringify({ users: [], sessions: [], ships: [], matches: [], messages: [] }, null, 2)
    );
  }
}

function readDb() {
  ensureDb();
  return JSON.parse(readFileSync(DB_PATH, "utf8"));
}

function writeDb(db) {
  writeFileSync(DB_PATH, JSON.stringify(db, null, 2));
}

function formatLocalYMD(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function getLastTuesday9pm(now = new Date()) {
  const d = new Date(now);
  const last = new Date(d);
  last.setHours(21, 0, 0, 0);
  const day = d.getDay();
  const daysSinceTue = (day - 2 + 7) % 7;
  last.setDate(d.getDate() - daysSinceTue);
  if (d.getTime() < last.getTime()) last.setDate(last.getDate() - 7);
  return last;
}

function currentWeekKey(now = new Date()) {
  return formatLocalYMD(getLastTuesday9pm(now));
}

function main() {
  const db = readDb();
  const weekKey = currentWeekKey(new Date());
  const already = db.matches.some((m) => m.weekKey === weekKey);
  if (already) {
    console.log(`Matches already exist for weekKey=${weekKey}`);
    return;
  }
  console.log(
    `This script is a manual helper. In the prototype, /api/match also auto-generates matches at/after the drop time. weekKey=${weekKey}`
  );
  console.log("Run the server and visit /reveal.html after Tuesday 9pm to trigger generation.");
}

main();

