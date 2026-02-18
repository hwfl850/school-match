import pg from "pg";

const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.NODE_ENV === "production" ? { rejectUnauthorized: false } : false
});

export async function query(text, params) {
  return pool.query(text, params);
}

export async function getClient() {
  return pool.connect();
}

export async function getUserByToken(token) {
  const res = await query(
    `SELECT u.* FROM users u JOIN sessions s ON s.user_id = u.id WHERE s.token = $1 AND s.expires_at > NOW()`,
    [token]
  );
  return res.rows[0] || null;
}

export async function getUserByUsername(username) {
  const res = await query(`SELECT * FROM users WHERE username = $1`, [username]);
  return res.rows[0] || null;
}

export async function getUserById(id) {
  const res = await query(`SELECT * FROM users WHERE id = $1`, [id]);
  return res.rows[0] || null;
}

export async function createUser(user) {
  const res = await query(
    `INSERT INTO users (id, username, pass_salt, pass_hash, dob, school, profile, contact, questionnaire, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
    [user.id, user.username, user.passSalt, user.passHash, user.dob, user.school,
     JSON.stringify(user.profile || {}), JSON.stringify(user.contact || {}),
     user.questionnaire ? JSON.stringify(user.questionnaire) : null,
     user.createdAt || new Date().toISOString()]
  );
  return res.rows[0];
}

export async function updateUser(id, fields) {
  const sets = [];
  const vals = [];
  let idx = 1;
  for (const [k, v] of Object.entries(fields)) {
    sets.push(`${k} = $${idx}`);
    vals.push(typeof v === "object" && v !== null ? JSON.stringify(v) : v);
    idx++;
  }
  vals.push(id);
  await query(`UPDATE users SET ${sets.join(", ")} WHERE id = $${idx}`, vals);
}

export async function createSession(token, userId, expiresAt) {
  await query(
    `INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES ($1, $2, NOW(), $3)`,
    [token, userId, expiresAt]
  );
}

export async function deleteSession(token) {
  await query(`DELETE FROM sessions WHERE token = $1`, [token]);
}

export async function createShip(ship) {
  await query(
    `INSERT INTO ships (id, week_key, from_user_id, a_user_id, b_user_id, from_username, a_username, b_username, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [ship.id, ship.weekKey, ship.fromUserId, ship.aUserId, ship.bUserId, ship.fromUsername || null, ship.aUsername || null, ship.bUsername || null, ship.createdAt || new Date().toISOString()]
  );
}

export async function shipExists(weekKey, fromUserId, aUserId, bUserId) {
  const res = await query(
    `SELECT 1 FROM ships WHERE week_key = $1 AND from_user_id = $2
     AND ((a_user_id = $3 AND b_user_id = $4) OR (a_user_id = $4 AND b_user_id = $3))`,
    [weekKey, fromUserId, aUserId, bUserId]
  );
  return res.rows.length > 0;
}

export async function getPublicShips(weekKey, schoolUserIds) {
  if (schoolUserIds.length === 0) return [];
  const res = await query(
    `SELECT LEAST(a_user_id, b_user_id) AS pair_a, GREATEST(a_user_id, b_user_id) AS pair_b, COUNT(*) as votes
     FROM ships
     WHERE week_key = $1 AND a_user_id = ANY($2) AND b_user_id = ANY($2)
     GROUP BY pair_a, pair_b
     ORDER BY votes DESC LIMIT 50`,
    [weekKey, schoolUserIds]
  );
  return res.rows.map(row => ({
    aUserId: row.pair_a,
    bUserId: row.pair_b,
    votes: Number(row.votes)
  }));
}

export async function getShipVotesForWeek(weekKey) {
  const res = await query(
    `SELECT LEAST(a_user_id, b_user_id) AS pair_a, GREATEST(a_user_id, b_user_id) AS pair_b, COUNT(*) as votes
     FROM ships
     WHERE week_key = $1
     GROUP BY pair_a, pair_b`,
    [weekKey]
  );
  const map = {};
  for (const row of res.rows) {
    const key = row.pair_a + "|" + row.pair_b;
    map[key] = Number(row.votes);
  }
  return map;
}

export async function getMatchesForWeek(weekKey) {
  const res = await query(`SELECT * FROM matches WHERE week_key = $1`, [weekKey]);
  return res.rows;
}

export async function getMatchesForWeekAndSchool(weekKey, school) {
  const res = await query(`SELECT * FROM matches WHERE week_key = $1 AND school = $2`, [weekKey, school]);
  return res.rows;
}

export async function getUserMatch(weekKey, userId) {
  const res = await query(
    `SELECT * FROM matches WHERE week_key = $1 AND (a_user_id = $2 OR b_user_id = $2)`,
    [weekKey, userId]
  );
  return res.rows[0] || null;
}

export async function deleteMatch(matchId) {
  await query(`DELETE FROM matches WHERE id = $1`, [matchId]);
}

export async function insertMatch(match) {
  await query(
    `INSERT INTO matches (id, week_key, school, a_user_id, b_user_id, score, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [match.id, match.weekKey, match.school, match.aUserId, match.bUserId, match.score, match.createdAt || new Date().toISOString()]
  );
}

export async function deleteMatchesForWeek(weekKey) {
  await query(`DELETE FROM matches WHERE week_key = $1`, [weekKey]);
}

export async function getSchoolUsers(school) {
  const res = await query(`SELECT * FROM users WHERE school = $1`, [school]);
  return res.rows;
}

export async function getSchoolUsersWithQuestionnaire(school) {
  const res = await query(`SELECT * FROM users WHERE school = $1 AND questionnaire IS NOT NULL`, [school]);
  return res.rows;
}

export async function getAllSchools() {
  const res = await query(`SELECT DISTINCT school FROM users WHERE school IS NOT NULL`);
  return res.rows.map(r => r.school);
}

export async function searchUsers(school, q) {
  const res = await query(
    `SELECT id, username, profile FROM users WHERE school = $1 AND username LIKE $2 ORDER BY username LIMIT 12`,
    [school, `%${q}%`]
  );
  return res.rows;
}

export async function searchAllUsers(q) {
  const res = await query(
    `SELECT id, username, school, profile, questionnaire FROM users WHERE username LIKE $1 OR LOWER(profile->>'displayName') LIKE $1 ORDER BY username LIMIT 15`,
    [`%${q}%`]
  );
  return res.rows;
}

export async function getSchoolUserList(school) {
  const res = await query(
    `SELECT id, username, profile, questionnaire FROM users WHERE school = $1 ORDER BY username LIMIT 500`,
    [school]
  );
  return res.rows;
}

export async function createMessage(msg) {
  await query(
    `INSERT INTO messages (id, from_user_id, to_user_id, text, created_at, from_username, to_username)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [msg.id, msg.fromUserId, msg.toUserId, msg.text, msg.createdAt || new Date().toISOString(), msg.fromUsername || null, msg.toUsername || null]
  );
}

export async function getThread(userId, withUserId) {
  const res = await query(
    `SELECT * FROM messages WHERE (from_user_id = $1 AND to_user_id = $2) OR (from_user_id = $2 AND to_user_id = $1)
     ORDER BY created_at ASC LIMIT 80`,
    [userId, withUserId]
  );
  return res.rows;
}

export async function getDrop(weekKey) {
  const res = await query(`SELECT * FROM drops WHERE week_key = $1`, [weekKey]);
  return res.rows[0] || null;
}

export async function releaseDrop(weekKey) {
  await query(
    `INSERT INTO drops (week_key, released, released_at) VALUES ($1, TRUE, NOW())
     ON CONFLICT (week_key) DO UPDATE SET released = TRUE, released_at = NOW()`,
    [weekKey]
  );
}

export async function unreleaseDrop(weekKey) {
  await query(
    `INSERT INTO drops (week_key, released, released_at) VALUES ($1, FALSE, NULL)
     ON CONFLICT (week_key) DO UPDATE SET released = FALSE, released_at = NULL`,
    [weekKey]
  );
}

export async function deleteDrop(weekKey) {
  await query(`DELETE FROM drops WHERE week_key = $1`, [weekKey]);
}

export async function isDropReleased(weekKey) {
  const drop = await getDrop(weekKey);
  return drop?.released === true;
}

export async function createForcedMatch(fm) {
  await query(
    `INSERT INTO forced_matches (id, a_user_id, b_user_id, created_at) VALUES ($1, $2, $3, $4)`,
    [fm.id, fm.aUserId, fm.bUserId, fm.createdAt || new Date().toISOString()]
  );
}

export async function getPendingForcedMatches() {
  const res = await query(`SELECT * FROM forced_matches WHERE used_in_week IS NULL ORDER BY created_at`);
  return res.rows;
}

export async function markForcedMatchUsed(id, weekKey) {
  await query(`UPDATE forced_matches SET used_in_week = $1 WHERE id = $2`, [weekKey, id]);
}

export async function deleteForcedMatch(id) {
  await query(`DELETE FROM forced_matches WHERE id = $1`, [id]);
}

export async function runMigrations() {
  await query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS excluded_from_matching BOOLEAN DEFAULT FALSE`);
}

export async function getExcludedUsers() {
  const res = await query(`SELECT * FROM users WHERE excluded_from_matching = TRUE ORDER BY username`);
  return res.rows;
}

export async function setUserExcluded(userId, excluded) {
  await query(`UPDATE users SET excluded_from_matching = $1 WHERE id = $2`, [excluded, userId]);
}
