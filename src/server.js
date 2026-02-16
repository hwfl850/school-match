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
          messages: [],
          drops: []
        },
        null,
        2
      )
    );
  }
}

function readDb() {
  ensureDb();
  const db = JSON.parse(readFileSync(DB_PATH, "utf8"));
  if (!db.drops) db.drops = [];
  return db;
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

function getAuthedUser(db, req) {
  const cookies = parseCookies(req);
  const token = cookies.sm_session;
  if (!token) return null;
  const session = db.sessions.find(
    (s) => s.token === token && new Date(s.expiresAt) > new Date()
  );
  if (!session) return null;
  return db.users.find((u) => u.id === session.userId) || null;
}

function safeUser(u) {
  const { passSalt, passHash, ...rest } = u;
  return rest;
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
  const last = getLastTuesday9pm(now);
  const next = new Date(last);
  next.setDate(next.getDate() + 7);
  return next;
}

function currentWeekKey(now = new Date()) {
  return formatLocalYMD(getLastTuesday9pm(now));
}

function computeCompatibility(a, b) {
  if (!a.questionnaire?.answers || !b.questionnaire?.answers) return 0;
  const aAns = a.questionnaire.answers;
  const bAns = b.questionnaire.answers;
  const keys = [...new Set([...Object.keys(aAns), ...Object.keys(bAns)])];
  if (keys.length === 0) return 0;
  let total = 0;
  for (const k of keys) {
    const av = aAns[k] ?? 3;
    const bv = bAns[k] ?? 3;
    const diff = Math.abs(av - bv);
    total += (4 - diff) / 4;
  }
  return Math.round((total / keys.length) * 100);
}

function isDropReleased(db, weekKey) {
  const drop = db.drops.find(d => d.weekKey === weekKey);
  return drop?.released === true;
}

function generateMatchesForWeek(db, weekKey) {
  const existing = db.matches.filter((m) => m.weekKey === weekKey);
  if (existing.length > 0) return false;

  const schools = [...new Set(db.users.map((u) => u.school).filter(Boolean))];
  for (const school of schools) {
    const pool = db.users.filter((u) => u.school === school && u.questionnaire && u.questionnaire.gender);
    const used = new Set();
    const pairs = [];
    for (let i = 0; i < pool.length; i++) {
      if (used.has(pool[i].id)) continue;
      const iGender = pool[i].questionnaire.gender;
      let bestJ = -1;
      let bestScore = -1;
      for (let j = i + 1; j < pool.length; j++) {
        if (used.has(pool[j].id)) continue;
        const jGender = pool[j].questionnaire.gender;
        if (iGender === jGender) continue;
        const score = computeCompatibility(pool[i], pool[j]);
        if (score > bestScore) {
          bestScore = score;
          bestJ = j;
        }
      }
      if (bestJ >= 0) {
        used.add(pool[i].id);
        used.add(pool[bestJ].id);
        pairs.push({ a: pool[i], b: pool[bestJ], score: bestScore });
      }
    }
    for (const p of pairs) {
      db.matches.push({
        id: newId("m_"),
        weekKey,
        school,
        aUserId: p.a.id,
        bUserId: p.b.id,
        score: p.score,
        createdAt: new Date().toISOString()
      });
    }
  }
  return true;
}

function serveStatic(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  let pathname = url.pathname;
  if (pathname === "/") return false;
  if (pathname.includes("..")) return false;

  const filePath = path.join(PUBLIC_DIR, pathname);
  if (!existsSync(filePath)) return false;

  const ext = path.extname(filePath).toLowerCase();
  const typeMap = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".svg": "image/svg+xml",
    ".json": "application/json; charset=utf-8"
  };
  const type = typeMap[ext] || "application/octet-stream";
  const data = readFileSync(filePath);
  res.writeHead(200, { 
    "content-type": type, 
    "content-length": data.length,
    "cache-control": "no-cache"
  });
  res.end(data);
  return true;
}

const server = http.createServer(async (req, res) => {
  const rawUrl = req.url.split("?")[0];
  if (rawUrl === "/healthz" || rawUrl === "/healthz/") {
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("ok");
    return;
  }

  if (rawUrl === "/" || rawUrl === "") {
    const db = readDb();
    const me = getAuthedUser(db, req);
    let dest = "/login.html";
    if (me) {
      if (me.school && me.questionnaire?.completedAt) {
        dest = "/reveal.html";
      } else if (me.school) {
        dest = "/questionnaire.html";
      } else {
        dest = "/school.html";
      }
    }
    const body = `<!doctype html><html><head><meta http-equiv="refresh" content="0;url=${dest}"></head><body></body></html>`;
    res.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "content-length": Buffer.byteLength(body),
      "cache-control": "no-cache"
    });
    res.end(body);
    return;
  }

  try {
    const url = new URL(req.url, `http://${req.headers.host}`);

    // Static serving for GET requests only
    if (req.method === "GET" && serveStatic(req, res)) return;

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
        if (age < 14 || age > 19) return badRequest(res, "Only ages 14–19 are allowed");
        if (db.users.some((u) => u.username === username)) return badRequest(res, "Username already taken");
        if (!phoneRaw) return badRequest(res, "Phone number is required");
        const phone = phoneRaw.replace(/[^\d+]/g, "");
        if (phone.length < 10 || phone.length > 16) return badRequest(res, "Enter a valid phone number");
        if (!photoDataUrl.startsWith("data:image/")) return badRequest(res, "Profile photo is required");
        if (photoDataUrl.length > 5_500_000) return badRequest(res, "Photo too large (max 4 MB)");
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
          if (photoDataUrl.length > 5_500_000) return badRequest(res, "Photo too large (max 4 MB)");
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
        const gender = String(body.gender || "").toLowerCase();
        if (gender !== "male" && gender !== "female") return badRequest(res, "Please select your gender (male or female)");
        const cleaned = {};
        for (const [k, v] of Object.entries(answers)) {
          const n = Number(v);
          if (!Number.isFinite(n)) continue;
          cleaned[k] = Math.max(1, Math.min(5, Math.round(n)));
        }
        me.questionnaire = { answers: cleaned, gender, completedAt: new Date().toISOString() };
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
        const released = isDropReleased(db, weekKey);
        return json(res, 200, { ok: true, matches, weekKey, released });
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
        db.drops = db.drops.filter(d => d.weekKey !== weekKey);
        writeDb(db);
        return json(res, 200, { ok: true });
      }

      if (req.method === "POST" && url.pathname === "/api/admin/release") {
        if (me.username !== "admin") return json(res, 403, { error: "Forbidden" });
        const weekKey = currentWeekKey(new Date());
        const existingMatches = db.matches.filter(m => m.weekKey === weekKey);
        if (existingMatches.length === 0) return badRequest(res, "Generate matches first before releasing the drop");
        let drop = db.drops.find(d => d.weekKey === weekKey);
        if (!drop) {
          drop = { weekKey, released: false, releasedAt: null };
          db.drops.push(drop);
        }
        drop.released = true;
        drop.releasedAt = new Date().toISOString();
        writeDb(db);
        return json(res, 200, { ok: true, drop });
      }

      if (req.method === "POST" && url.pathname === "/api/admin/unrelease") {
        if (me.username !== "admin") return json(res, 403, { error: "Forbidden" });
        const weekKey = currentWeekKey(new Date());
        let drop = db.drops.find(d => d.weekKey === weekKey);
        if (drop) {
          drop.released = false;
          drop.releasedAt = null;
        }
        writeDb(db);
        return json(res, 200, { ok: true });
      }

      if (req.method === "GET" && url.pathname === "/api/school-matches") {
        if (!me.school) return badRequest(res, "Missing school");
        const now = new Date();
        const weekKey = currentWeekKey(now);
        if (!isDropReleased(db, weekKey)) {
          return json(res, 200, { ok: true, status: "locked" });
        }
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

        const nextRevealAt = getNextTuesday9pm(now).toISOString();

        if (!isDropReleased(db, weekKey)) {
          return json(res, 200, {
            ok: true,
            status: "locked",
            weekKey,
            nextRevealAt
          });
        }

        const matchRecord = db.matches.find(
          (m) => m.weekKey === weekKey && (m.aUserId === me.id || m.bUserId === me.id)
        );

        if (!matchRecord) {
          return json(res, 200, {
            ok: true,
            status: "none",
            weekKey,
            nextRevealAt
          });
        }

        const otherUserId = matchRecord.aUserId === me.id ? matchRecord.bUserId : matchRecord.aUserId;
        const other = db.users.find((u) => u.id === otherUserId) || null;
        return json(res, 200, {
          ok: true,
          status: "ready",
          weekKey,
          nextRevealAt,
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
    console.error("Request error:", req.method, req.url, err);
    if (!res.headersSent) {
      res.writeHead(500, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: "Internal error" }));
    }
  }
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`School Match running: http://0.0.0.0:${PORT}`);
});
