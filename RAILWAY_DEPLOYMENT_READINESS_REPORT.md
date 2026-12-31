# Railway Deployment Readiness & Performance Optimization Report

**Application:** Transport Systems — Fleet Safety & DOT Compliance Portal  
**Audit Date:** 2026-12-31  
**Audit Scope:** Stage 1 (Read-Only Inspection), Stage 2 (Audit & Risk Identification), Stage 3 (Minimum Necessary Changes Proposal)  
**Code Changes Made:** **None.** Zero existing application files, database files, or configurations were modified during this audit.  
**Railway Deployment Tested:** **No.** No live Railway deployment has been performed yet.

---

## 1. Executive Summary

Your application is a **full-stack TypeScript/React + Express portal** that can run efficiently on **Railway's Free Plan ($0/mo with $5/mo usage credit, 0.5 GB RAM, 1 vCPU, 0.5 GB persistent volume)** or **Hobby Plan ($5/mo base with $5/mo credit, up to 5 GB volume)**—**provided a small set of critical blockers are resolved first**.

| Priority | Status | Finding |
| :--- | :--- | :--- |
| **Data Safety** | **Action Required** | `data/portal-db.json` path is hardcoded to `./data/` instead of a configurable `DATA_DIR` env var for a Railway Persistent Volume. Also, `data/` is **not** in `.gitignore` (risk of committing user password hashes and MFA secrets to Git). |
| **Security** | **Critical** | `public/assets/aistudio/` contains **~1.8 MB of unreferenced legacy source files** (`app_eadbd910.py`, `dot_audit_service_df15b7e4.py`, HTML dumps, 16+ internal `.md` reports, and screenshots) that Vite copies into `dist/` and **Express serves publicly over HTTP**. |
| **Build & Boot** | **Critical** | `package.json` runs `"start": "node server.ts"` (no compiled JS output) and uses `bun.lock` with no `package-lock.json`. Unless `NODE_ENV=production` is explicitly set and Node 22.18+ (or Bun) is selected, startup will fail or attempt to load Vite dev middleware in production. |
| **RAM (512 MB)** | **High Risk** | `server/store.ts` keeps the entire JSON database (including up to **40 full `auditRuns` snapshots**) in RAM and synchronously calls `JSON.stringify(db)` + `writeFileSync` + `renameSync` on **every** mutation (including chat messages, logins, and session `last_seen_at` pings). |
| **Sleep / Cost** | **High Risk** | `TeamChatWidget.tsx` polls `/api/chat` every **15 seconds even when closed** (4s when open). Even a single open browser tab prevents Railway's Free Plan from sleeping after 5–10 minutes of inactivity, exhausting the $5/mo credit on idle RAM. |
| **Auth on Restart** | **Medium Risk** | `server/auth.ts` generates a random `LOCAL_SESSION_SECRET` on every boot when `SESSION_SECRET` is unset, logging out all username/password users on every deploy or sleep/wake cycle. Google Sign-In also requires adding the Railway domain to Firebase Authorized Domains. |
| **Frontend Size** | **Medium Risk** | Production JS bundle (`dist/assets/index-C1yJEJSV.js`) is **1.1 MB uncompressed** (49 KB CSS) with **zero code splitting** (`React.lazy`) and no HTTP gzip/brotli compression or immutable cache headers. |

**Bottom line:** You do **not** need PostgreSQL, Redis, or any paid add-ons for your current dataset size (`11 KB` local JSON DB + Cloud Firestore for the Universal Work Database).

---

## 2. Current Application Architecture (Stage 1 Findings)

### Stack & Runtime
- **Frontend:** React 19 + TypeScript + Vite 8 + Tailwind CSS v4 (`@tailwindcss/vite`) + `lucide-react`
- **Backend:** Express 4 (`server.ts`, 1,580 lines) + `server/` modules (11 files, ~237 KB total source)
- **Package Manager / Lockfile:** `bun.lock` present (no `package-lock.json`)
- **Node Environment Tested Locally:** `Node v22.24.0` (`process.features.typescript === "strip"`), `npm 10.9.9`, `bun` installed
- **Type Check Result (`npx tsc --noEmit`):** Passed with **0 errors**
- **Existing Build Output (`dist/`):** `3.1 MB` total (`1.1 MB` JS bundle + `49 KB` CSS + `1.1 KB` `index.html` + `2.0 MB` `dist/assets/aistudio/`)
- **Git Repository Status:** Not initialized in workspace (`No git repo`) — initialize Git and create a backup branch before modifying anything.

### Existing Application Features (All Preserved)
1. **Authentication & Security:** Dual auth via Firebase Google Sign-In (RS256 JWKS verification in `server/auth.ts`) and local username/password (`scrypt` + optional RFC 6238 TOTP MFA + HS256 JWT sessions). RBAC roles (`admin`, `auditor`, `viewer`), permission matrix, login history, security audit log, active session revocation, sanitized JSON backup export.
2. **Fleet Compliance & Daily Audit:** Live GoMotive API integration (`server/motiveClient.ts`, `server/auditEngine.ts`) for daily ELD/HOS/DVIR audits, GPS breadcrumb matching, reviewer assignments, action tracking, and Excel export (`exceljs`).
3. **DOT Logbook Audit:** Multi-day audit sessions, BOL Details CSV upload/parsing, Fuel Transactions PDF/CSV upload/parsing (`unpdf`), automated cross-checks, background session refresh, Excel export.
4. **Driver Docs Expiry:** Read-only Gmail API parsing (`node-html-parser`) using the signed-in user's Google OAuth token (held in memory only), Motive driver profile fallback, reminders (max 3/doc), renewal status tracking.
5. **Local Profiles, PC Status, Yard Overstay Alerts, ELD Disconnects:** Live Motive queries + Motive Disconnects Detail CSV import + yard geofence tracking.
6. **HOS & DVIR Review:** Motive log suggestions read/create/approve + review audit trail.
7. **Team Chat:** Polling-based widget (`/api/chat`, capped at 500 messages in `portal-db.json`).
8. **Universal Work Database (Admin Only, Cloud Firestore):** `work_items`, immutable `versions` subcollection, `work_timeline`, `work_backups`, `work_ai_summaries`, and optional Firebase Storage attachments (50 MB max). Includes server-side Gemini AI helpers (`server/workAi.ts`, `@google/genai`, model `gemini-helium`).

### Background Jobs & Processes
- **No cron jobs, Redis queues, or separate worker processes.**
- Only on-demand in-process async promises exist:
  - `activeAuditPromises` map in `server.ts` (Daily Audit refresh jobs)
  - `activeDotRuns` set + `dotJobProgress` map in `server/dotAuditService.ts` (DOT session refresh jobs)
- Note: These in-memory job maps reset on container restart/sleep (already persisted as `state` inside `portal-db.json`, though an interrupted `running` job would stay marked `running` until re-triggered).

### External API Integrations
| Service | Where Used | Auth | Timeout | Retry / Rate-Limit |
| :--- | :--- | :--- | :--- | :--- |
| **GoMotive API** | `server/motiveClient.ts` | `GOMOTIVE_API_KEY` or `MOTIVE_OAUTH_TOKEN` | Yes (`AbortController`, 8s–25s) | Yes (max 2 retries, respects `Retry-After`, max concurrency 4–8) |
| **Gmail API** | `server/gmailParser.ts` | Client Bearer header (`X-Gmail-Access-Token`) | **Missing** | None (fails gracefully with status object) |
| **Google Firebase Auth JWKS** | `server/auth.ts` | Public Google JWK URL | `jose` default | Cached JWKS |
| **Firebase Firestore & Storage** | `src/lib/firebase.ts`, `src/lib/workArchive.ts` | Client Firebase Auth (`firebase-applet-config.json`) | SDK default | SDK default |
| **Gemini API** | `server/workAi.ts` | `GEMINI_API_KEY` | **No explicit timeout** | None (errors return 502/503 JSON cleanly) |

---

## 3. Verified Railway Plan Limits & Pricing (2025/2026)

Verified from Railway's official pricing/docs (`railway.com`):

| Feature | Free Plan ($0/mo) | Free Trial (30 days) | Hobby Plan ($5/mo) | Pro Plan ($20/mo) |
| :--- | :--- | :--- | :--- | :--- |
| **Included Usage Credit** | **$5/month** (resets monthly, no rollover) | $5 one-time | **$5/month** | $20/month |
| **Max Projects / Services** | 1 project, up to 3 services | Limited | Multiple projects | Team workspace |
| **CPU per Service** | Up to **1 vCPU** | Up to 2 vCPU | Up to 48 vCPU | Up to 1,000 vCPU |
| **RAM per Service** | Up to **0.5 GB (512 MB)** | Up to 1 GB | Up to 48 GB | Up to 1 TB |
| **Ephemeral Disk** | 1 GB | 1 GB | 100 GB | 100 GB |
| **Persistent Volume** | **1 volume, 0.5 GB max** | 1 volume, 0.5 GB max | 10 volumes, up to 5 GB | Up to 1 TB |
| **Replicas** | 1 | 2 | 6 | 42 |
| **Sleep Behavior** | **Serverless sleep after 5–10 min inactivity**; wakes on next request | — | Optional | Optional |

### Usage Rates (Billed Per Second)
- **RAM:** ~$10 / GB-month (~$0.00000386 / GB-sec) — billed on **active usage**, not limit
- **CPU:** ~$20 / vCPU-month (~$0.00000772 / vCPU-sec)
- **Persistent Volume:** ~$0.15 / GB-month (~$0.00000006 / GB-sec)
- **Network Egress:** $0.05 / GB (ingress is free)
- **Builds & HTTP Requests:** Free

### Expected Monthly Cost Estimate
- **Free Plan ($0/mo target):** Achievable **only if** idle polling (`TeamChatWidget`) stops preventing sleep.
  - Active 8–10 hrs/day at ~180–250 MB RAM ≈ **$0.70–$1.10/mo** RAM + negligible CPU + **$0.075/mo** (0.5 GB volume) + <$0.10 egress → **~$1.00–$1.50/mo** (well inside the **$5/mo free credit**).
  - *Warning:* If left awake 24/7 (e.g., due to 15s chat polling from an open tab) at 300–500 MB RAM, idle RAM alone is **$3.00–$5.00/mo**, which risks exhausting the $5 credit and pausing the service until the next billing cycle.
- **Recommended Upgrade Path:** If you need zero sleep delay or >0.5 GB local volume later, move to **Hobby ($5/mo base with $5 included credit)**.

---

## 4. Database, Persistence & File Storage Audit

### Database Inventory (Two Separate Systems)
1. **Local JSON File Store (`data/portal-db.json`):**
   - **Current Size:** **11 KB**
   - **Current Contents:** `users` (14), `reviewers` (8), `auditRefreshJobs` (2), `driverDocMessages` (1), `gmailSyncState` (2 keys), `roles` (3). All other collections (`auditRuns`, `dotAuditSessions`, `dotAuditFindings`, `teamChatMessages`, `securityAuditLogs`, `loginHistory`, `activeSessions`, etc.) are currently empty (`0`).
   - **Projected Growth Risk:** Even though current size is 11 KB, `saveAuditRun()` retains up to **40 full daily audit payloads** inside `portal-db.json`. For a large fleet (1–3 MB per daily report), 40 snapshots = **40–120 MB** in a single JSON file, loaded permanently in RAM and rewritten synchronously on every mutation!
   - **Persistence Verdict:** Keep the existing JSON store for now (**no destructive migration to PostgreSQL needed**), **mount a Railway Persistent Volume at `/data`** (0.5 GB Free tier is sufficient if audit snapshots are split/offloaded or capped), and set `DATA_DIR=/data`. Note: **Railway volumes lock deployments to 1 replica** (expected on Free plan).
   - **SQLite vs. JSON vs. PostgreSQL:** You do **not** currently use SQLite or PostgreSQL. A migration plan to PostgreSQL is **not** required today; revisit only if your team exceeds ~20 concurrent users, `portal-db.json` grows past ~25 MB, or you need multi-replica horizontal scaling. (Adding Railway PostgreSQL adds ~+$1–$3/mo in active RAM/storage usage.)

2. **Cloud Firestore + Firebase Storage (Universal Work Database):**
   - **Project ID:** `gen-lang-client-0279260471`
   - **Database ID:** `ai-studio-transportsystems-3a26bbd7-a432-4766-9087-c7adea7f2085`
   - **Storage Bucket:** `gen-lang-client-0279260471.firebasestorage.app`
   - Already cloud-hosted and persistent — **unaffected by Railway container restarts or redeploys**.
   - **Important:** `firestore.rules` is well-structured (strict `email_verified`, `ownerId` scoping, immutable audit trail/versions, no client hard deletes, payload size bounds). Continue reviewing and hardening rules before sharing broadly, and verify Firebase Storage rules in the Firebase console (notice `workArchive.ts` gracefully warns if Storage denies uploads).

### File Uploads & Document Storage Audit
- **DOT Audit BOL CSV & Fuel PDF/CSV uploads (`/api/dot-audit/sessions/:id/files/*`):** Decoded from base64 JSON in memory (`10mb` body parser limit, `5 MB` decoded file cap), parsed immediately (`parseBolCsv` / `unpdf`), and **only parsed structured rows** are saved inside `portal-db.json` (`dotSessionDocs`). Original raw uploaded files are **not** stored on disk.
- **Disconnects Detail CSV (`/api/disconnects/import-csv`):** Same pattern — parsed in memory, only metrics (`disconnect_odometer`, `total_disconnect_distance`) saved in `portal-db.json`.
- **Work Archive attachments (`src/lib/workArchive.ts`):** Uploaded directly from browser to **Firebase Storage** (50 MB max). Does not pass through Railway RAM or disk!
- **Note on Railway Volume Permissions:** Ensure the container user has write permissions to the mounted volume directory (`DATA_DIR`).

### Backup & Recovery Procedure
1. **Before any change or deploy:** Copy `data/portal-db.json` to an off-server encrypted backup location.
2. **Existing built-in backups:**
   - Admin UI → `GET /api/security/export-backup` (exports sanitized JSON; *excludes* password hashes, MFA secrets, and raw tokens).
   - Work Archive → Automatic daily Firestore/Storage backup snapshot + manual JSON export/import.
3. **Full DR backup for `portal-db.json` (including local credentials):** Periodically download the raw file from the Railway Volume (via Railway CLI `railway run` / SSH or scheduled off-volume copy) into encrypted storage, because the sanitized API backup cannot restore local password hashes or MFA secrets.

---

## 5. Deployment Compatibility & Security Findings

### Critical Issues
1. **Public exposure of legacy files in `public/assets/aistudio/`** (Security + Bandwidth)
   - Only **2** files in `public/assets/aistudio/` are referenced by the app:
     - `Logo_50306402.png` (12 KB)
     - `thumb-1920-1390014_31f8ee24.jpg` (184 KB)
   - All other **37+ files (~1.8 MB)** — including `app_eadbd910.py` (262 KB), `dot_audit_service_df15b7e4.py` (18 KB), `dashboard_fec03702.html` (269 KB), `dot_logbook_audit_8cd364ac.html` (32 KB), `login_cf4a407f.html`, `users_e9337d16.html`, `requirements_35d6d352.txt`, 16+ internal `STAGE_*.md` reports, and screenshots — are copied verbatim to `dist/assets/aistudio/` and **served publicly without auth**!
2. **Missing `data/` in `.gitignore`** (Security / Credential Leak)
   - If you push this project to GitHub to deploy on Railway, `data/portal-db.json` (containing local user emails, scrypt password hashes, and TOTP MFA secrets) will be committed unless added to `.gitignore`.
3. **Ephemeral `SESSION_SECRET` fallback** (`server/auth.ts:36-39`)
   - Without `SESSION_SECRET` configured in Railway Variables, every deploy or sleep/wake generates a new random secret and invalidates all active local user sessions. (Fail fast or warn loudly in production if missing.)
4. **Startup / Runtime Compatibility (`package.json` & `bun.lock`)**
   - `package.json` has `"start": "node server.ts"` with no `engines` field and no compiled server bundle.
   - `vite`, `@vitejs/plugin-react`, `@tailwindcss/vite` are under `dependencies` instead of `devDependencies`.
   - `bun.lock` exists with no `package-lock.json`; Railway's builder (Railpack/Nixpacks) may install with Bun while running `node server.ts`.
   - Must ensure `NODE_ENV=production` is set so `server.ts` does **not** try to import `vite` middleware.
5. **No Graceful Shutdown (`SIGTERM` / `SIGINT`)**
   - `app.listen(...)` return value isn't stored and no `SIGTERM` handler closes HTTP connections cleanly during Railway rolling deploys or sleep transitions.
6. **Missing `app.set('trust proxy', 1)`**
   - Behind Railway's reverse proxy, Express should trust the first proxy hop so `req.ip` and forwarded headers work reliably. (Note: `extractClientIp` already reads `x-forwarded-for` first, which can be spoofed unless validated carefully behind a trusted proxy.)

### Performance Findings (512 MB RAM & Free Credit Target)
1. **Continuous Background Polling Prevents Railway Free Plan Sleep**
   - `TeamChatWidget.tsx:50` runs `setInterval(() => poll(false), open ? 4000 : 15000)` unconditionally, even when the chat panel is closed or the browser tab is hidden (`document.hidden`).
   - Also check `App.tsx` startup: after login it immediately fires **7 concurrent API requests** (`/api/reviewers`, `/api/driver-docs-expiry`, `/api/audit`, `/api/yard-overstay`, `/api/pc-status`, `/api/drivers`, `/api/disconnects`) plus **4 Firestore queries** for admins, and triggers a full `buildFleetAudit` if today's run isn't cached.
2. **Synchronous Full-DB Rewrites & Snapshot Bloat (`server/store.ts`)**
   - Keeping 40 full `auditRuns` snapshots inside the single `portal-db.json` object causes quadratic memory/CPU overhead as the fleet grows. Also `updateSessionLastSeen` rewrites the entire file every 60s per active local user.
3. **Large Unsplit Frontend Bundle (`1.1 MB` JS)**
   - No `React.lazy()` route/view splitting in `src/App.tsx` — users downloading the login screen also download `UsersView` (80 KB), `DotLogbookAuditView` (45 KB), all Work Archive views, `firebase/firestore`, and `firebase/storage`.
   - No `compression` middleware (gzip) and no `maxAge` / `immutable` cache headers on `express.static(distDir)` in `server.ts`.
4. **Missing External Fetch Timeouts**
   - `server/gmailParser.ts` calls `fetch()` with no `AbortController` timeout (could hang a request slot indefinitely if Gmail stalls).
   - `server/auth.ts` uses `scryptSync` (`N=32768`, 32 MB RAM per call) synchronously on the event loop — acceptable for low traffic, but should stay noted for 512 MB headroom.
5. **Startup & Health Check**
   - Good: `server.ts` already binds to **`0.0.0.0`**, uses **`process.env.PORT || 3000`**, and exposes public **`GET /api/health`** before `requireAuth`!
   - Good: `app.disable('x-powered-by')` and baseline security headers (`X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`) are already configured.
   - Note: `npm audit --omit=dev` could not run cleanly because there is no `package-lock.json` (only `bun.lock`). Run `bun audit` or generate a temporary lockfile check before final go-live.

### Remaining Security Notes
- **Hardcoded Admin Bootstrap Email:** `ak@transportsystemsgroup.com` in `server/store.ts:473` and `firestore.rules:29` (intentional business logic — do not change unless requested).
- **CORS:** Same-origin SPA served by Express; no wildcard `Access-Control-Allow-Origin` headers exist (good).
- **Error Handling:** Global error middleware hides stack traces and returns generic `"Internal server error."` (good).
- **CSRF / Cookies:** Uses `Authorization: Bearer` tokens held in JS memory only (`localStorage`/`sessionStorage` are never used for tokens — good).
- **Inline Image Reference:** `index.html` and headers allow iframe embedding (intended for AI Studio preview); optionally add `X-Frame-Options: SAMEORIGIN` or CSP `frame-ancestors` in standalone Railway production if embedding is no longer needed.

---

## 6. Stage 3: Proposed Minimum Necessary Changes (Awaiting Approval)

These minimal, surgical changes preserve **100% of existing business logic, auth, calculations, integrations, and data**:

### A. Security & Data Safety (Highest Priority)
1. **Update `.gitignore`:** Add `data/`, `*.tmp.*`, and local backup archives so `portal-db.json` (password hashes & MFA secrets) is never pushed to Git.
2. **Configurable `DATA_DIR` in `server/store.ts`:** Read `process.env.DATA_DIR || path.resolve(process.cwd(), 'data')` so Railway's persistent volume (`/data`) is used cleanly. Create directory if missing and log a clear startup warning if `NODE_ENV=production` and `DATA_DIR` is not set.
3. **Remove unreferenced internal files from `public/assets/aistudio/`:** Move the 37+ unused legacy `.py`, `.html`, `.md`, `.txt`, and screenshot files out of `public/` (into a non-served archive folder outside the Docker build context, or delete after backup). Keep `Logo_50306402.png` and `thumb-1920-1390014_31f8ee24.jpg` untouched.
4. **Require/warn on `SESSION_SECRET` in production (`server/auth.ts`):** Warn clearly if unset in production (keep behavior non-breaking locally).
5. **Add `AbortController` timeouts to `server/gmailParser.ts`** (e.g., 15s timeout matching Motive client hygiene).

### B. Railway Build, Boot & Stability
6. **Compile server for production (`package.json`):** Add `"build:server": "esbuild server.ts --bundle --platform=node --format=esm --packages=external --outfile=dist-server/server.js"`, update `"build"` to build both client & server, and set `"start": "node dist-server/server.js"`. Add `"engines": { "node": ">=22.0.0" }`.
7. **Server hardening (`server.ts`):**
   - Set `app.set('trust proxy', 1)` in production.
   - Add `SIGTERM` / `SIGINT` graceful shutdown handler (`server.close(...)`, force-exit timeout after 10s).
   - Enable `maxAge: '1y', immutable: true` for `/assets/*` (hashed Vite files) and `no-cache` for `index.html`.
   - Add lightweight response compression (`compression` package or Brotli/gzip) to cut the 1.1 MB JS bundle egress by ~70%.
   - Mark interrupted `running` jobs from a previous crashed/restarted container as `failed` (with restart message) on startup so UI doesn't poll forever after a restart.
8. **Add minimal Railway deployment files:**
   - `railway.json` (build command, start command, `healthcheckPath: "/api/health"`, `healthcheckTimeout: 60`, `restartPolicyType: "ON_FAILURE"`, `restartPolicyMaxRetries: 5`)
   - `.dockerignore` (exclude `node_modules`, `data`, `.git`, `.env*`, legacy archive docs)
   - `Dockerfile` (multi-stage `node:22-alpine` build with `--max-old-space-size=384` to stay safely under 512 MB RAM and minimal final image size; OR rely on Railpack with `railway.json` — `Dockerfile` gives the most predictable, lowest-RAM result)
   - Update `.env.example` with `DATA_DIR`, `SESSION_SECRET`, `PORT`, `NODE_ENV`.

### C. Low-RAM & Low-Cost Performance Wins (Zero Feature Loss)
9. **Pause `TeamChatWidget` polling when tab is hidden / slow closed polling** (e.g., pause on `document.hidden`, poll every 60s when closed instead of 15s, keep 4s–6s when open) so **Railway Free Plan can actually sleep after inactivity** and stay inside the $5/mo credit.
10. **Separate `auditRuns` payloads from `portal-db.json` (optional Stage 4B, recommended):** Store heavy daily audit snapshots as individual files under `${DATA_DIR}/audit-runs/YYYY-MM-DD.json` (read on demand, never all held in RAM) while keeping `portal-db.json` tiny (<100 KB). Preserves all existing APIs and history!
11. **Lazy-load views in `src/App.tsx` (`React.lazy` + `Suspense`)** to shrink the initial JS payload and speed up login/first paint.
12. **Verify `mode=summary` on Daily Audit load** (already implemented on `server.ts`!) and add memory ceiling check (`NODE_OPTIONS=--max-old-space-size=384`).

### Explicitly NOT Proposed (Per Priority Order)
- No migration from `portal-db.json` to PostgreSQL or SQLite yet.
- No Redis, BullMQ, or background worker containers.
- No changes to authentication logic, RBAC permissions, DOT/ELD calculations, GoMotive API behavior, or Firestore security rules.

---

## 7. Required Environment Variables for Railway

Set these in **Railway Service → Variables** (never commit secrets):

| Variable | Required? | Recommended Value / Purpose |
| :--- | :--- | :--- |
| `NODE_ENV` | **Yes** | `production` (disables Vite dev middleware, enables static serving & prod flags) |
| `PORT` | Auto-injected | Provided dynamically by Railway (server listens on `0.0.0.0:$PORT`) |
| `DATA_DIR` | **Yes** | `/data` (must match Railway Persistent Volume mount path) |
| `SESSION_SECRET` | **Yes** | 64-char random hex string (`openssl rand -hex 32`) — prevents logouts on restart |
| `NODE_OPTIONS` | Recommended | `--max-old-space-size=384` (prevents V8 heap exceeding 512 MB limit) |
| `GOMOTIVE_API_KEY` | For live fleet data | Your GoMotive API key (or `MOTIVE_OAUTH_TOKEN`) |
| `MOTIVE_BASE_URL` | Optional | `https://api.gomotive.com` |
| `GOMOTIVE_TIMEZONE` | Optional | `Eastern Time (US & Canada)` |
| `GEMINI_API_KEY` | For Work Archive AI | Gemini API key (only needed if using AI categorize/search/summarize) |
| `GMAIL_DRIVER_DOCS_QUERY` | Optional | Default matches `from:auto-reply@transportsystemsgroup.com ...` |
| `MAX_PAGES` | Optional | `20` (lower to `10` if Motive queries strain RAM) |
| `HOS_LOOKBACK_DAYS` | Optional | `7` |
| `GPS_TIMEOUT` | Optional | `12` |
| `YARD_GPS_STALE_MINUTES` | Optional | `15` |

> **Firebase Note:** `firebase-applet-config.json` contains public Firebase Web SDK identifiers (safe on client). After creating your Railway domain (`https://<service>.up.railway.app`), **you must add that domain in Firebase Console → Authentication → Settings → Authorized domains** for Google Sign-In and Gmail connection to work.

---

## 8. Step-by-Step Railway Deployment Instructions (After Approval & Stage 4–5)

1. **Initialize Git & push to a private GitHub repository** (after `.gitignore` excludes `data/` and unused files are removed from `public/`).
2. **Create a Railway project** → Deploy from your private GitHub repository.
3. **Add a Persistent Volume** in the service settings:
   - Mount Path: `/data`
   - Size: `0.5 GB` (Free plan max)
4. **Configure Environment Variables** from Section 7 (especially `NODE_ENV=production`, `DATA_DIR=/data`, `SESSION_SECRET`, `GOMOTIVE_API_KEY`, `GEMINI_API_KEY`, `NODE_OPTIONS=--max-old-space-size=384`).
5. **Confirm Build & Start Commands** (automatically read from `railway.json` / `Dockerfile` once implemented):
   - Build: `npm run build` (or `bun run build`)
   - Start: `node dist-server/server.js`
   - Healthcheck Path: `/api/health`
6. **Seed/Restore `data/portal-db.json`** onto the mounted `/data` volume if migrating existing users/data (otherwise startup creates a fresh DB with the bootstrapped admin account).
7. **Generate Railway Domain** → Add the domain to **Firebase Console → Authentication → Settings → Authorized domains**.
8. **Verify Post-Deploy Checklist:**
   - `/api/health` returns `200 OK`
   - Local login + Google Sign-In + MFA work
   - Restart service and confirm local accounts/settings persist on `/data`
   - Motive sync, Daily Audit, DOT Audit file upload (BOL CSV / Fuel PDF), Excel export, and Firestore Work Archive all succeed
   - Monitor RAM usage in Railway Metrics (target: < 250 MB idle, < 380 MB peak during audit/Excel export)

---

## 9. Verification Status (Current Audit)

| Check | Status | Notes |
| :--- | :--- | :--- |
| TypeScript check (`npx tsc --noEmit`) | Passed | 0 errors |
| Existing `dist/` build inspected | Verified | 3.1 MB total (1.1 MB JS, 49 KB CSS, 2.0 MB `public/assets/aistudio/`) |
| `data/portal-db.json` inspected | Verified | 11 KB, 14 users, 8 reviewers, 1 doc message, 0 audit runs |
| Security & secret scan | Verified | Found `public/assets/aistudio/` exposure & missing `data/` in `.gitignore` |
| `npm audit --omit=dev` | Blocked | Requires `package-lock.json` (project uses `bun.lock`) |
| Live Railway deployment test | **Not run** | Pending your approval of Stage 3 changes & deployment |

---

## 10. Group A Implementation Log (Completed & Verified)

**Branch:** `railway-readiness` (initialized locally; `data/`, `.backups/`, `dist-server/`, `*.tmp.*`, `*.bak`, and `.env` verified ignored)  
**Production Database Integrity (`data/portal-db.json`):** Untouched  
- SHA-256 Before: `0566f67d37caa175d844d62d77117e2509a5d02af9e5723fa7c7239bed07a97b`  
- SHA-256 After: `0566f67d37caa175d844d62d77117e2509a5d02af9e5723fa7c7239bed07a97b`  
- Verified Backup: `.backups/pre-group-a/portal-db.json.bak` (matching SHA-256)

### Files Backed Up (`.backups/pre-group-a/`)
- `.backups/pre-group-a/.gitignore`
- `.backups/pre-group-a/server/auth.ts` (saved as `auth.ts`)
- `.backups/pre-group-a/server/gmailParser.ts` (saved as `gmailParser.ts`)
- `.backups/pre-group-a/portal-db.json.bak`
- `.backups/pre-group-a/public-assets-aistudio/` (all 43 original files)

### Files Modified
1. `.gitignore` — Added `dist-server/`, `data/`, `.backups/`, `*.tmp.*`, `*.bak`.
2. `server/auth.ts` — Added a non-breaking production startup warning when `SESSION_SECRET` is unset (existing JWT signing and fallback logic preserved unchanged).
3. `server/gmailParser.ts` — Added a 15-second `AbortController` timeout wrapper (`fetchWithTimeout`) around both Gmail API `fetch()` calls (existing OAuth, HTML parsing, and error handling preserved unchanged).

### Files Moved (Zero Deletions)
- Proven via codebase-wide reference scan: only **2** of 43 files in `public/assets/aistudio/` are referenced at runtime:
  - Kept: `Logo_50306402.png` (`src/App.tsx`, `src/components/LoginScreen.tsx`) — 12 KB
  - Kept: `thumb-1920-1390014_31f8ee24.jpg` (`src/components/DashboardView.tsx`, `src/components/LoginScreen.tsx`) — 184 KB
- Moved **41** unused legacy files (`.py`, `.html`, `.md`, `.txt`, old screenshots/icons) out of `public/assets/aistudio/` into `.backups/legacy-public-assets/`. Nothing was deleted.

### Dependency Audit (`bun audit`, Read-Only)
- 2 transitive advisories inside `exceljs` (not modified in Group A to avoid unapproved dependency changes):
  - `unzipper@0.10.14` (high, `GHSA-2756-j7rr-9464` — Zip Slip when extracting archives). App only **writes** `.xlsx` exports via `exceljs`, never extracts untrusted archives.
  - `uuid@8.3.2` (moderate, `GHSA-w5hq-g745-h8pq` — buffer bounds check when `buf` is supplied). Not reachable in current export path.
- Zero hardcoded API keys, private keys, or secrets detected in `src/`, `server/`, `server.ts`, `index.html`, or `vite.config.ts`.

### Group A Test Results
| Test | Result | Evidence |
| :--- | :--- | :--- |
| TypeScript (`lint_applet` / `tsc --noEmit`) | Passed | 0 errors |
| Production build (`npm run build`) | Passed | Built in 1.29s; `dist/` dropped **3.1 MB → 1.7 MB** |
| Exposed static assets check (`dist/assets/aistudio/`) | Passed | **2.0 MB (43 files) → 196 KB (2 files)** (`Logo_50306402.png`, `thumb-1920-1390014_31f8ee24.jpg`) |
| `data/portal-db.json` unchanged | Passed | Identical SHA-256 before & after |
| `.gitignore` protection (`git check-ignore -v`) | Passed | Excludes `data/`, `.backups/`, `dist-server/`, `*.tmp.*`, `*.bak`, `.env` |
| `SESSION_SECRET` prod warning | Passed | Logs warning when unset in prod; silent when `SESSION_SECRET` is set |
| `gmailParser.ts` unauthenticated check | Passed | Returns `{ configured: false, status: 'authentication_required' }` cleanly |
| `compile_applet` | Passed | Build succeeded |
| Live Railway deployment | **Not run** | Pending Groups B & C and user deployment |

### Next Step: Proceeded to Group B
Group A completed and verified.

---

## 11. Group B Implementation Log (Completed & Verified)

**Branch:** `railway-readiness`  
**Group C Implemented?** **No.** Zero changes made to `TeamChatWidget.tsx`, chat polling (`4000ms` / `15000ms`), `React.lazy()` code splitting, or `auditRuns` storage layout.  
**Database Migrations?** **None.** Existing JSON data store and Cloud Firestore schema/rules are preserved unchanged.  
**Production Database Integrity (`data/portal-db.json`):** Untouched  
- SHA-256 Verified: `0566f67d37caa175d844d62d77117e2509a5d02af9e5723fa7c7239bed07a97b` (matches pre-Group-A backup `.backups/pre-group-a/portal-db.json.bak`)

### Backups Created (`.backups/pre-group-b/`)
- `package.json`, `server.ts`, `server/store.ts` (as `store.ts`), `server/config.ts` (as `config.ts`), `.env.example`

### Files Modified
1. `server/config.ts` — Added safe `parsePort()` validation for dynamic `PORT` (1–65535, fallback `3000`), `isProd`, `dataDir` (from `DATA_DIR` env var, defaults to `./data`), and `dataDirConfigured`.
2. `server/store.ts` — Replaced hardcoded `DATA_DIR` with `process.env.DATA_DIR || ./data`; added production warning when `DATA_DIR` is unset; added `fsyncSync()` + `0o600` mode + temp-file error cleanup in `saveDb()`; added `getDataDir()`, `getDbFilePath()`, `checkDataDirHealth()`, and `markInterruptedJobsFailed()`.
3. `server.ts` — Added `app.set('trust proxy', 1)` in production; enhanced `GET /api/health` with `storageOk` and `uptimeSeconds` (returns `503` if `DATA_DIR` is not readable/writable); added `resolveDistDir()` so `dist/` resolves properly from compiled `dist-server/server.js`; added startup `DATA_DIR` check and `markInterruptedJobsFailed()`; set `Cache-Control: no-cache` on `index.html`; added `server.on('error')` (`EADDRINUSE`/`EACCES`), `SIGTERM`/`SIGINT` graceful shutdown (10s failsafe), and `unhandledRejection`/`uncaughtException` handlers.
4. `package.json` — Added `"engines": { "node": ">=22.0.0" }`, `"build:client"`, `"build:server"` (`esbuild` → `dist-server/server.js`), updated `"build"` to build client + server, updated `"start"` to `"node dist-server/server.js"`, and updated `"clean"` to include `dist-server`. No dependencies added or removed.
5. `.env.example` — Added `NODE_ENV`, `PORT`, `DATA_DIR`, and `SESSION_SECRET` placeholders (no secrets).

### Files Created
1. `Dockerfile` — Multi-stage build (`oven/bun:1.2-alpine` frozen-lockfile builder → `node:22-alpine` runner), `ENV NODE_ENV=production`, `ENV DATA_DIR=/data`, `ENV NODE_OPTIONS=--max-old-space-size=384`, non-root `node` user with `/data` owned by `node`, `CMD ["node", "dist-server/server.js"]`.
2. `.dockerignore` — Excludes `node_modules/`, `.git/`, `.backups/`, `.aistudio/`, `data/`, `dist/`, `dist-server/`, `coverage/`, `.env*` (except `.env.example`), logs, temp/backup files, and docs.
3. `railway.json` — Configures `DOCKERFILE` builder, `startCommand: "node dist-server/server.js"`, `healthcheckPath: "/api/health"`, `healthcheckTimeout: 60`, `restartPolicyType: "ON_FAILURE"`, `restartPolicyMaxRetries: 5`.

### Persistent vs. Temporary Storage Matrix
| Path / System | Persistence | Where Stored on Railway |
| :--- | :--- | :--- |
| `${DATA_DIR}/portal-db.json` (users, roles, reviewers, reminders, DOT sessions/findings, chat, audit logs, login history, sessions, audit snapshots) | **Must be persistent** | Mount Railway Persistent Volume at `/data`, set `DATA_DIR=/data` |
| Work Archive (`work_items`, `versions`, `work_timeline`, `work_backups`, `work_ai_summaries`) | **Persistent (cloud)** | Cloud Firestore (`ai-studio-transportsystems-3a26bbd7-a432-4766-9087-c7adea7f2085`) |
| Work Archive attachments | **Persistent (cloud)** | Firebase Storage (`gen-lang-client-0279260471.firebasestorage.app`) |
| `dist/`, `dist-server/` | Temporary / rebuilt per deploy | Container image |
| In-memory caches (`memCache`, `activeAuditPromises`, `activeDotRuns`) | Temporary / ephemeral | Process RAM (rebuilt automatically after restart/sleep) |
| `${DATA_DIR}/portal-db.json.tmp.<pid>` | Transient atomic-write file | Auto-renamed to `portal-db.json` (or cleaned on error) |

### Group B Test Results (Isolated Disposable `/tmp` Data Only)
| Test | Result | Evidence |
| :--- | :--- | :--- |
| TypeScript (`tsc --noEmit` / `lint_applet`) | Passed | 0 errors |
| `compile_applet` | Passed | Build succeeded |
| Full production build (`npm run build`) | Passed | `dist/` built in 1.17s (`1.47 MB` JS / `389.8 KB` gzip, `49.2 KB` CSS); `dist-server/server.js` built in 43ms (`267.0 KB`) |
| `railway.json` & `package.json` validity | Passed | Valid JSON |
| Dynamic `PORT` & `0.0.0.0` binding | Passed | Verified on `PORT=3917` and `PORT=3918` |
| Health endpoint (`GET /api/health`) | Passed | HTTP `200`, `{ status: "ok", storageOk: true, motiveConfigured: false, uptimeSeconds }` |
| Static serving & SPA routing | Passed | `/` → `200` (`Cache-Control: no-cache`), `Logo_50306402.png` → `200`, legacy `app_eadbd910.py` → HTML fallback (not Python source) |
| Auth & error guards | Passed | Unauth `/api/me` → `401`, invalid login → `401`, malformed JSON → `400`, unauth `/api/does-not-exist` → `401` |
| Graceful shutdown (`SIGTERM`) | Passed | Logged clean close & exited with code `0` on both boots |
| Interrupted job recovery | Passed | Synthetic `running` audit job → `failed`, synthetic `Running` DOT session → `Failed` |
| Restart data persistence (disposable copy) | Passed | `loginHistory` persisted across restarts (`1` → `2`); zero `.tmp.*` files left |
| `scrypt` + JWT local session (isolated) | Passed | Hash/verify OK, rejects wrong password, issues JWT, writes disposable `portal-db.json` |
| Gmail unauthenticated path | Passed | Clean `{ configured: false, status: "authentication_required" }` |
| Idle RAM (`VmRSS`) on compiled server | Measured | **184.2 MB** (Boot 1) / **199.1 MB** (Boot 2) — under 512 MB Free limit |
| Production `data/portal-db.json` unchanged | Passed | Identical SHA-256 (`0566f67d...a97b`) |
| Live Firestore query test | **Not run** | Config untouched & verified present; live query requires signed-in Google user token (rules deny unauth) |
| Live Gmail OAuth sync | **Not run** | Requires user Google OAuth access token |
| `docker build` | **Not run** | Docker daemon not available in sandbox |
| Live Railway deployment | **Not run** | Not authorized yet |

### Remaining Risks & Notes Requiring Awareness
1. **Chat polling still runs every 15s when closed** (Group C scope) — will prevent Railway Free plan sleep until Group C is approved and implemented.
2. **Large unsplit JS bundle (`1.47 MB` raw / `390 KB` gzip)** & no gzip middleware yet (Group C scope).
3. **`portal-db.json` holds up to 40 full `auditRuns` snapshots in memory** (Group C scope) — fine at current `11 KB`, monitor if fleet reports grow large.
4. **Add your Railway domain to Firebase Console → Authentication → Settings → Authorized domains** before testing Google Sign-In on Railway.
5. **Set `SESSION_SECRET` and `DATA_DIR=/data` in Railway Variables** (note: `Dockerfile` sets `DATA_DIR=/data`, `NODE_ENV=production`, and `NODE_OPTIONS=--max-old-space-size=384` as safe defaults; still configure `SESSION_SECRET` in Railway UI).
6. **Note on `bun audit` transitive advisories inside `exceljs`** (`unzipper`, `uuid`): unchanged and unreachable in write-only `.xlsx` export path.
7. **Startup command:** `node dist-server/server.js` (compiled from `server.ts` via `npm run build`).
8. **AI Studio Vite warning:** `vite.config.ts` logs a non-fatal future Vite notice about `__dirname` vs `import.meta.dirname` (left untouched to avoid unnecessary edits).

### Next Step: Proceeded to Group C
Group B completed and verified.

---

## 12. Group C Implementation Log (Completed & Verified)

**Branch:** `railway-readiness`  
**Database / Architecture Changes?** **None.** Existing JSON storage (`${DATA_DIR}/portal-db.json`), Cloud Firestore schema/rules, Motive API authentication, user permissions, and business calculations are preserved unchanged.  
**Dependencies Added or Removed?** **None.** Zero new packages installed (gzip compression uses Node's built-in `zlib`).  
**Production Database Integrity (`data/portal-db.json`):** Untouched  
- SHA-256 Verified: `0566f67d37caa175d844d62d77117e2509a5d02af9e5723fa7c7239bed07a97b` (matches pre-Group-A backup)

### Backups Created (`.backups/pre-group-c/`)
- `TeamChatWidget.tsx`, `DotLogbookAuditView.tsx`, `DisconnectsView.tsx`, `App.tsx`, `api.ts`, `store.ts`, `server.ts`

### Files Modified & Optimizations Implemented
1. **`src/components/TeamChatWidget.tsx`** — Replaced continuous `4s` / `15s` `setInterval` polling with visibility-aware, idle-aware, deduplicated `setTimeout` polling:
   - Panel **open & visible**: `8s` (was `4s`, responsive real-time chat).
   - Panel **closed & visible**: `60s` (was `15s`, **75% fewer requests** while closed).
   - **Hidden tab (`document.hidden`)**: polling paused completely; resumes with immediate catch-up poll on `visibilitychange` or `online`.
   - **Extended inactivity (`10 min` with no pointer/key/focus activity while closed)**: pauses background polling via `idlePausedRef` so **Railway Free can sleep** naturally; resumes immediately on user activity or opening chat.
   - Added `inFlightRef` guard (prevents overlapping requests), exponential backoff up to `60s` on errors/cold wakes, and capped sent messages in memory at `150`.
   - Preserves `?after_id=...` incremental fetching, ID deduplication, and unread badge delivery.
2. **`src/components/DotLogbookAuditView.tsx`** — Added `document.hidden` skip, `inFlight` overlap guard, `visibilitychange` resume, and relaxed running-job polling interval (`2.5s` → `3.5s`).
3. **`src/App.tsx`** — Converted 16 secondary views, modals, drawers, and `TeamChatWidget` to `React.lazy()` + `<Suspense>` (keeping `LoginScreen`, `Sidebar`, and `DashboardView` eager); memoized `selectedWorkItem` with `useMemo`; made `pollAuditStatus` visibility-aware (pauses while tab hidden, resumes on `visibilitychange`, `3.0s` interval while running).
4. **`src/lib/api.ts`** — Added default client-side `AbortController` timeouts (`45s` GET / `60s` mutations when caller supplies no signal) with a clear wake-up timeout error message (`504 REQUEST_TIMEOUT`).
5. **`src/components/DisconnectsView.tsx`** — Hoisted `Intl.DateTimeFormat` instances to module scope to avoid recreating formatters for every rendered table cell.
6. **`server/store.ts`** — Fixed unbounded growth of `memCache` and `auditRevisionCache` by adding LRU-style recency refresh, max entry caps (`120` cache entries, `60` revision entries), stale eviction (`900s` max age), and immediate deletion of expired hits on read — **with zero background timers**.
7. **`server.ts`** — Added zero-dependency built-in `zlib` gzip compression for JSON API responses `>= 1 KB` (level 4) and static compressible assets (`.js`, `.mjs`, `.css`, `.svg`, `.html`, `.json`); added `ETag` + `304 Not Modified` handling; set `Cache-Control: public, max-age=31536000, immutable` for hashed Vite bundles in `/assets/`, `max-age=86400` for `/assets/aistudio/`, and `no-cache` for `index.html`; configured safe HTTP proxy socket timeouts (`keepAliveTimeout: 65s`, `headersTimeout: 66s`, `requestTimeout: 120s`).

### Before-and-After Performance Measurements
Measured locally on the compiled production bundle (`npm run build`) with an isolated disposable `/tmp` copy of `data/portal-db.json` (`NODE_ENV=production`, `NODE_OPTIONS=--max-old-space-size=384`):

| Metric | Before Group C | After Group C | Change |
| :--- | :--- | :--- | :--- |
| Main initial JS bundle (`dist/assets/index-*.js`, raw) | `1,468,994 B` (1 chunk) | `1,128,109 B` (31 assets total; 16 lazy chunks) | **-340.9 KB (-23.2%)** initial parse/eval |
| Main JS wire transfer (`Accept-Encoding: gzip`) | `1,468,994 B` (no gzip) | `346,910 B` (`gzip`) | **-1.12 MB (-76.4%)** |
| Main JS repeat-visit transfer (`If-None-Match`) | `1,468,994 B` (`max-age=0`) | `0 B` (`304 Not Modified`, `immutable`) | **-100%** repeat download |
| `index.html` wire transfer (`Accept-Encoding: gzip`) | `1,100 B` (no gzip) | `483 B` (`gzip`, `no-cache`) | **-56.1%** |
| Sample API JSON (`/api/reviewers`, `Accept-Encoding: gzip`) | `2,492 B` (no gzip) | `1,373 B` (`gzip`) | **-44.9%** |
| Closed-tab chat polling (background/hidden tab) | `240 req/hr` (blocks sleep) | **`0 req/hr`** (paused) | **-100%** |
| Closed-tab chat polling (visible, active) | `240 req/hr` (`15s`) | `60 req/hr` (`60s`) | **-75%** |
| Open-tab chat polling (visible) | `900 req/hr` (`4s`) | `450 req/hr` (`8s`) | **-50%** |
| Closed-tab chat polling (idle > 10 min) | `240 req/hr` (blocks sleep) | **`0 req/hr`** (idle-paused) | **-100%** (enables sleep) |
| Server idle CPU ticks (2s idle window) | Zero background timers | **`0` CPU ticks** | Idle & sleep-ready |
| Server idle RAM (`VmRSS` / `VmHWM`) | `196,080 KB` (191.5 MB) | `197,680 KB` (193.0 MB) | +1.6 MB (stable; **~319 MB headroom** below 512 MB) |
| Cold startup time to `GET /api/health` 200 | `1,043 ms` | `1,133 ms` | ~1.1s (well inside 60s healthcheck timeout) |
| Production build time (`vite` + `esbuild`) | `2,484 ms` | `2,702 ms` | ~2.7s (`dist-server/server.js` `272.6 KB`) |

### Group C Test Results (Isolated Disposable `/tmp` Copy)
| Test | Result | Evidence |
| :--- | :--- | :--- |
| TypeScript (`lint_applet` / `tsc --noEmit`) | Passed | 0 errors |
| `compile_applet` | Passed | Build succeeded |
| Full production build (`npm run build`) | Passed | `vite` 1.38s + `esbuild` 44ms; 31 assets generated cleanly |
| Static gzip & immutable caching | Passed | Main JS `200 gzip` (`346,910 B`, `max-age=31536000, immutable`), `304` on `If-None-Match`, `index.html` `200 gzip` (`no-cache`), logo `max-age=86400` |
| API JSON gzip compression | Passed | `/api/reviewers` `200 gzip` (`1,373 B` vs `2,492 B` identity); all 8 reviewers intact |
| Team Chat backend round-trip | Passed | Two `POST /api/chat` (`201`), `GET /api/chat?after_id=<id1>` returned exact second message only |
| Bounded `memCache` eviction | Passed | Inserted 160 entries → oldest (`k0`) evicted, newest (`k159`) retained, expired entry deleted on read |
| Graceful shutdown (`SIGTERM`) | Passed | Exit code `0`, zero temp files left |
| `data/portal-db.json` unchanged | Passed | Identical SHA-256 (`0566f67d37caa175d844d62d77117e2509a5d02af9e5723fa7c7239bed07a97b`) |
| Live Railway sleep/wake test | **Not run** | No live deployment authorized yet |
| Live Motive / Firestore / Gmail E2E | **Not run** | Requires live credentials & signed-in Google token |

### Remaining Risks & Railway Free-Tier Compatibility Assessment
**Assessment: Ready for Railway Free / Hobby Tier Deployment Testing.**  
- **RAM (512 MB limit):** Idle RSS is **~193 MB** with V8 heap capped at `384 MB` (`NODE_OPTIONS=--max-old-space-size=384`) and bounded `memCache` (`120` entries max). Sufficient headroom remains for normal compliance portal usage and Excel exports. Heavy multi-week DOT audits on very large fleets should still be monitored once live.
- **CPU (1 vCPU) & Sleep:** Zero server-side background timers and visibility/idle-aware frontend polling allow Railway Free containers to sleep after 5–10 minutes of inactivity. Cold wake-up (~1.1s server boot) is well within Railway's healthcheck timeout.
- **Persistent Storage (0.5 GB Free volume):** Mount a Railway Persistent Volume at `/data` and set `DATA_DIR=/data`. `portal-db.json` is currently `11 KB` (bounded to latest 40 `auditRuns`). Monitor disk growth only if fleets produce very large audit snapshots.
- **Remaining main JS chunk (`1.13 MB` raw / `339 KB` gzip):** Largely driven by the Firebase Web SDK + React core + `DashboardView`. Loads fast with gzip + immutable browser caching; further splitting is optional and not necessary for launch.
- **Transitive `exceljs` advisories (`unzipper`, `uuid`):** Unchanged (unreachable in write-only `.xlsx` export path; requires approval before any dependency upgrade).
- **Pre-deployment checklist items:** Set `SESSION_SECRET`, `GOMOTIVE_API_KEY`, `DATA_DIR=/data` (+ volume mounted at `/data`), optional `GEMINI_API_KEY`, and add your Railway domain to **Firebase Console → Authentication → Settings → Authorized domains**.

### Next Step: Final Audit Completed Below
See Section 13 for the comprehensive read-only final production readiness audit.

---

## 13. Final Railway Production Readiness Audit (READ-ONLY)

**Audit Date:** 2026-12-31  
**Audit Mode:** Strictly read-only. Zero application files, databases, credentials, or deployment configurations were modified. Zero deployments were triggered.  
**Git Branch:** `railway-readiness` (uncommitted working tree — zero commits yet, no remote configured)

### Final Readiness Verdict
**CONDITIONAL GO — Code & Optimizations Are Ready; 5 Pre-Deployment Actions Required Before First Live Launch.**  
Do **not** deploy blindly until the **Deployment Blockers** listed below (especially `RAILWAY_RUN_UID=0`, `SESSION_SECRET`, `GOMOTIVE_API_KEY`, Persistent Volume at `/data`, and Firebase Authorized Domain) are configured. No live Railway deployment, Docker build, or live external integration has been tested yet.

---

### A. Verified Items (Confirmed Read-Only)
| Category | Item | Status | Evidence |
| :--- | :--- | :--- | :--- |
| **Security** | Secret scan (`server.ts`, `server/`, `src/`, `public/`, `Dockerfile`, `railway.json`, `.env.example`, `.dockerignore`) | **Verified Clean** | `NO_SECRETS_FOUND` (no hardcoded keys, tokens, or private keys) |
| **Security** | `.env` files on disk | **Verified Clean** | Only `.env.example` exists; no `.env` file present |
| **Security** | `.gitignore` exclusions | **Verified** | `git check-ignore -v` confirms `data/portal-db.json`, `.backups/`, `.env`, `dist-server/`, `*.tmp.*`, `*.bak` are ignored |
| **Security** | Legacy files under `public/assets/aistudio/` | **Verified** | Only 2 active media files remain (`Logo_50306402.png` 12 KB, `thumb-1920-1390014_31f8ee24.jpg` 184 KB); 41 unused files moved to `.backups/legacy-public-assets/` |
| **Security** | Built `dist/` artifact hygiene | **Verified** | Only `dist/index.html` matched `*.py`/`*.md`/`*.txt`/`*.html` |
| **Security** | Production session safety | **Verified** | `SESSION_SECRET` prod warning present; `scrypt` password hashing, `trust proxy` enabled in prod, `0o600` atomic DB writes |
| **Data Safety** | Production DB integrity (`data/portal-db.json`) | **Verified Untouched** | SHA-256 `0566f67d37caa175d844d62d77117e2509a5d02af9e5723fa7c7239bed07a97b` (identical to `.backups/pre-group-a/portal-db.json.bak`) |
| **Data Safety** | Backups preserved | **Verified** | `.backups/pre-group-a/`, `.backups/pre-group-b/`, `.backups/pre-group-c/`, `.backups/legacy-public-assets/` all intact |
| **Railway Config** | `Dockerfile`, `.dockerignore`, `railway.json` | **Verified Present** | Multi-stage `oven/bun:1.2-alpine` → `node:22-alpine`, `NODE_ENV=production`, `DATA_DIR=/data`, `NODE_OPTIONS=--max-old-space-size=384`, `bun.lock` (`161 KB`) present, `firebase-applet-config.json` & `server/defaultReviewers.json` copied to runner |
| **Railway Config** | Startup, `PORT`, `0.0.0.0`, health check, shutdown | **Verified Locally** | `node dist-server/server.js`, dynamic `PORT`, binds `0.0.0.0`, `GET /api/health` (`200`/`503` with `storageOk`), `SIGTERM`/`SIGINT` exit code `0`, `EADDRINUSE`/`EACCES` handling |
| **Storage** | `DATA_DIR` & interrupted job recovery | **Verified Locally** | Env-based `DATA_DIR`, atomic `fsync` writes, marks interrupted `running`/`Running` jobs failed on boot |
| **Firebase Config** | `firebase-applet-config.json` & `firestore.rules` | **Verified Present** | Project `gen-lang-client-0279260471`, DB `ai-studio-transportsystems-3a26bbd7-a432-4766-9087-c7adea7f2085`, Bucket `gen-lang-client-0279260471.firebasestorage.app`, `apiKey` redacted |
| **Motive Auth** | Authentication logic (`server/config.ts`, `server/motiveClient.ts`) | **Verified** | Reads `GOMOTIVE_API_KEY` (`X-Api-Key`, fallback alias `MOTIVE_API_KEY`) or optional `MOTIVE_OAUTH_TOKEN` (`Bearer`). No OAuth 2.0 Client ID/Secret or redirect URI needed |
| **Performance** | Build, lazy loading, compression, caching | **Verified Locally** | Main JS `1.47 MB → 1.13 MB` raw (**`346.9 KB` gzip**, **-76.4%** wire size), 16 lazy chunks, `immutable` cache + `304`, API JSON gzip (`-44.9%` on `/api/reviewers`), bounded `memCache` (`120` max), `0` idle CPU ticks, **~193 MB** idle RSS, **~1.1s** cold boot |
| **Chat Polling** | `TeamChatWidget.tsx` | **Verified Code + API** | `8s` open / `60s` closed visible / paused when hidden / idle-paused after 10 min closed / overlap guard / backoff; backend `POST` + `GET ?after_id=` round-trip verified |

---

### B. Deployment Blockers & Required Pre-Deployment Actions
1. **BLOCKER — Railway Volume Permissions (`USER node` vs. root-mounted volume):**  
   `Dockerfile` line 32 switches to `USER node`, while Railway mounts Persistent Volumes as **`root`**. On startup, `checkDataDirHealth()` will fail with `EACCES: permission denied` on `/data` and exit (`code 1`) unless handled.  
   - **Recommended zero-code fix:** Set **`RAILWAY_RUN_UID=0`** in **Railway → Service → Variables**.  
   - **Alternative (requires approved `Dockerfile` edit):** Add a root `entrypoint.sh` that runs `chown -R node:node /data` and drops privileges via `su-exec node`.
2. **BLOCKER — Git Commit & Remote Required for Railway Git Deploy:**  
   Branch `railway-readiness` currently has **zero commits** and no remote repository. Commit your changes (confirming `data/`, `.backups/`, `.env*` remain ignored) and push to your repo, or deploy via Railway CLI (`railway up`).
3. **BLOCKER — Required Manual Environment Variables in Railway:**  
   - `SESSION_SECRET` — *generate locally* (`openssl rand -hex 32`)
   - `GOMOTIVE_API_KEY` — *use your existing Motive API key* (leave `MOTIVE_OAUTH_TOKEN` and `MOTIVE_API_KEY` unset)
   - `DATA_DIR=/data` — *matches Persistent Volume mount path* (also defaulted in `Dockerfile`)
   - `RAILWAY_RUN_UID=0` — *prevents `EACCES` on root-mounted `/data` volume*
   - `GEMINI_API_KEY` — *optional* (needed only for admin `/api/work-ai` features)
   - *Leave `PORT` unset* so Railway injects it dynamically.
4. **BLOCKER — Persistent Volume Provisioning (and Optional Data Migration):**  
   Attach a **Railway Persistent Volume** mounted at **`/data`** (Free tier max: `0.5 GB`). Because `data/portal-db.json` is excluded from Git and Docker, a fresh volume starts with only the owner account (`ak@transportsystemsgroup.com`) and default reviewers. If you want existing local users/records (`11 KB`, 14 users, 8 reviewers, 1 doc message) on Railway, copy `data/portal-db.json` into `/data/portal-db.json` after provisioning (never commit it to Git).
5. **BLOCKER — Firebase Authorized Domain:**  
   Add your assigned Railway domain (`<service>.up.railway.app` or custom domain) in **Firebase Console → Authentication → Settings → Authorized domains** before using Google Sign-In or Gmail Driver Docs sync.

---

### C. Untested Items (Cannot Be Verified Until Deployed or Provided Live Credentials)
- **`docker build` execution** — No Docker daemon available in this sandbox. Verify image builds cleanly on Railway (especially `bun install --frozen-lockfile` + `COPY --from=builder /app/node_modules`).
- **Live GoMotive API connectivity & key scopes** — Verify your `GOMOTIVE_API_KEY` has access to all endpoints called (`/v1/users`, `/v1/hos_violations`, `/v2/logs`, `/v2/log_suggestions`, `/v1/eld_disconnects`, `/v3/vehicle_locations/{id}`, `/v1/available_time`).
- **Live Firebase Auth / Firestore / Storage** on the production Railway domain.
- **Live Gmail OAuth Driver Docs sync** (requires signed-in Google user OAuth token).
- **Live Gemini `/api/work-ai` endpoints** (requires `GEMINI_API_KEY` in Railway).
- **Live Railway Free sleep/wake cycle** & cold-start health check under real platform networking.
- **High-load RAM peak** during large multi-week DOT audits and Excel exports on 512 MB RAM.

### D. Minor Non-Blocking Notes
- `Dockerfile` line 25 copies full `node_modules` (including `devDependencies`) into the runner image — works, though image size is larger than strictly necessary (doesn't count against the 0.5 GB Persistent Volume).
- `.aistudio/` is not in `.gitignore` (not a secret, review before first `git add`).
- `bun audit` previously reported 2 unreachable transitive advisories inside `exceljs` (`unzipper`, `uuid`) — unchanged (write-only `.xlsx` export).
- Full env-var reference: see `RAILWAY_ENVIRONMENT_VARIABLES_GUIDE.md`.

---

### E. Exact Railway Deployment Instructions (When You Are Ready)
1. **Review & commit locally:** Check `git status` (verify `data/`, `.backups/`, `.env*` are **not** staged), consider adding `.aistudio/` if you don't want platform metadata committed, then commit and push to your private Git repository (or prepare `railway up`).
2. **Create Railway Project & Service:** Create a new project on Railway and connect your repository/branch (or empty service for CLI deploy).
3. **Add Persistent Volume:** In **Service → Settings / + New → Volume**, attach a volume with **Mount Path = `/data`**.
4. **Configure Variables (**Service → Variables**):**
   ```env
   RAILWAY_RUN_UID=0
   DATA_DIR=/data
   SESSION_SECRET=<output of openssl rand -hex 32>
   GOMOTIVE_API_KEY=<your existing Motive API key>
   # Optional (for admin Work Archive AI features only):
   # GEMINI_API_KEY=<your Gemini API key>
   ```
   *(Do **not** set `PORT`, `MOTIVE_OAUTH_TOKEN`, or `MOTIVE_API_KEY`.)*
5. **Deploy:** Trigger deploy in Railway (`railway.json` uses `Dockerfile`, starts `node dist-server/server.js`, and probes `/api/health`).
6. **Verify Health & Domain:** Generate a public domain (`*.up.railway.app`) in **Service → Settings → Networking**, then confirm `GET https://<domain>/api/health` returns HTTP `200` with `"storageOk": true` and `"motiveConfigured": true`.
7. **Authorize Firebase Domain:** Add `<domain>` in **Firebase Console → Authentication → Settings → Authorized domains**.
8. **Optional Existing Data Restore:** If migrating existing local records, upload a copy of `data/portal-db.json` to `/data/portal-db.json` via Railway SSH/volume tooling and restart the service.
9. **Smoke Test Live:** Test login (Google + local), Motive Daily Audit, Team Chat, DOT Audit, Gmail sync, and confirm data survives a manual Railway restart.

### F. Rollback Procedure
- **Code / Deployment Rollback:** In **Railway → Service → Deployments**, select the previous healthy deployment and click **Redeploy / Rollback**.
- **Local Pre-Optimization Rollback:** Original pre-change files are preserved locally in `.backups/pre-group-a/`, `.backups/pre-group-b/`, `.backups/pre-group-c/`, and `.backups/legacy-public-assets/` (all outside Git/Docker).
- **Data Rollback:** Keep a copy of `data/portal-db.json` (currently SHA-256 `0566f67d...a97b`) and download periodic JSON backups via the admin **Audit & Backups** tab before major upgrades.
- **Emergency Volume Recovery:** Never delete a Railway Volume during rollback; redeployments automatically preserve `/data`.

### Final Status
Read-only audit complete. **No code, database, credential, or config changes were made, and no deployment was run.**
