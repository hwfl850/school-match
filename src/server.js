import http from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as db from "./db.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 5000);
const ROOT_DIR = path.join(__dirname, "..");
const PUBLIC_DIR = path.join(ROOT_DIR, "static");

const ADMIN_USERNAMES = ["admin", "hwhite"];
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "";
const adminTokens = new Set();

const SCHOOLS = [
  "Catholic High School",
  "Pensacola High School",
  "Washington High School",
  "Gulf Breeze High School",
  "Tate High School",
  "West Florida High School"
];

function jsonRes(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body)
  });
  res.end(body);
}

function badRequest(res, message) {
  jsonRes(res, 400, { error: message });
}

function notFound(res) {
  jsonRes(res, 404, { error: "Not found" });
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
  return String(u || "").trim().toLowerCase().replace(/[^a-z0-9._-]/g, "");
}

function calcAge(dobIso, now = new Date()) {
  const dob = new Date(dobIso);
  if (Number.isNaN(dob.getTime())) return null;
  let age = now.getFullYear() - dob.getFullYear();
  const m = now.getMonth() - dob.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < dob.getDate())) age--;
  return age;
}

function dbUserToApi(row) {
  if (!row) return null;
  const profile = typeof row.profile === "string" ? JSON.parse(row.profile) : (row.profile || {});
  const contact = typeof row.contact === "string" ? JSON.parse(row.contact) : (row.contact || {});
  const questionnaire = typeof row.questionnaire === "string" ? JSON.parse(row.questionnaire) : (row.questionnaire || null);
  return {
    id: row.id,
    username: row.username,
    passSalt: row.pass_salt,
    passHash: row.pass_hash,
    dob: row.dob,
    school: row.school,
    profile,
    contact,
    questionnaire,
    isAdmin: !!row.is_admin,
    excludedFromMatching: !!row.excluded_from_matching,
    createdAt: row.created_at
  };
}

function safeUser(u) {
  if (!u) return null;
  const { passSalt, passHash, pass_salt, pass_hash, ...rest } = u;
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

function getNextTuesday9pm(now = new Date()) {
  const last = getLastTuesday9pm(now);
  const next = new Date(last);
  next.setDate(next.getDate() + 7);
  return next;
}

function currentWeekKey(now = new Date()) {
  return formatLocalYMD(getLastTuesday9pm(now));
}

const QUESTION_META = {
  v_risk: { text: "Risk-taking vs. risk-averse", low: "Risk-taking", high: "Risk-averse" },
  v_rulebend: { text: "Would cheat to pass", low: "Absolutely", high: "Never" },
  v_conflict: { text: "Handling conflict", low: "Let it cool off", high: "Address immediately" },
  i_kendrick_bieber: { text: "Kendrick or Bieber", low: "Kendrick", high: "Bieber" },
  i_sports: { text: "Sports importance", low: "Not at all", high: "Very much" },
  i_creative: { text: "Creative hobbies", low: "Not at all", high: "Very much" },
  l_sleep: { text: "Sleep schedule", low: "Night-owl", high: "Early-bird" },
  l_weekend: { text: "Weekend style", low: "Low-key", high: "Social" },
  r_serious: { text: "Looking for", low: "Casual", high: "Serious" },
  r_pda: { text: "PDA comfort", low: "Not comfortable", high: "Very comfortable" }
};

function computeSharedTraits(a, b) {
  const aAns = a.questionnaire?.answers;
  const bAns = b.questionnaire?.answers;
  if (!aAns || !bAns) return [];
  const traits = [];
  for (const [key, meta] of Object.entries(QUESTION_META)) {
    if (key === "gender") continue;
    const av = aAns[key];
    const bv = bAns[key];
    if (av == null || bv == null) continue;
    const diff = Math.abs(av - bv);
    if (diff > 1) continue;
    const avg = (av + bv) / 2;
    let desc;
    if (avg < 3) desc = meta.low;
    else if (avg > 3) desc = meta.high;
    else desc = "Middle ground";
    const tag = diff === 0 ? " (exact match)" : " (similar answer)";
    traits.push({ label: meta.text, value: desc + tag, closeness: diff === 0 ? "exact" : "close" });
  }
  traits.sort((x, y) => (x.closeness === "exact" ? 0 : 1) - (y.closeness === "exact" ? 0 : 1));
  return traits;
}

function computeCompatibility(a, b) {
  const aAns = a.questionnaire?.answers;
  const bAns = b.questionnaire?.answers;
  if (!aAns || !bAns) return 0;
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

async function generateMatchesForWeek(weekKey) {
  const existing = await db.getMatchesForWeek(weekKey);
  if (existing.length > 0) return false;

  const used = new Set();

  const forcedMatches = await db.getPendingForcedMatches();
  for (const fm of forcedMatches) {
    const aRow = await db.getUserById(fm.a_user_id);
    const bRow = await db.getUserById(fm.b_user_id);
    if (!aRow || !bRow) continue;
    const aUser = dbUserToApi(aRow);
    const bUser = dbUserToApi(bRow);
    if (!aUser.school || aUser.school !== bUser.school) continue;
    if (used.has(aUser.id) || used.has(bUser.id)) continue;
    used.add(aUser.id);
    used.add(bUser.id);
    const score = computeCompatibility(aUser, bUser);
    await db.insertMatch({
      id: newId("m_"),
      weekKey,
      school: aUser.school,
      aUserId: aUser.id,
      bUserId: bUser.id,
      score,
      createdAt: new Date().toISOString()
    });
    await db.markForcedMatchUsed(fm.id, weekKey);
  }

  const shipVotes = await db.getShipVotesForWeek(weekKey);

  const schools = await db.getAllSchools();
  for (const school of schools) {
    const rawPool = await db.getSchoolUsersWithQuestionnaire(school);
    const pool = rawPool.map(dbUserToApi).filter(u => u.questionnaire?.gender && !used.has(u.id) && !u.excludedFromMatching);

    const allPairs = [];
    for (let i = 0; i < pool.length; i++) {
      const iGender = pool[i].questionnaire.gender;
      for (let j = i + 1; j < pool.length; j++) {
        const jGender = pool[j].questionnaire.gender;
        if (iGender === jGender) continue;
        let score = computeCompatibility(pool[i], pool[j]);
        const pairKey = [pool[i].id, pool[j].id].sort().join("|");
        const votes = shipVotes[pairKey] || 0;
        if (votes > 0) {
          score = Math.min(100, score + votes * 5.759);
        }
        allPairs.push({ a: pool[i], b: pool[j], score });
      }
    }

    allPairs.sort((x, y) => y.score - x.score);

    const matches = [];
    for (const p of allPairs) {
      if (used.has(p.a.id) || used.has(p.b.id)) continue;
      used.add(p.a.id);
      used.add(p.b.id);
      matches.push(p);
    }

    for (const p of matches) {
      await db.insertMatch({
        id: newId("m_"),
        weekKey,
        school: p.a.school,
        aUserId: p.a.id,
        bUserId: p.b.id,
        score: Math.round(p.score),
        createdAt: new Date().toISOString()
      });
    }
  }
  return true;
}

function adminLoginPage(error) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Admin Login · School Match</title><link rel="stylesheet" href="/app.css">
</head><body>
<div class="wrap">
  <div class="topbar"><div class="brand"><div class="logo"></div><div><h1>Admin Dashboard</h1><div class="muted small">Enter the admin password to continue</div></div></div></div>
  <div class="grid"><div class="card" style="max-width:400px;margin:40px auto;">
    <h2>Admin Password</h2>
    ${error ? `<div class="error" style="margin-bottom:12px;">${error}</div>` : ""}
    <form method="POST" action="/api/admin/login">
      <label class="muted small">Password</label>
      <input type="password" name="password" required autofocus style="width:100%;margin-bottom:12px;" />
      <button class="btn" type="submit">Enter</button>
    </form>
  </div></div>
</div></body></html>`;
}

function serveStatic(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  let pathname = url.pathname;
  if (pathname === "/") return false;
  if (pathname.includes("..")) return false;

  if (pathname === "/admin.html") {
    const cookies = parseCookies(req);
    const token = cookies.sm_admin;
    if (!token || !adminTokens.has(token)) {
      const body = adminLoginPage();
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "content-length": Buffer.byteLength(body), "cache-control": "no-cache" });
      res.end(body);
      return true;
    }
  }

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

async function getAuthedUser(req) {
  const cookies = parseCookies(req);
  const token = cookies.sm_session;
  if (!token) return null;
  const row = await db.getUserByToken(token);
  if (!row) return null;
  const user = dbUserToApi(row);
  if (ADMIN_USERNAMES.includes(user.username)) user.isAdmin = true;
  return user;
}

const server = http.createServer(async (req, res) => {
  const rawUrl = req.url.split("?")[0];
  if (rawUrl === "/healthz" || rawUrl === "/healthz/") {
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("ok");
    return;
  }

  if (req.method === "POST" && rawUrl === "/api/admin/login") {
    const body = await new Promise((resolve) => {
      let d = ""; req.on("data", c => d += c); req.on("end", () => resolve(d));
    });
    const params = new URLSearchParams(body);
    const password = params.get("password") || "";
    if (!ADMIN_PASSWORD || password !== ADMIN_PASSWORD) {
      const page = adminLoginPage("Incorrect password.");
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "content-length": Buffer.byteLength(page), "cache-control": "no-cache" });
      res.end(page);
      return;
    }
    const token = randomBytes(32).toString("hex");
    adminTokens.add(token);
    res.writeHead(302, {
      "set-cookie": `sm_admin=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400`,
      "location": "/admin.html"
    });
    res.end();
    return;
  }

  if (rawUrl === "/" || rawUrl === "") {
    const me = await getAuthedUser(req);
    let dest = "/login.html";
    if (me) {
      if (me.school && me.questionnaire?.completedAt) {
        dest = "/school-matches.html";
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

    if (req.method === "GET" && serveStatic(req, res)) return;

    if (url.pathname.startsWith("/api/")) {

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
        if (age < 14 || age > 19) return badRequest(res, "Only ages 14-19 are allowed");
        const existingUser = await db.getUserByUsername(username);
        if (existingUser) return badRequest(res, "Username already taken");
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
        await db.createUser(user);

        const token = newId("s_");
        await db.createSession(token, user.id, new Date(Date.now() + 1000 * 60 * 60 * 24 * 30).toISOString());
        setCookie(res, "sm_session", token, { maxAge: 60 * 60 * 24 * 30 });
        return jsonRes(res, 200, { ok: true, user: safeUser(user) });
      }

      if (req.method === "POST" && url.pathname === "/api/login") {
        const body = await readJsonBody(req);
        if (!body) return badRequest(res, "Invalid JSON");
        const username = normalizeUsername(body.username);
        const password = String(body.password || "");
        const row = await db.getUserByUsername(username);
        if (!row) return badRequest(res, "Invalid username or password");
        const user = dbUserToApi(row);

        const got = Buffer.from(hashPassword(password, user.passSalt), "hex");
        const expected = Buffer.from(user.passHash, "hex");
        if (got.length !== expected.length || !timingSafeEqual(got, expected)) {
          return badRequest(res, "Invalid username or password");
        }

        const token = newId("s_");
        await db.createSession(token, user.id, new Date(Date.now() + 1000 * 60 * 60 * 24 * 30).toISOString());
        setCookie(res, "sm_session", token, { maxAge: 60 * 60 * 24 * 30 });
        return jsonRes(res, 200, { ok: true, user: safeUser(user) });
      }

      if (req.method === "POST" && url.pathname === "/api/logout") {
        const cookies = parseCookies(req);
        const token = cookies.sm_session;
        if (token) {
          await db.deleteSession(token);
        }
        setCookie(res, "sm_session", "", { maxAge: 0 });
        return jsonRes(res, 200, { ok: true });
      }

      const me = await getAuthedUser(req);
      if (!me) return jsonRes(res, 401, { error: "Not logged in" });

      if (req.method === "GET" && url.pathname === "/api/me") {
        const now = new Date();
        const weekKey = currentWeekKey(now);
        const revealAt = getLastTuesday9pm(now).toISOString();
        const nextRevealAt = getNextTuesday9pm(now).toISOString();
        return jsonRes(res, 200, {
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
        const profile = me.profile || {};
        profile.displayName = String(body.displayName || profile.displayName || me.username).slice(0, 40);
        profile.bio = String(body.bio || "").slice(0, 240);
        profile.grade = String(body.grade || "").slice(0, 20);
        profile.interests = String(body.interests || "").slice(0, 120);
        if (body.photoDataUrl) {
          const photoDataUrl = String(body.photoDataUrl || "");
          if (!photoDataUrl.startsWith("data:image/")) return badRequest(res, "Invalid photo");
          if (photoDataUrl.length > 5_500_000) return badRequest(res, "Photo too large (max 4 MB)");
          if (!/^data:image\/(png|jpeg|webp);base64,/.test(photoDataUrl)) return badRequest(res, "Photo must be PNG, JPEG, or WebP");
          profile.photoDataUrl = photoDataUrl;
        }
        const contact = me.contact || {};
        if (body.phone != null) {
          const phoneRaw = String(body.phone || "").trim();
          if (!phoneRaw) return badRequest(res, "Phone number is required");
          const phone = phoneRaw.replace(/[^\d+]/g, "");
          if (phone.length < 10 || phone.length > 16) return badRequest(res, "Enter a valid phone number");
          contact.phone = phone;
        }
        await db.updateUser(me.id, { profile, contact });
        me.profile = profile;
        me.contact = contact;
        return jsonRes(res, 200, { ok: true, user: safeUser(me) });
      }

      if (req.method === "POST" && url.pathname === "/api/school") {
        const body = await readJsonBody(req);
        if (!body) return badRequest(res, "Invalid JSON");
        const school = String(body.school || "");
        if (!SCHOOLS.includes(school)) return badRequest(res, "Pick a supported school");
        await db.updateUser(me.id, { school });
        me.school = school;
        return jsonRes(res, 200, { ok: true, user: safeUser(me) });
      }

      if (req.method === "GET" && url.pathname === "/api/questionnaire") {
        return jsonRes(res, 200, { ok: true, questionnaire: me.questionnaire || null });
      }

      if (req.method === "POST" && url.pathname === "/api/questionnaire") {
        const body = await readJsonBody(req);
        if (!body || typeof body.answers !== "object") return badRequest(res, "Invalid JSON");
        const answers = body.answers || {};
        const gender = String(body.gender || "").toLowerCase();
        if (gender !== "male" && gender !== "female") return badRequest(res, "Please select your gender (male or female)");
        const inRelationship = body.inRelationship === true;
        const cleaned = {};
        for (const [k, v] of Object.entries(answers)) {
          const n = Number(v);
          if (!Number.isFinite(n)) continue;
          cleaned[k] = Math.max(1, Math.min(5, Math.round(n)));
        }
        const questionnaire = { answers: cleaned, gender, inRelationship, completedAt: new Date().toISOString() };
        await db.updateUser(me.id, { questionnaire, excluded_from_matching: inRelationship });
        return jsonRes(res, 200, { ok: true, questionnaire });
      }

      if (req.method === "POST" && url.pathname === "/api/ship") {
        const body = await readJsonBody(req);
        if (!body) return badRequest(res, "Invalid JSON");
        const weekKey = currentWeekKey(new Date());
        const fromUserId = me.id;

        const aUsername = body.aUsername != null ? normalizeUsername(body.aUsername) : null;
        const bUsername = body.bUsername != null ? normalizeUsername(body.bUsername) : null;
        if (!(aUsername && bUsername)) return badRequest(res, "Provide aUsername and bUsername");

        const aRow = await db.getUserByUsername(aUsername);
        const bRow = await db.getUserByUsername(bUsername);
        if (!aRow || !bRow) return badRequest(res, "User not found");
        const aUser = dbUserToApi(aRow);
        const bUser = dbUserToApi(bRow);
        if (aUser.id === bUser.id) return badRequest(res, "Pick two different users");
        if (!aUser.school || aUser.school !== bUser.school) return badRequest(res, "Users must be in the same school pool");

        const exists = await db.shipExists(weekKey, fromUserId, aUser.id, bUser.id);
        if (exists) return jsonRes(res, 200, { ok: true, already: true });

        await db.createShip({
          id: newId("sh_"),
          weekKey,
          fromUserId,
          aUserId: aUser.id,
          bUserId: bUser.id,
          fromUsername: me.username,
          aUsername: aUser.username,
          bUsername: bUser.username,
          createdAt: new Date().toISOString()
        });
        return jsonRes(res, 200, { ok: true });
      }

      if (req.method === "GET" && url.pathname === "/api/users/search") {
        const qRaw = url.searchParams.get("q") || "";
        const q = normalizeUsername(qRaw);
        if (!me.school) return badRequest(res, "Missing school");
        if (!q) return jsonRes(res, 200, { ok: true, users: [] });

        const rows = await db.searchUsers(me.school, q);
        const users = rows.map(r => {
          const profile = typeof r.profile === "string" ? JSON.parse(r.profile) : (r.profile || {});
          return { id: r.id, username: r.username, displayName: profile.displayName || r.username };
        });
        return jsonRes(res, 200, { ok: true, users });
      }

      if (req.method === "GET" && url.pathname.startsWith("/api/users/") && url.pathname !== "/api/users/search") {
        const userId = decodeURIComponent(url.pathname.split("/api/users/")[1]);
        if (!userId) return badRequest(res, "Missing user id");
        const row = await db.getUserById(userId);
        if (!row) return jsonRes(res, 404, { ok: false, error: "User not found" });
        const u = dbUserToApi(row);
        if (u.school !== me.school) return jsonRes(res, 403, { ok: false, error: "Different school" });
        return jsonRes(res, 200, {
          ok: true,
          user: {
            id: u.id,
            username: u.username,
            displayName: u.profile?.displayName || u.username,
            bio: u.profile?.bio || "",
            grade: u.profile?.grade || "",
            interests: u.profile?.interests || "",
            photo: u.profile?.photoDataUrl || null,
            gender: u.questionnaire?.gender || ""
          }
        });
      }

      if (req.method === "GET" && url.pathname === "/api/users") {
        if (!me.school) return badRequest(res, "Missing school");
        const rows = await db.getSchoolUserList(me.school);
        const users = rows.map(r => {
          const profile = typeof r.profile === "string" ? JSON.parse(r.profile) : (r.profile || {});
          const q = typeof r.questionnaire === "string" ? JSON.parse(r.questionnaire) : (r.questionnaire || {});
          return {
            id: r.id,
            username: r.username,
            displayName: profile.displayName || r.username,
            grade: profile.grade || "",
            photo: profile.photoDataUrl || null,
            gender: q.gender || ""
          };
        });
        users.sort((a, b) => {
          const ga = a.gender === "female" ? 0 : a.gender === "male" ? 1 : 2;
          const gb = b.gender === "female" ? 0 : b.gender === "male" ? 1 : 2;
          if (ga !== gb) return ga - gb;
          return a.username.localeCompare(b.username);
        });
        return jsonRes(res, 200, { ok: true, school: me.school, users });
      }

      if (req.method === "GET" && url.pathname === "/api/ships/public") {
        const now = new Date();
        const weekKey = currentWeekKey(now);
        const school = me.school;
        if (!school) return badRequest(res, "Missing school");

        const schoolUsers = await db.getSchoolUsers(school);
        const schoolUserIds = schoolUsers.map(u => u.id);
        const shipPairs = await db.getPublicShips(weekKey, schoolUserIds);

        const pairs = [];
        for (const p of shipPairs) {
          const au = schoolUsers.find(u => u.id === p.aUserId);
          const bu = schoolUsers.find(u => u.id === p.bUserId);
          const aProfile = typeof au?.profile === "string" ? JSON.parse(au.profile) : (au?.profile || {});
          const bProfile = typeof bu?.profile === "string" ? JSON.parse(bu.profile) : (bu?.profile || {});
          const aQ = typeof au?.questionnaire === "string" ? JSON.parse(au.questionnaire) : (au?.questionnaire || {});
          const bQ = typeof bu?.questionnaire === "string" ? JSON.parse(bu.questionnaire) : (bu?.questionnaire || {});
          pairs.push({
            aUserId: p.aUserId,
            bUserId: p.bUserId,
            aDisplay: aProfile.displayName || au?.username || "unknown",
            bDisplay: bProfile.displayName || bu?.username || "unknown",
            aPhoto: aProfile.photoDataUrl || null,
            bPhoto: bProfile.photoDataUrl || null,
            aGender: aQ.gender || "",
            bGender: bQ.gender || "",
            votes: p.votes
          });
        }

        return jsonRes(res, 200, { ok: true, weekKey, school, pairs });
      }

      if (req.method === "GET" && url.pathname === "/api/admin/preview") {
        if (!me.isAdmin && !ADMIN_USERNAMES.includes(me.username)) return jsonRes(res, 403, { error: "Forbidden" });
        const weekKey = currentWeekKey(new Date());
        const matches = await db.getMatchesForWeek(weekKey);
        const released = await db.isDropReleased(weekKey);
        const apiMatches = [];
        for (const m of matches) {
          const aRow = await db.getUserById(m.a_user_id);
          const bRow = await db.getUserById(m.b_user_id);
          const aUser = dbUserToApi(aRow);
          const bUser = dbUserToApi(bRow);
          apiMatches.push({
            id: m.id,
            weekKey: m.week_key,
            school: m.school,
            score: m.score,
            userA: { id: aUser.id, username: aUser.username, displayName: aUser.profile?.displayName || aUser.username, photo: aUser.profile?.photoDataUrl },
            userB: { id: bUser.id, username: bUser.username, displayName: bUser.profile?.displayName || bUser.username, photo: bUser.profile?.photoDataUrl }
          });
        }
        return jsonRes(res, 200, { ok: true, matches: apiMatches, weekKey, released });
      }

      if (req.method === "POST" && url.pathname === "/api/admin/generate") {
        if (!me.isAdmin && !ADMIN_USERNAMES.includes(me.username)) return jsonRes(res, 403, { error: "Forbidden" });
        const weekKey = currentWeekKey(new Date());
        const changed = await generateMatchesForWeek(weekKey);
        return jsonRes(res, 200, { ok: true, changed });
      }

      if (req.method === "POST" && url.pathname === "/api/admin/delete-match") {
        if (!me.isAdmin && !ADMIN_USERNAMES.includes(me.username)) return jsonRes(res, 403, { error: "Forbidden" });
        const body = await readJsonBody(req);
        if (!body || !body.matchId) return badRequest(res, "Missing matchId");
        await db.deleteMatch(body.matchId);
        return jsonRes(res, 200, { ok: true });
      }

      if (req.method === "GET" && url.pathname === "/api/admin/search-users") {
        if (!me.isAdmin && !ADMIN_USERNAMES.includes(me.username)) return jsonRes(res, 403, { error: "Forbidden" });
        const q = (url.searchParams.get("q") || "").trim().toLowerCase();
        if (!q) return jsonRes(res, 200, { ok: true, users: [] });
        const rows = await db.searchAllUsers(q);
        const users = rows.map(r => {
          const profile = typeof r.profile === "string" ? JSON.parse(r.profile) : (r.profile || {});
          const quest = typeof r.questionnaire === "string" ? JSON.parse(r.questionnaire) : (r.questionnaire || {});
          return {
            username: r.username,
            displayName: profile.displayName || r.username,
            photo: profile.photoDataUrl || null,
            school: r.school || "",
            gender: quest.gender || ""
          };
        });
        return jsonRes(res, 200, { ok: true, users });
      }

      if (req.method === "GET" && url.pathname === "/api/admin/forced-matches") {
        if (!me.isAdmin && !ADMIN_USERNAMES.includes(me.username)) return jsonRes(res, 403, { error: "Forbidden" });
        const pending = await db.getPendingForcedMatches();
        const results = [];
        for (const fm of pending) {
          const aRow = await db.getUserById(fm.a_user_id);
          const bRow = await db.getUserById(fm.b_user_id);
          const aUser = dbUserToApi(aRow);
          const bUser = dbUserToApi(bRow);
          results.push({
            id: fm.id,
            userA: { id: aUser?.id, username: aUser?.username, displayName: aUser?.profile?.displayName || aUser?.username, photo: aUser?.profile?.photoDataUrl },
            userB: { id: bUser?.id, username: bUser?.username, displayName: bUser?.profile?.displayName || bUser?.username, photo: bUser?.profile?.photoDataUrl },
            createdAt: fm.created_at
          });
        }
        return jsonRes(res, 200, { ok: true, forcedMatches: results });
      }

      if (req.method === "POST" && url.pathname === "/api/admin/force-match") {
        if (!me.isAdmin && !ADMIN_USERNAMES.includes(me.username)) return jsonRes(res, 403, { error: "Forbidden" });
        const body = await readJsonBody(req);
        if (!body) return badRequest(res, "Invalid JSON");
        const aUsername = normalizeUsername(body.aUsername);
        const bUsername = normalizeUsername(body.bUsername);
        if (!aUsername || !bUsername) return badRequest(res, "Provide both usernames");
        if (aUsername === bUsername) return badRequest(res, "Pick two different users");
        const aRow = await db.getUserByUsername(aUsername);
        const bRow = await db.getUserByUsername(bUsername);
        if (!aRow) return badRequest(res, `User "${aUsername}" not found`);
        if (!bRow) return badRequest(res, `User "${bUsername}" not found`);
        const aUser = dbUserToApi(aRow);
        const bUser = dbUserToApi(bRow);
        if (!aUser.school || aUser.school !== bUser.school) return badRequest(res, "Both users must be in the same school");
        await db.createForcedMatch({
          id: newId("fm_"),
          aUserId: aUser.id,
          bUserId: bUser.id,
          createdAt: new Date().toISOString()
        });
        return jsonRes(res, 200, { ok: true });
      }

      if (req.method === "POST" && url.pathname === "/api/admin/delete-forced-match") {
        if (!me.isAdmin && !ADMIN_USERNAMES.includes(me.username)) return jsonRes(res, 403, { error: "Forbidden" });
        const body = await readJsonBody(req);
        if (!body || !body.id) return badRequest(res, "Missing id");
        await db.deleteForcedMatch(body.id);
        return jsonRes(res, 200, { ok: true });
      }

      if (req.method === "POST" && url.pathname === "/api/admin/clear") {
        if (!me.isAdmin && !ADMIN_USERNAMES.includes(me.username)) return jsonRes(res, 403, { error: "Forbidden" });
        const weekKey = currentWeekKey(new Date());
        await db.deleteMatchesForWeek(weekKey);
        await db.deleteDrop(weekKey);
        return jsonRes(res, 200, { ok: true });
      }

      if (req.method === "POST" && url.pathname === "/api/admin/release") {
        if (!me.isAdmin && !ADMIN_USERNAMES.includes(me.username)) return jsonRes(res, 403, { error: "Forbidden" });
        const weekKey = currentWeekKey(new Date());
        const existingMatches = await db.getMatchesForWeek(weekKey);
        if (existingMatches.length === 0) return badRequest(res, "Generate matches first before releasing the drop");
        await db.releaseDrop(weekKey);
        return jsonRes(res, 200, { ok: true });
      }

      if (req.method === "POST" && url.pathname === "/api/admin/unrelease") {
        if (!me.isAdmin && !ADMIN_USERNAMES.includes(me.username)) return jsonRes(res, 403, { error: "Forbidden" });
        const weekKey = currentWeekKey(new Date());
        await db.unreleaseDrop(weekKey);
        return jsonRes(res, 200, { ok: true });
      }

      if (req.method === "GET" && url.pathname === "/api/admin/excluded") {
        if (!me.isAdmin && !ADMIN_USERNAMES.includes(me.username)) return jsonRes(res, 403, { error: "Forbidden" });
        const rows = await db.getExcludedUsers();
        const users = rows.map(r => {
          const u = dbUserToApi(r);
          return { id: u.id, username: u.username, displayName: u.profile?.displayName || u.username, school: u.school || "", photo: u.profile?.photoDataUrl || null };
        });
        return jsonRes(res, 200, { ok: true, users });
      }

      if (req.method === "POST" && url.pathname === "/api/admin/exclude") {
        if (!me.isAdmin && !ADMIN_USERNAMES.includes(me.username)) return jsonRes(res, 403, { error: "Forbidden" });
        const body = await readJsonBody(req);
        if (!body?.username) return badRequest(res, "Provide username");
        const row = await db.getUserByUsername(normalizeUsername(body.username));
        if (!row) return badRequest(res, "User not found");
        await db.setUserExcluded(row.id, true);
        return jsonRes(res, 200, { ok: true });
      }

      if (req.method === "POST" && url.pathname === "/api/admin/include") {
        if (!me.isAdmin && !ADMIN_USERNAMES.includes(me.username)) return jsonRes(res, 403, { error: "Forbidden" });
        const body = await readJsonBody(req);
        if (!body?.userId) return badRequest(res, "Provide userId");
        await db.setUserExcluded(body.userId, false);
        return jsonRes(res, 200, { ok: true });
      }

      if (req.method === "GET" && url.pathname === "/api/school-matches") {
        if (!me.school) return badRequest(res, "Missing school");
        const now = new Date();
        const weekKey = currentWeekKey(now);
        const released = await db.isDropReleased(weekKey);
        if (!released) {
          return jsonRes(res, 200, { ok: true, status: "locked" });
        }
        const matches = await db.getMatchesForWeekAndSchool(weekKey, me.school);
        const results = [];
        for (const m of matches) {
          const uARow = await db.getUserById(m.a_user_id);
          const uBRow = await db.getUserById(m.b_user_id);
          const uA = dbUserToApi(uARow);
          const uB = dbUserToApi(uBRow);
          results.push({
            id: m.id,
            score: m.score,
            userA: { id: uA.id, username: uA.username, displayName: uA.profile?.displayName || uA.username, photo: uA.profile?.photoDataUrl },
            userB: { id: uB.id, username: uB.username, displayName: uB.profile?.displayName || uB.username, photo: uB.profile?.photoDataUrl }
          });
        }
        return jsonRes(res, 200, { ok: true, status: "revealed", matches: results, weekKey });
      }

      if (req.method === "GET" && url.pathname === "/api/match") {
        const now = new Date();
        const weekKey = currentWeekKey(now);
        const nextRevealAt = getNextTuesday9pm(now).toISOString();
        const released = await db.isDropReleased(weekKey);

        if (!released) {
          return jsonRes(res, 200, {
            ok: true,
            status: "locked",
            weekKey,
            nextRevealAt
          });
        }

        const matchRecord = await db.getUserMatch(weekKey, me.id);

        if (!matchRecord) {
          return jsonRes(res, 200, {
            ok: true,
            status: "none",
            weekKey,
            nextRevealAt
          });
        }

        const otherUserId = matchRecord.a_user_id === me.id ? matchRecord.b_user_id : matchRecord.a_user_id;
        const otherRow = await db.getUserById(otherUserId);
        const other = dbUserToApi(otherRow);
        const sharedTraits = computeSharedTraits(me, other);
        return jsonRes(res, 200, {
          ok: true,
          status: "ready",
          weekKey,
          nextRevealAt,
          match: {
            user: safeUser(other),
            phone: other?.contact?.phone || null,
            score: matchRecord.score,
            sharedTraits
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
        const otherRow = await db.getUserById(toUserId);
        if (!otherRow) return badRequest(res, "User not found");
        const other = dbUserToApi(otherRow);
        if (!me.school || me.school !== other.school) return badRequest(res, "Users must be in the same school pool");

        await db.createMessage({
          id: newId("msg_"),
          fromUserId: me.id,
          toUserId,
          text,
          createdAt: new Date().toISOString(),
          fromUsername: me.username,
          toUsername: other.username
        });
        return jsonRes(res, 200, { ok: true });
      }

      if (req.method === "GET" && url.pathname === "/api/messages/thread") {
        const withUserId = url.searchParams.get("withUserId") || "";
        const otherRow = await db.getUserById(withUserId);
        if (!otherRow) return badRequest(res, "User not found");
        const other = dbUserToApi(otherRow);
        if (!me.school || me.school !== other.school) return badRequest(res, "Users must be in the same school pool");

        const thread = await db.getThread(me.id, withUserId);
        const messages = thread.map(m => ({
          id: m.id,
          fromUserId: m.from_user_id,
          toUserId: m.to_user_id,
          text: m.text,
          createdAt: m.created_at
        }));
        return jsonRes(res, 200, { ok: true, withUser: safeUser(other), messages });
      }

      return notFound(res);
    }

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

db.runMigrations().then(() => {
  server.listen(PORT, "0.0.0.0", () => {
    console.log(`School Match running: http://0.0.0.0:${PORT}`);
  });
}).catch(err => {
  console.error("Migration failed:", err);
  process.exit(1);
});
