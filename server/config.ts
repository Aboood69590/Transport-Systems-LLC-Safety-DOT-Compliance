import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';

dotenv.config();

export const DEFAULT_MOTIVE_URL = 'https://api.gomotive.com';

function cleanBaseUrl(raw: string | undefined): { url: string; wasInvalid: boolean } {
  const cleaned = (raw || '').trim().replace(/^["']|["']$/g, '');
  if (!cleaned) return { url: DEFAULT_MOTIVE_URL, wasInvalid: false };
  try {
    const parsed = new URL(cleaned);
    if (!parsed.protocol || !parsed.host || parsed.hostname.toLowerCase().startsWith('app.')) {
      return { url: DEFAULT_MOTIVE_URL, wasInvalid: true };
    }
    return { url: `${parsed.protocol}//${parsed.host}`, wasInvalid: false };
  } catch {
    return { url: DEFAULT_MOTIVE_URL, wasInvalid: true };
  }
}

function parsePort(raw: string | undefined): number {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 && n < 65536 ? n : 3000;
}

const rawDataDir = (process.env.DATA_DIR || '').trim();
const resolvedDataDir = rawDataDir
  ? path.resolve(rawDataDir)
  : path.resolve(process.cwd(), 'data');

const baseUrlCheck = cleanBaseUrl(process.env.MOTIVE_BASE_URL);

export const config = {
  isProd: process.env.NODE_ENV === 'production',
  port: parsePort(process.env.PORT),
  dataDir: resolvedDataDir,
  dataDirConfigured: Boolean(rawDataDir),
  motiveBaseUrl: baseUrlCheck.url,
  motiveBaseUrlWasInvalid: baseUrlCheck.wasInvalid,
  get motiveApiKey(): string {
    return (process.env.GOMOTIVE_API_KEY || process.env.MOTIVE_API_KEY || '').trim();
  },
  get motiveOAuthToken(): string {
    return (process.env.MOTIVE_OAUTH_TOKEN || '').trim();
  },
  get motiveConfigured(): boolean {
    return Boolean(this.motiveApiKey || this.motiveOAuthToken);
  },
  motiveTimezone: (process.env.GOMOTIVE_TIMEZONE || 'Eastern Time (US & Canada)').trim(),
  motiveMetricUnits: (process.env.GOMOTIVE_METRIC_UNITS || '').trim(),
  motiveUserId: (process.env.GOMOTIVE_USER_ID || '').trim(),
  epViolations: (process.env.MOTIVE_VIOLATIONS_PATH || '/v1/hos_violations').trim(),
  epLogs: (process.env.MOTIVE_LOGS_PATH || '/v2/logs').trim(),
  epSuggestions: (process.env.MOTIVE_SUGGESTIONS_PATH || '/v2/log_suggestions').trim(),
  epDisconnects: (process.env.MOTIVE_DISCONNECTS_PATH || '/v1/eld_disconnects').trim(),
  maxPages: Math.max(1, Math.min(100, Number(process.env.MAX_PAGES || 20))),
  hosLookbackDays: Math.max(0, Math.min(8, Number(process.env.HOS_LOOKBACK_DAYS || 7))),
  hosCycleHours: Number(process.env.HOS_CYCLE_HOURS || 70),
  get hosCycleDays(): number {
    return this.hosCycleHours >= 70 ? 8 : 7;
  },
  gpsTimeoutMs: Math.max(3000, Number(process.env.GPS_TIMEOUT || 12) * 1000),
  gpsMatchSecs: Math.max(60, Number(process.env.GPS_MATCH_MINUTES || 30) * 60),
  locFailMiles: Number(process.env.LOC_FAIL_MILES || 5),
  gapReviewSecs: 300,
  moveMinEventSecs: 600,
  stillMiles: 0.5,
  movedMiles: 2.0,
  excludePrefixes: (process.env.EXCLUDE_NAME_PREFIXES || 'local')
    .split(',')
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean),
  yardGeofence: {
    latitude: 42.32809,
    longitude: -83.16495,
    radiusMiles: 0.2,
    alertAfterMinutes: 45,
  },
  yardGpsStaleMinutes: Math.max(1, Number(process.env.YARD_GPS_STALE_MINUTES || 15)),
  get yardGpsStaleSeconds(): number {
    return this.yardGpsStaleMinutes * 60;
  },
  gmailDriverDocsQuery: (
    process.env.GMAIL_DRIVER_DOCS_QUERY ||
    'from:auto-reply@transportsystemsgroup.com subject:"Driver documents" newer_than:90d'
  ).trim(),
  gmailMaxMessages: 1,
  pcStatusExcludedDriverIds: new Set(['19383990', '3965476', '7136140', '2046023', '18780230']),
};

export const WINDOWS_TO_IANA_TZ: Record<string, string> = {
  'eastern time (us & canada)': 'America/New_York',
  'central time (us & canada)': 'America/Chicago',
  'mountain time (us & canada)': 'America/Denver',
  'pacific time (us & canada)': 'America/Los_Angeles',
  'alaskan time': 'America/Anchorage',
  'hawaiian time': 'Pacific/Honolulu',
};

const IANA_TO_WINDOWS_TZ: Record<string, string> = {
  'america/new_york': 'Eastern Time (US & Canada)',
  'america/detroit': 'Eastern Time (US & Canada)',
  'america/chicago': 'Central Time (US & Canada)',
  'america/denver': 'Mountain Time (US & Canada)',
  'america/los_angeles': 'Pacific Time (US & Canada)',
  'america/anchorage': 'Alaskan Time',
  'pacific/honolulu': 'Hawaiian Time',
};

export function getMotiveHeaderTimezone(): string {
  const raw = config.motiveTimezone.trim();
  return IANA_TO_WINDOWS_TZ[raw.toLowerCase()] || raw;
}

export function getMotiveIanaTimezone(): string {
  const key = config.motiveTimezone.toLowerCase();
  const mapped = WINDOWS_TO_IANA_TZ[key] || config.motiveTimezone;
  try {
    Intl.DateTimeFormat(undefined, { timeZone: mapped });
    return mapped;
  } catch {
    return 'UTC';
  }
}

export function loadFirebaseProjectId(): string {
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  try {
    const raw = fs.readFileSync(configPath, 'utf-8');
    const parsed = JSON.parse(raw) as { projectId?: string };
    return String(parsed.projectId || '').trim();
  } catch {
    return String(process.env.FIREBASE_PROJECT_ID || '').trim();
  }
}
