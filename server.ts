import crypto from 'crypto';
import express, { type NextFunction, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import zlib from 'zlib';
import {
  addViolationCategories,
  auditContractResponse,
  buildFleetAudit,
  filterUnassignedAuditPayload,
  pcSetting,
  recordPcStatusObservations,
  refreshYardOverstay,
} from './server/auditEngine.ts';
import {
  type AuthenticatedRequest,
  buildOtpAuthUri,
  extractClientIp,
  extractUserAgent,
  findUserRecord,
  generateTotpSecret,
  hashScryptPassword,
  issueLocalSessionToken,
  requireAuth,
  requirePermission,
  requireRoles,
  verifyScryptPassword,
  verifyTotpCode,
} from './server/auth.ts';
import { config } from './server/config.ts';
import {
  attachDotBolFile,
  attachDotFuelFile,
  createDotSession,
  deleteDotSession,
  getDotSession,
  listDotFindings,
  listDotSessions,
  removeDotFile,
  startDotSessionRefresh,
} from './server/dotAuditService.ts';
import { buildAuditExcelBuffer, buildDotAuditExcelBuffer } from './server/excelExport.ts';
import { getDriverDocsExpiryPayload } from './server/gmailParser.ts';
import {
  attachDisconnectVehicleMetrics,
  attachDriverNames,
  driverDirectory,
  filterDisconnectsForRange,
  filterViolationsForRange,
  getLiveHosForDriver,
  importDisconnectDetailCsv,
  isValidIsoDate,
  motiveGetAll,
  motiveList,
  motiveRequest,
  todayInMotiveTz,
  unwrap,
  type AnyRecord,
} from './server/motiveClient.ts';
import {
  PERMISSION_CATALOG,
  appendLoginHistory,
  appendSecurityAuditLog,
  cacheGet,
  cacheSet,
  checkDataDirHealth,
  docKey,
  getAuditRevision,
  getDb,
  getPermissionsForRole,
  getRoleDefinitions,
  listAuditRuns,
  loadLatestAuditRun,
  markInterruptedJobsFailed,
  nextId,
  resetRoleDefinitions,
  sanitizePortalUser,
  saveAuditRun,
  saveDb,
  saveRoleDefinitions,
  setAuditRevision,
  type RoleDefinition,
  type UserRole,
} from './server/store.ts';
import {
  aiCategorizeWork,
  aiFindRelatedAndDuplicates,
  aiNaturalLanguageSearch,
  aiSummarizeWork,
  type CompactWorkRecord,
} from './server/workAi.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.disable('x-powered-by');
if (config.isProd) {
  app.set('trust proxy', 1);
}
app.use('/api/dot-audit/sessions/:id/files', express.json({ limit: '10mb' }));
app.use('/api/disconnects/import-csv', express.json({ limit: '10mb' }));
app.use(express.json({ limit: '2mb' }));

// Baseline security headers (avoid X-Frame-Options so AI Studio preview iframe works)
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
});

// Zero-dependency gzip compression for JSON API payloads >= 1 KB (cuts bandwidth & improves Railway Free latency)
app.use('/api', (req, res, next) => {
  const acceptEncoding = String(req.headers['accept-encoding'] || '');
  if (!acceptEncoding.includes('gzip') || req.method === 'HEAD') {
    return next();
  }
  const originalJson = res.json.bind(res);
  res.json = ((body: unknown) => {
    if (res.headersSent || res.getHeader('Content-Encoding')) {
      return originalJson(body);
    }
    let raw: Buffer;
    try {
      raw = Buffer.from(JSON.stringify(body), 'utf-8');
    } catch {
      return originalJson(body);
    }
    if (raw.length < 1024) {
      return originalJson(body);
    }
    zlib.gzip(raw, { level: 4 }, (err, compressed) => {
      if (err || res.headersSent) {
        if (!res.headersSent) {
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.send(raw);
        }
        return;
      }
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      res.setHeader('Content-Length', String(compressed.length));
      res.end(compressed);
    });
    return res;
  }) as Response['json'];
  next();
});

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ALLOWED_ROLES = new Set<UserRole>(['admin', 'auditor', 'viewer']);
const ALLOWED_ACTION_STATUSES = new Set(['Open', 'In Progress', 'Resolved', 'Dismissed']);
const ALLOWED_RENEWAL_STATUSES = new Set(['', 'UPDATED', 'ON HOLD']);

const activeAuditPromises = new Map<string, Promise<void>>();

function revisionForRun(run: { id: number; created_at: number }): string {
  return `${run.id}:${Math.floor(run.created_at)}`;
}

function sendError(res: Response, status: number, message: string, code?: string) {
  res.status(status).json(code ? { error: message, code } : { error: message });
}

function motiveNotConfiguredPayload() {
  return {
    error: 'Motive API key is not configured. Add GOMOTIVE_API_KEY in Settings → Secrets to connect live fleet data.',
    code: 'MOTIVE_NOT_CONFIGURED',
  };
}

function startAuditJob(targetDate: string, actor: string, fresh: boolean): string {
  const db = getDb();
  const existingJob = db.auditRefreshJobs[targetDate];
  if (existingJob && existingJob.state === 'running' && activeAuditPromises.has(targetDate)) {
    return existingJob.refresh_id;
  }

  const refreshId = crypto.randomUUID();
  const startedAt = Date.now() / 1000;
  db.auditRefreshJobs[targetDate] = {
    audit_date: targetDate,
    refresh_id: refreshId,
    state: 'running',
    started_at: startedAt,
    finished_at: null,
    error: '',
  };
  saveDb();

  const promise = (async () => {
    try {
      const payload = await buildFleetAudit(targetDate, fresh);
      const filtered = filterUnassignedAuditPayload(payload);
      const saved = saveAuditRun(filtered, actor);
      cacheSet(`audit:${targetDate}`, filtered);
      setAuditRevision(targetDate, `${saved.id}:${Math.floor(saved.createdAt)}`, saved.createdAt);
      const curDb = getDb();
      curDb.auditRefreshJobs[targetDate] = {
        audit_date: targetDate,
        refresh_id: refreshId,
        state: 'completed',
        started_at: startedAt,
        finished_at: Date.now() / 1000,
        error: '',
      };
      saveDb();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const curDb = getDb();
      curDb.auditRefreshJobs[targetDate] = {
        audit_date: targetDate,
        refresh_id: refreshId,
        state: 'failed',
        started_at: startedAt,
        finished_at: Date.now() / 1000,
        error: msg.slice(0, 400),
      };
      saveDb();
    } finally {
      activeAuditPromises.delete(targetDate);
    }
  })();

  activeAuditPromises.set(targetDate, promise);
  return refreshId;
}

// ---------- Public Health ----------
app.get('/api/health', (_req, res) => {
  const storage = checkDataDirHealth();
  const payload = {
    status: storage.ok ? 'ok' : 'degraded',
    storageOk: storage.ok,
    motiveConfigured: config.motiveConfigured,
    motiveTimezone: config.motiveTimezone,
    uptimeSeconds: Math.floor(process.uptime()),
  };
  res.status(storage.ok ? 200 : 503).json(payload);
});

// ---------- Username / Password Login (Legacy Team Accounts) ----------
const loginAttempts = new Map<string, { count: number; resetAt: number }>();
const LOGIN_WINDOW_MS = 15 * 60_000;
const LOGIN_MAX_ATTEMPTS = 15;
const USERNAME_RE = /^[a-z0-9._-]{3,40}$/;

const pendingMfaSetups = new Map<string, { secret: string; expiresAt: number }>();

function auditFromReq(req: AuthenticatedRequest, action: string, target: string, details: string) {
  appendSecurityAuditLog({
    actor_key: req.portalUserKey || req.portalUser?.username || req.portalUser?.email || 'system',
    actor_name: req.portalUser?.full_name || req.portalUser?.email || req.portalUser?.username || 'System',
    action,
    target,
    details,
    ip: req.requestIp || extractClientIp(req),
  });
}

app.post('/api/auth/login', async (req, res) => {
  const ip = extractClientIp(req);
  const userAgent = extractUserAgent(req);
  const nowMs = Date.now();
  const entry = loginAttempts.get(ip);
  const username = String(req.body?.username || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const mfaCode = String(req.body?.mfa_code || '').trim();

  if (entry && entry.resetAt > nowMs && entry.count >= LOGIN_MAX_ATTEMPTS) {
    appendLoginHistory({
      identifier: username || 'unknown',
      user_name: '',
      provider: 'local',
      outcome: 'blocked',
      reason: 'Rate limit exceeded (15-min lockout)',
      ip,
      user_agent: userAgent,
    });
    return sendError(res, 429, 'Too many sign-in attempts. Please wait 15 minutes and try again.');
  }

  if (!username || !password) {
    return sendError(res, 400, 'Enter both username and password.');
  }

  const found = findUserRecord(username);
  const valid =
    found &&
    found.user.password_hash &&
    verifyScryptPassword(password, found.user.password_hash);

  if (!found || !valid) {
    const cur = !entry || entry.resetAt <= nowMs ? { count: 0, resetAt: nowMs + LOGIN_WINDOW_MS } : entry;
    cur.count += 1;
    loginAttempts.set(ip, cur);
    appendLoginHistory({
      identifier: username,
      user_name: found?.user.full_name || '',
      provider: 'local',
      outcome: 'failed',
      reason: found ? 'Invalid password' : 'Account not found',
      ip,
      user_agent: userAgent,
    });
    return sendError(res, 401, 'Invalid username or password.');
  }

  if (found.user.status === 'deactivated') {
    appendLoginHistory({
      identifier: username,
      user_name: found.user.full_name,
      provider: 'local',
      outcome: 'blocked',
      reason: 'Account is deactivated',
      ip,
      user_agent: userAgent,
    });
    return sendError(res, 403, 'This account has been deactivated. Contact an administrator.');
  }

  if (found.user.mfa_enabled && found.user.mfa_secret) {
    if (!mfaCode) {
      return res.json({ mfaRequired: true });
    }
    if (!verifyTotpCode(found.user.mfa_secret, mfaCode)) {
      const cur = !entry || entry.resetAt <= nowMs ? { count: 0, resetAt: nowMs + LOGIN_WINDOW_MS } : entry;
      cur.count += 1;
      loginAttempts.set(ip, cur);
      appendLoginHistory({
        identifier: username,
        user_name: found.user.full_name,
        provider: 'local',
        outcome: 'failed',
        reason: 'Invalid 2FA authenticator code',
        ip,
        user_agent: userAgent,
      });
      return sendError(res, 401, 'Invalid 6-digit authenticator code.');
    }
  }

  loginAttempts.delete(ip);
  found.user.last_login_at = Date.now() / 1000;
  saveDb();

  const { token } = await issueLocalSessionToken(found.user, { ip, userAgent });
  appendLoginHistory({
    identifier: found.user.username || found.user.email || username,
    user_name: found.user.full_name,
    provider: 'local',
    outcome: 'success',
    reason: found.user.mfa_enabled ? 'Password + MFA verified' : 'Password verified',
    ip,
    user_agent: userAgent,
  });
  res.json({ token, user: sanitizePortalUser(found.user) });
});

// ---------- All Remaining API Routes Require Verified Auth ----------
app.use('/api', requireAuth);

app.get('/api/me', (req: AuthenticatedRequest, res) => {
  const role = req.portalUser?.role || 'viewer';
  const permissions = getPermissionsForRole(role);
  res.json({
    user: req.portalUser ? { ...req.portalUser, permissions } : req.portalUser,
    permissions,
    motiveConfigured: config.motiveConfigured,
    motiveBaseUrl: config.motiveBaseUrl,
    motiveBaseUrlWasInvalid: config.motiveBaseUrlWasInvalid,
    motiveTimezone: config.motiveTimezone,
    today: todayInMotiveTz(),
    gmailTokenPresent: Boolean(req.gmailAccessToken),
  });
});

// ---------- Admin: Users ----------
app.get('/api/users', requireRoles('admin'), (_req, res) => {
  const users = Object.values(getDb().users)
    .map(sanitizePortalUser)
    .sort((a, b) => (a.full_name || a.email || a.username || '').localeCompare(b.full_name || b.email || b.username || ''));
  res.json({ users });
});

app.post('/api/users', requireRoles('admin'), (req: AuthenticatedRequest, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const username = String(req.body?.username || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const fullName = String(req.body?.full_name || '').trim();
  const role = String(req.body?.role || 'viewer').trim().toLowerCase() as UserRole;
  const linkedDriverId = String(req.body?.linked_driver_id || '').trim().slice(0, 60);
  const linkedDriverName = String(req.body?.linked_driver_name || '').trim().slice(0, 120);

  if (!fullName || fullName.length > 120) return sendError(res, 400, 'Full name is required (max 120 characters).');
  if (!ALLOWED_ROLES.has(role)) return sendError(res, 400, 'Role must be admin, auditor, or viewer.');

  const db = getDb();
  const now = Date.now() / 1000;

  if (username) {
    if (!USERNAME_RE.test(username)) {
      return sendError(res, 400, 'Username must be 3-40 characters (letters, numbers, dot, dash, underscore).');
    }
    if (password.length < 8) {
      return sendError(res, 400, 'Password must be at least 8 characters.');
    }
    if (email && !EMAIL_RE.test(email)) return sendError(res, 400, 'Enter a valid email address or leave blank.');
    if (findUserRecord(username)) return sendError(res, 409, 'A user with this username already exists.');
    if (email && findUserRecord(email)) return sendError(res, 409, 'A user with this email already exists.');

    db.users[username] = {
      email,
      username,
      password_hash: hashScryptPassword(password),
      auth_provider: 'local',
      full_name: fullName,
      role,
      status: 'Active',
      linked_driver_id: linkedDriverId,
      linked_driver_name: linkedDriverName,
      mfa_enabled: false,
      last_login_at: null,
      token_version: 0,
      created_at: now,
      updated_at: now,
    };
    saveDb();
    auditFromReq(req, 'USER_CREATED', username, `Created local account "${fullName}" with role ${role}`);
    return res.status(201).json({ user: sanitizePortalUser(db.users[username]) });
  }

  if (!EMAIL_RE.test(email)) return sendError(res, 400, 'Enter a valid email address (or provide a username & password).');
  if (findUserRecord(email)) return sendError(res, 409, 'A user with this email already exists.');
  db.users[email] = {
    email,
    auth_provider: 'google',
    full_name: fullName,
    role,
    status: 'Active',
    linked_driver_id: linkedDriverId,
    linked_driver_name: linkedDriverName,
    mfa_enabled: false,
    last_login_at: null,
    token_version: 0,
    created_at: now,
    updated_at: now,
  };
  saveDb();
  auditFromReq(req, 'USER_CREATED', email, `Created Google account "${fullName}" with role ${role}`);
  res.status(201).json({ user: sanitizePortalUser(db.users[email]) });
});

app.patch('/api/users/:id', requireRoles('admin'), (req: AuthenticatedRequest, res) => {
  const id = decodeURIComponent(String(req.params.id || '')).trim().toLowerCase();
  const found = findUserRecord(id);
  if (!found) return sendError(res, 404, 'User not found.');
  const target = found.user;

  const db = getDb();
  const activeAdmins = Object.values(db.users).filter((u) => u.role === 'admin' && u.status === 'Active');
  const nextRole = req.body?.role !== undefined ? (String(req.body.role).trim().toLowerCase() as UserRole) : target.role;
  const nextStatus = req.body?.status !== undefined ? String(req.body.status).trim() : target.status;
  const nextName = req.body?.full_name !== undefined ? String(req.body.full_name).trim() : target.full_name;
  const nextEmail = req.body?.email !== undefined ? String(req.body.email).trim().toLowerCase() : target.email;
  const nextPassword = req.body?.password !== undefined ? String(req.body.password) : '';
  const resetMfa = req.body?.reset_mfa === true;

  if (!ALLOWED_ROLES.has(nextRole)) return sendError(res, 400, 'Role must be admin, auditor, or viewer.');
  if (nextStatus !== 'Active' && nextStatus !== 'deactivated') return sendError(res, 400, 'Invalid status value.');
  if (!nextName || nextName.length > 120) return sendError(res, 400, 'Full name is required.');
  if (nextEmail && !EMAIL_RE.test(nextEmail)) return sendError(res, 400, 'Enter a valid email address.');
  if (nextPassword && nextPassword.length < 8) {
    return sendError(res, 400, 'New password must be at least 8 characters.');
  }

  const removingAdminAccess =
    target.role === 'admin' && target.status === 'Active' && (nextRole !== 'admin' || nextStatus !== 'Active');
  if (removingAdminAccess && activeAdmins.length <= 1) {
    return sendError(res, 400, 'At least one active administrator account is required.');
  }

  const changes: string[] = [];
  if (target.role !== nextRole) changes.push(`role: ${target.role} → ${nextRole}`);
  if (target.status !== nextStatus) changes.push(`status: ${target.status} → ${nextStatus}`);
  if (target.full_name !== nextName) changes.push(`name updated`);
  if (target.email !== nextEmail) changes.push(`email updated`);

  target.role = nextRole;
  target.status = nextStatus;
  target.full_name = nextName;
  target.email = nextEmail;

  if (req.body?.linked_driver_id !== undefined) {
    const nextDriverId = String(req.body.linked_driver_id || '').trim().slice(0, 60);
    if (nextDriverId !== (target.linked_driver_id || '')) changes.push(`linked driver updated`);
    target.linked_driver_id = nextDriverId;
  }
  if (req.body?.linked_driver_name !== undefined) {
    target.linked_driver_name = String(req.body.linked_driver_name || '').trim().slice(0, 120);
  }
  if (nextPassword) {
    target.password_hash = hashScryptPassword(nextPassword);
    target.auth_provider = target.auth_provider || 'local';
    target.token_version = Number(target.token_version || 0) + 1;
    changes.push('password reset & active sessions revoked');
  }
  if (nextStatus === 'deactivated') {
    target.token_version = Number(target.token_version || 0) + 1;
  }
  if (resetMfa) {
    target.mfa_enabled = false;
    delete target.mfa_secret;
    changes.push('MFA reset');
  }
  target.updated_at = Date.now() / 1000;
  saveDb();

  auditFromReq(
    req,
    nextPassword ? 'PASSWORD_RESET' : resetMfa ? 'MFA_RESET' : 'USER_UPDATED',
    found.key,
    changes.length ? changes.join('; ') : 'Saved user profile'
  );
  res.json({ user: sanitizePortalUser(target) });
});

app.delete('/api/users/:id', requireRoles('admin'), (req: AuthenticatedRequest, res) => {
  const id = decodeURIComponent(String(req.params.id || '')).trim().toLowerCase();
  const found = findUserRecord(id);
  if (!found) return sendError(res, 404, 'User not found.');
  const target = found.user;
  const selfEmail = (req.portalUser?.email || '').toLowerCase();
  const selfUsername = (req.portalUser?.username || '').toLowerCase();
  if ((selfEmail && target.email.toLowerCase() === selfEmail) || (selfUsername && (target.username || '').toLowerCase() === selfUsername)) {
    return sendError(res, 400, 'You cannot delete your own account.');
  }
  const db = getDb();
  const activeAdmins = Object.values(db.users).filter((u) => u.role === 'admin' && u.status === 'Active');
  if (target.role === 'admin' && target.status === 'Active' && activeAdmins.length <= 1) {
    return sendError(res, 400, 'Cannot delete the last active administrator.');
  }
  const deletedName = target.full_name;
  delete db.users[found.key];
  saveDb();
  auditFromReq(req, 'USER_DELETED', found.key, `Deleted account "${deletedName}"`);
  res.json({ deleted: true, id: found.key });
});

// ---------- Security & Audit Routes ----------
app.get('/api/security/audit-logs', requireRoles('admin'), (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit || 300), 1), 1000);
  const logs = [...(getDb().securityAuditLogs || [])]
    .sort((a, b) => b.timestamp - a.timestamp || b.id - a.id)
    .slice(0, limit);
  res.json({ logs });
});

app.get('/api/security/login-history', requireRoles('admin'), (req, res) => {
  const outcome = String(req.query.outcome || 'all').trim().toLowerCase();
  const limit = Math.min(Math.max(Number(req.query.limit || 300), 1), 500);
  const entries = [...(getDb().loginHistory || [])]
    .filter((entry) => outcome === 'all' || entry.outcome === outcome)
    .sort((a, b) => b.timestamp - a.timestamp || b.id - a.id)
    .slice(0, limit);
  res.json({ entries });
});

app.get('/api/security/sessions', requireRoles('admin'), (req: AuthenticatedRequest, res) => {
  const now = Date.now() / 1000;
  const sessions = [...(getDb().activeSessions || [])]
    .filter((s) => !s.revoked_at && s.expires_at > now)
    .sort((a, b) => b.last_seen_at - a.last_seen_at)
    .map((s) => ({ ...s, is_current: Boolean(req.sessionJti && s.jti === req.sessionJti) }));
  res.json({ sessions });
});

app.post('/api/security/sessions/:jti/revoke', requireRoles('admin'), (req: AuthenticatedRequest, res) => {
  const jti = String(req.params.jti || '').trim();
  const db = getDb();
  const session = (db.activeSessions || []).find((s) => s.jti === jti);
  if (!session) return sendError(res, 404, 'Session not found.');
  session.revoked_at = Date.now() / 1000;
  session.revoked_by = req.portalUser?.full_name || req.portalUserKey || 'Admin';
  saveDb();
  auditFromReq(req, 'SESSION_REVOKED', session.user_key, `Revoked active session (${session.ip})`);
  res.json({ revoked: true, jti });
});

app.post('/api/security/users/:id/revoke-sessions', requireRoles('admin'), (req: AuthenticatedRequest, res) => {
  const id = decodeURIComponent(String(req.params.id || '')).trim().toLowerCase();
  const found = findUserRecord(id);
  if (!found) return sendError(res, 404, 'User not found.');
  const now = Date.now() / 1000;
  const db = getDb();
  found.user.token_version = Number(found.user.token_version || 0) + 1;
  let count = 0;
  for (const s of db.activeSessions || []) {
    if (s.user_key === found.key && !s.revoked_at) {
      s.revoked_at = now;
      s.revoked_by = req.portalUser?.full_name || req.portalUserKey || 'Admin';
      count += 1;
    }
  }
  saveDb();
  auditFromReq(req, 'ALL_SESSIONS_REVOKED', found.key, `Revoked ${count} active session(s) for ${found.user.full_name}`);
  res.json({ revoked: true, count });
});

app.get('/api/security/export-backup', requireRoles('admin'), (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const sanitizedUsers = Object.fromEntries(
    Object.entries(db.users || {}).map(([key, user]) => [key, sanitizePortalUser(user)])
  );
  const backup = {
    exported_at: new Date().toISOString(),
    exported_by: req.portalUser?.full_name || req.portalUserKey || 'Admin',
    portal: 'Transport Systems LLC — Fleet Safety & DOT Compliance Portal',
    note: 'Password hashes, MFA secrets, and raw session tokens are excluded from this backup.',
    users: sanitizedUsers,
    roles: getRoleDefinitions(),
    reviewers: db.reviewers || [],
    securityAuditLogs: db.securityAuditLogs || [],
    loginHistory: db.loginHistory || [],
    activeSessions: (db.activeSessions || []).map((s) => ({
      jti: s.jti,
      user_key: s.user_key,
      user_name: s.user_name,
      role: s.role,
      provider: s.provider,
      ip: s.ip,
      created_at: s.created_at,
      last_seen_at: s.last_seen_at,
      expires_at: s.expires_at,
      revoked_at: s.revoked_at,
    })),
    auditActions: db.auditActions || [],
    suggestionReviewEvents: db.suggestionReviewEvents || [],
    driverDocReminders: db.driverDocReminders || [],
    driverDocRenewalStatuses: db.driverDocRenewalStatuses || {},
    dotAuditSessions: db.dotAuditSessions || [],
    dotAuditFindings: db.dotAuditFindings || [],
    dotAuditHistory: db.dotAuditHistory || [],
    disconnectReportMetrics: db.disconnectReportMetrics || {},
  };
  auditFromReq(req, 'BACKUP_EXPORTED', 'portal-db', 'Downloaded sanitized portal database backup JSON');
  const dateStamp = new Date().toISOString().slice(0, 10);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="transport-systems-security-backup-${dateStamp}.json"`);
  res.send(JSON.stringify(backup, null, 2));
});

// Roles & Permissions Management
app.get('/api/security/roles', (_req, res) => {
  res.json({
    catalog: PERMISSION_CATALOG,
    roles: getRoleDefinitions(),
  });
});

app.put('/api/security/roles', requireRoles('admin'), (req: AuthenticatedRequest, res) => {
  const incoming = req.body?.roles;
  if (!incoming || typeof incoming !== 'object') {
    return sendError(res, 400, 'Provide a roles object mapping admin, auditor, and viewer.');
  }
  const previous = getRoleDefinitions();
  const saved = saveRoleDefinitions(incoming as Record<UserRole, RoleDefinition>);

  const changes: string[] = [];
  for (const id of ['admin', 'auditor', 'viewer'] as UserRole[]) {
    const prevSet = new Set(previous[id].permissions);
    const nextSet = new Set(saved[id].permissions);
    const added = [...nextSet].filter((k) => !prevSet.has(k));
    const removed = [...prevSet].filter((k) => !nextSet.has(k));
    const parts: string[] = [];
    if (previous[id].label !== saved[id].label) parts.push(`label "${previous[id].label}"→"${saved[id].label}"`);
    if (previous[id].description !== saved[id].description) parts.push('description updated');
    if (added.length) parts.push(`+${added.join(', ')}`);
    if (removed.length) parts.push(`-${removed.join(', ')}`);
    if (parts.length) changes.push(`${id}: ${parts.join(' | ')}`);
  }

  auditFromReq(
    req,
    'ROLES_UPDATED',
    'rbac-policy',
    changes.length ? changes.join('; ') : 'Saved roles & permissions (no changes)'
  );
  res.json({
    catalog: PERMISSION_CATALOG,
    roles: saved,
  });
});

app.post('/api/security/roles/reset', requireRoles('admin'), (req: AuthenticatedRequest, res) => {
  const roles = resetRoleDefinitions();
  auditFromReq(req, 'ROLES_RESET', 'rbac-policy', 'Reset roles and permissions matrix to factory defaults');
  res.json({
    catalog: PERMISSION_CATALOG,
    roles,
  });
});

// Self-service Security Routes ("My Security" tab)
app.get('/api/security/me', (req: AuthenticatedRequest, res) => {
  const userKey = req.portalUserKey || '';
  const found = findUserRecord(userKey);
  if (!found) return sendError(res, 404, 'Account not found.');
  const now = Date.now() / 1000;
  const db = getDb();
  const identifiers = new Set(
    [found.key, found.user.username, found.user.email].filter(Boolean).map((v) => String(v).toLowerCase())
  );
  const sessions = (db.activeSessions || [])
    .filter((s) => identifiers.has(s.user_key.toLowerCase()) && !s.revoked_at && s.expires_at > now)
    .sort((a, b) => b.last_seen_at - a.last_seen_at)
    .map((s) => ({ ...s, is_current: Boolean(req.sessionJti && s.jti === req.sessionJti) }));
  const loginHistory = (db.loginHistory || [])
    .filter((entry) => identifiers.has(entry.identifier.toLowerCase()))
    .sort((a, b) => b.timestamp - a.timestamp || b.id - a.id)
    .slice(0, 30);

  res.json({
    user: sanitizePortalUser(found.user),
    current_session_jti: req.sessionJti || null,
    sessions,
    login_history: loginHistory,
  });
});

app.post('/api/security/me/password', async (req: AuthenticatedRequest, res) => {
  const found = findUserRecord(req.portalUserKey || '');
  if (!found) return sendError(res, 404, 'Account not found.');
  const target = found.user;
  if (!target.password_hash) {
    return sendError(res, 400, 'Google Sign-In accounts manage their password through Google.');
  }
  const currentPassword = String(req.body?.current_password || '');
  const newPassword = String(req.body?.new_password || '');
  if (!verifyScryptPassword(currentPassword, target.password_hash)) {
    return sendError(res, 401, 'Current password is incorrect.');
  }
  if (newPassword.length < 8) {
    return sendError(res, 400, 'New password must be at least 8 characters.');
  }
  target.password_hash = hashScryptPassword(newPassword);
  target.token_version = Number(target.token_version || 0) + 1;
  target.updated_at = Date.now() / 1000;
  saveDb();

  const { token } = await issueLocalSessionToken(target, {
    ip: req.requestIp || extractClientIp(req),
    userAgent: extractUserAgent(req),
  });
  auditFromReq(req, 'PASSWORD_CHANGED', found.key, 'Changed own password and revoked previous sessions');
  res.json({ ok: true, token });
});

app.post('/api/security/me/mfa/setup', (req: AuthenticatedRequest, res) => {
  const found = findUserRecord(req.portalUserKey || '');
  if (!found) return sendError(res, 404, 'Account not found.');
  if (!found.user.password_hash) {
    return sendError(res, 400, 'Google Sign-In accounts manage 2-Step Verification directly in Google Account settings.');
  }
  const secret = generateTotpSecret();
  pendingMfaSetups.set(found.key, { secret, expiresAt: Date.now() + 10 * 60_000 });
  const accountLabel = found.user.username || found.user.email || found.key;
  res.json({ secret, otpauthUri: buildOtpAuthUri(accountLabel, secret) });
});

app.post('/api/security/me/mfa/enable', (req: AuthenticatedRequest, res) => {
  const found = findUserRecord(req.portalUserKey || '');
  if (!found) return sendError(res, 404, 'Account not found.');
  const pending = pendingMfaSetups.get(found.key);
  if (!pending || pending.expiresAt < Date.now()) {
    pendingMfaSetups.delete(found.key);
    return sendError(res, 400, 'MFA setup session expired. Click Set Up MFA to generate a new secret.');
  }
  const code = String(req.body?.code || '').trim();
  if (!verifyTotpCode(pending.secret, code)) {
    return sendError(res, 400, 'Invalid 6-digit authenticator code. Check your app clock and try again.');
  }
  found.user.mfa_secret = pending.secret;
  found.user.mfa_enabled = true;
  found.user.updated_at = Date.now() / 1000;
  pendingMfaSetups.delete(found.key);
  saveDb();
  auditFromReq(req, 'MFA_ENABLED', found.key, 'Enabled TOTP multi-factor authentication');
  res.json({ ok: true, user: sanitizePortalUser(found.user) });
});

app.post('/api/security/me/mfa/disable', (req: AuthenticatedRequest, res) => {
  const found = findUserRecord(req.portalUserKey || '');
  if (!found) return sendError(res, 404, 'Account not found.');
  if (found.user.password_hash) {
    const currentPassword = String(req.body?.current_password || '');
    if (!verifyScryptPassword(currentPassword, found.user.password_hash)) {
      return sendError(res, 401, 'Current password is required to disable MFA.');
    }
  }
  found.user.mfa_enabled = false;
  delete found.user.mfa_secret;
  found.user.updated_at = Date.now() / 1000;
  saveDb();
  auditFromReq(req, 'MFA_DISABLED', found.key, 'Disabled TOTP multi-factor authentication');
  res.json({ ok: true, user: sanitizePortalUser(found.user) });
});

app.post('/api/security/me/sessions/:jti/revoke', (req: AuthenticatedRequest, res) => {
  const jti = String(req.params.jti || '').trim();
  const selfKey = (req.portalUserKey || '').toLowerCase();
  const db = getDb();
  const session = (db.activeSessions || []).find((s) => s.jti === jti && s.user_key.toLowerCase() === selfKey);
  if (!session) return sendError(res, 404, 'Session not found.');
  session.revoked_at = Date.now() / 1000;
  session.revoked_by = req.portalUser?.full_name || selfKey;
  saveDb();
  auditFromReq(req, 'SESSION_REVOKED', selfKey, `Revoked own session (${session.ip})`);
  res.json({ revoked: true, jti });
});

// ---------- Reviewers ----------
app.get('/api/reviewers', (_req, res) => {
  res.json({ reviewers: getDb().reviewers || [] });
});

app.put('/api/reviewers', requirePermission('daily_audit.manage'), (req: AuthenticatedRequest, res) => {
  const raw = req.body?.reviewers;
  if (!Array.isArray(raw)) return sendError(res, 400, 'Reviewers must be an array.');
  const cleaned = raw
    .map((item) => ({
      name: String(item?.name || '').trim().slice(0, 80),
      drivers: Array.isArray(item?.drivers)
        ? [...new Set<string>(item.drivers.map((d: unknown) => String(d || '').trim()).filter(Boolean).slice(0, 500))]
        : [],
    }))
    .filter((item) => item.name.length > 0)
    .slice(0, 40);
  const db = getDb();
  db.reviewers = cleaned;
  saveDb();
  res.json({ reviewers: cleaned });
});

// ---------- Daily Audit ----------
app.get('/api/audit', (req: AuthenticatedRequest, res) => {
  const rawDate = String(req.query.date || todayInMotiveTz()).trim();
  if (!isValidIsoDate(rawDate)) return sendError(res, 400, 'Invalid date. Use YYYY-MM-DD.');
  const refresh = req.query.refresh === '1' || req.query.fresh === '1';
  const fresh = req.query.fresh === '1';
  const mode = String(req.query.mode || 'complete').toLowerCase();

  const cached = !refresh ? cacheGet<AnyRecord>(`audit:${rawDate}`, 300) : null;
  if (cached) {
    const rev = getAuditRevision(rawDate);
    if (mode === 'summary' || mode === 'table') {
      res.json({ state: 'completed', report: auditContractResponse(cached, mode, rev.revision, rev.savedAt, true), saved_at: rev.savedAt });
      return;
    }
    res.json({ state: 'completed', report: { ...cached, cached: true, saved_at: rev.savedAt }, saved_at: rev.savedAt });
    return;
  }

  const latest = !refresh ? loadLatestAuditRun(rawDate) : null;
  if (latest) {
    const filtered = filterUnassignedAuditPayload(latest.payload as AnyRecord);
    const rev = revisionForRun(latest);
    cacheSet(`audit:${rawDate}`, filtered);
    setAuditRevision(rawDate, rev, latest.created_at);
    if (mode === 'summary' || mode === 'table') {
      res.json({ state: 'completed', report: auditContractResponse(filtered, mode, rev, latest.created_at, true), saved_at: latest.created_at });
      return;
    }
    res.json({ state: 'completed', report: { ...filtered, cached: true, saved_at: latest.created_at }, saved_at: latest.created_at });
    return;
  }

  if (!config.motiveConfigured) {
    res.status(503).json(motiveNotConfiguredPayload());
    return;
  }

  const refreshId = startAuditJob(rawDate, req.portalUser?.email || 'system', fresh);
  const db = getDb();
  const job = db.auditRefreshJobs[rawDate];
  res.status(202).json({
    state: job?.state || 'running',
    refresh_id: refreshId,
    date: rawDate,
  });
});

app.get('/api/audit/status', (req: AuthenticatedRequest, res) => {
  const rawDate = String(req.query.date || todayInMotiveTz()).trim();
  if (!isValidIsoDate(rawDate)) return sendError(res, 400, 'Invalid date. Use YYYY-MM-DD.');
  const mode = String(req.query.mode || 'complete').toLowerCase();
  const job = getDb().auditRefreshJobs[rawDate];
  if (!job) {
    const latest = loadLatestAuditRun(rawDate);
    if (latest) {
      const filtered = filterUnassignedAuditPayload(latest.payload as AnyRecord);
      const rev = revisionForRun(latest);
      res.json({
        state: 'completed',
        saved_at: latest.created_at,
        report: mode === 'summary' || mode === 'table' ? auditContractResponse(filtered, mode, rev, latest.created_at, true) : { ...filtered, cached: true, saved_at: latest.created_at },
      });
      return;
    }
    res.json({ state: 'idle', date: rawDate });
    return;
  }

  if (job.state === 'completed') {
    const latest = loadLatestAuditRun(rawDate);
    const filtered = latest ? filterUnassignedAuditPayload(latest.payload as AnyRecord) : cacheGet<AnyRecord>(`audit:${rawDate}`, 300);
    const rev = latest ? revisionForRun(latest) : getAuditRevision(rawDate).revision;
    const savedAt = latest?.created_at ?? job.finished_at;
    res.json({
      state: 'completed',
      refresh_id: job.refresh_id,
      saved_at: savedAt,
      report: filtered
        ? mode === 'summary' || mode === 'table'
          ? auditContractResponse(filtered, mode, rev, savedAt, false)
          : { ...filtered, cached: false, saved_at: savedAt }
        : null,
    });
    return;
  }

  res.json({
    state: job.state,
    refresh_id: job.refresh_id,
    error: job.error || undefined,
    started_at: job.started_at,
    finished_at: job.finished_at,
  });
});

app.get('/api/audit/history', (req, res) => {
  const rawDate = String(req.query.date || todayInMotiveTz()).trim();
  if (!isValidIsoDate(rawDate)) return sendError(res, 400, 'Invalid date. Use YYYY-MM-DD.');
  const runs = listAuditRuns(rawDate, 30).map((r) => ({
    id: r.id,
    audit_date: r.audit_date,
    created_at: r.created_at,
    created_by: r.created_by,
    summary: r.summary,
  }));
  res.json({ runs });
});

app.get('/api/audit/export.xlsx', async (req, res) => {
  const rawDate = String(req.query.date || todayInMotiveTz()).trim();
  if (!isValidIsoDate(rawDate)) return sendError(res, 400, 'Invalid date. Use YYYY-MM-DD.');
  const cached = cacheGet<AnyRecord>(`audit:${rawDate}`, 300);
  const latest = cached || (loadLatestAuditRun(rawDate)?.payload as AnyRecord | undefined);
  if (!latest) return sendError(res, 404, `No audit report available for ${rawDate}. Run an audit first.`);
  try {
    const buffer = await buildAuditExcelBuffer(filterUnassignedAuditPayload(latest), rawDate);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="daily-eld-audit-${rawDate}.xlsx"`);
    res.send(buffer);
  } catch (err) {
    sendError(res, 500, err instanceof Error ? err.message : 'Failed to build Excel workbook.');
  }
});

app.get('/api/audit/actions', (req, res) => {
  const rawDate = String(req.query.date || '').trim();
  const driverId = String(req.query.driver_id || '').trim();
  const actions = getDb().auditActions.filter(
    (a) => (!rawDate || a.audit_date === rawDate) && (!driverId || a.driver_id === driverId)
  ).sort((a, b) => b.created_at - a.created_at);
  res.json({ actions });
});

app.post('/api/audit/actions', requirePermission('daily_audit.manage'), (req: AuthenticatedRequest, res) => {
  const auditDate = String(req.body?.audit_date || '').trim();
  const driverId = String(req.body?.driver_id || '').trim();
  const action = String(req.body?.action || '').trim().slice(0, 160);
  const status = String(req.body?.status || 'Open').trim();
  const note = String(req.body?.note || '').trim().slice(0, 1000);
  if (!isValidIsoDate(auditDate)) return sendError(res, 400, 'Valid audit_date (YYYY-MM-DD) is required.');
  if (!driverId) return sendError(res, 400, 'driver_id is required.');
  if (!action) return sendError(res, 400, 'Action description is required.');
  if (!ALLOWED_ACTION_STATUSES.has(status)) return sendError(res, 400, 'Invalid action status.');

  const db = getDb();
  const rec = {
    id: nextId('auditAction'),
    audit_date: auditDate,
    driver_id: driverId,
    action,
    status: status as 'Open' | 'In Progress' | 'Resolved' | 'Dismissed',
    note,
    created_by: req.portalUser?.full_name || req.portalUser?.email || 'Auditor',
    created_at: Date.now() / 1000,
  };
  db.auditActions.push(rec);
  saveDb();
  res.status(201).json({ action: rec });
});

// ---------- Live HOS ----------
app.get('/api/hos/live', async (req, res) => {
  const driverId = Number(req.query.driver_id);
  if (!Number.isInteger(driverId) || driverId <= 0) return sendError(res, 400, 'Valid numeric driver_id is required.');
  if (!config.motiveConfigured) return res.status(503).json(motiveNotConfiguredPayload());
  try {
    const live = await getLiveHosForDriver(driverId);
    if (!live) return sendError(res, 404, 'No live HOS available_time data returned for this driver.');
    res.json(live);
  } catch (err) {
    sendError(res, 502, err instanceof Error ? err.message : 'Failed to fetch live HOS data.');
  }
});

// ---------- Violations / Logs / Disconnects / Suggestions ----------
app.get('/api/violations', async (req, res) => {
  const today = todayInMotiveTz();
  const start = String(req.query.start_date || today).trim();
  const end = String(req.query.end_date || start).trim();
  if (!isValidIsoDate(start) || !isValidIsoDate(end) || start > end) {
    return sendError(res, 400, 'Valid start_date and end_date (YYYY-MM-DD) required.');
  }
  if (!config.motiveConfigured) return res.status(503).json(motiveNotConfiguredPayload());
  const { data, status } = await motiveList(config.epViolations, 'hos_violations', { start_date: start, end_date: end });
  if (status !== 200) return res.status(status).json(data);
  await attachDriverNames(data, 'hos_violations', 'hos_violation');
  const filtered = filterViolationsForRange(data, start, end);
  res.json(addViolationCategories(filtered));
});

app.get('/api/logs', async (req, res) => {
  const today = todayInMotiveTz();
  const start = String(req.query.start_date || today).trim();
  const end = String(req.query.end_date || start).trim();
  if (!isValidIsoDate(start) || !isValidIsoDate(end) || start > end) {
    return sendError(res, 400, 'Valid start_date and end_date (YYYY-MM-DD) required.');
  }
  if (!config.motiveConfigured) return res.status(503).json(motiveNotConfiguredPayload());
  const { data, status } = await motiveList(config.epLogs, 'logs', { start_date: start, end_date: end, status: 'all' });
  if (status !== 200) return res.status(status).json(data);
  await attachDriverNames(data, 'logs', 'log');
  res.json(data);
});

app.get('/api/disconnects', async (req, res) => {
  const today = todayInMotiveTz();
  const start = String(req.query.start_date || today).trim();
  const end = String(req.query.end_date || start).trim();
  if (!isValidIsoDate(start) || !isValidIsoDate(end) || start > end) {
    return sendError(res, 400, 'Valid start_date and end_date (YYYY-MM-DD) required.');
  }
  if (!config.motiveConfigured) return res.status(503).json(motiveNotConfiguredPayload());
  const { data, status } = await motiveList(config.epDisconnects, 'eld_disconnects', { start_date: start, end_date: end });
  if (status !== 200) return res.status(status).json(data);
  const directory = await driverDirectory();
  for (const item of (data.eld_disconnects as AnyRecord[]) || []) {
    const rec = unwrap(item, 'eld_disconnect');
    for (const field of ['previous_driver', 'next_driver', 'driver']) {
      const ref = rec[field];
      const id = ref && typeof ref === 'object' ? ref.id : rec[`${field}_id`];
      if (id !== undefined && id !== null && directory[String(id)]) {
        rec[field] = directory[String(id)];
      }
    }
  }
  const filtered = filterDisconnectsForRange(data, start, end);
  if (req.query.include_metrics !== '0') {
    const metricsWarning = await attachDisconnectVehicleMetrics(filtered);
    if (metricsWarning) filtered.metrics_warning = metricsWarning;
    filtered.metrics_source = 'Motive API /v3/vehicle_locations (true_odometer preferred)';
  }
  res.json(filtered);
});

app.post('/api/disconnects/import-csv', requirePermission('disconnects.import'), (req: AuthenticatedRequest, res) => {
  const decoded = decodeUploadedFile(req.body, ['.csv']);
  if ('error' in decoded) return sendError(res, 400, decoded.error);
  try {
    const result = importDisconnectDetailCsv(decoded.buffer, decoded.filename);
    res.json({ ok: true, filename: decoded.filename, imported: result.imported });
  } catch (err) {
    sendError(res, 400, err instanceof Error ? err.message : 'Unable to parse Motive Disconnects Detail CSV.');
  }
});

app.get('/api/suggestions', async (_req, res) => {
  if (!config.motiveConfigured) return res.status(503).json(motiveNotConfiguredPayload());
  const { data, status } = await motiveList(config.epSuggestions, 'log_suggestions', {});
  if (status !== 200) return res.status(status).json(data);
  await attachDriverNames(data, 'log_suggestions', 'log_suggestion');
  const reviews = getDb().suggestionReviewEvents;
  const latestById = new Map<string, { reviewed_by: string; reviewed_at: string }>();
  for (const ev of reviews) latestById.set(ev.suggestion_id, { reviewed_by: ev.reviewed_by, reviewed_at: ev.reviewed_at });
  for (const item of (data.log_suggestions as AnyRecord[]) || []) {
    const rec = unwrap(item, 'log_suggestion');
    const review = rec.id !== undefined ? latestById.get(String(rec.id)) : undefined;
    if (review) {
      rec.reviewed_by = review.reviewed_by;
      rec.reviewed_at = review.reviewed_at;
    }
  }
  res.json(data);
});

app.post('/api/suggestions', requirePermission('hos_review.manage'), async (req, res) => {
  if (!config.motiveConfigured) return res.status(503).json(motiveNotConfiguredPayload());
  const { data, status } = await motiveRequest('POST', config.epSuggestions, { payload: req.body });
  res.status(status).json(data);
});

app.put('/api/suggestions/:id', requirePermission('hos_review.manage'), async (req: AuthenticatedRequest, res) => {
  if (!config.motiveConfigured) return res.status(503).json(motiveNotConfiguredPayload());
  const sugId = encodeURIComponent(String(req.params.id || '').trim());
  if (!sugId) return sendError(res, 400, 'Suggestion ID is required.');
  const { data, status } = await motiveRequest('PUT', `${config.epSuggestions}/${sugId}`, { payload: req.body });
  if (status >= 200 && status < 300 && String(req.body?.status || '').toLowerCase() === 'approved') {
    const db = getDb();
    db.suggestionReviewEvents.push({
      id: nextId('suggestionReview'),
      suggestion_id: String(req.params.id),
      reviewed_by: req.portalUser?.full_name || req.portalUser?.email || 'Reviewer',
      reviewed_at: new Date().toISOString(),
    });
    saveDb();
  }
  res.status(status).json(data);
});

// ---------- Drivers (Local Profiles — Active Only) ----------
app.get('/api/drivers', async (req, res) => {
  const force = req.query.refresh === '1';
  if (!config.motiveConfigured) return res.status(503).json(motiveNotConfiguredPayload());
  try {
    let profiles = force ? null : cacheGet<AnyRecord[]>('local_profiles_active', 300);
    if (!profiles) {
      const active = await motiveGetAll('/v1/users', 'users', 'user', { role: 'driver', status: 'active' }, { maxPages: 15 });
      const seen = new Set<string>();
      profiles = [];
      for (const u of active) {
        const rec = unwrap(u, 'user');
        const id = String(rec.id || '');
        if (!id || seen.has(id)) continue;
        if (String(rec.status || '').toLowerCase() !== 'active') continue;
        seen.add(id);
        const name = `${rec.first_name || ''} ${rec.last_name || ''}`.trim();
        if (!name.toLowerCase().startsWith('local')) continue;
        profiles.push({
          id: rec.id,
          driver_company_id: rec.driver_company_id || '',
          first_name: rec.first_name || '',
          last_name: rec.last_name || '',
          name,
          username: rec.username || '',
          email: rec.email || '',
          status: rec.status || 'active',
          current_vehicle_id: rec.current_vehicle_id || null,
          pc_setting: pcSetting(rec).setting,
        });
      }
      profiles.sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
      cacheSet('local_profiles_active', profiles);
    }

    const today = todayInMotiveTz();
    const auditCached = cacheGet<AnyRecord>(`audit:${today}`, 300) || (loadLatestAuditRun(today)?.payload as AnyRecord | undefined);
    const stationary = (auditCached?.local_stationary_by_driver as Record<string, AnyRecord>) || {};
    res.json({
      drivers: profiles.map((p) => ({
        ...p,
        stationary: stationary[String(p.id)] || null,
      })),
      audit_date: auditCached?.date || today,
      has_stationary_data: Boolean(auditCached),
    });
  } catch (err) {
    sendError(res, 502, err instanceof Error ? err.message : 'Failed to load active Local driver profiles.');
  }
});

// ---------- PC Status ----------
app.get('/api/pc-status', async (req, res) => {
  const force = req.query.refresh === '1';
  if (!config.motiveConfigured) return res.status(503).json(motiveNotConfiguredPayload());
  try {
    let profiles = force ? null : cacheGet<AnyRecord[]>('pc_status_profiles', 300);
    if (!profiles) {
      profiles = await motiveGetAll('/v1/users', 'users', 'user', { role: 'driver', status: 'active' }, { maxPages: 15 });
      cacheSet('pc_status_profiles', profiles);
    }
    const drivers = recordPcStatusObservations(profiles);
    res.json({
      drivers,
      count: drivers.length,
      observed_at: new Date().toISOString(),
    });
  } catch (err) {
    sendError(res, 502, err instanceof Error ? err.message : 'Failed to load PC status.');
  }
});

// ---------- Yard Overstay Alerts ----------
app.get('/api/yard-overstay', async (req, res) => {
  const force = req.query.refresh === '1';
  if (!config.motiveConfigured) return res.status(503).json(motiveNotConfiguredPayload());
  try {
    const cached = !force ? cacheGet<AnyRecord>('yard_overstay', 120) : null;
    if (cached) return res.json(cached);
    const payload = await refreshYardOverstay(force);
    cacheSet('yard_overstay', payload);
    res.json(payload);
  } catch (err) {
    sendError(res, 502, err instanceof Error ? err.message : 'Failed to refresh yard overstay alerts.');
  }
});

app.post('/api/yard-overstay/alerts/:id/close', requirePermission('yard_alerts.close'), (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return sendError(res, 400, 'Invalid alert ID.');
  const db = getDb();
  const alert = db.yardOverstayAlerts.find((a) => a.id === id);
  if (!alert) return sendError(res, 404, 'Yard alert not found.');
  const now = Date.now() / 1000;
  alert.closed_at = now;
  alert.updated_at = now;
  const presence = db.yardPresence[alert.vehicle_id];
  if (presence) presence.alert_active = false;
  saveDb();
  cacheSet('yard_overstay', null);
  res.json({ closed: true, alert_id: id });
});

// ---------- Driver Docs Expiry (Gmail + Motive fallback) ----------
app.get('/api/driver-docs-expiry', async (req: AuthenticatedRequest, res) => {
  const force = req.query.refresh === '1';
  try {
    const payload = await getDriverDocsExpiryPayload(req.gmailAccessToken, force);
    res.json(payload);
  } catch (err) {
    sendError(res, 502, err instanceof Error ? err.message : 'Failed to load driver document expiry data.');
  }
});

app.post('/api/driver-docs-expiry/reminders', requirePermission('driver_docs.manage'), (req: AuthenticatedRequest, res) => {
  const driverName = String(req.body?.driver_name || '').trim();
  const documentName = String(req.body?.document || '').trim();
  const note = String(req.body?.note || '').trim().slice(0, 500);
  if (!driverName || !documentName) return sendError(res, 400, 'driver_name and document are required.');
  const dk = docKey(driverName);
  const ck = docKey(documentName);
  const db = getDb();
  const existing = db.driverDocReminders.filter((r) => r.driver_name_key === dk && r.document_key === ck);
  if (existing.length >= 3) return sendError(res, 400, 'Maximum of 3 reminders already recorded for this document.');
  const rec = {
    id: nextId('docReminder'),
    driver_name: driverName,
    driver_name_key: dk,
    document: documentName,
    document_key: ck,
    reminder_number: existing.length + 1,
    sent_at: Date.now() / 1000,
    sent_by: req.portalUser?.full_name || req.portalUser?.email || 'Safety Team',
    note,
  };
  db.driverDocReminders.push(rec);
  saveDb();
  res.status(201).json({
    reminder: {
      reminder_number: rec.reminder_number,
      sent_at: rec.sent_at,
      sender: rec.sent_by,
      note: rec.note,
    },
  });
});

app.post('/api/driver-docs-expiry/status', requirePermission('driver_docs.manage'), (req: AuthenticatedRequest, res) => {
  const driverName = String(req.body?.driver_name || '').trim();
  const documentName = String(req.body?.document || '').trim();
  const status = String(req.body?.status || '').trim().toUpperCase();
  const note = String(req.body?.note || '').trim().slice(0, 500);
  if (!driverName || !documentName) return sendError(res, 400, 'driver_name and document are required.');
  if (!ALLOWED_RENEWAL_STATUSES.has(status)) return sendError(res, 400, 'Status must be blank, UPDATED, or ON HOLD.');

  const dk = docKey(driverName);
  const ck = docKey(documentName);
  const key = `${dk}||${ck}`;
  const db = getDb();
  const now = Date.now() / 1000;
  db.driverDocRenewalStatuses[key] = {
    driver_name_key: dk,
    driver_name: driverName,
    document_key: ck,
    document: documentName,
    status: status as '' | 'UPDATED' | 'ON HOLD',
    note,
    updated_by: req.portalUser?.full_name || req.portalUser?.email || 'Safety Team',
    updated_at: now,
    cleared_at: status === '' ? now : null,
  };
  saveDb();
  res.json({ renewal_status: status, renewal_note: note, updated_at: now });
});

// ---------- DOT Logbook Audit ----------
app.get('/api/dot-audit/sessions', (_req, res) => {
  res.json({ sessions: listDotSessions() });
});

app.post('/api/dot-audit/sessions', requirePermission('dot_audit.manage'), (req: AuthenticatedRequest, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 140);
  const startDate = String(req.body?.start_date || '').trim();
  const endDate = String(req.body?.end_date || startDate).trim();
  const rawDrivers = req.body?.driver_ids;
  const driverIds = Array.isArray(rawDrivers)
    ? rawDrivers.map((d) => String(d || '').trim()).filter(Boolean)
    : String(rawDrivers || '')
        .split(',')
        .map((d) => d.trim())
        .filter(Boolean);
  const vehicleNumber = String(req.body?.vehicle_number || '').trim().slice(0, 60);
  const coDriver = String(req.body?.co_driver || '').trim().slice(0, 120);

  if (!name) return sendError(res, 400, 'Session name is required.');
  if (!isValidIsoDate(startDate) || !isValidIsoDate(endDate) || startDate > endDate) {
    return sendError(res, 400, 'Provide a valid start_date and end_date (YYYY-MM-DD).');
  }
  const session = createDotSession({
    name,
    start_date: startDate,
    end_date: endDate,
    driver_ids: driverIds,
    vehicle_number: vehicleNumber,
    co_driver: coDriver,
    created_by: req.portalUser?.email || 'system',
  });
  res.status(201).json({ session });
});

const MAX_SUPPORTING_DOC_BYTES = 5 * 1024 * 1024;
const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;

function decodeUploadedFile(
  body: unknown,
  allowedExts: string[]
): { filename: string; buffer: Buffer } | { error: string } {
  const rec = (body && typeof body === 'object' ? body : {}) as {
    filename?: unknown;
    contentBase64?: unknown;
  };
  const rawName = path.basename(String(rec.filename || '').trim()).slice(0, 180);
  if (!rawName) return { error: 'Filename is required.' };
  const lower = rawName.toLowerCase();
  if (!allowedExts.some((ext) => lower.endsWith(ext))) {
    return { error: `Invalid file type. Allowed: ${allowedExts.join(', ')}.` };
  }
  const b64Raw = String(rec.contentBase64 || '').replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
  if (!b64Raw || b64Raw.length % 4 !== 0 || !BASE64_RE.test(b64Raw)) {
    return { error: 'Invalid or empty base64 file content.' };
  }
  // Rough upper bound before decoding to guard memory
  if (Math.ceil((b64Raw.length * 3) / 4) > MAX_SUPPORTING_DOC_BYTES + 1024) {
    return { error: 'File exceeds the 5 MB upload limit.' };
  }
  const buffer = Buffer.from(b64Raw, 'base64');
  if (buffer.length === 0) return { error: 'Uploaded file is empty.' };
  if (buffer.length > MAX_SUPPORTING_DOC_BYTES) {
    return { error: 'File exceeds the 5 MB upload limit.' };
  }
  return { filename: rawName, buffer };
}

app.post('/api/dot-audit/sessions/:id/files/bol', requirePermission('dot_audit.manage'), (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return sendError(res, 400, 'Invalid session ID.');
  const decoded = decodeUploadedFile(req.body, ['.csv']);
  if ('error' in decoded) return sendError(res, 400, decoded.error);
  try {
    const session = attachDotBolFile(id, decoded.filename, decoded.buffer, req.portalUser?.email || 'system');
    if (!session) return sendError(res, 404, 'DOT audit session not found.');
    res.json({ session });
  } catch (err) {
    sendError(res, 400, err instanceof Error ? err.message : 'Unable to parse BOL Details CSV.');
  }
});

app.post('/api/dot-audit/sessions/:id/files/fuel', requirePermission('dot_audit.manage'), async (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return sendError(res, 400, 'Invalid session ID.');
  const decoded = decodeUploadedFile(req.body, ['.pdf', '.csv']);
  if ('error' in decoded) return sendError(res, 400, decoded.error);
  try {
    const session = await attachDotFuelFile(id, decoded.filename, decoded.buffer, req.portalUser?.email || 'system');
    if (!session) return sendError(res, 404, 'DOT audit session not found.');
    res.json({ session });
  } catch (err) {
    sendError(res, 400, err instanceof Error ? err.message : 'Unable to parse Fuel Transactions file.');
  }
});

app.delete('/api/dot-audit/sessions/:id/files/:kind', requirePermission('dot_audit.manage'), (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return sendError(res, 400, 'Invalid session ID.');
  const kind = String(req.params.kind || '').trim().toLowerCase();
  if (kind !== 'bol' && kind !== 'fuel') return sendError(res, 400, 'File kind must be "bol" or "fuel".');
  const session = removeDotFile(id, kind);
  if (!session) return sendError(res, 404, 'DOT audit session not found.');
  res.json({ session });
});

app.post('/api/dot-audit/sessions/:id/refresh', requirePermission('dot_audit.manage'), (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return sendError(res, 400, 'Invalid session ID.');
  if (!config.motiveConfigured) return res.status(503).json(motiveNotConfiguredPayload());
  const result = startDotSessionRefresh(id, req.portalUser?.email || 'system');
  if (!result.session) return sendError(res, 404, 'DOT audit session not found.');
  if (result.error) return sendError(res, 400, result.error);
  res.status(202).json({ state: 'running', session: result.session });
});

app.get('/api/dot-audit/sessions/:id/findings', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return sendError(res, 400, 'Invalid session ID.');
  const session = getDotSession(id);
  if (!session) return sendError(res, 404, 'DOT audit session not found.');
  res.json({ session, findings: listDotFindings(id) });
});

app.get('/api/dot-audit/sessions/:id/export.xlsx', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return sendError(res, 400, 'Invalid session ID.');
  const session = getDotSession(id);
  if (!session) return sendError(res, 404, 'DOT audit session not found.');
  try {
    const buffer = await buildDotAuditExcelBuffer(session, listDotFindings(id));
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="dot-logbook-audit-${id}.xlsx"`);
    res.send(buffer);
  } catch (err) {
    sendError(res, 500, err instanceof Error ? err.message : 'Failed to export DOT audit workbook.');
  }
});

app.delete('/api/dot-audit/sessions/:id', requirePermission('dot_audit.delete'), (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return sendError(res, 400, 'Invalid session ID.');
  if (!deleteDotSession(id)) return sendError(res, 404, 'DOT audit session not found.');
  res.json({ deleted: true, id });
});

// ---------- Team Chat ----------
app.get('/api/chat', (req, res) => {
  const afterId = Number(req.query.after_id || 0);
  const all = getDb().teamChatMessages;
  const messages = Number.isFinite(afterId) && afterId > 0 ? all.filter((m) => m.id > afterId) : all.slice(-100);
  res.json({ messages });
});

app.post('/api/chat', (req: AuthenticatedRequest, res) => {
  const body = String(req.body?.body || '').trim();
  if (!body) return sendError(res, 400, 'Message cannot be empty.');
  if (body.length > 1000) return sendError(res, 400, 'Message cannot exceed 1,000 characters.');
  const db = getDb();
  const msg = {
    id: nextId('chat'),
    author: req.portalUser?.full_name || req.portalUser?.email || 'Team Member',
    body,
    created_at: Date.now() / 1000,
  };
  db.teamChatMessages.push(msg);
  if (db.teamChatMessages.length > 500) {
    db.teamChatMessages = db.teamChatMessages.slice(-500);
  }
  saveDb();
  res.status(201).json({ message: msg });
});

// ---------- Universal Work Database AI (Read-only Suggestions) ----------
app.post('/api/work-ai', requireRoles('admin'), async (req: AuthenticatedRequest, res) => {
  const action = String(req.body?.action || '').trim();
  try {
    if (action === 'categorize') {
      const title = String(req.body?.title || '').trim();
      const body = String(req.body?.body || '').trim();
      if (!title && !body) return sendError(res, 400, 'Provide a title or notes to categorize.');
      const result = await aiCategorizeWork({
        title,
        body,
        currentType: String(req.body?.currentType || ''),
      });
      return res.json(result);
    }

    if (action === 'find_related') {
      const target = (req.body?.target || {}) as {
        id?: string;
        title?: string;
        body?: string;
        type?: string;
        category?: string;
      };
      const candidates = Array.isArray(req.body?.candidates)
        ? (req.body.candidates as CompactWorkRecord[])
        : [];
      if (!target.title) return sendError(res, 400, 'Target record title is required.');
      const result = await aiFindRelatedAndDuplicates({
        target: {
          id: target.id ? String(target.id) : undefined,
          title: String(target.title),
          body: String(target.body || ''),
          type: String(target.type || 'note'),
          category: String(target.category || 'General'),
        },
        candidates,
      });
      return res.json(result);
    }

    if (action === 'nl_search') {
      const query = String(req.body?.query || '').trim();
      if (!query) return sendError(res, 400, 'Search query is required.');
      const records = Array.isArray(req.body?.records)
        ? (req.body.records as CompactWorkRecord[])
        : [];
      const result = await aiNaturalLanguageSearch({ query, records });
      return res.json(result);
    }

    if (action === 'summarize') {
      const scopeRaw = String(req.body?.scope || 'daily').trim();
      const scope = (['daily', 'weekly', 'project', 'record'].includes(scopeRaw)
        ? scopeRaw
        : 'daily') as 'daily' | 'weekly' | 'project' | 'record';
      const label = String(req.body?.label || scope).trim().slice(0, 180);
      const records = Array.isArray(req.body?.records)
        ? (req.body.records as CompactWorkRecord[])
        : [];
      const extraContext = String(req.body?.extraContext || '');
      const result = await aiSummarizeWork({ scope, label, records, extraContext });
      return res.json(result);
    }

    return sendError(res, 400, 'Unsupported AI action.');
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'AI request failed.';
    const status = msg.includes('GEMINI_API_KEY') ? 503 : 502;
    sendError(res, status, msg);
  }
});

// ---------- Admin Diagnostics ----------
app.get('/api/status', requireRoles('admin'), async (_req, res) => {
  if (!config.motiveConfigured) {
    res.json({ configured: false, baseUrl: config.motiveBaseUrl, timezone: config.motiveTimezone, checks: {} });
    return;
  }
  const today = todayInMotiveTz();
  const endpoints: Record<string, string> = {
    users: '/v1/users?role=driver&status=active&per_page=1&page_no=1',
    vehicles: '/v1/vehicles?per_page=1&page_no=1',
    logs: `/v2/logs?start_date=${today}&end_date=${today}&per_page=1&page_no=1`,
    violations: `${config.epViolations}?start_date=${today}&end_date=${today}&per_page=1&page_no=1`,
    disconnects: `${config.epDisconnects}?start_date=${today}&end_date=${today}&per_page=1&page_no=1`,
  };
  const checks: Record<string, { ok: boolean; status: number }> = {};
  await Promise.all(
    Object.entries(endpoints).map(async ([name, ep]) => {
      const [p, qs] = ep.split('?');
      const params: Record<string, string> = {};
      new URLSearchParams(qs).forEach((v, k) => {
        params[k] = v;
      });
      const r = await motiveRequest('GET', p, { params, retries: 0, timeoutMs: 8000 });
      checks[name] = { ok: r.status === 200, status: r.status };
    })
  );
  res.json({ configured: true, baseUrl: config.motiveBaseUrl, timezone: config.motiveTimezone, checks });
});

// Unknown API routes return JSON 404
app.use('/api', (_req, res) => {
  sendError(res, 404, 'API endpoint not found.');
});

// Error boundary for unexpected middleware/body parse failures
app.use((err: Error, _req: express.Request, res: Response, _next: NextFunction) => {
  if (err && 'type' in err && (err as { type?: string }).type === 'entity.parse.failed') {
    return sendError(res, 400, 'Invalid JSON request body.');
  }
  if (err && 'type' in err && (err as { type?: string }).type === 'entity.too.large') {
    return sendError(res, 413, 'Request body is too large (max 5 MB per supporting file).');
  }
  console.error('Unhandled server error:', err);
  sendError(res, 500, 'Internal server error.');
});

function resolveDistDir(): string {
  const cwdDist = path.resolve(process.cwd(), 'dist');
  if (fs.existsSync(path.join(cwdDist, 'index.html'))) {
    return cwdDist;
  }
  const siblingDist = path.resolve(__dirname, 'dist');
  if (fs.existsSync(path.join(siblingDist, 'index.html'))) {
    return siblingDist;
  }
  return path.resolve(__dirname, '..', 'dist');
}

async function startServer() {
  const storageCheck = checkDataDirHealth();
  if (!storageCheck.ok) {
    console.error(`[startup] Data directory is not accessible: ${storageCheck.error}`);
    if (config.isProd) {
      process.exit(1);
    }
  }

  const clearedJobs = markInterruptedJobsFailed();
  if (clearedJobs > 0) {
    console.warn(`[startup] Marked ${clearedJobs} interrupted background job(s) as failed after restart.`);
  }

  if (!config.isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = resolveDistDir();
    if (!fs.existsSync(path.join(distDir, 'index.html'))) {
      throw new Error(`Production frontend build not found at ${distDir}/index.html. Run "npm run build" first.`);
    }
    const COMPRESSIBLE_MIME: Record<string, string> = {
      '.js': 'application/javascript; charset=utf-8',
      '.mjs': 'application/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.svg': 'image/svg+xml',
      '.html': 'text/html; charset=utf-8',
      '.json': 'application/json; charset=utf-8',
    };

    const sendCompressedTextFile = (
      req: express.Request,
      res: Response,
      filePath: string,
      contentType: string,
      cacheControl: string
    ) => {
      fs.stat(filePath, (statErr, stat) => {
        if (statErr || !stat.isFile()) {
          return res.status(404).end();
        }
        const etag = `W/"${stat.size}-${Math.floor(stat.mtimeMs)}"`;
        res.setHeader('Content-Type', contentType);
        res.setHeader('Cache-Control', cacheControl);
        res.setHeader('ETag', etag);
        res.setHeader('Vary', 'Accept-Encoding');
        if (req.headers['if-none-match'] === etag) {
          return res.status(304).end();
        }
        const acceptsGzip = String(req.headers['accept-encoding'] || '').includes('gzip');
        if (req.method === 'HEAD') {
          if (acceptsGzip && stat.size >= 1024) res.setHeader('Content-Encoding', 'gzip');
          return res.status(200).end();
        }
        if (acceptsGzip && stat.size >= 1024) {
          res.setHeader('Content-Encoding', 'gzip');
          const stream = fs.createReadStream(filePath);
          const gzip = zlib.createGzip({ level: 4 });
          stream.on('error', () => {
            if (!res.headersSent) res.status(500).end();
          });
          gzip.on('error', () => {
            if (!res.headersSent) res.status(500).end();
          });
          stream.pipe(gzip).pipe(res);
          return;
        }
        res.setHeader('Content-Length', String(stat.size));
        fs.createReadStream(filePath).pipe(res);
      });
    };

    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      const ext = path.extname(req.path).toLowerCase();
      const mime = COMPRESSIBLE_MIME[ext];
      if (!mime) return next();
      const normalized = path.posix.normalize(req.path).replace(/^\/+/, '');
      if (!normalized || normalized.startsWith('..')) return next();
      const resolved = path.resolve(distDir, normalized);
      if (!resolved.startsWith(distDir + path.sep)) return next();
      const isHashedAsset = normalized.startsWith('assets/') && !normalized.startsWith('assets/aistudio/');
      const cacheControl = isHashedAsset
        ? 'public, max-age=31536000, immutable'
        : normalized === 'index.html'
          ? 'no-cache'
          : 'public, max-age=86400';
      if (!fs.existsSync(resolved)) return next();
      sendCompressedTextFile(req, res, resolved, mime, cacheControl);
    });

    app.use(
      express.static(distDir, {
        index: false,
        setHeaders: (res, filePath) => {
          const rel = path.relative(distDir, filePath).replace(/\\/g, '/');
          if (rel.startsWith('assets/aistudio/')) {
            res.setHeader('Cache-Control', 'public, max-age=86400');
          } else if (rel.startsWith('assets/')) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else {
            res.setHeader('Cache-Control', 'public, max-age=3600');
          }
        },
      })
    );
    app.get('*', (req, res) => {
      sendCompressedTextFile(req, res, path.join(distDir, 'index.html'), 'text/html; charset=utf-8', 'no-cache');
    });
  }

  const server = app.listen(config.port, '0.0.0.0', () => {
    console.log(
      `Transport Systems Compliance Portal listening on http://0.0.0.0:${config.port} (env=${config.isProd ? 'production' : 'development'}, dataDirConfigured=${config.dataDirConfigured})`
    );
  });

  // Safe HTTP socket timeouts behind Railway's reverse proxy (prevents idle/slow sockets holding RAM)
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
  server.requestTimeout = 120_000;

  server.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`[startup] Port ${config.port} is already in use.`);
    } else if (err.code === 'EACCES') {
      console.error(`[startup] Permission denied binding to port ${config.port}.`);
    } else {
      console.error('[startup] HTTP server error:', err);
    }
    process.exit(1);
  });

  let shuttingDown = false;
  const shutdown = (signal: string, exitCode = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[shutdown] Received ${signal}. Closing server gracefully...`);
    const forceTimer = setTimeout(() => {
      console.error('[shutdown] Force exiting after 10s timeout.');
      process.exit(exitCode || 1);
    }, 10_000);
    forceTimer.unref();

    server.close((closeErr) => {
      clearTimeout(forceTimer);
      if (closeErr) {
        console.error('[shutdown] Error closing HTTP server:', closeErr);
        process.exit(1);
      }
      console.log('[shutdown] Server closed cleanly.');
      process.exit(exitCode);
    });
  };

  process.on('SIGTERM', () => shutdown('SIGTERM', 0));
  process.on('SIGINT', () => shutdown('SIGINT', 0));
  process.on('unhandledRejection', (reason) => {
    console.error('[runtime] Unhandled promise rejection:', reason);
  });
  process.on('uncaughtException', (err) => {
    console.error('[runtime] Uncaught exception:', err);
    shutdown('uncaughtException', 1);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
