# School Match

## Overview

School Match is a campus matchmaking prototype for large Pensacola-area high schools. Unlike typical dating/matching apps, it uses a **weekly drop model** — matches are revealed every Tuesday at 9:00 PM Central Time, not through continuous browsing or swiping.

Each of 5 supported high schools (Catholic, Pensacola, Washington, Gulf Breeze, Tate) operates as a separate matching pool. Users complete a research-style compatibility questionnaire, and the system generates one match per user per week based on compatibility scoring. A "Ship" feature lets friends suggest pairs, which boosts match odds.

This is a local prototype using JSON file persistence, intended for product exploration rather than production deployment.

## User Preferences

Preferred communication style: Simple, everyday language.

## System Architecture

### Backend
- **Runtime:** Node.js (pure, no frameworks — uses `node:http` directly)
- **Language:** JavaScript ESM modules (`"type": "module"` in package.json)
- **Server:** Single `server.js` file handling all HTTP routing, API endpoints, static file serving, and business logic
- **Port:** Defaults to 5000 (configurable via `PORT` env var)
- **Timezone:** Explicitly set to `America/Chicago` (Central Time) via `TZ` environment variable in npm scripts, since the Tuesday 9 PM drop time is Central

### Frontend
- **Architecture:** Multi-page application (MPA) with vanilla HTML/CSS/JS — no build step, no framework
- **Pages:** `login.html`, `school.html`, `questionnaire.html`, `profile.html`, `reveal.html`, `messages.html`, `users.html`
- **Shared code:** Single `app.js` with utility functions (`api()` fetch wrapper, auth checks, countdown formatting) and `app.css` for styling
- **Design:** Dark theme with glassmorphism-inspired cards, gradient backgrounds, and pill-style navigation
- **API communication:** JSON REST endpoints under `/api/` path, using `fetch()` with credentials

### Data Storage
- **Persistence:** Single JSON file at `data/db.json` — no database
- **Schema collections:** `users`, `sessions`, `ships`, `matches`, `messages`
- **Read/write pattern:** Synchronous `readFileSync`/`writeFileSync` on every operation (acceptable for prototype, not production-ready)
- **Data directory:** Auto-created on first run via `ensureDb()`

### Authentication & Sessions
- **Registration:** Username/password with DOB-based age verification (ages 13–19 only)
- **Password hashing:** Node.js `crypto.scryptSync` with `timingSafeEqual` for comparison
- **Sessions:** Random token cookies stored in the `sessions` array in `db.json`
- **Auth guard:** Client-side `requireAuth()` function redirects to login page; server validates session cookie on API calls

### Match Generation
- **Separate script:** `tasks/generate-weekly-matches.js` runs independently (via `npm run generate`)
- **Weekly cycle:** Matches are keyed by the most recent Tuesday date; countdown locks reveal until Tuesday 9 PM Central
- **Compatibility:** Score computed from questionnaire answers; "Ship" votes from friends add a bonus to pair scores
- **School pools:** Matching happens strictly within each school's user pool

### Key Design Decisions
1. **Weekly drops instead of continuous browsing** — Creates anticipation and reduces addictive swiping patterns. The tradeoff is lower engagement frequency but potentially deeper connections.
2. **School-separated pools** — Keeps matching relevant to real-life social circles. Limits pool size but increases likelihood users actually know or can meet their match.
3. **No framework/no build step** — Fastest possible iteration for a prototype. Easy to understand and modify. Would need to be rebuilt for production scale.
4. **JSON file storage** — Zero setup required, perfect for prototyping. Cannot handle concurrent writes safely or scale beyond a single server.

## External Dependencies

- **None.** The project has zero npm dependencies — it uses only Node.js built-in modules (`node:http`, `node:fs`, `node:crypto`, `node:path`, `node:url`). The `package-lock.json` confirms an empty dependency tree.
- **No database** — uses filesystem JSON storage
- **No external APIs or services** — fully self-contained
- If scaling this project, consider adding: a proper database (PostgreSQL with Drizzle ORM would fit well), Express or similar HTTP framework, and a scheduled task runner (cron or similar) for weekly match generation.