# Stage 2 Report — Production Database Startup Protection & Railway Volume Permissions

**Application:** Transport Systems — Fleet Safety & DOT Compliance Portal  
**Date:** 2026-12-31  
**Branch:** `railway-readiness` (uncommitted working tree; zero commits/pushes)  
**Scope Executed:** Stage 2 only (fail-closed startup protection, isolated disposable DB testing, Railway volume permission analysis, transfer sequence, Git readiness).  
**Production Database Copied/Modified/Transferred?** **No.**  
**Dockerfile / Deployment Config / Auth / Schema Modified?** **No.**  
**Secrets or PII Exposed?** **No.**

---

## 1. Files Modified & Backup Created

| File | Action | Reason |
| :--- | :--- | :--- |
| `.backups/pre-stage-2/store.ts` | Created (backup) | Pre-Stage-2 backup of `server/store.ts` (excluded from Git via `.gitignore`) |
| `server/store.ts` (`ensureLoaded()`) | Modified | Replaced silent `catch {}` fallback and unconditional empty-DB creation with strict fail-closed startup protection |
| `dist-server/server.js` | Rebuilt (`npm run build:server`) | Compiled updated server for isolated runtime testing (`274.9 KB`, gitignored) |
| `RAILWAY_STAGE_2_DATABASE_PROTECTION_REPORT.md` | Created | This Stage 2 report |

**Untouched files verified:** `Dockerfile`, `railway.json`, `.dockerignore`, `server.ts`, `server/auth.ts`, `server/config.ts`, `data/portal-db.json`, `.backups/pre-group-a/portal-db.json.bak`.

---

## 2. Task A — Fail-Closed Database Startup Behavior (`server/store.ts`)

No schema, record format, permission, or normal `saveDb()` atomic-write changes were made. `ensureLoaded()` now behaves as follows:

| Database File Condition | `NODE_ENV=production` (default) | `NODE_ENV=production` + `ALLOW_EMPTY_DB_INIT=true` | `NODE_ENV=development` (dev/test) |
| :--- | :--- | :--- | :--- |
| **Missing file (`ENOENT`)** | **Throws `FATAL` → exit `1`** (creates no file) | Logs warning & deliberately initializes new DB | Initializes new DB normally |
| **Unreadable file (`EACCES`, I/O error)** | **Throws `FATAL` → exit `1`** (untouched) | **Throws `FATAL` → exit `1`** (never overwrites) | **Throws `FATAL` → exit `1`** (never overwrites) |
| **0-byte / whitespace-only file** | **Throws `FATAL` → exit `1`** (untouched) | **Throws `FATAL` → exit `1`** (never overwrites) | **Throws `FATAL` → exit `1`** (never overwrites) |
| **Corrupted JSON** | **Throws `FATAL` → exit `1`** (untouched) | **Throws `FATAL` → exit `1`** (never overwrites) | **Throws `FATAL` → exit `1`** (never overwrites) |
| **Invalid root type (e.g. `[]`, `null`)** | **Throws `FATAL` → exit `1`** (untouched) | **Throws `FATAL` → exit `1`** (never overwrites) | **Throws `FATAL` → exit `1`** (never overwrites) |
| **Empty JSON `{}` / no `users` records** | **Throws `FATAL` → exit `1`** (untouched) | Initializes owner account deliberately | Initializes owner account normally |
| **Valid existing DB** | Loads normally | Loads normally | Loads normally |

**Minor efficiency bonus:** `ensureLoaded()` now calls `defaultDb()` once instead of three times per boot, avoiding redundant `defaultReviewers.json` reads.

---

## 3. Task B — Isolated Disposable Database Test Results (`9 / 9` Passed)

All tests ran against **brand-new synthetic files in `/tmp/tsg-stage2-*`** (zero copies of the real `data/portal-db.json` were created). Tests 1–8 booted the compiled production binary `node dist-server/server.js`; Test 9 tested dev initialization via `server/store.ts`.

| # | Test Scenario | Exit Code | File Created? | Before SHA-256 | After SHA-256 | Result |
| :- | :--- | :---: | :---: | :--- | :--- | :---: |
| 1 | Missing production DB | `1` | `false` | *(absent)* | *(absent)* | **PASS** |
| 2 | 0-byte empty production DB | `1` | *(existing)* | `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855` | `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855` | **PASS** |
| 3 | Empty JSON `{}` (no opt-in flag) | `1` | *(existing)* | `44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a` | `44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a` | **PASS** |
| 4 | Corrupted JSON **even with `ALLOW_EMPTY_DB_INIT=true`** | `1` | *(existing)* | `af4d4da9f58a003dd856fb633b9210fd3f6071091b6e1b27da0f5a5b95c2c5fe` | `af4d4da9f58a003dd856fb633b9210fd3f6071091b6e1b27da0f5a5b95c2c5fe` | **PASS** |
| 5 | Invalid root JSON structure (`[]`) | `1` | *(existing)* | `4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945` | `4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945` | **PASS** |
| 6 | Unreadable DB (`chmod 000` → `EACCES`) | `1` | *(existing)* | `1cd92c7a2ebe917c3f2ec9c67e1555b0def56d7e668e2a81a58eebe0c37133fe` | `1cd92c7a2ebe917c3f2ec9c67e1555b0def56d7e668e2a81a58eebe0c37133fe` | **PASS** |
| 7 | Synthetic valid production DB (`SIGTERM` clean exit) | `0` | *(existing)* | `3943ae85ab75f21a499ee3b4c632e9342586e37611cb0528180ea39560d76f34` | `3943ae85ab75f21a499ee3b4c632e9342586e37611cb0528180ea39560d76f34` | **PASS** |
| 8 | Deliberate new DB (`ALLOW_EMPTY_DB_INIT=true`) | `0` | `true` | *(absent)* | `e4aeb402dd8023352eb1ebbb07364c74d7cea0d67bb018e965d159d2a1192a93` | **PASS** |
| 9 | Development initialization (`NODE_ENV=development`) | `0` | `true` | *(absent)* | *(temp dir removed)* (`DEV_USERS=1`) | **PASS** |

### Real Production Database & Existing Backup Integrity Check (Read-Only)
| File | SHA-256 | Match? |
| :--- | :--- | :---: |
| `data/portal-db.json` | `0566f67d37caa175d844d62d77117e2509a5d02af9e5723fa7c7239bed07a97b` | **UNCHANGED** |
| `.backups/pre-group-a/portal-db.json.bak` | `0566f67d37caa175d844d62d77117e2509a5d02af9e5723fa7c7239bed07a97b` | **EXACT MATCH** |

### Build & Type Checks
- `compile_applet`: **Passed**
- `lint_applet` (`tsc --noEmit`): **Passed (0 errors)**
- `npm run build:server`: **Passed (`274.9 KB`)**

---

## 4. Task C — Railway Volume Permissions Comparison

**Sandbox Testing Note:** `docker` is **not installed** in this environment (`DOCKER_NOT_AVAILABLE`), so neither Option 1 nor Option 2 could be executed inside a live Docker container here. Local Unix `EACCES` handling (`chmod 000`) **was** tested and passed (Test #6). Both options below are evaluated against the actual `Dockerfile` and official Railway docs (`https://docs.railway.com/volumes`).

**Current `Dockerfile` (unchanged):**
- Runner base image: `node:22-alpine`
- Line 31: `RUN mkdir -p /data && chown -R node:node /app /data`
- Line 32: `USER node`
- Line 36: `CMD ["node", "dist-server/server.js"]`
- **Problem:** Railway mounts persistent volumes as **`root` (`UID 0`)** at container startup, overriding build-time ownership on `/data`. Running as `USER node` causes `EACCES` in `checkDataDirHealth()` / `ensureLoaded()`.

| Criteria | Option 1: `RAILWAY_RUN_UID=0` (Env Variable) | Option 2: Root Entrypoint + `su-exec node` Privilege Drop |
| :--- | :--- | :--- |
| **How it works** | Railway forces the container process to run as `root` (`UID 0`), matching the mounted `/data` volume owner | Container starts briefly as `root`, verifies/sets ownership **only** on `/data` (not recursive across arbitrary files if already owned by `node`), then permanently drops privileges with `exec su-exec node node dist-server/server.js` |
| **Official Railway Support** | **Yes** — explicitly documented by Railway | **Yes** — standard Docker/Alpine pattern documented by Railway for apps that must stay non-root |
| **Technical Compatibility** | Compatible with `node:22-alpine` (`node` does not forbid `UID 0`) | Compatible with `node:22-alpine` (`apk add --no-cache su-exec`) |
| **Dockerfile Modification Needed?** | **No** (zero image changes) | **Yes** (requires separate approval to add `su-exec` + `entrypoint.sh` and remove `USER node` before `ENTRYPOINT`) |
| **Security Posture** | **Lower:** App process (Express, file parsers, `unpdf`, `exceljs`, outbound HTTP) runs as `root` inside container | **Higher (Defense-in-Depth):** Node app process never runs as `root`; privilege drop is permanent (`exec`) |
| **Risk on Existing Production Volume** | Zero ownership changes on `/data` | If implemented carelessly, `chown -R` can touch files unexpectedly; should check ownership of `/data` itself (and only `portal-db.json` if needed) |
| **Container-Tested Here?** | No (`docker` unavailable in sandbox) | No (`docker` unavailable in sandbox) |

### Security Recommendation
- **Preferred long-term (strongest security):** **Option 2 (`su-exec node` entrypoint)** — recommended **after** you approve a small `Dockerfile` edit and test the built image once Docker/Railway is available.
- **Fastest zero-`Dockerfile`-change fallback (officially documented):** **Option 1 (`RAILWAY_RUN_UID=0`)** — safe as a short-term launch setting if you do not want to modify `Dockerfile` yet, though running the Node web process non-root (Option 2) is better security practice.

---

## 5. Task D — Safe Initial Database Transfer Sequence (Not Yet Executed)

With Stage 2's fail-closed guard now active, **even if the app accidentally starts before upload, it will exit cleanly with `FATAL` instead of creating an empty DB.** Follow this sequence when ready:

1. **Create a second independent backup** (with your approval) and store an encrypted off-machine copy; verify SHA-256 equals `0566f67d37caa175d844d62d77117e2509a5d02af9e5723fa7c7239bed07a97b`.
2. **Create Railway project & service**, and attach a **Persistent Volume** mounted at **`/data`** (Free plan max: `0.5 GB`).
3. **Configure Railway Variables:** `DATA_DIR=/data`, `SESSION_SECRET`, `GOMOTIVE_API_KEY` (leave `PORT`, `MOTIVE_OAUTH_TOKEN`, `MOTIVE_API_KEY`, and `ALLOW_EMPTY_DB_INIT` **unset**), plus `RAILWAY_RUN_UID=0` *(if choosing Option 1)*.
4. **Start a controlled bootstrap hold process** by temporarily setting **Custom Start Command** in Railway to:
   ```sh
   node -e "const h=require('http');h.createServer((q,r)=>{r.writeHead(200,{'Content-Type':'application/json'});r.end('{\"status\":\"bootstrap\"}');}).listen(process.env.PORT||3000,'0.0.0.0',()=>console.log('bootstrap ready'));"
   ```
   *(Mounts `/data` and keeps health checks green while performing zero DB reads/writes.)*
5. **Upload the existing database using the volume-relative path** (from your local machine with Railway CLI linked to the service):
   ```bash
   railway volume files upload ./data/portal-db.json /portal-db.json
   railway volume files list /
   ```
   *(Note: `/portal-db.json` is relative to the volume root, which maps to `/data/portal-db.json` inside the container.)*
6. **Verify SHA-256 BEFORE starting the app:**
   ```bash
   railway volume files download /portal-db.json /tmp/railway-verify-portal-db.json
   sha256sum /tmp/railway-verify-portal-db.json
   rm -f /tmp/railway-verify-portal-db.json
   ```
   **Proceed ONLY if the hash equals `0566f67d37caa175d844d62d77117e2509a5d02af9e5723fa7c7239bed07a97b`.**
7. **Remove the Custom Start Command override** so Railway runs `node dist-server/server.js`, and **Redeploy**.
8. **Verify post-startup:** `GET /api/health` → `200` with `"storageOk": true` and `"motiveConfigured": true`; confirm 14 users, 8 reviewers, 1 doc message, auth works, persistence survives restart, and **add `<railway-domain>` to Firebase Authorized domains**.
9. **Verify local source unchanged:** `sha256sum data/portal-db.json` still equals `0566f67d37caa175d844d62d77117e2509a5d02af9e5723fa7c7239bed07a97b`.

---

## 6. Task E — Git Readiness Check (Read-Only)

| Check | Result |
| :--- | :--- |
| **Current Branch** | `railway-readiness` |
| **Commits on Branch?** | **None** (`fatal: Needed a single revision` — zero commits exist yet) |
| **Git Remote Configured?** | **None** (`git remote -v` empty) |
| **Sensitive Files Ignored?** | **Verified:** `data/portal-db.json`, `.backups/pre-stage-2/store.ts`, `.env`, `dist-server/` all matched `.gitignore` |
| **Uncommitted Files** | All workspace files are currently untracked (`??`), including `.aistudio/` (review whether to ignore `.aistudio/` before first commit) |
| **Commits / Pushes Made?** | **None** |

---

## 7. Remaining Deployment Blockers & Exact Next Steps

1. **Choose Volume Permission Strategy:** Approve **Option 2 (`su-exec` `entrypoint.sh` edit to `Dockerfile`)** for stronger security, OR confirm **Option 1 (`RAILWAY_RUN_UID=0` env var)** for zero `Dockerfile` changes.
2. **Docker Build Verification:** Because Docker is unavailable here, verify the image build on a Docker-enabled machine or during Railway's first bootstrap deploy.
3. **Commit & Push `railway-readiness`:** Decide on `.aistudio/`, stage only safe files (double-check `git status` excludes `data/`, `.backups/`, `.env*`), commit, and push to a private repo (or use Railway CLI `railway up`).
4. **Install/Authenticate Railway CLI Locally** (not installed in this sandbox) to run the verified volume upload & download-back SHA-256 check.
5. **Provision Railway Project, `/data` Volume, Variables, and Firebase Authorized Domain.**
6. **Note:** `ALLOW_EMPTY_DB_INIT` must remain **unset** on production Railway deploys.

---

## Final Conclusion

**READY FOR STAGE 3 REVIEW**

*(Fail-closed startup protection is implemented in `server/store.ts`, compiled, linted, and verified across 9/9 isolated disposable database tests with identical before/after SHA-256 hashes. The real `data/portal-db.json` and existing backup remain completely untouched. No migration, `Dockerfile` edit, commit, push, or deployment has been performed. Proceed to Stage 3 review to select Option 1 vs. Option 2 and approve Git/Railway execution steps.)*
