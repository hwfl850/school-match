# School Match

Campus matchmaking web app for large Pensacola-area high schools. Uses a **weekly drop model** — matches are revealed only when an admin releases the drop on Tuesday at 9 PM Central, not through continuous browsing or swiping.

## Schools (separate matching pools)

- Catholic High School
- Pensacola High School
- Washington High School
- Gulf Breeze High School
- Tate High School
- West Florida High School

## Features

- **Registration & Auth** — Username/password with DOB-based age verification (ages 13–19 only). Cookie-based sessions.
- **School selection** — Each school is a fully separate matching pool.
- **Compatibility questionnaire** — Research-style questions on values, interests, lifestyle, and relationship preferences.
- **Weekly Drops** — Admin generates matches, then manually releases the drop. Users see a countdown until Tuesday 9 PM Central. Once released, they see their match.
- **Compatibility scoring** — Score computed from questionnaire answer distance. Ships (community votes) add a bonus.
- **Ship feature** — Friends can vote to suggest pairs, which boosts match odds for that couple.
- **Profile & messaging** — Basic profile with photo upload (stored as base64). In-app messaging between matched users.
- **Admin dashboard** — Password-protected. Generate/release/pull back drops, force specific matches, exclude users, manage the user pool.

## Tech Stack

| Layer | Choice |
|---|---|
| Runtime | Node.js (no framework — raw `node:http`) |
| Language | JavaScript ESM (`"type": "module"`) |
| Frontend | Vanilla HTML/CSS/JS, no build step |
| Database | PostgreSQL via `pg` (Replit built-in / Neon-backed) |
| Auth | `crypto.scryptSync` passwords + cookie sessions |
| Timezone | `America/Chicago` (Central) — baked into npm scripts |

## Project Structure

```
school-match/
├── src/
│   ├── server.js              # All HTTP routing, API endpoints, business logic
│   ├── db.js                  # PostgreSQL query helpers (all DB access goes here)
│   └── tasks/
│       └── generate-weekly-matches.js  # Standalone match generation script
├── static/
│   ├── app.js                 # Shared client-side JS (all page init functions)
│   ├── app.css                # Global styles (dark theme, glassmorphism)
│   ├── login.html
│   ├── school.html
│   ├── questionnaire.html
│   ├── profile.html
│   ├── school-matches.html    # Weekly drops / match reveal page
│   ├── messages.html
│   ├── users.html             # Browse all users at your school
│   ├── ships.html             # View community ship votes
│   ├── user.html              # Individual user profile view
│   └── admin.html             # Admin dashboard (password-protected)
├── package.json
└── replit.md                  # Architecture notes & user preferences
```

## Environment Variables / Secrets

| Variable | Required | Description |
|---|---|---|
| `DATABASE_URL` | ✅ | PostgreSQL connection string |
| `ADMIN_PASSWORD` | ✅ | Password for the admin dashboard (`/admin.html`) |
| `SESSION_SECRET` | ✅ | Used for session cookie security |
| `PORT` | ❌ | HTTP port (defaults to 5000) |
| `NODE_ENV` | ❌ | Set to `production` to enable SSL for Postgres (`rejectUnauthorized: false`) |

## Running Locally

```sh
npm install
DATABASE_URL=<your_pg_url> ADMIN_PASSWORD=<password> npm run dev
```

Then open `http://localhost:5000`.

## npm Scripts

| Script | Command | Purpose |
|---|---|---|
| `npm run dev` | `TZ=America/Chicago node --watch src/server.js` | Development with auto-reload |
| `npm start` | `TZ=America/Chicago node src/server.js` | Production start |
| `npm run generate` | `TZ=America/Chicago node src/tasks/generate-weekly-matches.js` | Standalone match generation |

## Database Schema

All tables are created/migrated at server startup via `db.runMigrations()`.

```sql
users (
  id TEXT PRIMARY KEY,
  username TEXT UNIQUE,
  pass_salt TEXT,
  pass_hash TEXT,
  dob TEXT,
  school TEXT,
  profile JSONB,       -- { name, bio, photo (base64), pronouns }
  contact JSONB,       -- { instagram, snapchat }
  questionnaire JSONB, -- { gender, answers[], completedAt }
  excluded_from_matching BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMPTZ
)

sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT,
  created_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ
)

matches (
  id TEXT PRIMARY KEY,
  week_key TEXT,       -- e.g. "2025-W20"
  school TEXT,
  a_user_id TEXT,
  b_user_id TEXT,
  score FLOAT,
  created_at TIMESTAMPTZ
)

messages (
  id TEXT PRIMARY KEY,
  from_user_id TEXT,
  to_user_id TEXT,
  from_username TEXT,
  to_username TEXT,
  text TEXT,
  created_at TIMESTAMPTZ
)

ships (
  id TEXT PRIMARY KEY,
  week_key TEXT,
  from_user_id TEXT,
  a_user_id TEXT,
  b_user_id TEXT,
  from_username TEXT,
  a_username TEXT,
  b_username TEXT,
  created_at TIMESTAMPTZ
)

drops (
  week_key TEXT PRIMARY KEY,
  released BOOLEAN,
  released_at TIMESTAMPTZ
)

forced_matches (
  id TEXT PRIMARY KEY,
  a_user_id TEXT,
  b_user_id TEXT,
  used_in_week TEXT,
  created_at TIMESTAMPTZ
)
```

## API Reference

### Public
| Method | Path | Description |
|---|---|---|
| POST | `/api/register` | Register new user (username, password, dob) |
| POST | `/api/login` | Login (sets `sm_session` cookie) |
| POST | `/api/logout` | Clear session cookie |

### Authenticated User
| Method | Path | Description |
|---|---|---|
| GET | `/api/me` | Current user data |
| POST | `/api/school` | Set school |
| GET/POST | `/api/questionnaire` | Get or save questionnaire answers |
| POST | `/api/profile` | Update profile (name, bio, photo, pronouns, contact) |
| GET | `/api/match` | Get current week's match (only if drop released) |
| GET | `/api/school-matches` | All matches for your school this week |
| GET | `/api/users` | All users at your school |
| GET | `/api/users/search?q=` | Search users by username |
| GET | `/api/users/:id` | Get a user's public profile |
| POST | `/api/ship` | Vote to ship two users |
| GET | `/api/ships/public` | Get all ship votes for this week at your school |
| GET | `/api/messages/thread?with=` | Get message thread with a user |
| POST | `/api/messages/send` | Send a message |

### Admin (requires `sm_admin` cookie AND `isAdmin` user flag)
| Method | Path | Description |
|---|---|---|
| POST | `/api/admin/login` | Verify admin password, sets `sm_admin` cookie |
| GET | `/api/admin/preview` | Preview matches before releasing |
| POST | `/api/admin/generate` | Generate matches for this week |
| POST | `/api/admin/release` | Release this week's drop |
| POST | `/api/admin/unrelease` | Pull back the drop |
| POST | `/api/admin/clear` | Delete all matches for this week |
| GET | `/api/admin/search-users` | Search users for forced match |
| GET | `/api/admin/forced-matches` | List pending forced matches |
| POST | `/api/admin/force-match` | Lock in a specific pair |
| POST | `/api/admin/delete-forced-match` | Remove a forced match |
| GET | `/api/admin/excluded` | List excluded users |
| POST | `/api/admin/exclude` | Exclude a user from matching |
| POST | `/api/admin/include` | Re-include an excluded user |

## Admin Access

The admin dashboard (`/admin.html`) has **two layers** of protection:

1. **Server-level password gate** — Anyone navigating to `/admin.html` is intercepted by the server and shown a password prompt. The page HTML is never sent without the correct `ADMIN_PASSWORD`. Successful auth sets an `sm_admin` cookie valid for 24 hours.
2. **User-level admin flag** — API endpoints additionally check that the logged-in user is in the `ADMIN_USERNAMES` list (`["admin", "hwhite"]`) or has `isAdmin: true`.

## Matching Logic

1. Fetch all users for a school who have completed the questionnaire
2. Filter out users with `excluded_from_matching = TRUE`
3. Apply any admin-forced pairs first (marks them as `used_in_week`)
4. Score remaining users using compatibility formula:
   ```
   compatibility = average over questions of: (4 - abs(a_answer - b_answer)) / 4
   ship_bonus = ship_votes * 5.759
   final_score = compatibility + ship_bonus
   ```
5. Greedily assign highest-scoring opposite-gender pairs (male-female only)
6. Store results in `matches` table; users can't see them until admin releases the drop

## Known Limitations / Things That Can Break

- **Photo storage**: Profile photos are stored as base64 strings in the database. Large photos can make the DB row huge; there's a client-side 4 MB cap but it's not enforced server-side.
- **No transactions on match generation**: If two admins click "Generate" simultaneously, duplicate matches could be inserted. Always clear before regenerating.
- **Gender binary only**: Matching only pairs opposite genders (male/female). Same-sex or non-binary matching is not supported.
- **Timezone is hard-coded**: The `TZ=America/Chicago` in npm scripts controls when "Tuesday 9 PM" fires. If the server runs without this env var, times will be wrong.
- **Admin usernames are hard-coded**: `ADMIN_USERNAMES = ["admin", "hwhite"]` in `server.js`. Adding a new admin requires a code change.
- **SSL in production**: `NODE_ENV=production` must be set or the Postgres connection will fail on Neon/Replit's SSL-required endpoints.
- **Sessions never auto-cleaned**: Old expired sessions remain in the DB. A cron job to delete `WHERE expires_at < NOW()` would help at scale.
