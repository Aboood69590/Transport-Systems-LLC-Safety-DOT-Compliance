import { config, getMotiveHeaderTimezone, getMotiveIanaTimezone } from './config.ts';
import { cacheGet, cacheSet, getDb, saveDb } from './store.ts';
import { parseCsv } from './supportingDocs.ts';

export type AnyRecord = Record<string, any>;

export function unwrap<T = AnyRecord>(item: unknown, key: string): T {
  if (item && typeof item === 'object' && !Array.isArray(item)) {
    const obj = item as Record<string, unknown>;
    if (key in obj && obj[key] && typeof obj[key] === 'object' && !Array.isArray(obj[key])) {
      return obj[key] as T;
    }
  }
  return item as T;
}

export function vidKey(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  return String(value);
}

export function buildMotiveHeaders(hasBody = false): Record<string, string> | null {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Time-Zone': getMotiveHeaderTimezone(),
    'User-Agent': 'GoMotive-Compliance-Dashboard/2.0',
  };
  if (hasBody) headers['Content-Type'] = 'application/json';
  if (config.motiveOAuthToken) {
    headers.Authorization = `Bearer ${config.motiveOAuthToken}`;
  } else if (config.motiveApiKey) {
    headers['X-Api-Key'] = config.motiveApiKey;
  } else {
    return null;
  }
  if (config.motiveMetricUnits) headers['X-Metric-Units'] = config.motiveMetricUnits;
  if (config.motiveUserId) headers['X-User-Id'] = config.motiveUserId;
  return headers;
}

function buildUrl(endpoint: string, params?: Record<string, string | number | boolean | undefined | null>): string {
  const base = config.motiveBaseUrl.replace(/\/$/, '');
  const cleanPath = endpoint.replace(/^\//, '');
  const url = new URL(`${base}/${cleanPath}`);
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && String(v) !== '') {
        url.searchParams.set(k, String(v));
      }
    }
  }
  return url.toString();
}

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function motiveRequest(
  method: 'GET' | 'POST' | 'PUT',
  endpoint: string,
  options: {
    params?: Record<string, string | number | boolean | undefined | null>;
    payload?: unknown;
    timeoutMs?: number;
    retries?: number;
  } = {}
): Promise<{ data: AnyRecord; status: number }> {
  const headers = buildMotiveHeaders(options.payload !== undefined);
  if (!headers) {
    return {
      data: {
        error: 'Motive API key is not configured. Add GOMOTIVE_API_KEY in Settings → Secrets to connect live fleet data.',
        code: 'MOTIVE_NOT_CONFIGURED',
      },
      status: 503,
    };
  }
  const url = buildUrl(endpoint, options.params);
  const retries = options.retries ?? 2;
  const timeoutMs = options.timeoutMs ?? 25000;

  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetch(url, {
        method,
        headers,
        body: options.payload !== undefined ? JSON.stringify(options.payload) : undefined,
        signal: controller.signal,
      });
      clearTimeout(timer);

      if ([429, 500, 502, 503, 504].includes(resp.status) && attempt < retries) {
        const retryAfter = Number(resp.headers.get('Retry-After') || 0);
        const waitMs = Math.min((retryAfter || 1.5 * (attempt + 1)) * 1000, 5000);
        await sleep(waitMs);
        continue;
      }

      const text = await resp.text();
      let data: AnyRecord = {};
      if (text) {
        try {
          data = JSON.parse(text) as AnyRecord;
        } catch {
          return {
            data: {
              error: `Motive returned a non-JSON response (HTTP ${resp.status}). Verify MOTIVE_BASE_URL is https://api.gomotive.com.`,
            },
            status: 502,
          };
        }
      }
      if (resp.status >= 400 && !data.error) {
        const detailMsg = data.error_message || data.message || '';
        const errText = detailMsg
          ? `Motive API ${resp.status} on ${endpoint}: ${String(detailMsg)}`
          : `Motive API ${resp.status} on ${endpoint}`;
        data = { error: errText, details: data };
      }
      return { data, status: resp.status };
    } catch (err) {
      clearTimeout(timer);
      if (attempt < retries) {
        await sleep(1000);
        continue;
      }
      const message = err instanceof Error ? err.message : String(err);
      return { data: { error: `Motive API connection error: ${message}` }, status: 502 };
    }
  }
  return { data: { error: 'Motive request failed' }, status: 502 };
}

export async function motiveList(
  endpoint: string,
  listKey: string,
  params: Record<string, string | number | boolean | undefined | null> = {},
  maxPages = config.maxPages
): Promise<{ data: AnyRecord; status: number }> {
  const perPage = Number(params.per_page || 100);
  const items: AnyRecord[] = [];
  let page = 1;
  let truncated = false;

  while (page <= maxPages) {
    const { data, status } = await motiveRequest('GET', endpoint, {
      params: { ...params, per_page: perPage, page_no: page },
    });
    if (status !== 200) {
      return { data, status };
    }
    const batch = Array.isArray(data[listKey]) ? (data[listKey] as AnyRecord[]) : [];
    items.push(...batch);
    const pag = (data.pagination as AnyRecord) || {};
    const pageSize = Number(pag.per_page || perPage);
    const total = pag.total !== undefined && pag.total !== null ? Number(pag.total) : null;
    if (!batch.length || (total !== null && page * pageSize >= total) || (total === null && batch.length < pageSize)) {
      break;
    }
    page += 1;
    if (page > maxPages) {
      truncated = true;
    }
  }

  const out: AnyRecord = { [listKey]: items };
  if (truncated) {
    out.warning = `${listKey}: stopped at ${maxPages} pages (${items.length} records). Narrow the date range or raise MAX_PAGES.`;
  }
  return { data: out, status: 200 };
}

export async function motiveGetAll(
  endpoint: string,
  listKey: string,
  itemKey: string,
  params: Record<string, string | number | boolean | undefined | null> = {},
  options: { maxPages?: number; warnings?: string[]; timeoutMs?: number; retries?: number } = {}
): Promise<AnyRecord[]> {
  const resolvedListKey = endpoint === '/v2/logs' ? 'logs' : listKey;
  const resolvedItemKey = endpoint === '/v2/logs' ? 'log' : itemKey;
  const maxPages = options.maxPages ?? config.maxPages;
  const perPage = Number(params.per_page || 100);

  const fetchPage = async (pageNo: number): Promise<AnyRecord> => {
    const { data, status } = await motiveRequest('GET', endpoint, {
      params: { ...params, per_page: perPage, page_no: pageNo },
      timeoutMs: options.timeoutMs ?? 25000,
      retries: options.retries ?? 2,
    });
    if (status !== 200) {
      throw new Error(String(data.error || `Motive API ${status} on ${endpoint}`));
    }
    if (!data || !Array.isArray(data[resolvedListKey])) {
      throw new Error(`Motive response for ${endpoint} page ${pageNo} did not contain a '${resolvedListKey}' list`);
    }
    return data;
  };

  const first = await fetchPage(1);
  const firstItems = first[resolvedListKey] as AnyRecord[];
  const pages: AnyRecord[] = [first];
  const pag = (first.pagination as AnyRecord) || first;
  const pageSize = Math.max(1, Number(pag.per_page || perPage || 100));
  const total = pag.total !== undefined && pag.total !== null ? Number(pag.total) : null;

  if (total !== null && Number.isFinite(total)) {
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const last = Math.min(totalPages, maxPages);
    if (last > 1) {
      const pageNums = Array.from({ length: last - 1 }, (_, i) => i + 2);
      // Fetch in batches of 4 to avoid rate-limit bursts
      for (let i = 0; i < pageNums.length; i += 4) {
        const chunk = pageNums.slice(i, i + 4);
        const batchResults = await Promise.all(chunk.map(fetchPage));
        pages.push(...batchResults);
      }
    }
    if (totalPages > maxPages && options.warnings) {
      options.warnings.push(`${endpoint}: results truncated at ${maxPages} pages (${maxPages * pageSize} of ${total} records)`);
    }
  } else {
    let batch = firstItems;
    let page = 1;
    while (batch.length >= pageSize && page < maxPages) {
      page += 1;
      const data = await fetchPage(page);
      batch = data[resolvedListKey] as AnyRecord[];
      pages.push(data);
    }
  }

  const results: AnyRecord[] = [];
  for (const p of pages) {
    for (const item of p[resolvedListKey] as AnyRecord[]) {
      results.push(unwrap(item, resolvedItemKey));
    }
  }
  return results;
}

export async function driverDirectory(): Promise<Record<string, AnyRecord>> {
  const cached = cacheGet<Record<string, AnyRecord>>('driver_directory', 600);
  if (cached && Object.keys(cached).length > 0) return cached;
  const mapping: Record<string, AnyRecord> = {};
  for (const st of ['active', 'deactivated']) {
    const { data, status } = await motiveList('/v1/users', 'users', { role: 'driver', status: st });
    if (status !== 200) break;
    for (const it of (data.users as AnyRecord[]) || []) {
      const u = unwrap(it, 'user');
      if (u && u.id !== undefined && u.id !== null) {
        mapping[String(u.id)] = {
          id: u.id,
          first_name: u.first_name,
          last_name: u.last_name,
          username: u.username,
        };
      }
    }
  }
  if (Object.keys(mapping).length > 0) {
    cacheSet('driver_directory', mapping);
  }
  return mapping;
}

export async function attachDriverNames(data: AnyRecord, listKey: string, itemKey: string): Promise<void> {
  const items = (data[listKey] as AnyRecord[]) || [];
  if (!items.length) return;
  const names = await driverDirectory();
  for (const it of items) {
    const rec = unwrap(it, itemKey);
    const drv = rec.driver && typeof rec.driver === 'object'
      ? rec.driver
      : rec.user && typeof rec.user === 'object'
        ? rec.user
        : {};
    const did = drv.id ?? rec.driver_id ?? rec.user_id;
    if (!(drv.first_name || drv.last_name) && did !== undefined && did !== null) {
      rec.driver = names[String(did)] || { id: did };
    } else if (drv && Object.keys(drv).length) {
      rec.driver = drv;
    } else if ('user' in rec && !('driver' in rec)) {
      rec.driver = rec.user;
    }
  }
}

export async function fetchVehicleGpsForDate(vehicleId: string, targetDate: string): Promise<AnyRecord[]> {
  const path = `/v3/vehicle_locations/${encodeURIComponent(vehicleId)}`;
  const { data, status } = await motiveRequest('GET', path, {
    params: { start_date: targetDate, end_date: targetDate },
    timeoutMs: config.gpsTimeoutMs,
    retries: 0,
  });
  if (status !== 200) {
    throw new Error(String(data.error || `Motive API ${status} on ${path}`));
  }
  if (data.vehicle_location && typeof data.vehicle_location === 'object' && !Array.isArray(data.vehicle_location)) {
    return [data.vehicle_location as AnyRecord];
  }
  if (!Array.isArray(data.vehicle_locations)) {
    throw new Error(`Motive response for ${path} did not contain 'vehicle_location'`);
  }
  return (data.vehicle_locations as AnyRecord[]).map((item) =>
    item && 'vehicle_location' in item ? (item.vehicle_location as AnyRecord) : item
  ).filter((loc) => loc && typeof loc === 'object');
}

export async function getLiveHosForDriver(driverId: number): Promise<AnyRecord | null> {
  const users = await motiveGetAll(
    '/v1/available_time',
    'users',
    'user',
    { 'driver_ids[]': driverId, per_page: 25 },
    { maxPages: 1 }
  );
  const user = users.find((item) => String(item.id) === String(driverId));
  if (!user) return null;
  const available = user.available_time;
  if (!available || typeof available !== 'object') {
    throw new Error('Motive returned a driver without live available_time data');
  }
  const secondsOrNone = (value: unknown): number | null => {
    if (typeof value === 'boolean' || value === null || value === undefined || value === '') return null;
    const n = Number(value);
    return Number.isFinite(n) && n >= 0 ? Math.trunc(n) : null;
  };
  const recap = user.recap && typeof user.recap === 'object' ? user.recap : {};
  const lastStatus = user.last_hos_status && typeof user.last_hos_status === 'object' ? user.last_hos_status : {};
  return {
    driver_id: driverId,
    duty_status: user.duty_status || lastStatus.status || null,
    available_time: {
      break: secondsOrNone(available.break),
      drive: secondsOrNone(available.drive),
      shift: secondsOrNone(available.shift),
      cycle: secondsOrNone(available.cycle),
    },
    seconds_available: secondsOrNone(recap.seconds_available),
    seconds_tomorrow: secondsOrNone(recap.seconds_tomorrow),
    fetched_at: new Date().toISOString(),
  };
}

export function isValidIsoDate(raw: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return false;
  const [y, m, d] = raw.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function addDaysIso(isoDate: string, delta: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return dt.toISOString().slice(0, 10);
}

export function todayInMotiveTz(): string {
  const tz = getMotiveIanaTimezone();
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

export function dateInMotiveTz(raw: unknown): string | null {
  if (!raw) return null;
  const text = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return null;
  const tz = getMotiveIanaTimezone();
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(parsed);
}

export function violationLocalDate(record: AnyRecord): string | null {
  if (!record || typeof record !== 'object') return null;
  for (const field of ['start_time', 'violation_time', 'timestamp', 'created_at', 'date']) {
    const d = dateInMotiveTz(record[field]);
    if (d) return d;
  }
  return null;
}

export function filterHosViolationsForDate(records: AnyRecord[], targetDate: string): AnyRecord[] {
  return records.filter((item) => {
    const rec = unwrap(item, 'hos_violation');
    const rd = violationLocalDate(rec);
    return rd === null || rd === targetDate;
  });
}

export function filterViolationsForRange(data: AnyRecord, start: string, end: string): AnyRecord {
  const records = (data.hos_violations as AnyRecord[]) || [];
  const kept: AnyRecord[] = [];
  let excluded = 0;
  for (const item of records) {
    const rec = unwrap(item, 'hos_violation');
    if (!rec || typeof rec !== 'object') {
      kept.push(item);
      continue;
    }
    const vStartDate = violationLocalDate(rec);
    const vEndDate = dateInMotiveTz(rec.end_time) || vStartDate;
    if (!vStartDate || !vEndDate) {
      kept.push(item);
      continue;
    }
    if (vStartDate <= end && vEndDate >= start) {
      kept.push(item);
    } else {
      excluded += 1;
    }
  }
  return {
    ...data,
    hos_violations: kept,
    selected_start: start,
    selected_end: end,
    filtered_out_count: excluded,
  };
}

export function filterDisconnectsForRange(data: AnyRecord, start: string, end: string): AnyRecord {
  const records = (data.eld_disconnects as AnyRecord[]) || [];
  const kept: AnyRecord[] = [];
  let excluded = 0;
  for (const item of records) {
    const rec = unwrap(item, 'eld_disconnect');
    const rd = violationLocalDate(rec);
    if (!rd || (rd >= start && rd <= end)) {
      kept.push(item);
    } else {
      excluded += 1;
    }
  }
  return {
    ...data,
    eld_disconnects: kept,
    selected_start: start,
    selected_end: end,
    filtered_out_count: excluded,
  };
}

export function formatTimeInMotiveTz(timestampSec: number | null): string {
  if (timestampSec === null || !Number.isFinite(timestampSec)) return 'Unknown';
  const tz = getMotiveIanaTimezone();
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
      timeZoneName: 'short',
    }).format(new Date(timestampSec * 1000));
  } catch {
    return new Date(timestampSec * 1000).toISOString();
  }
}

interface NormalizedVehicleLoc {
  ts: number;
  description: string;
  trueOdo: number | null;
  virtOdo: number | null;
  trueEng: number | null;
  virtEng: number | null;
  batteryVoltage: number | null;
}

function finiteNum(value: unknown): number | null {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
  const cleaned = typeof value === 'string' ? value.replace(/,/g, '').trim() : value;
  if (cleaned === '') return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function parseTimestampMs(raw: unknown): number | null {
  if (!raw) return null;
  const ms = Date.parse(String(raw));
  return Number.isFinite(ms) ? ms : null;
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function pickNearestSample(
  samples: NormalizedVehicleLoc[],
  targetMs: number,
  preferBefore: boolean,
  predicate: (s: NormalizedVehicleLoc) => boolean,
  fallbackWindowMs = 600_000
): NormalizedVehicleLoc | null {
  if (!samples.length) return null;
  const filtered = samples.filter(predicate);
  if (!filtered.length) return null;

  if (preferBefore) {
    let best: NormalizedVehicleLoc | null = null;
    for (const s of filtered) {
      if (s.ts <= targetMs && (!best || s.ts > best.ts)) best = s;
    }
    if (best) return best;
    let closestAfter: NormalizedVehicleLoc | null = null;
    for (const s of filtered) {
      if (s.ts > targetMs && s.ts - targetMs <= fallbackWindowMs && (!closestAfter || s.ts < closestAfter.ts)) {
        closestAfter = s;
      }
    }
    return closestAfter;
  }

  let best: NormalizedVehicleLoc | null = null;
  for (const s of filtered) {
    if (s.ts >= targetMs && (!best || s.ts < best.ts)) best = s;
  }
  if (best) return best;
  let closestBefore: NormalizedVehicleLoc | null = null;
  for (const s of filtered) {
    if (s.ts < targetMs && targetMs - s.ts <= fallbackWindowMs && (!closestBefore || s.ts > closestBefore.ts)) {
      closestBefore = s;
    }
  }
  return closestBefore;
}

function extractVehicleLocs(data: AnyRecord): AnyRecord[] {
  if (data.vehicle_location && typeof data.vehicle_location === 'object' && !Array.isArray(data.vehicle_location)) {
    return [data.vehicle_location as AnyRecord];
  }
  if (Array.isArray(data.vehicle_locations)) {
    return (data.vehicle_locations as AnyRecord[])
      .map((item) => (item && 'vehicle_location' in item ? (item.vehicle_location as AnyRecord) : item))
      .filter((loc) => loc && typeof loc === 'object');
  }
  return [];
}

async function fetchV3VehicleLocationsForDate(vehicleId: string, targetDate: string): Promise<NormalizedVehicleLoc[]> {
  const cacheKey = `v3_locs_v2:${vehicleId}:${targetDate}`;
  const cached = cacheGet<NormalizedVehicleLoc[]>(cacheKey, 300);
  if (cached) return cached;

  const ep = `/v3/vehicle_locations/${encodeURIComponent(vehicleId)}`;
  const rawItems: AnyRecord[] = [];
  const { data: first, status } = await motiveRequest('GET', ep, {
    params: { start_date: targetDate, end_date: targetDate },
    timeoutMs: config.gpsTimeoutMs,
    retries: 1,
  });
  if (status !== 200) {
    throw new Error(String(first.error || `Motive API ${status} on ${ep}`));
  }
  rawItems.push(...extractVehicleLocs(first));

  // Dynamically follow pagination only if Motive includes pagination metadata
  const pag = first.pagination && typeof first.pagination === 'object' ? (first.pagination as AnyRecord) : null;
  if (pag) {
    const perPage = Math.max(1, Number(pag.per_page || rawItems.length || 25));
    const total = finiteNum(pag.total);
    if (total !== null && total > rawItems.length) {
      const totalPages = Math.min(10, Math.ceil(total / perPage));
      for (let page = 2; page <= totalPages; page++) {
        const nextResp = await motiveRequest('GET', ep, {
          params: { start_date: targetDate, end_date: targetDate, page_no: page, per_page: perPage },
          timeoutMs: config.gpsTimeoutMs,
          retries: 1,
        });
        if (nextResp.status !== 200) break;
        const batch = extractVehicleLocs(nextResp.data);
        if (!batch.length) break;
        rawItems.push(...batch);
      }
    }
  }

  const normalized: NormalizedVehicleLoc[] = [];
  for (const loc of rawItems) {
    const ts = parseTimestampMs(loc.located_at || loc.timestamp || loc.created_at);
    if (ts === null) continue;
    normalized.push({
      ts,
      description: String(loc.description || loc.location || '').trim(),
      trueOdo: finiteNum(loc.true_odometer),
      virtOdo: finiteNum(loc.odometer ?? loc.odometer_reading ?? loc.odometer_value),
      trueEng: finiteNum(loc.true_engine_hours),
      virtEng: finiteNum(loc.engine_hours),
      batteryVoltage: finiteNum(loc.battery_voltage),
    });
  }
  normalized.sort((a, b) => a.ts - b.ts);
  cacheSet(cacheKey, normalized);
  return normalized;
}

function parseMotiveReportTimestampMs(raw: string): number | null {
  const s = String(raw || '').trim();
  if (!s) return null;
  const direct = Date.parse(s);
  // If string already includes explicit timezone (Z or +/-HH:MM), trust Date.parse directly
  if (Number.isFinite(direct) && /(?:Z|[+-]\d{2}:?\d{2})$/i.test(s)) return direct;

  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*([AP]M))?$/i.exec(s);
  if (!m) return Number.isFinite(direct) ? direct : null;

  let hh = Number(m[4]);
  const mm = Number(m[5]);
  const ss = Number(m[6] || 0);
  const ampm = (m[7] || '').toUpperCase();
  if (ampm === 'PM' && hh < 12) hh += 12;
  if (ampm === 'AM' && hh === 12) hh = 0;
  const mo = Number(m[1]);
  const dy = Number(m[2]);
  const yr = Number(m[3]);

  // Convert local wall time in Motive's configured timezone to UTC epoch ms
  const tz = getMotiveIanaTimezone();
  const utcGuess = Date.UTC(yr, mo - 1, dy, hh, mm, ss);
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).formatToParts(new Date(utcGuess));
    const map: Record<string, number> = {};
    for (const p of parts) {
      if (p.type !== 'literal') map[p.type] = Number(p.value);
    }
    const asUtc = Date.UTC(map.year, map.month - 1, map.day, map.hour === 24 ? 0 : map.hour, map.minute, map.second);
    const offset = asUtc - utcGuess;
    return utcGuess - offset;
  } catch {
    return utcGuess;
  }
}

export function importDisconnectDetailCsv(buffer: Buffer, filename: string): { imported: number } {
  const rows = parseCsv(buffer.toString('utf-8'));
  if (!rows.length) {
    throw new Error('CSV contains no disconnect rows.');
  }
  const db = getDb();
  if (!db.disconnectReportMetrics) db.disconnectReportMetrics = {};
  const nowIso = new Date().toISOString();
  let imported = 0;

  for (const r of rows) {
    const vehicleKey = String(r['Vehicle ID'] || r['Vehicle'] || r['vehicle_id'] || r['Unit'] || '').trim();
    const startRaw = String(r['Disconnect Time'] || r['disconnect_time'] || r['Start Time'] || '').trim();
    const startMs = parseMotiveReportTimestampMs(startRaw);
    if (!vehicleKey || startMs === null) continue;

    const odo = finiteNum(String(r['Disconnect Odometer'] || r['disconnect_odometer'] || '').replace(/mi|km/gi, ''));
    const dist = finiteNum(String(r['Total Disconnect Distance'] || r['total_disconnect_distance'] || r['Disconnect Distance'] || '').replace(/mi|km/gi, ''));
    if (odo === null && dist === null) continue;

    const sec = Math.round(startMs / 1000);
    db.disconnectReportMetrics[`${vehicleKey.toLowerCase()}|${sec}`] = {
      disconnect_odometer: odo !== null ? round1(odo) : null,
      total_disconnect_distance: dist !== null ? round1(dist) : null,
      source_file: filename.slice(0, 120),
      imported_at: nowIso,
    };
    imported += 1;
  }

  if (imported === 0) {
    throw new Error('No matching disconnect metrics found. Expected columns: Vehicle ID, Disconnect Time, Disconnect Odometer, Total Disconnect Distance.');
  }
  saveDb();
  return { imported };
}

function findImportedDisconnectMetric(
  rec: AnyRecord,
  vehicleId: string,
  startMs: number | null
): { disconnect_odometer: number | null; total_disconnect_distance: number | null; source_file: string } | null {
  if (startMs === null) return null;
  const map = getDb().disconnectReportMetrics;
  if (!map || Object.keys(map).length === 0) return null;
  const startSec = Math.round(startMs / 1000);
  const candidates = [
    String(rec.vehicle?.number || '').trim().toLowerCase(),
    String(rec.vehicle_number || '').trim().toLowerCase(),
    vehicleId.toLowerCase(),
  ].filter(Boolean);

  for (const key of candidates) {
    // Allow ±60s tolerance for seconds truncation in CSV exports
    for (let delta = 0; delta <= 60; delta++) {
      const hitPos = map[`${key}|${startSec + delta}`];
      if (hitPos) return hitPos;
      if (delta > 0) {
        const hitNeg = map[`${key}|${startSec - delta}`];
        if (hitNeg) return hitNeg;
      }
    }
  }
  return null;
}

const MAX_ODO_GAP_MS = 5 * 60_000; // Only estimate disconnect distance when BOTH readings are within 5 min

export async function attachDisconnectVehicleMetrics(data: AnyRecord): Promise<string | null> {
  const items = (data.eld_disconnects as AnyRecord[]) || [];
  if (!items.length) return null;

  interface EventCtx {
    rec: AnyRecord;
    vehicleId: string;
    startMs: number | null;
    endMs: number | null;
    dates: string[];
  }

  const events: EventCtx[] = [];
  const keyMap = new Map<string, [string, string]>();

  for (const item of items) {
    const rec = unwrap(item, 'eld_disconnect');
    const vehicleId = String(rec.vehicle?.id ?? rec.vehicle_id ?? '').trim();
    const startMs = parseTimestampMs(rec.start_time || rec.disconnected_at);
    const endMs = parseTimestampMs(rec.end_time || rec.reconnected_at);
    const dates = new Set<string>();
    if (startMs !== null) {
      const d = dateInMotiveTz(new Date(startMs).toISOString());
      if (d) dates.add(d);
    }
    if (endMs !== null) {
      const d = dateInMotiveTz(new Date(endMs).toISOString());
      if (d) dates.add(d);
    }
    const dateList = [...dates];
    if (vehicleId && startMs !== null) {
      for (const d of dateList) {
        keyMap.set(`${vehicleId}|${d}`, [vehicleId, d]);
      }
    }
    events.push({ rec, vehicleId, startMs, endMs, dates: dateList });
  }

  // Strictly respect Motive's 10 simultaneous request limit on /v3/vehicle_locations/{id}
  const locationsByKey = new Map<string, NormalizedVehicleLoc[]>();
  const allKeys = [...keyMap.entries()];
  const MAX_CONCURRENCY = 5;
  let failedKeys = 0;

  for (let i = 0; i < allKeys.length; i += MAX_CONCURRENCY) {
    const chunk = allKeys.slice(i, i + MAX_CONCURRENCY);
    await Promise.all(
      chunk.map(async ([k, [vid, dt]]) => {
        try {
          const locs = await fetchV3VehicleLocationsForDate(vid, dt);
          locationsByKey.set(k, locs);
        } catch {
          failedKeys += 1;
        }
      })
    );
  }

  let missingOdometer = 0;
  let missingDistance = 0;
  let csvMatched = 0;

  for (const ctx of events) {
    const { rec, vehicleId, startMs, endMs, dates } = ctx;
    const samples: NormalizedVehicleLoc[] = [];
    for (const d of dates) {
      const list = locationsByKey.get(`${vehicleId}|${d}`);
      if (list?.length) samples.push(...list);
    }
    samples.sort((a, b) => a.ts - b.ts);

    // Select location, odometer, and engine-hour snapshots independently
    const startLocSnap = startMs !== null ? pickNearestSample(samples, startMs, true, (s) => Boolean(s.description)) : null;
    const endLocSnap = endMs !== null ? pickNearestSample(samples, endMs, false, (s) => Boolean(s.description)) : null;

    const startTrueOdoSnap = startMs !== null ? pickNearestSample(samples, startMs, true, (s) => s.trueOdo !== null) : null;
    const endTrueOdoSnap = endMs !== null ? pickNearestSample(samples, endMs, false, (s) => s.trueOdo !== null) : null;
    const startVirtOdoSnap = startMs !== null ? pickNearestSample(samples, startMs, true, (s) => s.virtOdo !== null) : null;
    const endVirtOdoSnap = endMs !== null ? pickNearestSample(samples, endMs, false, (s) => s.virtOdo !== null) : null;

    const startEngSnap = startMs !== null ? pickNearestSample(samples, startMs, true, (s) => s.trueEng !== null || s.virtEng !== null) : null;
    const endEngSnap = endMs !== null ? pickNearestSample(samples, endMs, false, (s) => s.trueEng !== null || s.virtEng !== null) : null;

    const startOdoRaw =
      startTrueOdoSnap?.trueOdo ??
      startVirtOdoSnap?.virtOdo ??
      finiteNum(rec.disconnect_odometer ?? rec.start_odometer ?? rec.odometer);
    const endOdoRaw =
      endTrueOdoSnap?.trueOdo ??
      endVirtOdoSnap?.virtOdo ??
      finiteNum(rec.reconnect_odometer ?? rec.end_odometer);

    const startOdoSource = startTrueOdoSnap
      ? 'true_odometer'
      : startVirtOdoSnap
        ? 'odometer'
        : null;

    const disconnectLocation = String(
      rec.disconnect_location || rec.start_location || startLocSnap?.description || ''
    ).trim();
    const reconnectLocation = String(
      rec.reconnect_location || rec.end_location || endLocSnap?.description || ''
    ).trim();

    rec.disconnect_odometer = startOdoRaw !== null ? round1(startOdoRaw) : null;
    rec.reconnect_odometer = endOdoRaw !== null ? round1(endOdoRaw) : null;
    rec.odometer_source = startOdoSource;
    rec.disconnect_location = disconnectLocation || null;
    rec.reconnect_location = reconnectLocation || null;
    rec.disconnect_engine_hours = startEngSnap ? (startEngSnap.trueEng ?? startEngSnap.virtEng) : null;
    rec.reconnect_engine_hours = endEngSnap ? (endEngSnap.trueEng ?? endEngSnap.virtEng) : null;
    rec.distance_source = null;
    rec.distance_note = null;
    rec.start_odo_gap_sec = startMs !== null && (startTrueOdoSnap || startVirtOdoSnap)
      ? Math.round(Math.abs((startTrueOdoSnap || startVirtOdoSnap)!.ts - startMs) / 1000)
      : null;
    rec.end_odo_gap_sec = endMs !== null && (endTrueOdoSnap || endVirtOdoSnap)
      ? Math.round(Math.abs((endTrueOdoSnap || endVirtOdoSnap)!.ts - endMs) / 1000)
      : null;

    // 1) Authoritative Motive Disconnects Detail CSV override (exact Motive System values)
    const csvMetric = findImportedDisconnectMetric(rec, vehicleId, startMs);
    if (csvMetric) {
      csvMatched += 1;
      if (csvMetric.disconnect_odometer !== null) {
        rec.disconnect_odometer = csvMetric.disconnect_odometer;
        rec.odometer_source = 'motive_csv';
      }
      if (csvMetric.total_disconnect_distance !== null) {
        rec.total_disconnect_distance = csvMetric.total_disconnect_distance;
        rec.distance_source = 'motive_csv';
        rec.distance_note = `Exact value from Motive export (${csvMetric.source_file}).`;
        continue;
      }
    }

    if (rec.disconnect_odometer === null) missingOdometer += 1;

    // 2) Direct Motive API field if ever supplied
    const explicitDist = finiteNum(
      rec.total_disconnect_distance ?? rec.distance_traveled ?? rec.distance_travelled ?? rec.distance
    );
    if (explicitDist !== null && explicitDist >= 0) {
      rec.total_disconnect_distance = round1(explicitDist);
      rec.distance_source = 'motive_api';
      continue;
    }

    // 3) Breadcrumb fallback: ONLY if both readings are from the same odometer series
    //    AND within 5 minutes of the actual disconnect/reconnect timestamps.
    if (endMs !== null && startMs !== null) {
      const startSnap = startTrueOdoSnap && endTrueOdoSnap ? startTrueOdoSnap : startVirtOdoSnap && endVirtOdoSnap ? startVirtOdoSnap : null;
      const endSnap = startTrueOdoSnap && endTrueOdoSnap ? endTrueOdoSnap : startVirtOdoSnap && endVirtOdoSnap ? endVirtOdoSnap : null;
      const startVal = startTrueOdoSnap && endTrueOdoSnap ? startTrueOdoSnap.trueOdo : startVirtOdoSnap && endVirtOdoSnap ? startVirtOdoSnap.virtOdo : null;
      const endVal = startTrueOdoSnap && endTrueOdoSnap ? endTrueOdoSnap.trueOdo : startVirtOdoSnap && endVirtOdoSnap ? endVirtOdoSnap.virtOdo : null;

      if (startSnap && endSnap && startVal !== null && endVal !== null) {
        const startGapMs = Math.abs(startSnap.ts - startMs);
        const endGapMs = Math.abs(endSnap.ts - endMs);
        const dist = endVal - startVal;

        if (startGapMs > MAX_ODO_GAP_MS || endGapMs > MAX_ODO_GAP_MS) {
          rec.total_disconnect_distance = null;
          missingDistance += 1;
          rec.distance_note = `Nearest Motive /v3/vehicle_locations odometer reading is ${Math.round(Math.max(startGapMs, endGapMs) / 60_000)} min away from disconnect/reconnect (too far to match Motive System accurately). Import Motive's Disconnects Detail CSV for the exact value.`;
        } else if (dist >= -0.2 && dist < 10_000) {
          rec.total_disconnect_distance = round1(Math.max(0, dist));
          rec.distance_source = 'v3_estimated';
          rec.distance_note = `Estimated from /v3/vehicle_locations (${Math.round(startGapMs / 1000)}s / ${Math.round(endGapMs / 1000)}s from event). Motive's /v1/eld_disconnects API omits exact distance — import Motive's Disconnects Detail CSV for 100% match.`;
        } else {
          rec.total_disconnect_distance = null;
          missingDistance += 1;
          rec.distance_note = `Reconnect odometer (${round1(endVal)}) was lower than disconnect odometer (${round1(startVal)}).`;
        }
      } else {
        rec.total_disconnect_distance = null;
        missingDistance += 1;
        rec.distance_note = startOdoRaw === null
          ? 'No odometer reading found at or before disconnect time.'
          : 'Motive /v3/vehicle_locations has no matching-source odometer reading at reconnect time. Import Motive’s Disconnects Detail CSV for the exact value.';
      }
    } else {
      rec.total_disconnect_distance = null;
    }
  }

  const parts: string[] = [];
  if (failedKeys > 0) parts.push(`vehicle location lookup failed for ${failedKeys} vehicle-day request(s)`);
  if (missingOdometer > 0) parts.push(`odometer unavailable for ${missingOdometer} event(s)`);
  if (missingDistance > 0) {
    parts.push(`${missingDistance} resolved event(s) lack exact Motive distance (import Motive's Disconnects Detail CSV to match Motive System exactly)`);
  }
  if (csvMatched > 0 && parts.length === 0) return null;
  return parts.length ? parts.join(' • ') : null;
}
