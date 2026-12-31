# Railway Database Migration Execution Plan (Option B — Existing Production Database)

**Application:** Transport Systems — Fleet Safety & DOT Compliance Portal  
**Stage Completed:** **Stage 1 Only (Pre-Migration Inspection — Strictly Read-Only)**  
**Date:** 2026-12-31  
**Execution Status:** **STOPPED — Awaiting Explicit User Approval.** Zero files modified (aside from creating this report), zero database copies/transfers performed, zero commits/pushes, zero Railway deployments.  
**Secrets & PII Protection:** Zero passwords, password hashes, MFA secrets, session tokens, API keys, or individual account emails/usernames (aside from the hardcoded owner bootstrap note in code) are included in this report.

---

## 1. Current Database Configuration (Verified Read-Only)

| Property | Verified Value |
| :--- | :--- |
| **Source Database Path** | `data/portal-db.json` (excluded from Git via `.gitignore:6` and Docker via `.dockerignore:5`) |
| **Expected Railway Destination Path (inside container)** | `/data/portal-db.json` |
| **Expected Railway CLI Volume-Relative Path** | **`/portal-db.json`** *(critical: `railway volume files upload` paths are relative to the volume mount root, NOT `/data/...`!)* |
| **Railway Persistent Volume Mount Path** | `/data` (Free tier max size: `0.5 GB`) |
| **File Size** | **`10,816` bytes** (~10.6 KB) |
| **Local Permissions / Owner** | Mode `0600` (`-rw-------`), owner `appuser:appuser` |
| **Current `data/` Contents** | Only `portal-db.json` (zero `.tmp.*` files) |
| **Verified Source SHA-256** | `0566f67d37caa175d844d62d77117e2509a5d02af9e5723fa7c7239bed07a97b` |
| **Existing Backup Path** | `.backups/pre-group-a/portal-db.json.bak` (`10,816` bytes, mode `0644`) |
| **Existing Backup SHA-256** | `0566f67d37caa175d844d62d77117e2509a5d02af9e5723fa7c7239bed07a97b` (**EXACT MATCH**) |
| **Second Independent Backup?** | **Not yet created** (requires your approval under Gate #3 before copying `data/portal-db.json` again, plus storing an off-machine copy in encrypted storage) |

### Aggregate Record Counts (No Sensitive Fields Exposed)
- **Users:** `14` total (`3` admin, `10` auditor, `1` viewer; `1` Google, `13` local; `13` with stored password hashes; `0` with MFA enabled)
- **Reviewers:** `8`
- **Driver Doc Messages:** `1`
- **Audit Refresh Jobs:** `2`
- **Roles defined:** `admin`, `auditor`, `viewer`
- **Other collections currently empty (`0`):** `auditRuns`, `teamChatMessages`, `auditActions`, `suggestionReviewEvents`, `pcStatusObservations`, `driverDocReminders`, `driverDocRenewalStatuses`, `yardPresence`, `yardOverstayAlerts`, `dotAuditSessions`, `dotAuditFindings`, `dotAuditHistory`, `dotSessionDocs`, `disconnectReportMetrics`, `securityAuditLogs`, `loginHistory`, `activeSessions`
- **Schema top-level keys (`24`):** `seq`, `users`, `reviewers`, `auditRuns`, `auditRefreshJobs`, `teamChatMessages`, `auditActions`, `suggestionReviewEvents`, `pcStatusObservations`, `driverDocMessages`, `driverDocReminders`, `driverDocRenewalStatuses`, `gmailSyncState`, `yardPresence`, `yardOverstayAlerts`, `dotAuditSessions`, `dotAuditFindings`, `dotAuditHistory`, `dotSessionDocs`, `disconnectReportMetrics`, `securityAuditLogs`, `loginHistory`, `activeSessions`, `roles`

---

## 2. Stage 1 Inspection Findings

### 2.1 `DATA_DIR` & `portal-db.json` Code References
- `server/store.ts:384–387`:
  - `DATA_DIR = path.resolve((process.env.DATA_DIR || '').trim() || path.resolve(process.cwd(), 'data'))`
  - `DB_FILE = path.join(DATA_DIR, 'portal-db.json')`
- `server/config.ts:28–31`: Resolves `DATA_DIR` identically (`process.env.DATA_DIR` or `./data`).
- `Dockerfile:21`: Sets `ENV DATA_DIR=/data`.
- `.env.example:4`: Local example sets `DATA_DIR=./data`.
- **Single-file persistence confirmed:** No other file in `server.ts`, `server/`, or `src/` hardcodes a different JSON database path. Every write across the backend routes through `saveDb()` in `server/store.ts`.

### 2.2 Atomic Write Implementation (`server/store.ts:524–548`)
- `saveDb()` serializes the in-memory `dbInstance` with `JSON.stringify(db)`, writes to `${DB_FILE}.tmp.${process.pid}` with mode **`0o600`**, calls **`fs.fsyncSync(fd)`**, closes the file descriptor, and atomically renames the temp file over `DB_FILE`.
- On write error, it removes the temp file (best effort) and logs the error without corrupting the existing `portal-db.json`.

### 2.3 CRITICAL FINDING — Auto-Creation & Silent Overwrite Behavior (`server/store.ts:469–518`)
1. **Startup always loads the DB immediately:** `server.ts:1625` calls `markInterruptedJobsFailed()` during `startServer()`, which calls `ensureLoaded()`.
2. **Missing file → auto-creates a brand-new empty DB:** If `/data/portal-db.json` is absent on first boot, `ensureLoaded()` builds `defaultDb()`, adds only the owner account and default reviewers, and **immediately writes a new empty `/data/portal-db.json` via `saveDb()`**.
3. **Unreadable or corrupted file → silent overwrite risk:** Lines `494–496` wrap `fs.readFileSync()` and `JSON.parse()` in an empty `catch {}`. If `/data/portal-db.json` exists but is truncated, corrupted, or hits a permission error during startup, `ensureLoaded()` falls back to `defaultDb()` and **overwrites `/data/portal-db.json` on line 515 (`saveDb()`)**.
4. **In-memory caching risk if uploaded while app is running:** Once `ensureLoaded()` populates `dbInstance`, uploading a replacement `/data/portal-db.json` while the real server is running does **not** reload memory. Any API write before restarting would overwrite the uploaded file with the stale empty in-memory DB.

### 2.4 CRITICAL FINDING — `Dockerfile` Non-Root User vs. Railway Volume Ownership
- `Dockerfile:31–32`: Runs `mkdir -p /data && chown -R node:node /app /data`, then switches to **`USER node`**.
- **Verified Official Railway Behavior (`railway.com`):** Railway mounts Persistent Volumes as **`root` (`UID 0`)** at runtime, which obscures build-time ownership on `/data`. Running as `USER node` against a root-mounted volume typically fails with **`EACCES: permission denied`** inside `checkDataDirHealth()` (`server.ts:1617–1623`), causing startup exit code `1`.
- **Verified Supported Solutions:**
  - **Solution 1 (Zero code/Dockerfile edits — recommended for immediate compatibility):** Set **`RAILWAY_RUN_UID=0`** in **Railway → Service → Variables** so the container runs as `UID 0`, matching the mounted volume owner.
  - **Solution 2 (Keeps non-root `USER node`, requires your approval to edit `Dockerfile`):** Install `su-exec` in `node:22-alpine`, add a small `entrypoint.sh` that runs `chown -R node:node /data`, and drop privileges via `exec su-exec node "$@"`.

### 2.5 Git State & Railway CLI Status
- **Branch:** `railway-readiness` (**zero commits yet**; no remote configured — `git remote -v` is empty).
- **`.gitignore` protection:** Confirmed `data/portal-db.json`, `.backups/`, `.env`, `dist-server/`, `*.tmp.*`, and `*.bak` are ignored.
- **Note on `.aistudio/`:** Not listed in `.gitignore` (no secrets found, review before first `git add`).
- **Railway CLI in this sandbox:** **Not installed** (`railway: not found`). You will run Railway CLI commands from your own machine after installing the CLI (or via Railway Dashboard where noted).

### 2.6 Verified Official Railway Volume Transfer Mechanics (`railway.com`)
- **Timing constraint:** Railway Volumes are mounted **at runtime only** (not at build time and not before a service has a running container). Therefore, a service container **must be running** for `railway volume files upload` or `railway volume browse` to connect via SFTP.
- **Path constraint:** Remote paths in `railway volume files upload <local> <remote>` are **relative to the volume mount root**, NOT the container path!
  - Volume mounted at `/data` → upload destination must be **`/portal-db.json`** (which becomes **`/data/portal-db.json`** inside the container).
  - Do **NOT** pass `/data/portal-db.json` to `railway volume files upload` (that would write `/data/data/portal-db.json`!).
- **Verified Railway CLI commands (from `railway.com` docs — not tested locally because CLI is not installed here):**
  - `railway volume files list /` — lists files at the root of the mounted volume.
  - `railway volume files upload ./data/portal-db.json /portal-db.json` — uploads local DB to volume root (`/data/portal-db.json`).
  - `railway volume files download /portal-db.json ./verify-portal-db.json` — downloads uploaded file back for SHA-256 verification.
  - `railway volume browse /` — opens interactive TUI file browser for the volume.

---

## 3. Recommended Safe Migration Architecture (Prevents Empty DB Creation)

Because Railway requires a running container to mount `/data` for CLI upload **AND** `ensureLoaded()` auto-creates an empty DB if started directly on an empty `/data` volume, you must **prevent `node dist-server/server.js` from running on the initial bootstrap deploy**:

1. **Bootstrap Mode (Zero source-code edits):** On the very first deploy (when `/data` is empty), temporarily override the Railway **Start Command** in **Service → Settings → Deploy → Custom Start Command** to a tiny read-only hold server that binds `$PORT` and returns HTTP `200` on `/api/health` **without importing `store.ts` or touching `/data`**:
   ```sh
   node -e "const h=require('http');h.createServer((q,r)=>{r.writeHead(200,{'Content-Type':'application/json'});r.end('{\"status\":\"bootstrap\"}');}).listen(process.env.PORT||3000,'0.0.0.0',()=>console.log('bootstrap ready'));"
   ```
   *(This keeps Railway's `/api/health` check green, mounts `/data`, and guarantees zero reads/writes to `/data/portal-db.json` during upload!)*
2. **Upload & Hash-Verify:** Upload `./data/portal-db.json` to `/portal-db.json` on the volume, download it back to a temp file, and verify the SHA-256 matches `0566f67d37caa175d844d62d77117e2509a5d02af9e5723fa7c7239bed07a97b` **before** the real app ever boots.
3. **Optional Recommended Code Hardening (Requires Your Approval — Gate #1):** Update `server/store.ts` `ensureLoaded()` so that:
   - If `DB_FILE` **exists** but fails read or `JSON.parse()`, it throws and exits cleanly instead of silently overwriting the DB with `defaultDb()`.
   - If `REQUIRE_EXISTING_DB=true` and `DB_FILE` is missing, it throws and exits cleanly instead of creating an empty DB.

---

## 4. Exact Stage-by-Stage Execution Plan (Not Yet Executed)

### Stage 2 – Additional Backup Protection *(Requires Gate #3 Approval)*
1. Create a second timestamped backup copy locally (outside `data/` and Git) **and** store an encrypted off-machine copy (e.g., password manager / encrypted drive).
2. Verify SHA-256 on original and both backups:
   ```bash
   sha256sum data/portal-db.json .backups/pre-group-a/portal-db.json.bak <second-backup-path>
   ```
   Confirm all hashes equal:
   `0566f67d37caa175d844d62d77117e2509a5d02af9e5723fa7c7239bed07a97b`
3. Confirm `data/portal-db.json` permissions remain `0600` and file is never moved, renamed, or edited.

### Stage 3 – Prepare Railway Service & Upload Database *(Requires Gates #2, #3, #4 Approval)*
1. **Commit & push branch `railway-readiness`** (verify `data/`, `.backups/`, `.env*` are NOT staged via `git status`), or prepare Railway CLI deploy.
2. **Create Railway Project & Service** connected to your repository/branch.
3. **Attach Persistent Volume:** Service → Settings / + New → **Volume** → Mount Path = **`/data`**.
4. **Set Required Environment Variables** (Service → Variables):
   ```env
   RAILWAY_RUN_UID=0
   DATA_DIR=/data
   SESSION_SECRET=<generated via: openssl rand -hex 32>
   GOMOTIVE_API_KEY=<your existing Motive API key>
   # Optional (admin Work Archive AI only):
   # GEMINI_API_KEY=<your Gemini API key>
   ```
   *(Leave `PORT`, `MOTIVE_OAUTH_TOKEN`, and `MOTIVE_API_KEY` unset.)*
5. **Set Temporary Bootstrap Start Command** (Section 3 above) so the first deploy mounts `/data` **without** starting `dist-server/server.js` or creating an empty DB.
6. **Run Initial Bootstrap Deploy** and confirm `/api/health` returns `{"status":"bootstrap"}`.
7. **Upload Existing Database** (from your local machine with Railway CLI linked to the project/service):
   ```bash
   railway volume files upload ./data/portal-db.json /portal-db.json
   railway volume files list /
   ```
8. **Verify Uploaded File Integrity BEFORE Real Startup:**
   ```bash
   railway volume files download /portal-db.json /tmp/railway-verify-portal-db.json
   sha256sum /tmp/railway-verify-portal-db.json
   rm -f /tmp/railway-verify-portal-db.json
   ```
   **STOP immediately** if the downloaded SHA-256 does **not** equal `0566f67d37caa175d844d62d77117e2509a5d02af9e5723fa7c7239bed07a97b`!
   Also verify the local original `data/portal-db.json` still matches the same SHA-256.
9. **Remove Temporary Start Command Override** so `railway.json` / `Dockerfile` starts the real production server (`node dist-server/server.js`), and trigger **Redeploy**.

### Stage 4 – Post-Migration Verification Checklist *(No Secrets in Logs)*
- [ ] `GET https://<railway-domain>/api/health` returns HTTP `200` with `"storageOk": true` and `"motiveConfigured": true`.
- [ ] Startup logs do **not** show `EACCES`, `Failed to persist`, or `DATA_DIR is not set`.
- [ ] Volume contains `/portal-db.json` (and no stray `/data/portal-db.json` nested inside `/data/data/`).
- [ ] Add `<railway-domain>` to **Firebase Console → Authentication → Settings → Authorized domains**.
- [ ] Confirm in Admin **Security & Users** (without logging passwords/hashes): `14` users present (`3` admin, `10` auditor, `1` viewer) with unchanged roles & permissions.
- [ ] Confirm **Daily Audit → Reviewers** shows all `8` reviewers.
- [ ] Confirm **Driver Docs Expiry** preserves the `1` existing document message record.
- [ ] Verify local username/password sign-in works (and Google Sign-In works after adding Authorized Domain).
- [ ] Perform a harmless write (e.g., send/check a test Team Chat message or login history entry), verify it persists, **manually restart/redeploy the Railway service**, and confirm all records & the new write remain intact.
- [ ] Confirm local `data/portal-db.json` SHA-256 is still `0566f67d37caa175d844d62d77117e2509a5d02af9e5723fa7c7239bed07a97b`.

### Stage 5 – Rollback Procedure (If Any Check Fails)
1. **Stop or roll back the Railway service immediately** (do **not** delete the Railway Persistent Volume).
2. **Preserve the failed file for investigation:**
   ```bash
   railway volume files download /portal-db.json ./failed-railway-portal-db.json
   ```
   *(Do not overwrite `./data/portal-db.json`!)*
3. **Record the exact failure** (HTTP status, startup log error, SHA-256 mismatch, or permission error — redact all secrets).
4. **Recover cleanly:**
   - Fix root cause (e.g., verify `RAILWAY_RUN_UID=0`, verify `DATA_DIR=/data`, verify file was uploaded to `/portal-db.json` not `/data/portal-db.json`).
   - Switch back to the temporary bootstrap Start Command before re-uploading from the verified backup.
   - Verify SHA-256 after download-back before re-enabling `node dist-server/server.js`.
5. **Confirm local original `data/portal-db.json` and `.backups/pre-group-a/portal-db.json.bak` remain untouched.**

---

## 5. Approval Gates Required Before Any Further Action

I will **not** perform any of the items below without your explicit approval:

1. **Gate #1 — Application Source-Code Modification:** *(Optional, recommended)* Harden `server/store.ts` `ensureLoaded()` so it fails loudly instead of silently overwriting a corrupt/unreadable `portal-db.json`, and supports `REQUIRE_EXISTING_DB=true`.
2. **Gate #2 — Dockerfile / Deployment Config Modification:** *(Optional)* If you prefer keeping non-root `USER node` instead of setting `RAILWAY_RUN_UID=0`, approve adding `su-exec` + `entrypoint.sh` to `Dockerfile`.
3. **Gate #3 — Production Database Copy / Transfer:** Approve creating a second local backup copy and transferring `data/portal-db.json` to Railway Volume `/data/portal-db.json` (executed by you via Railway CLI or with CLI installed/authenticated).
4. **Gate #4 — Git Commit/Push & Railway Deployment:** Approve committing `railway-readiness` (excluding `data/`, `.backups/`, `.env*`), setting Railway Variables, deploying the bootstrap hold server, and starting `node dist-server/server.js`.
5. **Gate #5 — Overwrite Guard:** Zero operations that could overwrite `data/portal-db.json` or an existing populated Railway volume file will ever run without explicit approval.

---

## 6. Risks & Unresolved Issues

1. **`ensureLoaded()` silent overwrite bug (`server/store.ts:494–515`):** A corrupted/partial/unreadable `/data/portal-db.json` is silently replaced with an empty DB on startup unless hardened (Gate #1).
2. **Non-root `USER node` vs. root-mounted Railway Volume:** Will crash with `EACCES` unless `RAILWAY_RUN_UID=0` is set in Railway Variables (or `Dockerfile` is updated with `su-exec`, Gate #2).
3. **Railway CLI not installed in this sandbox:** Automated transfer cannot be executed from here; upload must run from your local machine with Railway CLI (`railway volume files upload`) or an authenticated session.
4. **Git branch `railway-readiness` has zero commits and no remote:** Must be committed/pushed (or deployed via `railway up`) before Railway can build it.
5. **Existing `auditRefreshJobs` count = `2`:** Normal historical job state entries; on first boot, `markInterruptedJobsFailed()` marks any `running` job as `failed` cleanly (which will trigger `saveDb()` and therefore change the **Railway** copy's SHA-256 *after* startup if either job was `running` — verify the SHA-256 **before** startup!).
6. **File permissions after upload (`0600` vs `0644`):** Using `RAILWAY_RUN_UID=0` ensures Railway can read/write regardless of uploaded mode; `saveDb()` re-creates the file with mode `0600` on first write.
7. **Firebase Authorized Domain:** Google Sign-In & Gmail sync require adding `<railway-domain>` in Firebase Console after the domain is generated.
8. **Not yet tested:** Live `railway volume files upload`, `docker build`, live Motive API scopes, live Firestore/Gmail/Gemini calls, and Railway Free sleep/wake cycles.

---

## Conclusion

**NOT READY – ISSUES FOUND**

*(The migration plan is complete, accurate, and ready for your review, but execution is blocked pending: (1) your decision on **Gate #1** (`server/store.ts` fail-fast guard against auto-create/silent-overwrite) and **Gate #2** (`RAILWAY_RUN_UID=0` vs. `su-exec` `entrypoint.sh`), (2) committing/pushing `railway-readiness` and creating your Railway project/volume, and (3) installing/authenticating the Railway CLI on your machine for the verified `/portal-db.json` upload. No files were altered, no database copies or transfers were performed, and no deployment was run.)*
