import fs from 'fs';
import path from 'path';
import type { BolFileMeta, BolShipmentRecord, FuelFileMeta, FuelParseResult } from './supportingDocs.ts';

export type UserRole = 'admin' | 'auditor' | 'viewer';

export type PermissionKey =
  | 'dashboard.view'
  | 'daily_audit.view'
  | 'daily_audit.manage'
  | 'dot_audit.view'
  | 'dot_audit.manage'
  | 'dot_audit.delete'
  | 'driver_docs.view'
  | 'driver_docs.manage'
  | 'disconnects.view'
  | 'disconnects.import'
  | 'hos_review.manage'
  | 'yard_alerts.close'
  | 'my_security.manage'
  | 'security_users.manage'
  | 'audit_backups.view';

export interface PermissionDefinition {
  key: PermissionKey;
  area: string;
  capability: string;
  lockedForAdmin?: boolean;
}

export interface RoleDefinition {
  id: UserRole;
  label: string;
  description: string;
  permissions: PermissionKey[];
}

export const PERMISSION_CATALOG: PermissionDefinition[] = [
  { key: 'dashboard.view', area: 'Dashboard', capability: 'View fleet overview, KPIs, and yard alerts' },
  { key: 'daily_audit.view', area: 'Daily Audit', capability: 'Inspect daily ELD/HOS/DVIR reports' },
  { key: 'daily_audit.manage', area: 'Daily Audit', capability: 'Log audit actions & manage reviewers' },
  { key: 'dot_audit.view', area: 'DOT Logbook Audit', capability: 'View sessions, findings, and export Excel' },
  { key: 'dot_audit.manage', area: 'DOT Logbook Audit', capability: 'Create sessions, upload BOL/Fuel, run checks' },
  { key: 'dot_audit.delete', area: 'DOT Logbook Audit', capability: 'Delete DOT audit sessions' },
  { key: 'driver_docs.view', area: 'Driver Docs Expiry', capability: 'View expiring docs & email sync status' },
  { key: 'driver_docs.manage', area: 'Driver Docs Expiry', capability: 'Send reminders & update renewal status' },
  { key: 'disconnects.view', area: 'ELD Disconnects', capability: 'View disconnect logs & odometer details' },
  { key: 'disconnects.import', area: 'ELD Disconnects', capability: 'Import Motive Disconnects Detail CSV' },
  { key: 'hos_review.manage', area: 'HOS & DVIR Review', capability: 'Approve/submit Motive log suggestions' },
  { key: 'yard_alerts.close', area: 'Yard Alerts', capability: 'Close active yard overstay alerts' },
  { key: 'my_security.manage', area: 'My Security', capability: 'Manage own MFA, password & active sessions', lockedForAdmin: true },
  { key: 'security_users.manage', area: 'Security & Users', capability: 'Manage users, roles, resets & revocations', lockedForAdmin: true },
  { key: 'audit_backups.view', area: 'Audit & Backups', capability: 'View audit logs, login history & export DB backup', lockedForAdmin: true },
];

export const ALL_PERMISSION_KEYS = new Set<PermissionKey>(PERMISSION_CATALOG.map((p) => p.key));
export const LOCKED_ADMIN_PERMISSIONS: PermissionKey[] = PERMISSION_CATALOG.filter((p) => p.lockedForAdmin).map((p) => p.key);

export function defaultRoleDefinitions(): Record<UserRole, RoleDefinition> {
  return {
    admin: {
      id: 'admin',
      label: 'Admin',
      description: 'Full control over fleet compliance, user accounts, RBAC roles, audit logs, session revocations, and backups.',
      permissions: PERMISSION_CATALOG.map((p) => p.key),
    },
    auditor: {
      id: 'auditor',
      label: 'Auditor',
      description: 'Can review and annotate audits, manage DOT sessions, import Motive CSVs, send doc reminders, and approve log suggestions.',
      permissions: [
        'dashboard.view',
        'daily_audit.view',
        'daily_audit.manage',
        'dot_audit.view',
        'dot_audit.manage',
        'driver_docs.view',
        'driver_docs.manage',
        'disconnects.view',
        'disconnects.import',
        'hos_review.manage',
        'yard_alerts.close',
        'my_security.manage',
      ],
    },
    viewer: {
      id: 'viewer',
      label: 'Viewer',
      description: 'Read-only access to dashboards, compliance reports, and personal account security settings.',
      permissions: [
        'dashboard.view',
        'daily_audit.view',
        'dot_audit.view',
        'driver_docs.view',
        'disconnects.view',
        'my_security.manage',
      ],
    },
  };
}

export interface PortalUser {
  email: string;
  username?: string;
  password_hash?: string;
  auth_provider?: 'google' | 'local';
  full_name: string;
  role: UserRole;
  status: 'Active' | 'deactivated';
  linked_driver_id?: string;
  linked_driver_name?: string;
  mfa_enabled?: boolean;
  mfa_secret?: string;
  last_login_at?: number | null;
  token_version?: number;
  created_at: number;
  updated_at: number;
}

export type PublicPortalUser = Omit<PortalUser, 'password_hash' | 'mfa_secret'>;

export function sanitizePortalUser(user: PortalUser): PublicPortalUser {
  const { password_hash: _ignoredPw, mfa_secret: _ignoredMfa, ...safe } = user;
  return {
    ...safe,
    auth_provider: safe.auth_provider || (safe.username ? 'local' : 'google'),
    mfa_enabled: Boolean(safe.mfa_enabled),
    last_login_at: safe.last_login_at ?? null,
    linked_driver_id: safe.linked_driver_id || '',
    linked_driver_name: safe.linked_driver_name || '',
  };
}

export interface ReviewerConfig {
  name: string;
  drivers: string[];
}

export interface AuditRunRecord {
  id: number;
  audit_date: string;
  created_at: number;
  created_by: string;
  summary: Record<string, unknown>;
  payload: Record<string, unknown>;
}

export interface AuditRefreshJob {
  audit_date: string;
  refresh_id: string;
  state: 'running' | 'completed' | 'failed';
  started_at: number;
  finished_at: number | null;
  error: string;
}

export interface TeamChatMessage {
  id: number;
  author: string;
  body: string;
  created_at: number;
}

export interface AuditActionRecord {
  id: number;
  audit_date: string;
  driver_id: string;
  action: string;
  status: 'Open' | 'In Progress' | 'Resolved' | 'Dismissed';
  note: string;
  created_by: string;
  created_at: number;
}

export interface SuggestionReviewEvent {
  id: number;
  suggestion_id: string;
  reviewed_by: string;
  reviewed_at: string;
}

export interface PcStatusObservation {
  driver_id: string;
  driver_company_id: string | null;
  driver_name: string;
  profile_status: string;
  pc_enabled: 0 | 1 | null;
  enabled_since: number | null;
  last_observed_at: number;
}

export interface DriverDocEmailMessage {
  message_id: string;
  received_at: number;
  subject: string;
  rows: Array<{ driver_name: string; document: string; expires_on: string }>;
  imported_at: number;
}

export interface DriverDocReminder {
  id: number;
  driver_name: string;
  driver_name_key: string;
  document: string;
  document_key: string;
  reminder_number: number;
  sent_at: number;
  sent_by: string;
  note: string;
}

export interface DriverDocRenewalStatus {
  driver_name_key: string;
  driver_name: string;
  document_key: string;
  document: string;
  status: '' | 'UPDATED' | 'ON HOLD';
  note: string;
  updated_by: string;
  updated_at: number;
  cleared_at: number | null;
}

export interface YardVehiclePresence {
  vehicle_id: string;
  vehicle_number: string;
  driver_name: string;
  entry_time: number | null;
  status: 'inside' | 'outside' | 'unknown';
  alert_active: boolean;
  last_gps_at: number | null;
  last_lat: number | null;
  last_lon: number | null;
  last_location: string;
  updated_at: number;
}

export interface YardOverstayAlert {
  id: number;
  vehicle_id: string;
  vehicle_number: string;
  driver_name: string;
  entry_time: number;
  triggered_at: number;
  status: string;
  last_gps_at: number | null;
  last_location: string;
  time_inside_seconds: number;
  overstay_seconds: number;
  closed_at: number | null;
  updated_at: number;
}

export interface DotAuditSession {
  id: number;
  name: string;
  start_date: string;
  end_date: string;
  driver_ids: string[];
  vehicle_number: string;
  co_driver: string;
  state: string;
  created_by: string;
  created_at: string;
  last_run_at: string | null;
  source: string;
  bol_file?: BolFileMeta | null;
  fuel_file?: FuelFileMeta | null;
}

export interface DotAuditFinding {
  id: number;
  session_id: number;
  category: string;
  severity: string;
  requires_investigation: number;
  status: string;
  summary: string;
  driver_id: string;
  driver_name: string;
  vehicle_number: string;
  audit_date: string;
  regulatory_reference: string;
  classification: string;
  description: string;
  evidence_json: string[];
  auditor_comments: string;
  resolution_status: string;
  resolution_date: string | null;
}

export interface DotAuditHistory {
  id: number;
  session_id: number;
  action: string;
  actor: string;
  created_at: string;
}

export interface DisconnectReportMetric {
  disconnect_odometer: number | null;
  total_disconnect_distance: number | null;
  source_file: string;
  imported_at: string;
}

export interface SecurityAuditLog {
  id: number;
  timestamp: number;
  actor_key: string;
  actor_name: string;
  action: string;
  target: string;
  details: string;
  ip: string;
}

export interface LoginHistoryEntry {
  id: number;
  timestamp: number;
  identifier: string;
  user_name: string;
  provider: 'google' | 'local';
  outcome: 'success' | 'failed' | 'blocked';
  reason: string;
  ip: string;
  user_agent: string;
}

export interface ActiveSessionRecord {
  jti: string;
  user_key: string;
  user_name: string;
  role: UserRole;
  provider: 'local' | 'google';
  ip: string;
  user_agent: string;
  created_at: number;
  last_seen_at: number;
  expires_at: number;
  revoked_at: number | null;
  revoked_by: string | null;
}

interface PortalDb {
  seq: {
    auditRun: number;
    chat: number;
    auditAction: number;
    suggestionReview: number;
    docReminder: number;
    yardAlert: number;
    dotSession: number;
    dotFinding: number;
    dotHistory: number;
    securityAudit: number;
    loginHistory: number;
  };
  users: Record<string, PortalUser>;
  reviewers: ReviewerConfig[];
  auditRuns: AuditRunRecord[];
  auditRefreshJobs: Record<string, AuditRefreshJob>;
  teamChatMessages: TeamChatMessage[];
  auditActions: AuditActionRecord[];
  suggestionReviewEvents: SuggestionReviewEvent[];
  pcStatusObservations: Record<string, PcStatusObservation>;
  driverDocMessages: DriverDocEmailMessage[];
  driverDocReminders: DriverDocReminder[];
  driverDocRenewalStatuses: Record<string, DriverDocRenewalStatus>;
  gmailSyncState: { last_successful_sync: number | null; last_error: string };
  yardPresence: Record<string, YardVehiclePresence>;
  yardOverstayAlerts: YardOverstayAlert[];
  dotAuditSessions: DotAuditSession[];
  dotAuditFindings: DotAuditFinding[];
  dotAuditHistory: DotAuditHistory[];
  dotSessionDocs: Record<string, { bol: BolShipmentRecord[]; fuel: FuelParseResult | null }>;
  disconnectReportMetrics: Record<string, DisconnectReportMetric>;
  securityAuditLogs: SecurityAuditLog[];
  loginHistory: LoginHistoryEntry[];
  activeSessions: ActiveSessionRecord[];
  roles?: Record<UserRole, RoleDefinition>;
}

const DATA_DIR = path.resolve(
  (process.env.DATA_DIR || '').trim() || path.resolve(process.cwd(), 'data')
);
const DB_FILE = path.join(DATA_DIR, 'portal-db.json');
const DEFAULT_REVIEWERS_FILE = path.resolve(process.cwd(), 'server', 'defaultReviewers.json');

if (process.env.NODE_ENV === 'production' && !(process.env.DATA_DIR || '').trim()) {
  console.warn(
    `[store] WARNING: DATA_DIR is not set in production. Using ${DATA_DIR}, which may be ephemeral unless a persistent volume is mounted there.`
  );
}

export function getDataDir(): string {
  return DATA_DIR;
}

export function getDbFilePath(): string {
  return DB_FILE;
}

export function checkDataDirHealth(): { ok: boolean; error?: string } {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.accessSync(DATA_DIR, fs.constants.R_OK | fs.constants.W_OK);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Data directory not accessible' };
  }
}

function loadDefaultReviewers(): ReviewerConfig[] {
  try {
    const raw = fs.readFileSync(DEFAULT_REVIEWERS_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as ReviewerConfig[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function defaultDb(): PortalDb {
  return {
    seq: {
      auditRun: 0,
      chat: 0,
      auditAction: 0,
      suggestionReview: 0,
      docReminder: 0,
      yardAlert: 0,
      dotSession: 0,
      dotFinding: 0,
      dotHistory: 0,
      securityAudit: 0,
      loginHistory: 0,
    },
    users: {},
    reviewers: loadDefaultReviewers(),
    auditRuns: [],
    auditRefreshJobs: {},
    teamChatMessages: [],
    auditActions: [],
    suggestionReviewEvents: [],
    pcStatusObservations: {},
    driverDocMessages: [],
    driverDocReminders: [],
    driverDocRenewalStatuses: {},
    gmailSyncState: { last_successful_sync: null, last_error: '' },
    yardPresence: {},
    yardOverstayAlerts: [],
    dotAuditSessions: [],
    dotAuditFindings: [],
    dotAuditHistory: [],
    dotSessionDocs: {},
    disconnectReportMetrics: {},
    securityAuditLogs: [],
    loginHistory: [],
    activeSessions: [],
    roles: defaultRoleDefinitions(),
  };
}

let dbInstance: PortalDb | null = null;

function ensureLoaded(): PortalDb {
  if (dbInstance) return dbInstance;
  const isProd = process.env.NODE_ENV === 'production';
  const allowEmptyDbInit = process.env.ALLOW_EMPTY_DB_INIT === 'true';
  let dirty = false;

  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }

  let raw: string | null = null;
  try {
    raw = fs.readFileSync(DB_FILE, 'utf-8');
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code;
    if (code === 'ENOENT') {
      raw = null;
    } else {
      throw new Error(
        `[store] FATAL: Cannot read database file at ${DB_FILE} (${code || 'READ_ERROR'}). Refusing to start or overwrite existing data.`
      );
    }
  }

  const defaults = defaultDb();

  if (raw !== null) {
    if (raw.trim() === '') {
      throw new Error(
        `[store] FATAL: Database file at ${DB_FILE} is empty (0 bytes or whitespace). Refusing to start or overwrite existing file.`
      );
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Invalid JSON';
      throw new Error(
        `[store] FATAL: Database file at ${DB_FILE} is corrupted (${msg}). Refusing to start or overwrite existing data.`
      );
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error(
        `[store] FATAL: Database file at ${DB_FILE} has an invalid root structure (expected JSON object). Refusing to start or overwrite existing data.`
      );
    }
    const obj = parsed as Partial<PortalDb>;
    const hasValidUsersObj = Boolean(obj.users && typeof obj.users === 'object' && !Array.isArray(obj.users));
    if (isProd && !allowEmptyDbInit && (!hasValidUsersObj || Object.keys(obj.users || {}).length === 0)) {
      throw new Error(
        `[store] FATAL: Production database at ${DB_FILE} contains no user records. Refusing to auto-initialize an empty production database. Verify the migrated file or set ALLOW_EMPTY_DB_INIT=true only for a deliberate fresh database.`
      );
    }
    if (isProd && obj.users !== undefined && !hasValidUsersObj) {
      throw new Error(
        `[store] FATAL: Database file at ${DB_FILE} has an invalid "users" field. Refusing to start or overwrite existing data.`
      );
    }
    dbInstance = {
      ...defaults,
      ...obj,
      seq: { ...defaults.seq, ...(obj.seq || {}) },
      gmailSyncState: { ...defaults.gmailSyncState, ...(obj.gmailSyncState || {}) },
    };
    if (!Array.isArray(dbInstance.reviewers) || dbInstance.reviewers.length === 0) {
      dbInstance.reviewers = loadDefaultReviewers();
      dirty = dbInstance.reviewers.length > 0;
    }
    if (!dbInstance.roles) {
      dbInstance.roles = defaultRoleDefinitions();
      dirty = true;
    }
  } else {
    if (isProd && !allowEmptyDbInit) {
      throw new Error(
        `[store] FATAL: Production database file not found at ${DB_FILE}. Refusing to auto-create an empty database. Migrate your existing portal-db.json to ${DATA_DIR} before starting, or set ALLOW_EMPTY_DB_INIT=true only for a deliberate fresh database initialization.`
      );
    }
    if (isProd && allowEmptyDbInit) {
      console.warn(
        `[store] WARNING: ALLOW_EMPTY_DB_INIT=true set — deliberately initializing a new database at ${DB_FILE}.`
      );
    }
    dbInstance = defaults;
    dirty = true;
  }

  const ownerEmail = 'ak@transportsystemsgroup.com';
  if (!dbInstance.users[ownerEmail]) {
    const now = Date.now() / 1000;
    dbInstance.users[ownerEmail] = {
      email: ownerEmail,
      full_name: 'Abdullah Al-Khawlani',
      role: 'admin',
      status: 'Active',
      created_at: now,
      updated_at: now,
    };
    dirty = true;
  }
  if (dirty) {
    saveDb();
  }
  return dbInstance;
}

export function getDb(): PortalDb {
  return ensureLoaded();
}

export function saveDb(): void {
  const db = ensureLoaded();
  const tmpFile = `${DB_FILE}.tmp.${process.pid}`;
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const serialized = JSON.stringify(db);
    const fd = fs.openSync(tmpFile, 'w', 0o600);
    try {
      fs.writeFileSync(fd, serialized, 'utf-8');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmpFile, DB_FILE);
  } catch (err) {
    try {
      if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
    } catch {
      // ignore temp cleanup failure
    }
    console.error('Failed to persist portal database:', err);
  }
}

export function markInterruptedJobsFailed(): number {
  const db = ensureLoaded();
  const now = Date.now() / 1000;
  let updated = 0;

  for (const job of Object.values(db.auditRefreshJobs || {})) {
    if (job && job.state === 'running') {
      job.state = 'failed';
      job.finished_at = now;
      job.error = 'Interrupted by server restart or sleep cycle. Re-run the audit to resume.';
      updated += 1;
    }
  }

  for (const session of db.dotAuditSessions || []) {
    if (session && session.state === 'Running') {
      session.state = 'Failed';
      updated += 1;
    }
  }

  if (updated > 0) {
    saveDb();
  }
  return updated;
}

export function nextId(key: keyof PortalDb['seq']): number {
  const db = ensureLoaded();
  db.seq[key] += 1;
  return db.seq[key];
}

// Simple bounded TTL memory cache for Motive API responses (no background timers so Railway Free can sleep)
interface CacheEntry {
  t: number;
  value: unknown;
}
const MAX_CACHE_ENTRIES = 120;
const MAX_CACHE_AGE_SECONDS = 900;
const MAX_REVISION_ENTRIES = 60;

const memCache = new Map<string, CacheEntry>();
const auditRevisionCache = new Map<string, { t: number; revision: string; savedAt: number }>();

function pruneMemCache(nowSec: number): void {
  for (const [k, entry] of memCache) {
    if (nowSec - entry.t >= MAX_CACHE_AGE_SECONDS) {
      memCache.delete(k);
    }
  }
  while (memCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = memCache.keys().next().value;
    if (oldestKey === undefined) break;
    memCache.delete(oldestKey);
  }
}

export function cacheGet<T>(key: string, ttlSeconds: number): T | null {
  const hit = memCache.get(key);
  if (!hit) return null;
  if (Date.now() / 1000 - hit.t < ttlSeconds) {
    // Refresh recency order for LRU-like eviction on low-RAM containers
    memCache.delete(key);
    memCache.set(key, hit);
    return hit.value as T;
  }
  memCache.delete(key);
  return null;
}

export function cacheSet(key: string, value: unknown): void {
  const nowSec = Date.now() / 1000;
  if (value === null || value === undefined) {
    memCache.delete(key);
  } else {
    memCache.delete(key);
    if (memCache.size >= MAX_CACHE_ENTRIES) {
      pruneMemCache(nowSec);
    }
    memCache.set(key, { t: nowSec, value });
  }
  if (key.startsWith('audit:')) {
    auditRevisionCache.delete(key.slice('audit:'.length));
  }
}

export function getAuditRevision(targetDate: string, ttlSeconds = 300): { revision: string | null; savedAt: number | null } {
  const hit = auditRevisionCache.get(targetDate);
  if (!hit) return { revision: null, savedAt: null };
  if (Date.now() / 1000 - hit.t < ttlSeconds) {
    return { revision: hit.revision, savedAt: hit.savedAt };
  }
  auditRevisionCache.delete(targetDate);
  return { revision: null, savedAt: null };
}

export function setAuditRevision(targetDate: string, revision: string, savedAt: number): void {
  const nowSec = Date.now() / 1000;
  auditRevisionCache.delete(targetDate);
  if (auditRevisionCache.size >= MAX_REVISION_ENTRIES) {
    for (const [k, entry] of auditRevisionCache) {
      if (nowSec - entry.t >= MAX_CACHE_AGE_SECONDS) {
        auditRevisionCache.delete(k);
      }
    }
    while (auditRevisionCache.size >= MAX_REVISION_ENTRIES) {
      const oldestKey = auditRevisionCache.keys().next().value;
      if (oldestKey === undefined) break;
      auditRevisionCache.delete(oldestKey);
    }
  }
  auditRevisionCache.set(targetDate, { t: nowSec, revision, savedAt });
}

export function saveAuditRun(payload: Record<string, unknown>, actor: string): { id: number; createdAt: number } {
  const db = ensureLoaded();
  const id = nextId('auditRun');
  const createdAt = Date.now() / 1000;
  const auditDate = String(payload.date || '');
  db.auditRuns.push({
    id,
    audit_date: auditDate,
    created_at: createdAt,
    created_by: actor,
    summary: (payload.summary as Record<string, unknown>) || {},
    payload,
  });
  // Retain the latest 40 snapshots to keep disk usage bounded
  if (db.auditRuns.length > 40) {
    db.auditRuns = db.auditRuns.slice(-40);
  }
  saveDb();
  return { id, createdAt };
}

export function loadLatestAuditRun(targetDate: string): AuditRunRecord | null {
  const db = ensureLoaded();
  const matching = db.auditRuns.filter((r) => r.audit_date === targetDate);
  if (!matching.length) return null;
  return matching.reduce((latest, cur) =>
    cur.created_at > latest.created_at || (cur.created_at === latest.created_at && cur.id > latest.id) ? cur : latest
  );
}

export function listAuditRuns(targetDate: string, limit = 30): AuditRunRecord[] {
  const db = ensureLoaded();
  return db.auditRuns
    .filter((r) => r.audit_date === targetDate)
    .sort((a, b) => b.created_at - a.created_at || b.id - a.id)
    .slice(0, limit);
}

export function docKey(value: string): string {
  return String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function userIdentifier(user: { username?: string; email?: string } | undefined | null): string {
  return String(user?.username || user?.email || '').trim().toLowerCase();
}

export function appendSecurityAuditLog(entry: {
  actor_key: string;
  actor_name: string;
  action: string;
  target: string;
  details: string;
  ip?: string;
}): SecurityAuditLog {
  const db = ensureLoaded();
  if (!Array.isArray(db.securityAuditLogs)) db.securityAuditLogs = [];
  const rec: SecurityAuditLog = {
    id: nextId('securityAudit'),
    timestamp: Date.now() / 1000,
    actor_key: String(entry.actor_key || 'system').slice(0, 120),
    actor_name: String(entry.actor_name || 'System').slice(0, 120),
    action: String(entry.action || 'EVENT').slice(0, 80),
    target: String(entry.target || '').slice(0, 160),
    details: String(entry.details || '').slice(0, 600),
    ip: String(entry.ip || '').slice(0, 80),
  };
  db.securityAuditLogs.push(rec);
  if (db.securityAuditLogs.length > 2000) {
    db.securityAuditLogs = db.securityAuditLogs.slice(-2000);
  }
  saveDb();
  return rec;
}

export function appendLoginHistory(entry: {
  identifier: string;
  user_name: string;
  provider: 'google' | 'local';
  outcome: 'success' | 'failed' | 'blocked';
  reason: string;
  ip?: string;
  user_agent?: string;
}): LoginHistoryEntry {
  const db = ensureLoaded();
  if (!Array.isArray(db.loginHistory)) db.loginHistory = [];
  const rec: LoginHistoryEntry = {
    id: nextId('loginHistory'),
    timestamp: Date.now() / 1000,
    identifier: String(entry.identifier || '').slice(0, 120),
    user_name: String(entry.user_name || '').slice(0, 120),
    provider: entry.provider,
    outcome: entry.outcome,
    reason: String(entry.reason || '').slice(0, 240),
    ip: String(entry.ip || '').slice(0, 80),
    user_agent: String(entry.user_agent || '').slice(0, 240),
  };
  db.loginHistory.push(rec);
  if (db.loginHistory.length > 500) {
    db.loginHistory = db.loginHistory.slice(-500);
  }
  saveDb();
  return rec;
}

export function recordActiveSession(session: ActiveSessionRecord): void {
  const db = ensureLoaded();
  if (!Array.isArray(db.activeSessions)) db.activeSessions = [];
  db.activeSessions.push(session);
  if (db.activeSessions.length > 300) {
    db.activeSessions = db.activeSessions.slice(-300);
  }
  saveDb();
}

export function updateSessionLastSeen(jti: string, minIntervalSeconds = 60): void {
  const db = ensureLoaded();
  if (!Array.isArray(db.activeSessions)) return;
  const hit = db.activeSessions.find((s) => s.jti === jti);
  if (!hit || hit.revoked_at) return;
  const now = Date.now() / 1000;
  if (now - hit.last_seen_at >= minIntervalSeconds) {
    hit.last_seen_at = now;
    saveDb();
  }
}

export function getRoleDefinitions(): Record<UserRole, RoleDefinition> {
  const db = ensureLoaded();
  const defaults = defaultRoleDefinitions();
  const stored = db.roles || defaults;
  const out = {} as Record<UserRole, RoleDefinition>;
  for (const id of ['admin', 'auditor', 'viewer'] as UserRole[]) {
    const def = stored[id] || defaults[id];
    const perms = new Set<PermissionKey>(
      (Array.isArray(def.permissions) ? def.permissions : defaults[id].permissions).filter((p): p is PermissionKey =>
        ALL_PERMISSION_KEYS.has(p as PermissionKey)
      )
    );
    if (id === 'admin') {
      for (const locked of LOCKED_ADMIN_PERMISSIONS) perms.add(locked);
    }
    out[id] = {
      id,
      label: String(def.label || defaults[id].label).trim().slice(0, 40) || defaults[id].label,
      description: String(def.description ?? defaults[id].description).trim().slice(0, 300),
      permissions: PERMISSION_CATALOG.map((p) => p.key).filter((k) => perms.has(k)),
    };
  }
  return out;
}

export function getPermissionsForRole(role: UserRole): PermissionKey[] {
  const defs = getRoleDefinitions();
  return defs[role]?.permissions || [];
}

export function hasPermission(role: UserRole, permission: PermissionKey): boolean {
  return getPermissionsForRole(role).includes(permission);
}

export function saveRoleDefinitions(next: Record<UserRole, RoleDefinition>): Record<UserRole, RoleDefinition> {
  const db = ensureLoaded();
  const defaults = defaultRoleDefinitions();
  const sanitized = {} as Record<UserRole, RoleDefinition>;
  for (const id of ['admin', 'auditor', 'viewer'] as UserRole[]) {
    const input = next[id] || defaults[id];
    const perms = new Set<PermissionKey>(
      (Array.isArray(input.permissions) ? input.permissions : []).filter((p): p is PermissionKey =>
        ALL_PERMISSION_KEYS.has(p as PermissionKey)
      )
    );
    if (id === 'admin') {
      for (const locked of LOCKED_ADMIN_PERMISSIONS) perms.add(locked);
    }
    sanitized[id] = {
      id,
      label: String(input.label || defaults[id].label).trim().slice(0, 40) || defaults[id].label,
      description: String(input.description ?? '').trim().slice(0, 300),
      permissions: PERMISSION_CATALOG.map((p) => p.key).filter((k) => perms.has(k)),
    };
  }
  db.roles = sanitized;
  saveDb();
  return sanitized;
}

export function resetRoleDefinitions(): Record<UserRole, RoleDefinition> {
  const db = ensureLoaded();
  db.roles = defaultRoleDefinitions();
  saveDb();
  return getRoleDefinitions();
}
