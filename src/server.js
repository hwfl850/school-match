import http from "node:http";
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 5000);
const ROOT_DIR = path.join(__dirname, "..");
const DATA_DIR = path.join(ROOT_DIR, "storage");
const DB_PATH = path.join(DATA_DIR, "db.json");
const PUBLIC_DIR = path.join(ROOT_DIR, "static");

const SCHOOLS = [
  "Catholic High School",
  "Pensacola High School",
  "Washington High School",
  "Gulf Breeze High School",
  "Tate High School"
];

// Initialize database before server starts
ensureDb();

function ensureDb() {
  if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true });
  if (!existsSync(DB_PATH)) {
    writeFileSync(
      DB_PATH,
      JSON.stringify(
        {
          users: [],
          sessions: [],
          ships: [],
          matches: [],
          messages: []
        },
        null,
        2
      )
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

function json(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body)
  });
  res.end(body);
}

function badRequest(res, message) {
  json(res, 400, { error: message });
}

function notFound(res) {
  json(res, 404, { error: "Not found" });
}

function parseCookies(req) {
  const header = req.headers.cookie || "";
  const out = {};
  for (const part of header.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (!k) continue;
    out[k] = decodeURIComponent(rest.join("=") || "");
  }
  return out;
}

function setCookie(res, name, value, opts = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`];
  parts.push("Path=/");
  if (opts.httpOnly !== false) parts.push("HttpOnly");
  parts.push("SameSite=Lax");
  if (opts.maxAge != null) parts.push(`Max-Age=${opts.maxAge}`);
  if (opts.secure) parts.push("Secure");
  res.setHeader("Set-Cookie", parts.join("; "));
}

async function readJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function normalizeUsername(u) {
  return String(u || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, "");
}

function calcAge(dobIso, now = new Date()) {
  const dob = new Date(dobIso);
  if (Number.isNaN(dob.getTime())) return null;
  let age = now.getFullYear() - dob.getFullYear();
  const m = now.getMonth() - dob.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < dob.getDate())) age--;
  return age;
}

function hashPassword(password, saltHex) {
  const salt = Buffer.from(saltHex, "hex");
  const key = scryptSync(password, salt, 32);
  return key.toString("hex");
}

function newId(prefix = "") {
  return prefix + randomBytes(12).toString("hex");
}

function formatLocalYMD(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

// Pensacola is Central time; we run server with TZ=America/Chicago for correct local Date behavior.
function getLastTuesday9pm(now = new Date()) {
  const d = new Date(now);
  const last = new Date(d);
  last.setHours(21, 0, 0, 0);

  const day = d.getDay(); // 0 Sun..6 Sat
  const daysSinceTue = (day - 2 + 7) % 7;
  last.setDate(d.getDate() - daysSinceTue);

  // If it's Tuesday but before 9pm, last drop was previous week.
  if (d.getTime() < last.getTime()) last.setDate(last.getDate() - 7);
  return last;
}

function getNextTuesday9pm(now = new Date()) {
  const d = new Date(now);
  const todayDrop = new Date(d);
  todayDrop.setHours(21, 0, 0, 0);
  const day = d.getDay();
  const daysUntilTue = (2 - day + 7) % 7;
  const next = new Date(d);

  if (daysUntilTue === 0 && d.getTime() < todayDrop.getTime()) return todayDrop;
  next.setDate(d.getDate() + (daysUntilTue === 0 ? 7 : daysUntilTue));
  next.setHours(21, 0, 0, 0);
  return next;
}

function currentWeekKey(now = new Date()) {
  return formatLocalYMD(getLastTuesday9pm(now));
}

function isEligibleForMatching(u) {
  return Boolean(u?.school && u?.questionnaire?.answers && u?.questionnaire?.completedAt);
}

function compatibilityScore(aAnswers, bAnswers) {
  const keys = Object.keys(aAnswers || {}).filter((k) => bAnswers && bAnswers[k] != null);
  if (!keys.length) return { score: 0, shared: [] };

  let sum = 0;
  let max = 0;
  const shared = [];
  for (const k of keys) {
    const av = Number(aAnswers[k]);
    const bv = Number(bAnswers[k]);
    if (!Number.isFinite(av) || !Number.isFinite(bv)) continue;
    const diff = Math.abs(av - bv);
    // Questions are 1..5.
    sum += diff;
    max += 4;
    if (diff <= 1) shared.push({ q: k, av, bv, diff });
  }
  const base = max ? 1 - sum / max : 0;
  const score = Math.round(Math.max(0, Math.min(1, base)) * 100);
  shared.sort((x, y) => x.diff - y.diff);
  return { score, shared: shared.slice(0, 5) };
}

function shipBonus(db, weekKey, aUserId, bUserId) {
  const a = String(aUserId);
  const b = String(bUserId);
  const votes = db.ships.filter(
    (s) =>
      s.weekKey === weekKey &&
      ((s.aUserId === a && s.bUserId === b) || (s.aUserId === b && s.bUserId === a))
  );
  // Public ships are meant to matter a bit: diminishing returns, but slightly higher than before.
  const n = votes.length;
  return Math.round(Math.min(15, Math.log2(1 + n) * 8));
}

function questionLabel(key) {
  const map = {
    v_risk: "Risk-taking vs risk-averse",
    v_rulebend: "Cheating to pass",
    v_conflict: "Conflict timing",
    i_kendrick_bieber: "Kendrick or Bieber",
    i_sports: "Sports interest",
    i_creative: "Creative hobbies",
    l_sleep: "Sleep schedule",
    l_weekend: "Weekend vibe",
    r_serious: "Serious vs casual",
    r_pda: "Comfort with PDA"
  };
  return map[key] || key;
}

function generateMatchesForWeek(db, weekKey) {
  // Don’t regenerate if any matches already exist for this key.
  if (db.matches.some((m) => m.weekKey === weekKey)) return false;

  const bySchool = new Map();
  for (const u of db.users) {
    if (!isEligibleForMatching(u)) continue;
    if (!SCHOOLS.includes(u.school)) continue;
    if (!bySchool.has(u.school)) bySchool.set(u.school, []);
    bySchool.get(u.school).push(u);
  }

  const createdAt = new Date().toISOString();
  for (const [school, users] of bySchool.entries()) {
    if (users.length < 2) continue;

    const pairs = [];
    for (let i = 0; i < users.length; i++) {
      for (let j = i + 1; j < users.length; j++) {
        const a = users[i];
        const b = users[j];

        // 18-month age difference limit
        const aTime = new Date(a.dob).getTime();
        const bTime = new Date(b.dob).getTime();
        const diffMs = Math.abs(aTime - bTime);
        const eighteenMonthsMs = 1.5 * 365.25 * 24 * 60 * 60 * 1000;
        if (diffMs > eighteenMonthsMs) continue;

        const { score: baseScore, shared } = compatibilityScore(a.questionnaire.answers, b.questionnaire.answers);
        const bonus = shipBonus(db, weekKey, a.id, b.id);
        const score = Math.min(100, baseScore + bonus);
        pairs.push({ aId: a.id, bId: b.id, score, shared });
      }
    }

    pairs.sort((x, y) => y.score - x.score);
    const assigned = new Set();
    for (const p of pairs) {
      if (assigned.has(p.aId) || assigned.has(p.bId)) continue;
      assigned.add(p.aId);
      assigned.add(p.bId);
      db.matches.push({
        id: newId("m_"),
        weekKey,
        school,
        aUserId: p.aId,
        bUserId: p.bId,
        score: p.score,
        sharedTraits: p.shared.map((s) => ({ key: s.q, label: questionLabel(s.q), closeness: s.diff })),
        createdAt
      });
    }
  }

  return true;
}

function getAuthedUser(db, req) {
  const cookies = parseCookies(req);
  const token = cookies.sm_session;
  if (!token) return null;
  const session = db.sessions.find((s) => s.token === token);
  if (!session) return null;
  if (session.expiresAt && new Date(session.expiresAt).getTime() < Date.now()) return null;
  return db.users.find((u) => u.id === session.userId) || null;
}

function safeUser(u) {
  if (!u) return null;
  return {
    id: u.id,
    username: u.username,
    school: u.school || null,
    profile: u.profile || {},
    questionnaireCompletedAt: u.questionnaire?.completedAt || null
  };
}

function serveStatic(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  let pathname = url.pathname;
  if (pathname === "/") return false; // Let the health check/root handler handle this
  if (pathname.includes("..")) return false;

  const filePath = path.join(PUBLIC_DIR, pathname);
  if (!existsSync(filePath)) return false;

  const ext = path.extname(filePath).toLowerCase();
  const type =
    ext === ".html"
      ? "text/html; charset=utf-8"
      : ext === ".css"
        ? "text/css; charset=utf-8"
        : ext === ".js"
          ? "text/javascript; charset=utf-8"
          : "application/octet-stream";
  const data = readFileSync(filePath);
  res.writeHead(200, { "content-type": type, "content-length": data.length });
  res.end(data);
  return true;
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);

    // Immediate health check response for any HTTP method
    if (url.pathname === "/healthz" || url.pathname === "/") {
      res.writeHead(200, { 
        "content-type": "text/plain; charset=utf-8",
        "cache-control": "no-cache"
      });
      res.end("ok");
      return;
    }

    // Static serving is handled explicitly for non-root paths to avoid interference
    if (serveStatic(req, res)) return;

    // API
    if (url.pathname.startsWith("/api/")) {
      const db = readDb();

      if (req.method === "POST" && url.pathname === "/api/register") {
        const body = await readJsonBody(req);
        if (!body) return badRequest(res, "Invalid JSON");
        const username = normalizeUsername(body.username);
        const password = String(body.password || "");
        const dob = String(body.dob || "");
        const school = String(body.school || "");
        const phoneRaw = String(body.phone || "").trim();
        const photoDataUrl = String(body.photoDataUrl || "");

        if (!username || username.length < 3) return badRequest(res, "Username must be at least 3 chars");
        if (password.length < 8) return badRequest(res, "Password must be at least 8 chars");
        if (!SCHOOLS.includes(school)) return badRequest(res, "Pick a supported school");
        const age = calcAge(dob);
        if (age == null) return badRequest(res, "Enter a valid date of birth");
        if (age < 14 || age > 19) return badRequest(res, "This prototype only allows ages 14–19");
        if (db.users.some((u) => u.username === username)) return badRequest(res, "Username already taken");
        if (!phoneRaw) return badRequest(res, "Phone number is required");
        const phone = phoneRaw.replace(/[^\d+]/g, "");
        if (phone.length < 10 || phone.length > 16) return badRequest(res, "Enter a valid phone number");
        if (!photoDataUrl.startsWith("data:image/")) return badRequest(res, "Profile photo is required");
        if (photoDataUrl.length > 350_000) return badRequest(res, "Photo too large (try a smaller image)");
        if (!/^data:image\/(png|jpeg|webp);base64,/.test(photoDataUrl)) {
          return badRequest(res, "Photo must be PNG, JPEG, or WebP");
        }

        const saltHex = randomBytes(16).toString("hex");
        const passHash = hashPassword(password, saltHex);
        const user = {
          id: newId("u_"),
          username,
          passSalt: saltHex,
          passHash,
          dob,
          school,
          profile: { displayName: username, bio: "", grade: "", interests: "", photoDataUrl },
          contact: { phone },
          questionnaire: null,
          createdAt: new Date().toISOString()
        };
        db.users.push(user);

        const token = newId("s_");
        db.sessions.push({
          token,
          userId: user.id,
          createdAt: new Date().toISOString(),
          expiresAt: new Date(Date.now() + 1000 * 60 * 60 * 24 * 30).toISOString()
        });
        writeDb(db);
        setCookie(res, "sm_session", token, { maxAge: 60 * 60 * 24 * 30 });
        return json(res, 200, { ok: true, user: safeUser(user) });
      }

      if (req.method === "POST" && url.pathname === "/api/login") {
        const body = await readJsonBody(req);
        if (!body) return badRequest(res, "Invalid JSON");
        const username = normalizeUsername(body.username);
        const password = String(body.password || "");
        const user = db.users.find((u) => u.username === username);
        if (!user) return badRequest(res, "Invalid username or password");

        const got = Buffer.from(hashPassword(password, user.passSalt), "hex");
        const expected = Buffer.from(user.passHash, "hex");
        if (got.length !== expected.length || !timingSafeEqual(got, expected)) {
          return badRequest(res, "Invalid username or password");
        }

        const token = newId("s_");
        db.sessions.push({
          token,
          userId: user.id,
          createdAt: new Date().toISOString(),
          expiresAt: new Date(Date.now() + 1000 * 60 * 60 * 24 * 30).toISOString()
        });
        writeDb(db);
        setCookie(res, "sm_session", token, { maxAge: 60 * 60 * 24 * 30 });
        return json(res, 200, { ok: true, user: safeUser(user) });
      }

      if (req.method === "POST" && url.pathname === "/api/logout") {
        const cookies = parseCookies(req);
        const token = cookies.sm_session;
        if (token) {
          db.sessions = db.sessions.filter((s) => s.token !== token);
          writeDb(db);
        }
        setCookie(res, "sm_session", "", { maxAge: 0 });
        return json(res, 200, { ok: true });
      }

      const me = getAuthedUser(db, req);
      if (!me) return json(res, 401, { error: "Not logged in" });

      if (req.method === "GET" && url.pathname === "/api/me") {
        const now = new Date();
        const weekKey = currentWeekKey(now);
        const revealAt = getLastTuesday9pm(now).toISOString();
        const nextRevealAt = getNextTuesday9pm(now).toISOString();
        return json(res, 200, {
          ok: true,
          user: safeUser(me),
          weekKey,
          revealAt,
          nextRevealAt,
          schools: SCHOOLS
        });
      }

      if (req.method === "POST" && url.pathname === "/api/profile") {
        const body = await readJsonBody(req);
        if (!body) return badRequest(res, "Invalid JSON");
        me.profile = me.profile || {};
        me.profile.displayName = String(body.displayName || me.profile.displayName || me.username).slice(0, 40);
        me.profile.bio = String(body.bio || "").slice(0, 240);
        me.profile.grade = String(body.grade || "").slice(0, 20);
        me.profile.interests = String(body.interests || "").slice(0, 120);
        if (body.photoDataUrl) {
          const photoDataUrl = String(body.photoDataUrl || "");
          if (!photoDataUrl.startsWith("data:image/")) return badRequest(res, "Invalid photo");
          if (photoDataUrl.length > 350_000) return badRequest(res, "Photo too large");
          if (!/^data:image\/(png|jpeg|webp);base64,/.test(photoDataUrl)) return badRequest(res, "Photo must be PNG, JPEG, or WebP");
          me.profile.photoDataUrl = photoDataUrl;
        }
        if (body.phone != null) {
          const phoneRaw = String(body.phone || "").trim();
          if (!phoneRaw) return badRequest(res, "Phone number is required");
          const phone = phoneRaw.replace(/[^\d+]/g, "");
          if (phone.length < 10 || phone.length > 16) return badRequest(res, "Enter a valid phone number");
          me.contact = me.contact || {};
          me.contact.phone = phone;
        }
        writeDb(db);
        return json(res, 200, { ok: true, user: safeUser(me) });
      }

      if (req.method === "POST" && url.pathname === "/api/school") {
        const body = await readJsonBody(req);
        if (!body) return badRequest(res, "Invalid JSON");
        const school = String(body.school || "");
        if (!SCHOOLS.includes(school)) return badRequest(res, "Pick a supported school");
        me.school = school;
        writeDb(db);
        return json(res, 200, { ok: true, user: safeUser(me) });
      }

      if (req.method === "GET" && url.pathname === "/api/questionnaire") {
        return json(res, 200, { ok: true, questionnaire: me.questionnaire || null });
      }

      if (req.method === "POST" && url.pathname === "/api/questionnaire") {
        const body = await readJsonBody(req);
        if (!body || typeof body.answers !== "object") return badRequest(res, "Invalid JSON");
        const answers = body.answers || {};
        const cleaned = {};
        for (const [k, v] of Object.entries(answers)) {
          const n = Number(v);
          if (!Number.isFinite(n)) continue;
          cleaned[k] = Math.max(1, Math.min(5, Math.round(n)));
        }
        me.questionnaire = { answers: cleaned, completedAt: new Date().toISOString() };
        writeDb(db);
        return json(res, 200, { ok: true, questionnaire: me.questionnaire });
      }

      if (req.method === "POST" && url.pathname === "/api/ship") {
        const body = await readJsonBody(req);
        if (!body) return badRequest(res, "Invalid JSON");
        const weekKey = currentWeekKey(new Date());
        const fromUserId = me.id;

        const aUsername = body.aUsername != null ? normalizeUsername(body.aUsername) : null;
        const bUsername = body.bUsername != null ? normalizeUsername(body.bUsername) : null;

        let aUser = null;
        let bUser = null;
        if (!(aUsername && bUsername)) return badRequest(res, "Provide aUsername and bUsername");
        aUser = db.users.find((u) => u.username === aUsername) || null;
        bUser = db.users.find((u) => u.username === bUsername) || null;

        if (!aUser || !bUser) return badRequest(res, "User not found");
        if (aUser.id === bUser.id) return badRequest(res, "Pick two different users");
        if (!aUser.school || aUser.school !== bUser.school) return badRequest(res, "Users must be in the same school pool");

        const exists = db.ships.some(
          (s) =>
            s.weekKey === weekKey &&
            s.fromUserId === fromUserId &&
            ((s.aUserId === aUser.id && s.bUserId === bUser.id) || (s.aUserId === bUser.id && s.bUserId === aUser.id))
        );
        if (exists) return json(res, 200, { ok: true, already: true });

        db.ships.push({
          id: newId("sh_"),
          weekKey,
          fromUserId,
          aUserId: aUser.id,
          bUserId: bUser.id,
          createdAt: new Date().toISOString()
        });
        writeDb(db);
        return json(res, 200, { ok: true });
      }

      if (req.method === "GET" && url.pathname === "/api/users/search") {
        const qRaw = url.searchParams.get("q") || "";
        const q = normalizeUsername(qRaw);
        if (!me.school) return badRequest(res, "Missing school");
        if (!q) return json(res, 200, { ok: true, users: [] });

        const candidates = db.users
          .filter((u) => u.school === me.school)
          .map((u) => ({ id: u.id, username: u.username, displayName: u.profile?.displayName || u.username }));

        const scored = [];
        for (const u of candidates) {
          if (!u.username.includes(q)) continue;
          const starts = u.username.startsWith(q) ? 1 : 0;
          const pos = u.username.indexOf(q);
          const score = starts * 100 - pos;
          scored.push({ ...u, score });
        }
        scored.sort((a, b) => b.score - a.score);
        return json(res, 200, {
          ok: true,
          users: scored.slice(0, 12).map(({ id, username, displayName }) => ({ id, username, displayName }))
        });
      }

      if (req.method === "GET" && url.pathname === "/api/users") {
        if (!me.school) return badRequest(res, "Missing school");
        const users = db.users
          .filter((u) => u.school === me.school)
          .map((u) => ({
            id: u.id,
            username: u.username,
            displayName: u.profile?.displayName || u.username,
            grade: u.profile?.grade || ""
          }))
          .sort((a, b) => a.username.localeCompare(b.username))
          .slice(0, 500);
        return json(res, 200, { ok: true, school: me.school, users });
      }

      if (req.method === "GET" && url.pathname === "/api/ships/public") {
        const now = new Date();
        const weekKey = currentWeekKey(now);
        const school = me.school;
        if (!school) return badRequest(res, "Missing school");

        const inSchool = new Set(db.users.filter((u) => u.school === school).map((u) => u.id));
        const counts = new Map(); // pairKey -> { aUserId, bUserId, votes }

        for (const s of db.ships) {
          if (s.weekKey !== weekKey) continue;
          if (!inSchool.has(s.aUserId) || !inSchool.has(s.bUserId)) continue;
          const a = s.aUserId < s.bUserId ? s.aUserId : s.bUserId;
          const b = s.aUserId < s.bUserId ? s.bUserId : s.aUserId;
          const key = `${a}|${b}`;
          const cur = counts.get(key) || { aUserId: a, bUserId: b, votes: 0 };
          cur.votes += 1;
          counts.set(key, cur);
        }

        const pairs = Array.from(counts.values())
          .sort((x, y) => y.votes - x.votes)
          .slice(0, 50)
          .map((p) => {
            const au = db.users.find((u) => u.id === p.aUserId);
            const bu = db.users.find((u) => u.id === p.bUserId);
            const aDisplay = au?.profile?.displayName || au?.username || "unknown";
            const bDisplay = bu?.profile?.displayName || bu?.username || "unknown";
            return {
              aUserId: p.aUserId,
              bUserId: p.bUserId,
              aDisplay,
              bDisplay,
              votes: p.votes
            };
          });

        return json(res, 200, { ok: true, weekKey, school, pairs });
      }

      if (req.method === "GET" && url.pathname === "/api/admin/preview") {
        if (me.username !== "admin") return json(res, 403, { error: "Forbidden" });
        const weekKey = currentWeekKey(new Date());
        const matches = db.matches.filter(m => m.weekKey === weekKey);
        return json(res, 200, { ok: true, matches, weekKey });
      }

      if (req.method === "POST" && url.pathname === "/api/admin/generate") {
        if (me.username !== "admin") return json(res, 403, { error: "Forbidden" });
        const weekKey = currentWeekKey(new Date());
        const changed = generateMatchesForWeek(db, weekKey);
        if (changed) writeDb(db);
        return json(res, 200, { ok: true, changed });
      }

      if (req.method === "POST" && url.pathname === "/api/admin/clear") {
        if (me.username !== "admin") return json(res, 403, { error: "Forbidden" });
        const weekKey = currentWeekKey(new Date());
        db.matches = db.matches.filter(m => m.weekKey !== weekKey);
        writeDb(db);
        return json(res, 200, { ok: true });
      }

      if (req.method === "GET" && url.pathname === "/api/school-matches") {
        if (!me.school) return badRequest(res, "Missing school");
        const now = new Date();
        const revealAtDate = getLastTuesday9pm(now);
        if (now.getTime() < revealAtDate.getTime()) {
          return json(res, 200, { ok: true, status: "locked", revealAt: revealAtDate.toISOString() });
        }

        const weekKey = currentWeekKey(now);
        const matches = db.matches.filter(m => m.weekKey === weekKey && m.school === me.school);
        const results = matches.map(m => {
          const uA = db.users.find(u => u.id === m.aUserId);
          const uB = db.users.find(u => u.id === m.bUserId);
          return {
            id: m.id,
            score: m.score,
            userA: { id: uA.id, username: uA.username, displayName: uA.profile?.displayName || uA.username, photo: uA.profile?.photoDataUrl },
            userB: { id: uB.id, username: uB.username, displayName: uB.profile?.displayName || uB.username, photo: uB.profile?.photoDataUrl }
          };
        });
        return json(res, 200, { ok: true, status: "revealed", matches: results, weekKey });
      }

      if (req.method === "GET" && url.pathname === "/api/match") {
        const now = new Date();
        const weekKey = currentWeekKey(now);
        const revealAtDate = getLastTuesday9pm(now);

        // At/after reveal time, ensure this week's matches exist (idempotent).
        if (now.getTime() >= revealAtDate.getTime()) {
          const changed = generateMatchesForWeek(db, weekKey);
          if (changed) writeDb(db);
        }

        const matchRecord = db.matches.find(
          (m) => m.weekKey === weekKey && (m.aUserId === me.id || m.bUserId === me.id)
        );

        if (now.getTime() < revealAtDate.getTime()) {
          return json(res, 200, {
            ok: true,
            status: "locked",
            weekKey,
            revealAt: revealAtDate.toISOString(),
            nextRevealAt: getNextTuesday9pm(now).toISOString()
          });
        }

        if (!matchRecord) {
          return json(res, 200, {
            ok: true,
            status: "none",
            weekKey,
            revealAt: revealAtDate.toISOString()
          });
        }

        const otherUserId = matchRecord.aUserId === me.id ? matchRecord.bUserId : matchRecord.aUserId;
        const other = db.users.find((u) => u.id === otherUserId) || null;
        return json(res, 200, {
          ok: true,
          status: "ready",
          weekKey,
          revealAt: revealAtDate.toISOString(),
          match: {
            user: safeUser(other),
            phone: other?.contact?.phone || null,
            score: matchRecord.score,
            sharedTraits: matchRecord.sharedTraits || []
          }
        });
      }

      if (req.method === "POST" && url.pathname === "/api/messages/send") {
        const body = await readJsonBody(req);
        if (!body) return badRequest(res, "Invalid JSON");
        const toUserId = String(body.toUserId || "");
        const text = String(body.text || "").trim();
        if (!toUserId) return badRequest(res, "Missing toUserId");
        if (!text) return badRequest(res, "Message cannot be empty");
        if (text.length > 600) return badRequest(res, "Message too long");
        const other = db.users.find((u) => u.id === toUserId);
        if (!other) return badRequest(res, "User not found");
        if (!me.school || me.school !== other.school) return badRequest(res, "Users must be in the same school pool");

        db.messages.push({
          id: newId("msg_"),
          fromUserId: me.id,
          toUserId,
          text,
          createdAt: new Date().toISOString()
        });
        writeDb(db);
        return json(res, 200, { ok: true });
      }

      if (req.method === "GET" && url.pathname === "/api/messages/thread") {
        const withUserId = url.searchParams.get("withUserId") || "";
        const other = db.users.find((u) => u.id === withUserId);
        if (!other) return badRequest(res, "User not found");
        if (!me.school || me.school !== other.school) return badRequest(res, "Users must be in the same school pool");

        const thread = db.messages
          .filter(
            (m) =>
              (m.fromUserId === me.id && m.toUserId === withUserId) ||
              (m.fromUserId === withUserId && m.toUserId === me.id)
          )
          .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
          .slice(-80);
        return json(res, 200, { ok: true, withUser: safeUser(other), messages: thread });
      }

      return notFound(res);
    }

    // Static
    if (req.method === "GET" && serveStatic(req, res)) return;

    return notFound(res);
  } catch (err) {
    res.writeHead(500, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ error: "Internal error" }));
  }
});

server.listen(PORT, () => {
  console.log(`School Match running: http://localhost:${PORT}`);
});
