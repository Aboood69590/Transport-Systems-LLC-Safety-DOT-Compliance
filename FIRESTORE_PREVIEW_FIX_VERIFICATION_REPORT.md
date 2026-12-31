# Firestore Preview Fix Verification Report

**Date:** 2026-12-31
**Project:** Transport Systems — Fleet Safety & DOT Compliance Portal
**Branch:** `railway-readiness` (uncommitted working tree, no remote)
**Firebase Project ID:** `gen-lang-client-0279260471`
**Firestore Database ID:** `ai-studio-transportsystems-3a26bbd7-a432-4766-9087-c7adea7f2085`

> **Final Conclusion: PARTIALLY VERIFIED – ISSUES REMAIN**
>
> The HTTP long-polling fix works as confirmed on the live wire in headless Chromium (no 10-second timeout, `CI=1` & `TYPE=xmlhttp`, `PERMISSION_DENIED` returned cleanly in 67 ms) and offline startup produces no false configuration error. However, independent verification found **two real startup/config error-handling gaps** (empty `apiKey` crashes `getAuth(app)` before `testConnection()` runs, and wrong `firestoreDatabaseId` is not flagged by `testConnection()`), plus **authenticated Firestore read/write tests could not be run** without Google OAuth credentials.

---

## 1. Files Inspected & Previous Fix Scope

By file modification timestamps and backup comparison, the only application source file modified by the previous Firestore fix is:

- **`src/lib/firebase.ts`** (last modified `2026-12-31 13:46:09 UTC`)
  - No backup of the pre-fix `src/lib/firebase.ts` exists in `.backups/`, so verification was performed directly against the current file, `dist/assets/index-DFTOww-q.js`, and runtime behavior.
  - Other recently modified files (`server/store.ts`, `server.ts`, `src/App.tsx`, `src/lib/api.ts`, `src/components/TeamChatWidget.tsx`, `src/components/DotLogbookAuditView.tsx`, `src/components/DisconnectsView.tsx`, `package.json`, `server/config.ts`, `server/auth.ts`, `server/gmailParser.ts`) belong to earlier Groups A/B/C and Stage 2 changes.
- **Production build bundle verified:** `dist/assets/index-DFTOww-q.js` (built `2026-12-31 13:46 UTC`) contains both `experimentalForceLongPolling` and the updated offline warning string.

### Current Firestore Initialization (`src/lib/firebase.ts:16–24`)

- `initializeApp(firebaseConfig)` runs at module top-level.
- `auth = getAuth(app)` runs at module top-level.
- `db = initializeFirestore(app, { experimentalForceLongPolling: true }, firebaseConfig.firestoreDatabaseId)`.
- `storage = getStorage(app)`.

### SDK Version & Long-Polling Support

| Item | Verified Value |
| :--- | :--- |
| `package.json` `firebase` | `^13.5.1` (installed `13.5.1`) |
| Installed `@firebase/firestore` | `4.21.0` |
| Reported runtime SDK string | `13.5.0` (comes from `@firebase/app@0.16.8` `dist/index.cjs.js:137` — upstream package artifact; appears in logs and `X-Goog-Api-Client`) |
| `experimentalForceLongPolling` in types | Supported (`node_modules/@firebase/firestore/dist/index.d.ts:1588`) |
| `experimentalForceLongPolling` in browser ESM | Supported (`common-DULEIZTY.esm.js:8662` passes `forceLongPolling` to WebChannel) |
| Combined with `experimentalAutoDetectLongPolling`? | No (valid — the SDK throws if both are set together) |
| `DEFAULT_AUTO_DETECT_LONG_POLLING` | `true` (default in Firebase v9.22.0+; setting `experimentalForceLongPolling: true` forces `experimentalAutoDetectLongPolling = false` internally) |
| Caveat noted in SDK JSDoc | Browser-only (cannot be used in Node.js — fine here, client-only); minor performance overhead vs streaming; SDK notes it "may be removed in a future release" |

### Firebase Config Validation (`src/lib/firebase.ts:94–112`)

`firebase-applet-config.json` contains all expected keys (`projectId`, `appId`, `apiKey`, `authDomain`, `firestoreDatabaseId`, `storageBucket`, `messagingSenderId`, `measurementId`, `oAuthClientId`, `recaptchaSiteKey`). No secret values were printed or included in this report.

`testConnection()` checks:
1. `!firebaseConfig.projectId || !firebaseConfig.apiKey || !firebaseConfig.firestoreDatabaseId` → logs `console.error('Please check your Firebase configuration.')` and returns.
2. `typeof navigator !== 'undefined' && navigator.onLine === false` → returns early silently.
3. Calls `await getDocFromServer(doc(db, 'test', 'connection'))`.
4. In `catch (error)`: **only** logs `console.warn('Cloud Firestore backend could not be reached right now; operating in offline mode until connectivity is restored.')` when `error instanceof Error && error.message.includes('the client is offline')`. All other errors are ignored silently.

---

## 2. Live Verification Tests Performed & Actual Results

Tests were executed using **Playwright headless Chromium** (`/ms-playwright/chromium_headless_shell-1247`) against the running local dev server (`http://127.0.0.1:3000/`) and via direct unauthenticated HTTPS REST calls to `firestore.googleapis.com`. Temporary scripts in `/tmp` were deleted after testing.

| # | Test Scenario | Actual Result | Pass / Partial / Fail |
| :--- | :--- | :--- | :--- |
| **1** | **Online startup (14 s watch)** | Page rendered `Fleet Compliance Portal` with Google button, local login form, and both images (`naturalWidth` 1920 and 300). **0** console errors, **0** `pageerror`s, **0** failed requests. Firestore handshake `POST /Listen/channel` returned `200` in **121 ms**; `GET /Listen/channel?...&AID=0&CI=1&TYPE=xmlhttp` returned `200` with `PERMISSION_DENIED` in **67 ms**. No 10-second timeout occurred. | **PASS** |
| **2** | **Offline startup (`navigator.onLine = false`, Firestore aborted, 12 s watch)** | **0** Firestore requests made. **0** console errors, **0** `pageerror`s, **0** failed requests. No false `"Please check your Firebase configuration."` error. | **PASS** |
| **3** | **Disconnect while `navigator.onLine = true` (Firestore aborted, 12.5 s) → restore & dispatch `'online'`** | Browser logged `net::ERR_INTERNET_DISCONNECTED`, Firestore SDK logged `WebChannelConnection ... transport errored` warning and `unavailable` error, and `testConnection()` logged the offline `console.warn`. **No false configuration error.** After restoring the route and dispatching `window` `'online'`, no retry of `testConnection()` occurred within 8 s (it is a one-shot call). | **PARTIAL** |
| **4** | **Online → `context.setOffline(true)` → `context.setOffline(false)`** | Initial `testConnection()` finished in ~209 ms (`POST` 79 ms, `GET` 66 ms, `GET` 64 ms → `PERMISSION_DENIED`) before disconnect. Going offline aborted the trailing idle `GET` and `TYPE=terminate` ping (`net::ERR_INTERNET_DISCONNECTED`). Reconnecting produced no false config error and no `pageerror`. | **PASS** |
| **5** | **Missing `apiKey` AND `firestoreDatabaseId`** (mocked `firebase-applet-config.json` in browser) | **`getAuth(app)` threw uncaught `Firebase: Error (auth/invalid-api-key).`** at module evaluation time before `testConnection()` ran. React app rendered blank (`BODY_TEXT: ""`). `"Please check your Firebase configuration."` was **never logged**. | **FAIL (code gap)** |
| **6** | **Missing ONLY `firestoreDatabaseId` (online)** | `console.error("Please check your Firebase configuration.")` fired. **0** Firestore requests, **0** `pageerror`s. Page still rendered `Fleet Compliance Portal`. | **PASS** |
| **7** | **Missing ONLY `firestoreDatabaseId` while `navigator.onLine = false`** | `console.error("Please check your Firebase configuration.")` **still fired** — offline check does not mask missing `firestoreDatabaseId`. | **PASS** |
| **8** | **Valid `projectId`/`apiKey` + wrong `firestoreDatabaseId`** (`does-not-exist-verify-123`, 6 s watch) | Firestore SDK logged `Database 'does-not-exist-verify-123' not found. Please check your project configuration.` as a **warning** 5 times in 6 s (retry loop). `testConnection()` logged nothing because its `catch` only handles `'the client is offline'`. | **PARTIAL** |
| **9** | **Nonexistent project + fake key (12.5 s watch)** | Firestore retried `POST`/`GET`/`terminate` 6 times with `net::ERR_ABORTED` on aborted polls. `testConnection()` logged nothing. | **PARTIAL** |
| **10** | **Unauthenticated Firestore REST security checks** | `GET /documents/test/connection` → `403 PERMISSION_DENIED` (497 ms); `GET /documents/work_items?pageSize=1` → `403 PERMISSION_DENIED` (107 ms); `PATCH /documents/test/verification_readonly_probe` → `403 PERMISSION_DENIED` (545 ms). No data was written or deleted. | **PASS** |
| **11** | **Authenticated Firestore reads & writes** (`work_items`, `versions`, `work_timeline`, `work_backups`, `work_ai_summaries`) | **Not tested live** — no Google OAuth session/credential is available in this headless test container. Security rules (`firestore.rules`) remain untouched and require verified Google email (`isVerified()`). | **NOT TESTED** |
| **12** | **Login UI & backend invalid-credential check** | Submitting invalid credentials displayed `Invalid username or password.` cleanly on `401 Unauthorized`. Zero `pageerror`s. *(See Database Side Effect Disclosure in Section 5.)* | **PASS** |

---

## 3. Errors & Warnings Classification

| Message / Event | Source | Classification | Impact |
| :--- | :--- | :--- | :--- |
| `[vite] connecting...` / `[vite] connected.` | Vite dev client | Harmless dev info | None (dev only) |
| `Download the React DevTools...` | React 19 dev build | Harmless dev info | None (dev only) |
| `PERMISSION_DENIED` inside `GET /Listen/channel` response body (`200` HTTP) | Firestore Pillar 0 default-deny (`firestore.rules` has no rule for `test/connection`) | Expected behavior | Proves backend is reachable and security rules deny unauthenticated reads. No console error emitted. |
| `Failed to load resource: net::ERR_INTERNET_DISCONNECTED` + `Could not reach Cloud Firestore backend... [code=unavailable]` (Test 3 only) | Browser & Firestore SDK when network is dropped while `navigator.onLine === true` | Expected under outage | Correctly treated as transient connectivity failure, not a config error. |
| `Cloud Firestore backend could not be reached right now; operating in offline mode until connectivity is restored.` (Test 3 only) | `src/lib/firebase.ts:106` | Expected warning under outage | Replaces misleading configuration error during network outages. |
| `Failed to load resource: ... 401 (Unauthorized)` (Test 12 only) | Browser logging expected `401` on invalid login test | Expected auth rejection | UI handled it cleanly. |
| `Firebase: Error (auth/invalid-api-key).` (Test 5 only — simulated bad config) | `getAuth(app)` in `src/lib/firebase.ts:17` | **Real gap (simulated)** | If `apiKey` is ever empty/missing in a build, module initialization throws before `testConnection()` runs, blanking the app (no `ErrorBoundary`). |
| `Database '...' not found. Please check your project configuration.` repeating warning (Test 8 only — simulated bad config) | Firestore SDK WebChannel retry loop | **Real gap (simulated)** | If `firestoreDatabaseId` is misspelled, SDK retries repeatedly as warnings; `testConnection()` does not surface a one-time `console.error`. |
| `Firestore (13.5.0)` log label vs `firebase@13.5.1` | `@firebase/app@0.16.8` `dist/index.cjs.js:137` | Harmless upstream mismatch | Cosmetic version string discrepancy only. |

---

## 4. Assessment of Key Questions

1. **Is Firestore long-polling correctly configured?**
   **Yes.** `initializeFirestore(app, { experimentalForceLongPolling: true }, firebaseConfig.firestoreDatabaseId)` is valid for `@firebase/firestore@4.21.0`, is not combined with `experimentalAutoDetectLongPolling`, and was verified live on the wire via `CI=1` and `TYPE=xmlhttp` query parameters with sub-100 ms poll responses and zero streaming timeouts.
2. **Is offline handling safe?**
   **Mostly yes.** When `navigator.onLine === false`, missing `firestoreDatabaseId` still logs `Please check your Firebase configuration.` (line 95 runs before line 99). During a network outage with `navigator.onLine === true`, it logs a warning instead of a false configuration error. However, it does not guard top-level `initializeApp`/`getAuth` against a missing `apiKey`, does not catch `not-found` database errors, and does not re-run `testConnection()` when `online` fires.
3. **Does offline behavior hide genuine authentication failures?**
   **No.** Authentication checks (`onAuthStateChanged`, `signInWithPopup`, and server-side `/api/me` / `/api/auth/login`) are completely separate from `testConnection()`'s `navigator.onLine` check.
4. **Are Firestore-dependent features unchanged?**
   All Firestore reads/writes live exclusively in `src/lib/workArchive.ts` (`work_items`, `versions`, `work_timeline`, `work_backups`, `work_ai_summaries`). `TeamChatWidget` uses Express `/api/driver-docs/messages`, not Firestore. `src/lib/workArchive.ts`, `firestore.rules`, and `firebase-applet-config.json` were not modified.

---

## 5. Regression Checks & Database Side-Effect Disclosure

### Backend API Auth-Gate Checks (all unauthenticated)

| Endpoint | HTTP Status | Result |
| :--- | :--- | :--- |
| `GET /api/health` | `200` (`storageOk: true`, `motiveConfigured: true`) | **PASS** |
| `GET /api/me` | `401` | **PASS** |
| `GET /api/reviewers` | `401` | **PASS** |
| `GET /api/audit` | `401` | **PASS** |
| `GET /api/users` | `401` | **PASS** |
| `GET /api/driver-docs/messages` | `401` | **PASS** |

### Local Database Integrity Disclosure (`data/portal-db.json`)

- **Backup SHA-256** (`.backups/pre-group-a/portal-db.json.bak`): `0566f67d37caa175d844d62d77117e2509a5d02af9e5723fa7c7239bed07a97b`
- **Current SHA-256** (`data/portal-db.json`): `a51d932ef3b2b72759956c6fbc8d0b238422535b3aa710ad151d93449a576f4b`
- **Exact difference:** `loginHistory` grew from `0` → `1` entry (and its `seq` counter incremented by 1) at `2026-12-31T13:52:01.647Z` as an automatic side effect of Test 12 submitting an invalid username/password (`POST /api/auth/login` → `401`).
- **All core collections unchanged:** `users` (identical), `reviewers` (identical), `driverDocMessages` (identical).
- **No silent restoration performed** per restrictions. `.backups/pre-group-a/portal-db.json.bak` remains intact if you wish to restore the exact pre-test `loginHistory` state.

---

## 6. Recommended Next Steps (Before Implementing Any Further Changes)

No code changes were made during this verification. If you approve a small follow-up hardening pass on `src/lib/firebase.ts` (and optionally `src/main.tsx`), the proposed fixes are:

1. **Validate required Firebase config before calling `getAuth(app)`** (or guard initialization + log a single clear error) and add a minimal React `ErrorBoundary` in `src/main.tsx` so a missing `apiKey` never produces a blank white screen.
2. **Handle `not-found` / `invalid-argument` in `testConnection()`'s `catch` block** so a wrong `firestoreDatabaseId` logs a clear one-time `console.error` instead of only repeating SDK retry warnings.
3. **Optional — Re-test connectivity on `window` `'online'`** only if `testConnection()` previously failed as offline, and only when the user has not completed a probe yet.
4. **Manual user check in the live AI Studio preview:** Sign in with Google (`ak@transportsystemsgroup.com`) and open a **Work Archive** tab (`work-overview` / `work-archive`) to verify authenticated Firestore reads (and optionally create/archive a safe test item) end-to-end, since headless testing could not run Google OAuth.
5. **Confirm whether to restore `data/portal-db.json`** from `.backups/pre-group-a/portal-db.json.bak` to remove the single failed-login `loginHistory` entry created by Test 12.
6. **Note for Railway readiness:** `test/connection` is blocked by Pillar 0 default-deny (expected). No rule change is needed, and Railway configuration (`Dockerfile`, `railway.json`, `server/store.ts`) remains untouched.
