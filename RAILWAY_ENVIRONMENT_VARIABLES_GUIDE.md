# Railway Environment Variables — Complete Configuration Audit & Guide

**Application:** Transport Systems — Fleet Safety & DOT Compliance Portal  
**Audit Date:** 2026-12-31  
**Audit Mode:** Strictly read-only. Zero existing files, credentials, or configurations were modified.  
**Secrets Exposure Check:** No existing API keys, passwords, OAuth tokens, or `firebase-applet-config.json` `apiKey` values are printed in this report.

---

## Quick Checklist: Minimum Variables to Set in Railway

To deploy on Railway with live fleet data, persistent storage, and stable local sessions, configure these in **Railway → Project → Service → Variables**:

1. **`SESSION_SECRET`** — *You generate it* (keeps username/password sessions alive across restarts).
2. **`GOMOTIVE_API_KEY`** *(or **`MOTIVE_OAUTH_TOKEN`**)* — *Obtain from Motive* (required for live fleet compliance data).
3. **`DATA_DIR=/data`** — *Matches your Railway Persistent Volume mount path* (already defaulted in `Dockerfile`, recommended to set explicitly in Railway Variables too).
4. **`GEMINI_API_KEY`** *(optional for fleet compliance, required for admin Work Archive AI features)* — *Obtain from Google AI Studio*.
5. **Firebase Authorized Domain** *(not an env var)* — Add your generated Railway domain (`<service>.up.railway.app`) in **Firebase Console → Authentication → Settings → Authorized domains** so Google Sign-In and Gmail sync work.

> **Important Integration Findings:**
> - **No SQL / PostgreSQL / Redis env var exists** (`DATABASE_URL`, `REDIS_URL`, etc. are not used). Data is stored in `${DATA_DIR}/portal-db.json` and Cloud Firestore (`firebase-applet-config.json`).
> - **No Gmail OAuth client secret or refresh token env var is used.** Gmail Driver Docs sync uses the signed-in user's Google OAuth token in browser memory, sent via the `X-Gmail-Access-Token` header.
> - **No `.env` file exists** in this workspace (only `.env.example`), so no local secrets are committed or hidden on disk.

### How to Add Any Variable in Railway
1. Open your Railway dashboard → select your **Project** → select your **Service**.
2. Click the **Variables** tab.
3. Click **+ New Variable** (or **Raw Editor** to paste `KEY=VALUE` lines).
4. Enter the exact **Variable Name** and **Value**, then click **Add** / **Save**.
5. Railway automatically redeploys the service when variables change (or click **Deploy** if deferred).

---

## A. Values You Must Generate (Plus Missing Manual Credentials)

### 1. `SESSION_SECRET`
- **Status:** **Required for production stability** (app warns and falls back to an ephemeral random secret in memory if unset).
- **Existing Default Value:** *None* — if unset, `server/auth.ts` generates `crypto.randomBytes(32)` at startup, which invalidates all local username/password session JWTs on every restart, redeploy, or sleep/wake cycle.
- **Where to Obtain:** You generate it yourself.
- **Need to Generate Yourself?** **Yes.**
- **Sensitive Credential?** **Yes** (signs HS256 local login session tokens).
- **Automatically Provided by Railway?** **No.**
- **Needs a Railway Volume?** **No.**
- **Effect of Changing It:** Immediately invalidates all currently active local username/password login sessions (users must sign in again). Does **not** affect Google Sign-In or stored database records.
- **How to Generate:** Run one of these locally on your computer:
  ```bash
  openssl rand -hex 32
  ```
  *(or with Node.js:)*
  ```bash
  node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
  ```
- **Railway Setup:** Add variable `SESSION_SECRET` with the generated 64-character hex string. Keep it backed up safely in a password manager; do not commit it to Git.

---

### Missing External Credential (Not from Motive — Required Only for AI Features)

### 2. `GEMINI_API_KEY` *(listed here for visibility; also referenced in Section F)*
- **Where Read:** `server/workAi.ts:6`
- **Status:** **Optional** for core fleet compliance portal; **Required** only if admins use Universal Work Archive AI features (`/api/work-ai`: categorize, find related/duplicates, natural-language search, summarize).
- **Existing Default Value:** *None.* Returns HTTP `503` with a clear error message if unset and an AI action is triggered. Does **not** crash startup or affect non-AI features.
- **Where to Obtain:** Your Google AI Studio / Gemini API account (API Keys section).
- **Need to Generate Yourself?** **Yes** (create an API key in Google AI Studio if you do not already have one; AI Studio injects its own secret automatically only inside the AI Studio runtime, **not** on Railway).
- **Sensitive Credential?** **Yes.**
- **Automatically Provided by Railway?** **No.**
- **Needs a Railway Volume?** **No.**
- **Effect of Changing It:** Changes which Gemini billing project/key handles `/api/work-ai`. Invalid/missing key only disables the 4 AI helper buttons in the admin Work Archive.
- **Railway Setup:** Add variable `GEMINI_API_KEY` with your Gemini API key if you want Work Archive AI features active on Railway.

---

## B. Values You Must Obtain from Motive

> Provide **either** `GOMOTIVE_API_KEY` **or** `MOTIVE_OAUTH_TOKEN`. If both are set, `server/motiveClient.ts:29–32` prefers `MOTIVE_OAUTH_TOKEN` (`Authorization: Bearer ...`) over `GOMOTIVE_API_KEY` (`X-Api-Key: ...`).

### 1. `GOMOTIVE_API_KEY`
- **Where Read:** `server/config.ts:43` (also accepts legacy alias `MOTIVE_API_KEY`, see note below).
- **Status:** **Required for live fleet data** (unless `MOTIVE_OAUTH_TOKEN` is used instead). App still boots without it, showing a setup banner and returning HTTP `503` (`MOTIVE_NOT_CONFIGURED`) on Motive-backed endpoints.
- **Existing Default Value:** `""` (empty string).
- **Where to Obtain:** GoMotive / Motive Fleet Admin Dashboard → **Settings / Admin → Developers / API Keys** (request API key access from Motive if not enabled on your account).
- **Need to Generate Yourself?** **No** (issued by Motive).
- **Sensitive Credential?** **Yes.**
- **Automatically Provided by Railway?** **No.**
- **Needs a Railway Volume?** **No.**
- **Effect of Changing It:** Controls access to all live Motive API endpoints (Daily Audit, DOT Audit, Drivers/Local Profiles, PC Status, Yard Overstay, ELD Disconnects, HOS Violations, Logs, Suggestions, Diagnostics). Revoking or changing it to an invalid key breaks live fleet syncing.
- **Railway Setup:** Add variable `GOMOTIVE_API_KEY` with your Motive API key.

> **Fallback Alias — `MOTIVE_API_KEY`:** `server/config.ts:43` reads `process.env.GOMOTIVE_API_KEY || process.env.MOTIVE_API_KEY || ''`. **Do not set both.** Prefer `GOMOTIVE_API_KEY` because `.env.example` and all UI messages reference that name.

### 2. `MOTIVE_OAUTH_TOKEN`
- **Where Read:** `server/config.ts:46`
- **Status:** **Optional** (alternative to `GOMOTIVE_API_KEY`; leave unset if using an API key).
- **Existing Default Value:** `""` (empty string).
- **Where to Obtain:** Motive OAuth app integration (only if your Motive account uses OAuth bearer tokens instead of API keys).
- **Need to Generate Yourself?** **No** (issued by Motive OAuth flow).
- **Sensitive Credential?** **Yes.**
- **Automatically Provided by Railway?** **No.**
- **Needs a Railway Volume?** **No.**
- **Effect of Changing It:** Overrides `GOMOTIVE_API_KEY` when non-empty. Leave unset unless you intentionally authenticate via OAuth.
- **Railway Setup:** Only add `MOTIVE_OAUTH_TOKEN` if using Motive OAuth instead of `GOMOTIVE_API_KEY`.

### 3. `GOMOTIVE_USER_ID`
- **Where Read:** `server/config.ts:53`, sent as `X-User-Id` header in `server/motiveClient.ts:37`.
- **Status:** **Optional.**
- **Existing Default Value:** `""` (empty string — header omitted).
- **Where to Obtain:** Motive API / user profile ID (only required if Motive asks you to scope API requests to a specific user ID).
- **Need to Generate Yourself?** **No** (from Motive, if needed).
- **Sensitive Credential?** **No** (identifier, though treat as internal account metadata).
- **Automatically Provided by Railway?** **No.**
- **Needs a Railway Volume?** **No.**
- **Effect of Changing It:** Adds/changes the `X-User-Id` header sent to Motive; setting an invalid ID may cause Motive API authorization errors.
- **Railway Setup:** Leave unset unless required by your Motive account.

---

## C. Values Already Available in Your Application

### 1. `NODE_ENV`
- **Where Read:** `server/config.ts:36`, `server/auth.ts:36`, `server/store.ts:390`.
- **Status:** **Required in production** (already set in `Dockerfile:20`).
- **Existing Default Value:** No JS default (`process.env.NODE_ENV === 'production'` evaluates to `false` if unset, which attempts to load Vite dev middleware!). **`Dockerfile:20` sets `ENV NODE_ENV=production`.**
- **Where to Obtain:** Already configured in `Dockerfile`.
- **Need to Generate Yourself?** **No.**
- **Sensitive Credential?** **No.**
- **Automatically Provided by Railway?** **No** (provided by your `Dockerfile`).
- **Needs a Railway Volume?** **No.**
- **Effect of Changing It:** Setting anything other than `production` makes `server.ts` try to start Vite dev middleware in production (which increases RAM and breaks static serving).
- **Railway Setup:** Already baked into `Dockerfile`. You may optionally add `NODE_ENV=production` explicitly in Railway Variables as a safeguard.

### 2. `NODE_OPTIONS`
- **Where Read:** Consumed directly by the Node.js runtime (not JS app code).
- **Status:** **Recommended for 512 MB Free plan** (already set in `Dockerfile:22`).
- **Existing Default Value:** **`Dockerfile:22` sets `ENV NODE_OPTIONS=--max-old-space-size=384`.**
- **Where to Obtain:** Already configured in `Dockerfile`.
- **Need to Generate Yourself?** **No.**
- **Sensitive Credential?** **No.**
- **Automatically Provided by Railway?** **No** (provided by your `Dockerfile`).
- **Needs a Railway Volume?** **No.**
- **Effect of Changing It:** Controls Node.js V8 heap ceiling. Raising it above ~400 MB on a 512 MB Railway Free plan risks abrupt out-of-memory kills (`OOMKilled`). Lowering it too far (e.g., 128 MB) can cause crashes during heavy daily audits or Excel exports.
- **Railway Setup:** Already baked into `Dockerfile`. No action required unless upgrading to a higher-RAM plan.

### 3. Firebase Configuration (`firebase-applet-config.json`) — *Already Bundled*
Your frontend (`src/lib/firebase.ts`) and backend (`server/config.ts:127`) read Firebase settings directly from `firebase-applet-config.json` (which is copied into the Docker image in `Dockerfile:10,28`).

| JSON Key | Purpose | Status in File | Sensitive? |
| :--- | :--- | :--- | :--- |
| `projectId` | Firebase / GCP project ID | Present (`gen-lang-client-0279260471`) | No |
| `firestoreDatabaseId` | Named Firestore database ID | Present (`ai-studio-transportsystems-3a26bbd7-a432-4766-9087-c7adea7f2085`) | No |
| `storageBucket` | Firebase Storage bucket | Present (`gen-lang-client-0279260471.firebasestorage.app`) | No |
| `authDomain` | Firebase Auth domain | Present (`gen-lang-client-0279260471.firebaseapp.com`) | No |
| `appId` | Firebase web app ID | Present | No |
| `messagingSenderId` | Firebase sender ID | Present | No |
| `oAuthClientId` | Google OAuth web client ID | Present | No |
| `apiKey` | Firebase public web API key | Present (`[REDACTED — public browser key, protected by Firestore rules]`) | Low (public client identifier, restricted by Firebase rules & authorized domains) |
| `measurementId` | Google Analytics ID | Empty | No |
| `recaptchaSiteKey` | reCAPTCHA site key | Empty | No |

### 4. `FIREBASE_PROJECT_ID` *(Fallback Env Var Only)*
- **Where Read:** `server/config.ts:135` (`loadFirebaseProjectId()`).
- **Status:** **Optional / Fallback only.** Used **only** if `firebase-applet-config.json` cannot be read or is missing `projectId`.
- **Existing Default Value:** `""` (empty string; normally loaded from `firebase-applet-config.json`).
- **Where to Obtain:** Already present in `firebase-applet-config.json` (`gen-lang-client-0279260471`).
- **Need to Generate Yourself?** **No.**
- **Sensitive Credential?** **No.**
- **Automatically Provided by Railway?** **No.**
- **Needs a Railway Volume?** **No.**
- **Effect of Changing It:** Ignored while `firebase-applet-config.json` is valid. If that file were absent, a wrong value would break Google Sign-In JWT verification on the server.
- **Railway Setup:** Leave unset (unless you intentionally remove `firebase-applet-config.json`).

---

## D. Values Automatically Provided by Railway

### 1. `PORT`
- **Where Read:** `server/config.ts:37` (`parsePort(process.env.PORT)`), bound to `0.0.0.0` in `server.ts`.
- **Status:** **Required at runtime — automatically injected by Railway.**
- **Existing Default Value:** `3000` (if unset or invalid integer outside `1–65535`).
- **Where to Obtain:** Automatically assigned by Railway.
- **Need to Generate Yourself?** **No.**
- **Sensitive Credential?** **No.**
- **Automatically Provided by Railway?** **Yes.**
- **Needs a Railway Volume?** **No.**
- **Effect of Changing It:** Do **not** hardcode `PORT=3000` in Railway Variables unless your Railway networking target port matches it; mismatched `PORT` causes `502 Bad Gateway` / failed health checks.
- **Railway Setup:** Leave unset in Railway Variables and let Railway inject `PORT` dynamically.

### Reference-Only Railway System Variables *(Not Read by App Code Today)*
Railway also automatically injects these metadata variables (no setup required):
- `RAILWAY_PUBLIC_DOMAIN` — Your assigned `*.up.railway.app` or custom domain (use this value when adding your domain to **Firebase Console → Authorized domains**).
- `RAILWAY_VOLUME_MOUNT_PATH` — Automatically set to `/data` after you attach a volume at `/data` (note: this app reads `DATA_DIR`, **not** `RAILWAY_VOLUME_MOUNT_PATH`).
- `RAILWAY_PRIVATE_DOMAIN`, `RAILWAY_PROJECT_NAME`, `RAILWAY_PROJECT_ID`, `RAILWAY_ENVIRONMENT_NAME`, `RAILWAY_ENVIRONMENT_ID`, `RAILWAY_SERVICE_NAME`, `RAILWAY_SERVICE_ID`, `RAILWAY_REPLICA_ID`, `RAILWAY_REPLICA_REGION`, `RAILWAY_DEPLOYMENT_ID`.

---

## E. Values Requiring Persistent Storage

### 1. `DATA_DIR`
- **Where Read:** `server/store.ts:385`, `server/config.ts:28`.
- **Status:** **Required for persistent data on Railway** (defaults to `/data` inside `Dockerfile:21`).
- **Existing Default Value:**
  - In app code (`server/store.ts`, `server/config.ts`): `path.resolve(process.cwd(), 'data')` (i.e., `./data`).
  - In `Dockerfile:21`: `/data`.
  - In `.env.example`: `./data` (local development example).
- **Where to Obtain:** Matches the **Mount Path** of the Railway Persistent Volume you attach to your service.
- **Need to Generate Yourself?** **No** (choose a mount path like `/data` when creating the volume).
- **Sensitive Credential?** **No.**
- **Automatically Provided by Railway?** **No** (Railway sets `RAILWAY_VOLUME_MOUNT_PATH`, not `DATA_DIR`).
- **Needs a Railway Volume?** **Yes.** Without a mounted volume at `/data`, `portal-db.json` is written to the ephemeral container filesystem and **wiped on every redeploy**.
- **Effect of Changing It:** Changing `DATA_DIR` to a different path makes the app look for a **different** `portal-db.json` (existing users/records will appear missing until copied or pointed back to the original path).
- **Railway Setup:**
  1. In your Railway Service → click **+ New** / **Settings → Volumes** → **Add Volume**.
  2. Set **Mount Path** to **`/data`** (Free plan max size: **0.5 GB**).
  3. Confirm **Variables** contains `DATA_DIR=/data` (already set in `Dockerfile`, setting it explicitly ensures clarity).
  4. Verify `/api/health` returns `"storageOk": true` after deploy.

---

## F. Optional Variables

All variables below have exact defaults verified directly from source code. Leave them unset unless you need to override the default.

### Integration & Runtime Overrides

| Variable Name | Default (Exact from Code) | Where Read | Sensitive? | Needs Volume? | Obtained From | Effect of Changing It |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `GEMINI_API_KEY` | *None* (returns `503` on `/api/work-ai` if unset) | `server/workAi.ts:6` | **Yes** | No | Google AI Studio | Enables/disables admin Work Archive AI helpers only. |
| `MOTIVE_BASE_URL` | `'https://api.gomotive.com'` | `server/config.ts:33` (`cleanBaseUrl`) | No | No | Motive API docs | Changes Motive API host. Invalid URLs or `app.*` URLs automatically fall back to `https://api.gomotive.com`. |
| `GOMOTIVE_TIMEZONE` | `'Eastern Time (US & Canada)'` | `server/config.ts:51` | No | No | Motive company timezone | Changes `X-Time-Zone` header and "today" date calculation for audits, logs, and violations. Changing it shifts date boundaries. |
| `GOMOTIVE_METRIC_UNITS` | `""` (empty — header omitted) | `server/config.ts:52` | No | No | Motive API docs | Sends `X-Metric-Units` header when set (e.g., km vs miles). May affect returned unit formatting. |
| `GMAIL_DRIVER_DOCS_QUERY` | `'from:auto-reply@transportsystemsgroup.com subject:"Driver documents" newer_than:90d'` | `server/config.ts:86` | No | No | Your Gmail inbox search filter | Changes which Gmail messages are parsed for expiring driver documents. Wrong query returns 0 docs. |

### Motive Endpoint Path Overrides *(Only Change If Motive Deprecates/Changes Paths)*

| Variable Name | Default (Exact from Code) | Where Read | Sensitive? | Needs Volume? | Effect of Changing It |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `MOTIVE_VIOLATIONS_PATH` | `'/v1/hos_violations'` | `server/config.ts:54` | No | No | Changes HOS violations endpoint path. Wrong path breaks `/api/violations` & diagnostics. |
| `MOTIVE_LOGS_PATH` | `'/v2/logs'` | `server/config.ts:55` | No | No | Changes daily logs endpoint path. Wrong path breaks `/api/logs`. |
| `MOTIVE_SUGGESTIONS_PATH` | `'/v2/log_suggestions'` | `server/config.ts:56` | No | No | Changes log suggestions endpoint path. Wrong path breaks `/api/suggestions`. |
| `MOTIVE_DISCONNECTS_PATH` | `'/v1/eld_disconnects'` | `server/config.ts:57` | No | No | Changes ELD disconnects endpoint path. Wrong path breaks `/api/disconnects`. |

### Audit, Performance & GPS Tuning Variables

| Variable Name | Default (Exact from Code) | Bounds in Code | Where Read | Sensitive? | Needs Volume? | Effect of Changing It |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `MAX_PAGES` | `20` | Clamped `1–100` | `server/config.ts:58` | No | No | Max Motive pagination pages fetched per request. Higher values increase RAM/CPU/API calls; lower values may truncate large fleets. |
| `HOS_LOOKBACK_DAYS` | `7` | Clamped `0–8` | `server/config.ts:59` | No | No | Number of prior days of logs fetched for HOS cycle checks. Changing it changes HOS audit calculations and RAM usage. |
| `HOS_CYCLE_HOURS` | `70` | `>= 70` → 8-day cycle, else 7-day | `server/config.ts:60` | No | No | **Business logic:** alters FMCSA 70-hr/8-day vs 60-hr/7-day cycle audit rules. Do not change unless fleet rules change. |
| `GPS_TIMEOUT` | `12` (seconds) | Min `3` seconds | `server/config.ts:64` | No | No | Timeout per Motive vehicle GPS call. Too low skips valid GPS checks; too high slows audits. |
| `GPS_MATCH_MINUTES` | `30` (minutes) | Min `1` minute | `server/config.ts:65` | No | No | **Business logic:** max time window for matching ELD events to GPS breadcrumbs. |
| `LOC_FAIL_MILES` | `5` (miles) | None | `server/config.ts:66` | No | No | **Business logic:** distance threshold for flagging location mismatches as Fail. |
| `EXCLUDE_NAME_PREFIXES` | `'local'` | Comma-separated, lowercased | `server/config.ts:71` | No | No | **Business logic:** driver name prefixes excluded from standard Daily Audit (shown in Local Profiles instead). |
| `YARD_GPS_STALE_MINUTES` | `15` (minutes) | Min `1` minute | `server/config.ts:81` | No | No | How old a vehicle's GPS ping may be before yard overstay considers it stale. |

### Unused / Development-Only Variables *(Do Not Need on Railway)*

| Variable Name | Where Found | Status | Default (from Code) | Railway Action |
| :--- | :--- | :--- | :--- | :--- |
| `APP_URL` | `.env.example:12` only | **Unused in app code** (not referenced anywhere in `server.ts`, `server/`, `src/`, or `vite.config.ts`) | *None* | Leave unset on Railway. |
| `DISABLE_HMR` | `vite.config.ts:45,47` | **Dev-only** (Vite dev server HMR/file watcher) | `false` (`!== 'true'`) | Leave unset on Railway (`Dockerfile` runs compiled production build, not Vite dev server). |

**Railway Setup for Section F:** Only add a variable from Section F if you specifically need to override its existing default. Enter it in **Railway → Service → Variables → + New Variable**.

---

## Complete Summary Table (All 28 Environment Variables Detected)

| # | Variable | Section | Required? | Default (Exact) | Sensitive? | Auto by Railway? | Needs Volume? |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | `SESSION_SECRET` | A | **Yes** (prod stability) | *None* (ephemeral random fallback) | **Yes** | No | No |
| 2 | `GOMOTIVE_API_KEY` | B | **Yes*** (for Motive) | `""` | **Yes** | No | No |
| 3 | `MOTIVE_API_KEY` | B | Optional alias | `""` | **Yes** | No | No |
| 4 | `MOTIVE_OAUTH_TOKEN` | B | Optional* (alt to key) | `""` | **Yes** | No | No |
| 5 | `GOMOTIVE_USER_ID` | B | Optional | `""` | Low | No | No |
| 6 | `NODE_ENV` | C | **Yes** (in `Dockerfile`) | *None* in JS; `production` in `Dockerfile` | No | No (Dockerfile) | No |
| 7 | `NODE_OPTIONS` | C | Recommended (in `Dockerfile`) | `--max-old-space-size=384` in `Dockerfile` | No | No (Dockerfile) | No |
| 8 | `FIREBASE_PROJECT_ID` | C | Fallback only | `""` (reads `firebase-applet-config.json`) | No | No | No |
| 9 | `PORT` | D | **Yes** (runtime) | `3000` (if unset/invalid) | No | **Yes** | No |
| 10 | `DATA_DIR` | E | **Yes** (persistence) | `./data` in JS; `/data` in `Dockerfile` | No | No | **Yes (`/data`)** |
| 11 | `GEMINI_API_KEY` | A / F | Optional (AI only) | *None* | **Yes** | No | No |
| 12 | `MOTIVE_BASE_URL` | F | Optional | `'https://api.gomotive.com'` | No | No | No |
| 13 | `GOMOTIVE_TIMEZONE` | F | Optional | `'Eastern Time (US & Canada)'` | No | No | No |
| 14 | `GOMOTIVE_METRIC_UNITS` | F | Optional | `""` | No | No | No |
| 15 | `GMAIL_DRIVER_DOCS_QUERY` | F | Optional | `'from:auto-reply@transportsystemsgroup.com subject:"Driver documents" newer_than:90d'` | No | No | No |
| 16 | `MOTIVE_VIOLATIONS_PATH` | F | Optional | `'/v1/hos_violations'` | No | No | No |
| 17 | `MOTIVE_LOGS_PATH` | F | Optional | `'/v2/logs'` | No | No | No |
| 18 | `MOTIVE_SUGGESTIONS_PATH` | F | Optional | `'/v2/log_suggestions'` | No | No | No |
| 19 | `MOTIVE_DISCONNECTS_PATH` | F | Optional | `'/v1/eld_disconnects'` | No | No | No |
| 20 | `MAX_PAGES` | F | Optional | `20` | No | No | No |
| 21 | `HOS_LOOKBACK_DAYS` | F | Optional | `7` | No | No | No |
| 22 | `HOS_CYCLE_HOURS` | F | Optional | `70` | No | No | No |
| 23 | `GPS_TIMEOUT` | F | Optional | `12` | No | No | No |
| 24 | `GPS_MATCH_MINUTES` | F | Optional | `30` | No | No | No |
| 25 | `LOC_FAIL_MILES` | F | Optional | `5` | No | No | No |
| 26 | `EXCLUDE_NAME_PREFIXES` | F | Optional | `'local'` | No | No | No |
| 27 | `YARD_GPS_STALE_MINUTES` | F | Optional | `15` | No | No | No |
| 28 | `APP_URL` / `DISABLE_HMR` | F | Not needed on Railway | *None* / `false` (dev-only) | No | No | No |

*\*Provide either `GOMOTIVE_API_KEY` or `MOTIVE_OAUTH_TOKEN` to connect live GoMotive fleet data.*  
*Note: `APP_URL` and `DISABLE_HMR` are listed on one row above (29 distinct variable names total across the repository).*

---

## No Modifications Made
This was a read-only audit. No application source files, configuration files, database files, or deployments were modified or triggered.
