# Stage 3 Report — Railway Persistent Volume Permission Validation & Migration Preparation

**Application:** Transport Systems — Fleet Safety & DOT Compliance Portal  
**Date:** 2026-12-31  
**Branch:** `railway-readiness` (uncommitted working tree; zero commits/pushes)  
**Production Files Modified?** **None.** (`Dockerfile`, `railway.json`, `.dockerignore`, `server.ts`, `server/store.ts`, `data/portal-db.json`, and `.backups/pre-group-a/portal-db.json.bak` are all untouched.)  
**Experimental Artifact Created (Gitignored/Dockerignored):** `.backups/experimental-stage-3/docker-entrypoint.sh` (isolated draft only — **not** wired into `Dockerfile`)  
**Production Deployment / Data Transfer?** **None.**  
**Secrets or PII Exposed?** **No.**

---

## 1. Stage 3A — Environment Readiness (Tested & Verified)

| Tool / Runtime | Status in Sandbox | Exact Finding |
| :--- | :--- | :--- |
| **Host OS / Kernel** | Verified | Debian GNU/Linux 12 (bookworm), `Linux 4.19.0-gvisor x86_64` |
| **Current Sandbox User** | Verified | `uid=1000(appuser) gid=1000(appuser)` (non-root) |
| **Docker** | **NOT FOUND** | No Docker Engine / CLI available |
| **Docker Compose** | **NOT AVAILABLE** | Dependent on Docker |
| **Podman / nerdctl / containerd** | **NOT FOUND** | No alternative container runtime available |
| **Railway CLI** | **NOT FOUND** | Cannot run `railway volume` commands from this sandbox |
| **`su-exec` / `gosu`** | **NOT FOUND** | Not installed on host (`chroot` present, unused) |
| **Node.js** | Found | `v22.24.0` |
| **npm** | Found | `10.9.9` |
| **Bun** | Found | `1.4.5` |

### Exact Requirements to Run Container Tests on Your Machine (Do Not Install Here Without Approval)
1. **Docker Desktop / Docker Engine** (Linux, macOS, or Windows with WSL2) — provides `docker build` and `docker run` with disposable bind/named volumes.
2. **Railway CLI** (`npm install -g @railway/cli` or official installer) — needed later during Stage 4/production transfer to run `railway volume files upload` and `railway volume files download`.
3. **Note on this sandbox:** Running inside **gVisor** as non-root `uid=1000` prevents native Docker daemon installation here anyway. Container tests **must** be executed on a Docker-enabled workstation/CI runner or directly on a disposable Railway test service.

---

## 2. Configuration Findings (Inspected — Verified Against Docs)

### Existing `Dockerfile` & `railway.json`
- **Builder:** `oven/bun:1.2-alpine` (`bun install --frozen-lockfile`, `bun run build`)
- **Runner:** `node:22-alpine` (`ENV NODE_ENV=production`, `ENV DATA_DIR=/data`, `ENV NODE_OPTIONS=--max-old-space-size=384`)
- **Ownership & user:** `RUN mkdir -p /data && chown -R node:node /app /data` followed by `USER node`
- **Command:** `CMD ["node", "dist-server/server.js"]`
- **`railway.json`:** `"startCommand": "node dist-server/server.js"` (`healthcheckPath: "/api/health"`, `healthcheckTimeout: 60`)
- **`DATA_DIR` handling:** `server/store.ts` resolves `DATA_DIR` from `process.env.DATA_DIR || ./data`, checks `R_OK | W_OK` in `checkDataDirHealth()`, and enforces **Stage 2 fail-closed startup** in `ensureLoaded()`.

### Two Critical Documentation Findings Discovered in Stage 3
1. **`railway.json` `startCommand` bypasses `Dockerfile` `ENTRYPOINT`!**  
   Per official Railway documentation (`railway.com`), setting `deploy.startCommand` in `railway.json` **completely overrides** both `ENTRYPOINT` and `CMD` in `Dockerfile`.  
   → **Implication for Option 2:** If Option 2 (`ENTRYPOINT ["/docker-entrypoint.sh"]`) is later approved, **`"startCommand"` MUST be removed from `railway.json`**, or the entrypoint script will never execute on Railway!
2. **`node:22-alpine` does NOT include `su-exec` preinstalled.**  
   → **Implication for Option 2:** `Dockerfile` must explicitly run `RUN apk add --no-cache su-exec` in the `node:22-alpine` runner stage.

---

## 3. Clear Classification of Verification Status

### A. Tested and Verified (In This Sandbox)
- **Environment & tooling check:** Confirmed versions and absence of Docker, Podman, Railway CLI, `su-exec`, `gosu`.
- **Production DB & backup integrity (read-only):**
  - `data/portal-db.json`: SHA-256 `0566f67d37caa175d844d62d77117e2509a5d02af9e5723fa7c7239bed07a97b` (unchanged)
  - `.backups/pre-group-a/portal-db.json.bak`: SHA-256 `0566f67d37caa175d844d62d77117e2509a5d02af9e5723fa7c7239bed07a97b` (exact match)
- **Experimental entrypoint script syntax (`sh -n`):** Passed (`POSIX_SH_SYNTAX_OK`) on `.backups/experimental-stage-3/docker-entrypoint.sh`.
- **Experimental entrypoint non-root branch only** (against disposable `/tmp` dirs):
  - Writable dir → executed command cleanly as `uid=1000` (`EP_OK_UID=1000`).
  - Missing dir → exited non-zero cleanly (`EP_MISSING_BLOCKED_OK`).
- **Stage 2 fail-closed DB startup protection:** Already verified `9 / 9` isolated synthetic tests in Stage 2 (including `chmod 000` → `EACCES`, missing DB, 0-byte, corrupt JSON, valid DB, explicit init flag, dev init).

### B. Inspected but NOT Tested (Blocked by Missing Docker Daemon)
- **Stage 3B — Option 1 (`RAILWAY_RUN_UID=0`) container tests:** **NOT RUN.** No container runtime available to verify live runtime UID `0`, mounted volume read/write, or container restart persistence.
- **Stage 3C — Option 2 (`su-exec node` entrypoint) container tests:** **NOT RUN.** Root startup branch of `.backups/experimental-stage-3/docker-entrypoint.sh` (non-recursive `chown` on `/data` and `/data/portal-db.json`, `su-exec` presence check, writable test as `node`, permanent privilege drop to PID 1 `node`) **could not be executed** without Docker/root:
  - Empty disposable volume → **NOT TESTED**
  - Volume with existing test DB → **NOT TESTED**
  - Root-owned test DB → **NOT TESTED**
  - Missing/unreadable DB inside container → **NOT TESTED**
  - Container restart persistence → **NOT TESTED**
- **Actual `node:22-alpine` `node` UID/GID inside container:** **NOT RUNTIME-VERIFIED** (standard official Alpine image uses `1000:1000`, must confirm during Docker test).
- **`docker build` of production `Dockerfile`:** **NOT RUN.**

### C. Recommended but NOT Verified
- **Option 2 (`su-exec` privilege-drop entrypoint)** is **recommended** as the stronger long-term security design once tested in Docker — **NOT yet verified inside a container**, so **do not modify production `Dockerfile` or `railway.json` until Docker verification succeeds.**

---

## 4. Option 1 vs. Option 2 Comparison

| Dimension | Option 1: `RAILWAY_RUN_UID=0` | Option 2: Controlled Entrypoint + `su-exec node` |
| :--- | :--- | :--- |
| **Runtime app UID** | `0` (`root`) | `node` (non-root, permanent `exec` drop) |
| **Volume access on Railway root-mounted `/data`** | Native (UID matches) | Explicit non-recursive `chown` only on `/data` and `/data/portal-db.json` |
| **Unrelated volume files touched?** | No | **No** (no `chown -R`) |
| **Failure behavior if `su-exec` missing** | N/A | Exits `1` (`FATAL`), refuses to run app as root |
| **`Dockerfile` changes required** | None | Add `apk add --no-cache su-exec`, copy `docker-entrypoint.sh`, remove `USER node` before `ENTRYPOINT` |
| **`railway.json` changes required** | None | **Must remove `deploy.startCommand`** so `ENTRYPOINT` is not bypassed |
| **Security risk profile** | Higher — web server, PDF/Excel/CSV/HTML parsers, and outbound HTTP run as `root` | Lower — principle of least privilege (Node PID 1 runs as `node`) |
| **Container-verified in this sandbox?** | **No (Docker unavailable)** | **No (Docker unavailable)** |

---

## 5. Experimental Entrypoint Design (Draft Saved Only in `.backups/experimental-stage-3/docker-entrypoint.sh`)

To keep production files untouched, the draft script is stored solely inside `.backups/experimental-stage-3/` (excluded from Git and Docker). Key behaviors:
1. Refuses to run with no command arguments.
2. When started as `root` (`UID 0`):
   - Confirms `$DATA_DIR` (`/data`) exists as a directory.
   - Applies **non-recursive** `chown` to `$DATA_DIR` only if UID differs from `node`.
   - Applies `chown` to `$DATA_DIR/portal-db.json` **only if it exists as a regular file** and UID differs (never touches unrelated files).
   - Verifies `su-exec` is installed; **exits `1`** rather than running the app as `root` if missing.
   - Tests read/write access on `$DATA_DIR` **as `node:node`** via `su-exec`.
   - Replaces PID 1 via `exec su-exec node:node "$@"` so the app never stays running as `root`.
3. When already non-root: verifies `$DATA_DIR` is readable & writable, then `exec "$@"`.

### Commands to Run Option 1 & Option 2 Tests on a Docker-Enabled Machine
*(Provide these exact commands to verify locally before changing production `Dockerfile` / `railway.json`.)*

```bash
# 1) Create disposable volume & synthetic test DB (NEVER use real data/portal-db.json)
docker volume create tsg-stage3-vol
docker run --rm -v tsg-stage3-vol:/data node:22-alpine sh -c \
  'echo "{\"users\":{\"test@example.com\":{\"email\":\"test@example.com\",\"role\":\"admin\",\"status\":\"Active\"}}}" > /data/portal-db.json && chown 0:0 /data/portal-db.json && chmod 600 /data/portal-db.json'

# 2) Build disposable Option 2 test image (uses a temp Dockerfile copy — leave repo Dockerfile untouched)
#    Add: RUN apk add --no-cache su-exec
#         COPY .backups/experimental-stage-3/docker-entrypoint.sh /docker-entrypoint.sh
#         RUN chmod +x /docker-entrypoint.sh
#         (remove USER node so entrypoint starts as root, drops to node)
#         ENTRYPOINT ["/docker-entrypoint.sh"]
#         CMD ["node", "dist-server/server.js"]

# 3) Verify runtime PID 1 UID is NOT 0 (should print node / 1000) and /api/health returns 200
docker run -d --name tsg-opt2-test -p 3950:3000 -v tsg-stage3-vol:/data -e SESSION_SECRET=test-only <test-image>
docker exec tsg-opt2-test id
docker exec tsg-opt2-test ps -eo pid,uid,comm
curl -sS http://127.0.0.1:3950/api/health

# 4) Restart and verify persistence
docker restart tsg-opt2-test && sleep 2
curl -sS http://127.0.0.1:3950/api/health
docker exec tsg-opt2-test ls -la /data

# 5) Clean up disposable resources
docker rm -f tsg-opt2-test && docker volume rm tsg-stage3-vol
```

---

## 6. Stage 3D — Exact Future Migration Sequence (Not Executed)

*(Requires your explicit approval and completion of Docker testing above before executing.)*

1. **Pre-migration backup:** Create a second local + encrypted off-machine backup of `data/portal-db.json`; confirm SHA-256 = `0566f67d37caa175d844d62d77117e2509a5d02af9e5723fa7c7239bed07a97b`.
2. **Apply approved permission config:** Either set `RAILWAY_RUN_UID=0` (Option 1) **or** apply tested `su-exec` `Dockerfile` + remove `startCommand` from `railway.json` (Option 2).
3. **Commit & push `railway-readiness`** (confirming `data/`, `.backups/`, `.env*` remain gitignored).
4. **Create Railway project & service**; attach **Persistent Volume** mounted at **`/data`**.
5. **Prevent app startup before transfer:** Set temporary **Custom Start Command** in Railway UI to the lightweight bootstrap server:
   ```sh
   node -e "const h=require('http');h.createServer((q,r)=>{r.writeHead(200,{'Content-Type':'application/json'});r.end('{\"status\":\"bootstrap\"}');}).listen(process.env.PORT||3000,'0.0.0.0',()=>console.log('bootstrap ready'));"
   ```
   *(Stage 2 fail-closed protection also blocks accidental empty-DB creation even without this override.)*
6. **Configure Variables:** `DATA_DIR=/data`, `SESSION_SECRET`, `GOMOTIVE_API_KEY` (leave `PORT`, `MOTIVE_OAUTH_TOKEN`, `MOTIVE_API_KEY`, and `ALLOW_EMPTY_DB_INIT` unset; add `RAILWAY_RUN_UID=0` only if choosing Option 1).
7. **Deploy bootstrap container** and confirm `/api/health` returns `{"status":"bootstrap"}`.
8. **Upload existing database** (volume-relative path `/portal-db.json` → container `/data/portal-db.json`):
   ```bash
   railway volume files upload ./data/portal-db.json /portal-db.json
   railway volume files list /
   ```
9. **Verify uploaded SHA-256 BEFORE app startup:**
   ```bash
   railway volume files download /portal-db.json /tmp/railway-verify-portal-db.json
   sha256sum /tmp/railway-verify-portal-db.json
   rm -f /tmp/railway-verify-portal-db.json
   ```
   Must equal `0566f67d37caa175d844d62d77117e2509a5d02af9e5723fa7c7239bed07a97b`.
10. **Confirm ownership & start production app:** Remove temporary Custom Start Command override so Railway runs the real app (`node dist-server/server.js`, or `docker-entrypoint.sh` → `su-exec node` for Option 2). Check startup logs confirm no `EACCES`/`FATAL`.
11. **Verify integrity & restart persistence:** Check `/api/health` (`200`, `storageOk: true`, `motiveConfigured: true`), confirm 14 users, 8 reviewers, 1 doc message, auth works, add `<railway-domain>` to Firebase Authorized domains, write a harmless test entry, restart Railway service, confirm persistence, and confirm local `data/portal-db.json` SHA-256 is unchanged.

---

## 7. Unresolved Blockers

1. **No Docker daemon in sandbox:** Option 1 & Option 2 container tests (`UID`, `su-exec`, root-owned `/data` mount, restart persistence) are **blocked** until executed on a Docker-enabled machine or disposable Railway service.
2. **No Railway CLI in sandbox:** Volume upload/download-back commands must run from your local machine.
3. **`railway.json` `startCommand` conflicts with Option 2 `ENTRYPOINT`:** Must be removed if Option 2 is approved.
4. **Git branch `railway-readiness` has zero commits and no remote.**

---

## Final Conclusion

**BLOCKED – DOCKER OR REQUIRED ENVIRONMENT UNAVAILABLE**

*(Docker, Podman, `su-exec`, and the Railway CLI are not installed in this gVisor sandbox, so container-level tests for Option 1 and Option 2 could not be executed. No production files, `Dockerfile`, `railway.json`, or databases were modified, and no deployment or transfer was performed. Run the isolated Docker commands in Section 5 on a Docker-enabled machine — or test on a disposable Railway service — and share the output before approving Option 2 `Dockerfile`/`railway.json` edits.)*
