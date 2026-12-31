import { config } from './config.ts';
import {
  addDaysIso,
  fetchVehicleGpsForDate,
  filterHosViolationsForDate,
  formatTimeInMotiveTz,
  motiveGetAll,
  todayInMotiveTz,
  unwrap,
  vidKey,
  type AnyRecord,
} from './motiveClient.ts';
import { cacheGet, cacheSet, getDb, saveDb } from './store.ts';

const HOUR = 3600;
const KNOWN_STATUSES = new Set([
  'off_duty',
  'sleeper',
  'driving',
  'on_duty',
  'personal_conveyance',
  'yard_move',
]);
const LEVEL_RANK: Record<string, number> = { pass: 0, review: 1, fail: 2 };
const NON_TEXT_TOKENS = new Set([
  'timezone', 'tz', 'zone', 'date', 'time', 'at', 'id', 'ids', 'odometer', 'hour', 'hours', 'miles', 'mileage', 'duration', 'lat', 'lon',
]);
const FORM_EXCLUDE_TOP = new Set(['driver', 'co_drivers', 'co_driver', 'vehicles', 'vehicle', 'trailers', 'assets', 'carrier']);

export function numericValue(v: unknown): number | null {
  if (v === null || v === undefined || v === '' || typeof v === 'boolean') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export function havRaw(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const r = 3958.8;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const p1 = toRad(lat1);
  const p2 = toRad(lat2);
  const dp = toRad(lat2 - lat1);
  const dl = toRad(lon2 - lon1);
  const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * r * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function parseIsoTs(tsStr: unknown): number | null {
  if (!tsStr) return null;
  const parsed = Date.parse(String(tsStr).replace('Z', '+00:00'));
  return Number.isNaN(parsed) ? null : parsed / 1000;
}

export function normName(value: unknown): string {
  return String(value || '')
    .toLowerCase()
    .replace(/[^\w\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .sort()
    .join(' ');
}

export function hasAssignment(value: unknown): boolean {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const obj = value as AnyRecord;
    return ['id', 'number', 'name', 'first_name', 'last_name'].some((k) => hasAssignment(obj[k]));
  }
  if (Array.isArray(value)) {
    return value.some(hasAssignment);
  }
  if (value === null || value === undefined) return false;
  const s = String(value).trim().toLowerCase();
  return !['', '-', '\u2014', 'none', 'null', 'unassigned', 'n/a'].includes(s);
}

export function isExcludedDriver(drv: AnyRecord): boolean {
  const first = String(drv.first_name || '').trim().toLowerCase();
  const last = String(drv.last_name || '').trim().toLowerCase();
  const user = String(drv.username || '').trim().toLowerCase();
  const candidates = [first, last, `${first} ${last}`.trim(), user].filter(Boolean);
  return candidates.some((c) => config.excludePrefixes.some((p) => c.startsWith(p)));
}

export function normalizeStatus(value: unknown): string {
  const t = String(value || '').trim().toLowerCase().replace(/[-\s]+/g, '_');
  const aliases: Record<string, string> = {
    off_duty: 'off_duty', off: 'off_duty', offduty: 'off_duty',
    sleeper: 'sleeper', sleeper_berth: 'sleeper', sb: 'sleeper',
    driving: 'driving', drive: 'driving', d: 'driving',
    on_duty: 'on_duty', on: 'on_duty', onduty: 'on_duty', on_duty_not_driving: 'on_duty',
    personal_conveyance: 'personal_conveyance', pc: 'personal_conveyance',
    yard_move: 'yard_move', ym: 'yard_move',
  };
  return aliases[t] || t;
}

export function fmtDuration(secs: number): string {
  const abs = Math.floor(Math.abs(secs));
  const h = Math.floor(abs / 3600);
  const m = Math.floor((abs % 3600) / 60);
  const s = abs % 60;
  if (h) return `${h}h ${String(m).padStart(2, '0')}m`;
  if (m) return `${m}m`;
  return `${s}s`;
}

export function fmtHm(secs: number): string {
  const abs = Math.floor(Math.max(0, secs));
  return `${Math.floor(abs / 3600)}h ${String(Math.floor((abs % 3600) / 60)).padStart(2, '0')}m`;
}

function eventEndTs(ev: AnyRecord, start: number | null): number | null {
  const end = parseIsoTs(ev.end_time);
  if (end !== null) return end;
  const dur = numericValue(ev.duration);
  if (start !== null && dur !== null) return start + dur;
  return null;
}

type GpsPoint = [number, number, number, string];

function buildGpsIndex(locs: AnyRecord[]): { pts: GpsPoint[]; tss: number[] } {
  const pts: GpsPoint[] = [];
  for (const g of locs || []) {
    const ts = parseIsoTs(g.located_at || g.time || g.recorded_at);
    const lat = numericValue(g.lat ?? g.latitude);
    const lon = numericValue(g.lon ?? g.lng ?? g.longitude);
    if (ts === null || lat === null || lon === null) continue;
    pts.push([ts, lat, lon, String(g.description || g.location || '')]);
  }
  pts.sort((a, b) => a[0] - b[0]);
  return { pts, tss: pts.map((p) => p[0]) };
}

function bisectLeft(arr: number[], target: number): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function bisectRight(arr: number[], target: number): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] <= target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function nearestPoint(pts: GpsPoint[], tss: number[], ts: number): GpsPoint | null {
  if (!pts.length) return null;
  const i = bisectLeft(tss, ts);
  const cands = [pts[i - 1], pts[i]].filter(Boolean) as GpsPoint[];
  if (!cands.length) return null;
  return cands.reduce((best, cur) => (Math.abs(cur[0] - ts) < Math.abs(best[0] - ts) ? cur : best));
}

function pathMiles(pts: GpsPoint[], tss: number[], start: number, end: number): number | null {
  const l = bisectLeft(tss, start);
  const r = bisectRight(tss, end);
  const seg = pts.slice(l, r);
  if (seg.length < 2) return null;
  let total = 0;
  for (let i = 1; i < seg.length; i++) {
    total += havRaw(seg[i - 1][1], seg[i - 1][2], seg[i][1], seg[i][2]);
  }
  return total;
}

const LOC_RE = /^\s*([\d.]+)\s*mi\s+([NSEW]{1,3})\s+of\s+(.+?)\s*$/i;
function parsePlace(text: string): [number, string] {
  const m = LOC_RE.exec(text || '');
  if (m) return [parseFloat(m[1]), m[3].trim().toLowerCase()];
  return [0, String(text || '').trim().toLowerCase()];
}

function samePlace(a: string, b: string): boolean {
  const [da, pa] = parsePlace(a);
  const [db, pb] = parsePlace(b);
  return pa === pb && Math.abs(da - db) <= 3.0;
}

function keyParts(k: string): Set<string> {
  const snake = String(k).replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
  return new Set(snake.split(/[^a-z0-9]+/).filter(Boolean));
}

function fieldText(v: unknown): string {
  if (v === null || v === undefined || v === '') return '';
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return String(v).trim();
  if (Array.isArray(v)) return v.map(fieldText).filter(Boolean).join(', ');
  if (typeof v === 'object') {
    const obj = v as AnyRecord;
    for (const k of ['name', 'number', 'address', 'location', 'description', 'label']) {
      if (obj[k]) return fieldText(obj[k]);
    }
    const parts = ['street', 'city', 'state', 'zip'].map((k) => (obj[k] ? String(obj[k]) : '')).filter(Boolean);
    if (parts.length) return parts.join(', ');
    for (const val of Object.values(obj)) {
      if (val && typeof val === 'object') {
        const t = fieldText(val);
        if (t) return t;
      }
    }
  }
  return '';
}

function fieldList(v: unknown): string[] {
  if (Array.isArray(v)) return v.map(fieldText).filter(Boolean);
  const t = fieldText(v);
  return t ? t.split(',').map((p) => p.trim()).filter(Boolean) : [];
}

function flattenLog(obj: unknown, skipTop: Set<string> = new Set(['events']), maxDepth = 5): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  const walk = (v: unknown, p: string, depth: number) => {
    if (depth > maxDepth) return;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      for (const [k, x] of Object.entries(v as AnyRecord)) {
        if (depth === 0 && skipTop.has(k)) continue;
        walk(x, p ? `${p}.${k}` : k, depth + 1);
      }
    } else if (Array.isArray(v)) {
      if (v.every((x) => !x || typeof x !== 'object')) {
        const text = v.filter((x) => x !== null && x !== undefined && x !== '').map(String).join(', ');
        if (text) out.push([p, text]);
      } else {
        v.slice(0, 25).forEach((x, i) => walk(x, `${p}[${i}]`, depth + 1));
      }
    } else if (v !== null && v !== undefined && v !== '') {
      const s = String(v).trim();
      if (s) out.push([p, s]);
    }
  };
  walk(obj, '', 0);
  return out;
}

function scanForm(flat: Array<[string, string]>, names: string[], tokens: string[]): [string, string[]] {
  for (const n of names) {
    for (const [p, t] of flat) {
      if (p.toLowerCase() === n) return [t, [p]];
    }
  }
  const tokenSet = new Set(tokens);
  const texts: string[] = [];
  const paths: string[] = [];
  for (const [p, t] of flat) {
    const top = p.split(/[.\[]/)[0].toLowerCase();
    if (FORM_EXCLUDE_TOP.has(top)) continue;
    const parts = keyParts(p);
    const hasTok = [...parts].some((x) => tokenSet.has(x));
    const hasNonText = [...parts].some((x) => NON_TEXT_TOKENS.has(x));
    if (hasTok && !hasNonText && !texts.includes(t)) {
      texts.push(t);
      paths.push(p);
    }
  }
  return [texts.join(', '), paths];
}

function findHomeTerminal(lg: AnyRecord): string {
  const termParts = [lg.terminal_street, lg.terminal_city, lg.terminal_state, lg.terminal_zip].filter(Boolean).map(String);
  if (termParts.length) return termParts.join(', ');
  const texts: string[] = [];
  for (const [k, v] of Object.entries(lg)) {
    const parts = keyParts(k);
    if (parts.has('home') && parts.has('terminal') && ![...parts].some((x) => NON_TEXT_TOKENS.has(x))) {
      let t = '';
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        const obj = v as AnyRecord;
        const bits: string[] = [];
        if (obj.name) bits.push(String(obj.name));
        if (obj.address) bits.push(String(obj.address));
        else {
          for (const f of ['street', 'city', 'state', 'zip']) {
            if (obj[f]) bits.push(String(obj[f]));
          }
        }
        t = bits.join(', ') || fieldText(v);
      } else {
        t = fieldText(v);
      }
      if (t && !texts.includes(t)) texts.push(t);
    }
  }
  return texts.join(', ');
}

export function pcSetting(drv: AnyRecord): { setting: string; field: string | null } {
  const cands: Array<[string, string]> = [];
  for (const [p, t] of flattenLog(drv, new Set())) {
    const parts = keyParts(p);
    if (parts.has('conveyance') || parts.has('pc')) {
      cands.push([p, t.trim()]);
    }
  }
  for (const [p, t] of cands) {
    const low = t.toLowerCase();
    if (['true', '1', 'yes', 'enabled', 'on', 'allowed'].includes(low)) return { setting: 'Enabled', field: p };
    if (['false', '0', 'no', 'disabled', 'off', 'not allowed'].includes(low)) return { setting: 'Disabled', field: p };
  }
  if (cands.length) return { setting: cands[0][1], field: cands[0][0] };
  for (const k of ['driving_state', 'special_driving_mode', 'special_driving_status', 'state', 'status', 'category']) {
    if (normalizeStatus(drv[k]) === 'personal_conveyance') return { setting: 'Enabled', field: k };
  }
  return { setting: 'Unknown', field: null };
}

export function recordPcStatusObservations(profiles: AnyRecord[]): Array<{
  driver_id: string;
  driver_company_id: string | null;
  driver_name: string;
  profile_status: string;
  enabled_since: number | null;
}> {
  const db = getDb();
  const observedAt = Date.now() / 1000;
  const seenIds = new Set<string>();

  for (const profile of profiles) {
    const rawId = profile.id;
    if (rawId === null || rawId === undefined || rawId === '') continue;
    const driverId = String(rawId);
    seenIds.add(driverId);
    const { setting } = pcSetting(profile);
    const enabled: 0 | 1 | null = setting === 'Enabled' ? 1 : setting === 'Disabled' ? 0 : null;
    const prev = db.pcStatusObservations[driverId];
    const enabledSince = enabled === 1
      ? (prev && prev.pc_enabled === 1 && prev.enabled_since !== null ? prev.enabled_since : observedAt)
      : null;
    const name = `${profile.first_name || ''} ${profile.last_name || ''}`.trim() || String(profile.username || `Driver ${driverId}`);
    db.pcStatusObservations[driverId] = {
      driver_id: driverId,
      driver_company_id: profile.driver_company_id ? String(profile.driver_company_id) : null,
      driver_name: name,
      profile_status: String(profile.status || 'unknown'),
      pc_enabled: enabled,
      enabled_since: enabledSince,
      last_observed_at: observedAt,
    };
  }

  for (const [id, obs] of Object.entries(db.pcStatusObservations)) {
    if (obs.profile_status.toLowerCase() === 'active' && !seenIds.has(id)) {
      obs.profile_status = 'deactivated';
      obs.pc_enabled = 0;
      obs.enabled_since = null;
      obs.last_observed_at = observedAt;
    }
  }
  saveDb();

  return Object.values(db.pcStatusObservations)
    .filter(
      (obs) =>
        obs.pc_enabled === 1 &&
        obs.profile_status.toLowerCase() === 'active' &&
        !obs.driver_name.toLowerCase().startsWith('local') &&
        !config.pcStatusExcludedDriverIds.has(obs.driver_id)
    )
    .sort((a, b) => a.driver_name.toLowerCase().localeCompare(b.driver_name.toLowerCase()))
    .map(({ driver_id, driver_company_id, driver_name, profile_status, enabled_since }) => ({
      driver_id,
      driver_company_id,
      driver_name,
      profile_status,
      enabled_since,
    }));
}

function isPcEvent(ev: AnyRecord): boolean {
  if (!ev || typeof ev !== 'object') return false;
  for (const k of ['type', 'driving_state', 'special_driving_mode', 'special_driving_status', 'state', 'status', 'category', 'sds_type']) {
    if (normalizeStatus(ev[k]) === 'personal_conveyance') return true;
  }
  for (const [p, t] of flattenLog(ev, new Set())) {
    const low = t.toLowerCase();
    const parts = keyParts(p);
    if ((parts.has('conveyance') || parts.has('pc')) && !['false', '0', 'no', 'none', ''].includes(low)) return true;
    if (low === 'pc' || low.includes('personal conveyance') || low.includes('personal_conveyance')) return true;
  }
  return false;
}

export function classifyViolation(vType: unknown): string {
  const values: unknown[] = [];
  if (vType && typeof vType === 'object') {
    const obj = vType as AnyRecord;
    for (const f of ['rule_code', 'violation_code', 'code', 'key', 'violation_type', 'type', 'name']) {
      values.push(obj[f]);
    }
  } else {
    values.push(vType);
  }
  const codeMap: Record<string, string> = {
    '8': '30-minute break', '395 3 a 3 ii': '30-minute break',
    '11': '11-hour driving', '395 3 a 3 i': '11-hour driving',
    '14': '14-hour window', '395 3 a 2': '14-hour window',
    cycle: 'cycle limit', '395 3 b 2': 'cycle limit',
  };
  for (const v of values) {
    if (v === null || v === undefined) continue;
    const norm = String(v).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (norm in codeMap) return codeMap[norm];
  }
  const breakLabels = new Set(['break 30', '30 minute break', '30 minute break required', '30 minute break violation']);
  for (const v of values) {
    if (v === null || v === undefined) continue;
    const norm = String(v).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (breakLabels.has(norm)) return '30-minute break';
    if (/^(?:adverse driving )?(?:11|13) hour driving (?:limit|violation)$/.test(norm) || norm === '11 hour driving' || norm === 'short haul driving 11') return '11-hour driving';
    if (/^(?:adverse driving )?(?:14|16) hour (?:window|shift)(?: limit| violation)?$/.test(norm)) return '14-hour window';
    if (/^(?:60|70) hour (?:7|8) day cycle(?: limit| violation)?$/.test(norm) || ['cycle limit', '60 7 cycle', '70 8 cycle'].includes(norm)) return 'cycle limit';
  }
  return 'other';
}

export function addViolationCategories(data: AnyRecord): AnyRecord {
  for (const item of (data.hos_violations as AnyRecord[]) || []) {
    const rec = unwrap(item, 'hos_violation');
    if (rec && typeof rec === 'object') {
      rec.category = classifyViolation(rec);
    }
  }
  return data;
}

function motiveViolKey(vtype: unknown): string | undefined {
  return {
    '30-minute break': '8',
    '11-hour driving': '11',
    '14-hour window': '14',
    'cycle limit': 'cycle',
  }[classifyViolation(vtype)];
}

function extractVehicle(rec: AnyRecord, vehicleById: Map<string, AnyRecord>): [string | null, string | null] {
  if (!rec || typeof rec !== 'object') return [null, null];
  const v = rec.vehicle;
  let vid: unknown = null;
  let num: string | null = null;
  if (v && typeof v === 'object') {
    vid = (v as AnyRecord).id;
    num = (v as AnyRecord).number ? String((v as AnyRecord).number) : null;
  } else if (v !== null && v !== undefined && v !== '') {
    num = String(v);
  }
  vid = vid ?? rec.vehicle_id;
  num = num || (rec.vehicle_number ? String(rec.vehicle_number) : rec.vehicle_unit ? String(rec.vehicle_unit) : null);
  const key = vidKey(vid);
  if (!num && key) {
    const vObj = vehicleById.get(key);
    num = vObj?.number ? String(vObj.number) : null;
  }
  return [key, num];
}

function drivingPeriodsHaveLocationDiscrepancy(periods: AnyRecord[]): boolean {
  const chron = periods
    .map((p) => ({ ts: parseIsoTs(p.start_time || p.started_at || p.start), p }))
    .filter((item): item is { ts: number; p: AnyRecord } => item.ts !== null)
    .sort((a, b) => a.ts - b.ts);
  for (let i = 1; i < chron.length; i++) {
    const dest = String(chron[i - 1].p.destination || '').trim();
    const orig = String(chron[i].p.origin || '').trim();
    if (dest && orig && dest.toLowerCase() !== orig.toLowerCase()) return true;
  }
  return false;
}

type Segment = [string, number, number];
interface RestBlock {
  indexes: number[];
  start: number;
  end: number;
  duration: number;
  sleeperDuration: number;
}

function buildSegments(events: AnyRecord[], endCap: number): Segment[] {
  const timed: Array<[number, string, AnyRecord]> = [];
  for (const ev of events) {
    const s = parseIsoTs(ev.start_time);
    const st = normalizeStatus(ev.type);
    if (s === null || !KNOWN_STATUSES.has(st)) continue;
    timed.push([s, st, ev]);
  }
  timed.sort((a, b) => a[0] - b[0]);
  const segs: Segment[] = [];
  for (let i = 0; i < timed.length; i++) {
    const [s, st, ev] = timed[i];
    const nxt = i + 1 < timed.length ? timed[i + 1][0] : null;
    let e = nxt !== null ? nxt : eventEndTs(ev, s) ?? endCap;
    e = Math.min(e, endCap);
    if (e <= s) continue;
    segs.push([st, s, e]);
  }
  return segs;
}

function splitSleeperRestPairs(segs: Segment[]): Array<[RestBlock, RestBlock]> {
  const blocks: RestBlock[] = [];
  let i = 0;
  while (i < segs.length) {
    if (!['off_duty', 'sleeper'].includes(segs[i][0])) {
      i += 1;
      continue;
    }
    const start = segs[i][1];
    let end = segs[i][2];
    const indexes: number[] = [i];
    let sleeperRun = 0;
    let longestSleeper = 0;
    let prevStatus: string | null = null;
    let prevEnd: number | null = null;
    let j = i;
    while (j < segs.length && ['off_duty', 'sleeper'].includes(segs[j][0])) {
      const [status, sStart, sEnd] = segs[j];
      if (j > i && sStart !== end) break;
      if (j > i) indexes.push(j);
      end = sEnd;
      if (status === 'sleeper') {
        sleeperRun = prevStatus === 'sleeper' && sStart === prevEnd ? sleeperRun + (sEnd - sStart) : sEnd - sStart;
        longestSleeper = Math.max(longestSleeper, sleeperRun);
      } else {
        sleeperRun = 0;
      }
      prevStatus = status;
      prevEnd = sEnd;
      j += 1;
    }
    blocks.push({ indexes, start, end, duration: end - start, sleeperDuration: longestSleeper });
    i = j;
  }

  const possible: Array<[number, number, number]> = [];
  for (let a = 0; a < blocks.length; a++) {
    const first = blocks[a];
    for (let b = a + 1; b < blocks.length; b++) {
      const second = blocks[b];
      if (blocks.slice(a + 1, b).some((blk) => blk.duration >= 10 * HOUR)) break;
      if (first.duration >= 10 * HOUR || second.duration >= 10 * HOUR) continue;
      let longB: RestBlock | null = null;
      let shortB: RestBlock | null = null;
      if (first.sleeperDuration >= 7 * HOUR && second.duration >= 2 * HOUR) {
        longB = first;
        shortB = second;
      } else if (second.sleeperDuration >= 7 * HOUR && first.duration >= 2 * HOUR) {
        longB = second;
        shortB = first;
      } else continue;
      if (longB.duration + shortB.duration >= 10 * HOUR) possible.push([b - a, a, b]);
    }
  }
  possible.sort((x, y) => x[0] - y[0]);
  const used = new Set<number>();
  const pairs: Array<[RestBlock, RestBlock]> = [];
  for (const [, a, b] of possible) {
    const allIdx = [...blocks[a].indexes, ...blocks[b].indexes];
    if (!allIdx.some((idx) => used.has(idx))) {
      pairs.push([blocks[a], blocks[b]]);
      allIdx.forEach((idx) => used.add(idx));
    }
  }
  return pairs;
}

function hosAudit(segs: Segment[], dayStart: number, dayEnd: number, cycleEnabled: boolean, adverseException = false) {
  const iso = (t: number) => new Date(t * 1000).toISOString().replace('.000Z', 'Z');
  const viols: AnyRecord[] = [];
  let windowStart: number | null = null;
  let driveRest = 0;
  let driveBreak = 0;
  let offRun = 0;
  let nondriveRun = 0;
  let flags = { '11': false, '14': false, '8': false };
  const totals = { driving: 0, on: 0, off: 0 };
  let longest = 0;
  let restartTs: number | null = null;
  const splitPairs = splitSleeperRestPairs(segs);
  const splitIdx = new Set<number>();
  const splitRestartAfter = new Map<number, number>();
  for (const [first, second] of splitPairs) {
    first.indexes.forEach((idx) => splitIdx.add(idx));
    second.indexes.forEach((idx) => splitIdx.add(idx));
    splitRestartAfter.set(first.indexes[first.indexes.length - 1], first.end);
  }
  let windowPause = 0;
  const drivingLimit = adverseException ? 13 * HOUR : 11 * HOUR;
  const windowLimit = adverseException ? 16 * HOUR : 14 * HOUR;

  for (let idx = 0; idx < segs.length; idx++) {
    const [st, s, e] = segs[idx];
    const dur = e - s;
    const restartAt = splitRestartAfter.get(idx - 1);
    if (restartAt !== undefined) {
      windowStart = restartAt;
      windowPause = 0;
      driveRest = 0;
      driveBreak = 0;
      flags = { '11': false, '14': false, '8': false };
    }
    const inDay = Math.max(0, Math.min(e, dayEnd) - Math.max(s, dayStart));
    if (['off_duty', 'sleeper', 'personal_conveyance'].includes(st)) totals.off += inDay;
    else if (['on_duty', 'yard_move'].includes(st)) totals.on += inDay;
    else if (st === 'driving') totals.driving += inDay;

    if (['off_duty', 'sleeper', 'personal_conveyance'].includes(st)) {
      offRun += dur;
      nondriveRun += dur;
      if (nondriveRun >= 1800) { driveBreak = 0; flags['8'] = false; }
      if (offRun >= 10 * HOUR) {
        windowStart = null; windowPause = 0; driveRest = 0; driveBreak = 0;
        flags = { '11': false, '14': false, '8': false };
      }
      if (offRun >= 34 * HOUR) restartTs = e;
      if (splitIdx.has(idx) && windowStart !== null) windowPause += dur;
      continue;
    }

    offRun = 0;
    if (windowStart === null) { windowStart = s; windowPause = 0; }
    if (st === 'on_duty' || st === 'yard_move') {
      nondriveRun += dur;
      if (nondriveRun >= 1800) { driveBreak = 0; flags['8'] = false; }
      continue;
    }

    nondriveRun = 0;
    const rules: Array<['11' | '14' | '8', string, number, string]> = [
      ['11', '11-Hour Driving Limit', s + (drivingLimit - driveRest), `Driving time passed ${Math.floor(drivingLimit / HOUR)} hours since the last 10-hour off-duty period`],
      ['14', '14-Hour Window', windowStart + windowLimit + windowPause, `Driving after the ${Math.floor(windowLimit / HOUR)}-hour window closed`],
      ['8', '30-Minute Break', s + (8 * HOUR - driveBreak), 'More than 8 hours of driving without a 30-minute break'],
    ];
    for (const [key, name, limitT, desc] of rules) {
      if (e > limitT && !flags[key]) {
        flags[key] = true;
        const vt = Math.max(limitT, s);
        if (vt >= dayStart && vt < dayEnd) {
          viols.push({
            key,
            type: name,
            timestamp: iso(vt),
            details: `${desc}; kept driving ${fmtDuration(e - vt)} past the limit in this driving period.`,
            source: 'Calculated from log',
          });
        }
      }
    }
    driveRest += dur;
    driveBreak += dur;
    if (inDay > 0) longest = Math.max(longest, driveBreak);
  }

  let cycleUsed: number | null = null;
  if (cycleEnabled) {
    const lo = Math.max(dayEnd - config.hosCycleDays * 24 * HOUR, restartTs || 0);
    cycleUsed = segs
      .filter(([g]) => !['off_duty', 'sleeper', 'personal_conveyance'].includes(g))
      .reduce((acc, [, s, e]) => acc + Math.max(0, Math.min(e, dayEnd) - Math.max(s, lo)), 0);
    if (cycleUsed > config.hosCycleHours * HOUR) {
      viols.push({
        key: 'cycle',
        type: `${Math.floor(config.hosCycleHours)}-Hour / ${config.hosCycleDays}-Day Cycle`,
        timestamp: iso(dayEnd - 1),
        details: `${fmtHm(cycleUsed)} on duty in the last ${config.hosCycleDays} days (limit ${Math.floor(config.hosCycleHours)}h) with no 34-hour restart.`,
        source: 'Calculated from log',
      });
    }
  }

  return {
    viols,
    summary: {
      driving: fmtHm(totals.driving),
      on_duty: fmtHm(totals.on),
      off_duty: fmtHm(totals.off),
      longest_drive_without_break: fmtHm(longest),
      cycle: cycleUsed !== null ? `${fmtHm(cycleUsed)} of ${Math.floor(config.hosCycleHours)}h` : 'Not evaluated',
      adverse_driving_applied: adverseException,
      split_sleeper_applied: splitIdx.size > 0,
    },
  };
}

function pcEventMiles(ev: AnyRecord, nxtEv: AnyRecord | null, pts: GpsPoint[], tss: number[], s: number, e: number): [number | null, string] {
  for (const key of ['distance', 'miles', 'distance_miles']) {
    const m = numericValue(ev[key]);
    if (m !== null && m >= 0) return [m, 'event distance'];
  }
  const o1 = numericValue(ev.odometer ?? ev.start_odometer);
  let o2 = numericValue(ev.end_odometer);
  if (o2 === null && nxtEv) o2 = numericValue(nxtEv.odometer);
  if (o1 !== null && o2 !== null && o2 - o1 >= 0 && o2 - o1 < 1000) return [o2 - o1, 'odometer'];
  if (pts.length) {
    const m = pathMiles(pts, tss, s, e);
    if (m !== null) return [m, 'GPS'];
  }
  const la = numericValue(ev.lat);
  const lo = numericValue(ev.lon);
  const lb = nxtEv ? numericValue(nxtEv.lat) : null;
  const lc = nxtEv ? numericValue(nxtEv.lon) : null;
  if (la !== null && lo !== null && lb !== null && lc !== null) {
    return [havRaw(la, lo, lb, lc), 'straight-line (coordinates)'];
  }
  return [null, ''];
}

function pcUsage(events: AnyRecord[], endCap: number, gpsIdx: { pts: GpsPoint[]; tss: number[] } | null) {
  const pts = gpsIdx?.pts || [];
  const tss = gpsIdx?.tss || [];
  const items: AnyRecord[] = [];
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (!isPcEvent(ev)) continue;
    const s = parseIsoTs(ev.start_time);
    if (s === null) continue;
    const nxtEv = i + 1 < events.length ? events[i + 1] : null;
    const nxt = nxtEv ? parseIsoTs(nxtEv.start_time) : null;
    const e = Math.min(nxt !== null ? nxt : eventEndTs(ev, s) ?? endCap, endCap);
    if (e <= s) continue;
    const [miles, method] = pcEventMiles(ev, nxtEv, pts, tss, s, e);
    const fromLoc = String(ev.location || '').trim();
    const toLoc = nxtEv ? String(nxtEv.location || '').trim() : '';
    const moved = (miles !== null && miles >= 0.1) || Boolean(fromLoc && toLoc && !samePlace(fromLoc, toLoc));
    items.push({
      start_time: ev.start_time || '',
      end_time: new Date(e * 1000).toISOString().replace('.000Z', 'Z'),
      duration: fmtHm(e - s),
      secs: e - s,
      from: fromLoc || '—',
      to: toLoc || '—',
      miles_val: miles,
      miles: miles !== null ? `${miles.toFixed(1)} mi` : '—',
      method,
      moved,
    });
  }
  if (!items.length) {
    return { used: false, events: 0, moves: 0, duration: '—', miles: '—', method: '', start: '—', end: '—', items: [] };
  }
  const known = items.map((it) => it.miles_val).filter((m): m is number => m !== null);
  const methods = [...new Set(items.map((it) => it.method).filter(Boolean))].sort();
  return {
    used: true,
    events: items.length,
    moves: items.filter((it) => it.moved).length,
    duration: fmtHm(items.reduce((a, b) => a + b.secs, 0)),
    miles: known.length ? `${known.reduce((a, b) => a + b, 0).toFixed(1)} mi` : '—',
    method: methods.join(', '),
    start: items[0].from,
    end: items[items.length - 1].to,
    items: items.map(({ secs: _s, miles_val: _m, ...rest }) => rest),
  };
}

function stationaryStops(locs: AnyRecord[], vehicleNumber: string) {
  const { pts } = buildGpsIndex(locs);
  const stops: AnyRecord[] = [];
  let start: GpsPoint | null = null;
  let prev: GpsPoint | null = null;
  const saveStop = () => {
    if (start && prev && prev[0] - start[0] > 90 * 60) {
      stops.push({
        vehicle_number: vehicleNumber,
        start_time: start[0],
        end_time: prev[0],
        duration_seconds: prev[0] - start[0],
        location: start[3] || `${start[1].toFixed(5)}, ${start[2].toFixed(5)}`,
      });
    }
  };
  for (const pt of pts) {
    if (!start || !prev || pt[0] - prev[0] > 15 * 60 || havRaw(start[1], start[2], pt[1], pt[2]) > 0.1) {
      saveStop();
      start = pt;
    }
    prev = pt;
  }
  saveStop();
  return stops;
}

function auditEvents(events: AnyRecord[], gpsIdx: { pts: GpsPoint[]; tss: number[] } | null, gpsAvailable: boolean) {
  const pts = gpsIdx?.pts || [];
  const tss = gpsIdx?.tss || [];
  const detailed: AnyRecord[] = [];
  const stats = { loc_fail: 0, loc_review: 0, evt_fail: 0, evt_review: 0, gaps: 0, manual: 0, eld: 0, status: 0 };
  let prevEnd: number | null = null;
  let prevSt: string | null = null;
  let prevLoc = '';
  let prevCoords: [number, number] | null = null;

  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    const rawType = ev.type;
    let st = normalizeStatus(rawType);
    let label = String(rawType || '').replace(/_/g, ' ').toUpperCase() || 'MISSING';
    if (['off_duty', 'on_duty'].includes(st) && isPcEvent(ev)) {
      st = 'personal_conveyance';
      label += ' (PC)';
    }
    const start = parseIsoTs(ev.start_time);
    const explicitEnd = eventEndTs(ev, start);
    let endWindow = explicitEnd;
    if (endWindow === null && i + 1 < events.length) {
      endWindow = parseIsoTs(events[i + 1].start_time);
    }
    const lat = numericValue(ev.lat);
    const lon = numericValue(ev.lon);
    const hasCoords = lat !== null && lon !== null;
    const locText = String(ev.location || '').trim();
    const origin = String(ev.origin || 'eld');
    const originL = origin.toLowerCase();
    const checks: Array<[string, string, string]> = [];
    const add = (lv: string, cat: string, text: string) => checks.push([lv, cat, text]);

    if (!String(rawType || '').trim()) { add('fail', 'evt', 'Missing duty status'); stats.status++; }
    else if (!KNOWN_STATUSES.has(st) && !st.startsWith('intermediate')) { add('review', 'evt', `Unrecognized duty status '${rawType}'`); stats.status++; }
    if (start === null) add('fail', 'evt', 'Missing or invalid event time');

    let gapStr = '—';
    if (start !== null && prevEnd !== null) {
      const gap = start - prevEnd;
      if (gap > config.gapReviewSecs) {
        gapStr = `${fmtDuration(gap)} gap`;
        add('review', 'evt', `Unexplained gap of ${fmtDuration(gap)} before this event`);
        stats.gaps++;
      } else if (gap < -60) {
        gapStr = `${fmtDuration(gap)} overlap`;
        add('review', 'evt', `Overlaps previous event by ${fmtDuration(gap)}`);
        stats.gaps++;
      }
    }
    if (prevSt === st && ['off_duty', 'sleeper', 'on_duty'].includes(st)) {
      add('review', 'evt', 'Same status repeated (possible duplicate entry)');
      stats.status++;
    }
    if (originL.includes('unidentified') || originL.includes('unassigned')) {
      add('fail', 'evt', 'Unidentified / unassigned driver event');
    } else if (originL.includes('manual') || originL.includes('edit')) {
      const note = ev.annotation || ev.notes || ev.comment;
      add('review', 'evt', 'Manual edit' + (note ? '' : ' without annotation'));
      stats.manual++;
    }
    const blob = ['type', 'event_type', 'event_code', 'status', 'origin'].map((k) => String(ev[k] || '')).join(' ').toLowerCase();
    if (ev.malfunction || blob.includes('malfunction')) { add('fail', 'evt', 'ELD malfunction recorded'); stats.eld++; }
    else if (ev.diagnostic || blob.includes('diagnostic')) { add('review', 'evt', 'ELD data diagnostic event'); stats.eld++; }

    if (!locText && !hasCoords) add('fail', 'loc', 'Missing location');
    else if (!locText) add('review', 'loc', 'Location description missing (coordinates only)');

    const curCoords: [number, number] | null = hasCoords ? [lat, lon] : null;
    if (prevSt && ['off_duty', 'sleeper', 'on_duty'].includes(prevSt)) {
      if (locText && prevLoc && !samePlace(prevLoc, locText)) {
        add('review', 'loc', `Location changed from '${prevLoc}' to '${locText}' with no Driving event in between`);
      }
      if (curCoords && prevCoords) {
        const movedParked = havRaw(prevCoords[0], prevCoords[1], curCoords[0], curCoords[1]);
        if (movedParked > 1.0) add('fail', 'loc', `Vehicle position changed ${movedParked.toFixed(1)} mi while not driving`);
      }
    }
    if (st === 'driving' && start !== null && endWindow !== null && i + 1 < events.length) {
      const nxtEv = events[i + 1];
      const nxtLoc = String(nxtEv.location || '').trim();
      if (endWindow - start >= config.moveMinEventSecs && locText && nxtLoc && samePlace(locText, nxtLoc)) {
        add('review', 'evt', `Driving for ${fmtDuration(endWindow - start)} but the location did not change`);
      }
      const nLat = numericValue(nxtEv.lat);
      const nLon = numericValue(nxtEv.lon);
      if (curCoords && nLat !== null && nLon !== null && endWindow > start) {
        const mph = havRaw(curCoords[0], curCoords[1], nLat, nLon) / ((endWindow - start) / 3600);
        if (mph > 85) add('fail', 'evt', `Implied speed ${mph.toFixed(0)} mph between this event and the next (impossible)`);
      }
    }

    let matched = '—';
    let deltaS = '—';
    let movedS = '—';
    let gpsCompared = false;
    if (!gpsAvailable) {
      matched = 'GPS data not available';
      if (st === 'driving') add('review', 'loc', 'GPS data not available to verify this driving event');
    } else if (!pts.length) {
      matched = 'No GPS data for this vehicle';
      if (st === 'driving') add('review', 'loc', 'No vehicle GPS data to verify this driving event');
    } else if (start !== null) {
      const near = nearestPoint(pts, tss, start);
      if (near && Math.abs(near[0] - start) <= config.gpsMatchSecs) {
        matched = `${near[3]} (${near[1].toFixed(3)}, ${near[2].toFixed(3)})`.trim();
        gpsCompared = true;
        if (curCoords) {
          const d = havRaw(curCoords[0], curCoords[1], near[1], near[2]);
          deltaS = `${d.toFixed(1)} mi`;
          if (d > config.locFailMiles) add('fail', 'loc', `Location is ${d.toFixed(1)} mi from vehicle GPS`);
        } else if (locText) {
          add('review', 'loc', 'No event coordinates to compare with GPS');
        }
      } else {
        matched = `No GPS within ${Math.round(config.gpsMatchSecs / 60)} min`;
        if (st === 'driving') add('review', 'loc', 'No vehicle GPS near this driving event');
      }
    }

    if (pts.length && start !== null && endWindow !== null && endWindow - start >= config.moveMinEventSecs) {
      const moved = pathMiles(pts, tss, start, endWindow);
      if (moved !== null) {
        movedS = `moved ${moved.toFixed(1)} mi`;
        if (st === 'driving' && moved < config.stillMiles) add('review', 'evt', `Driving status but vehicle moved only ${moved.toFixed(1)} mi`);
        else if (['off_duty', 'sleeper', 'on_duty'].includes(st) && moved >= config.movedMiles) add('fail', 'evt', `Vehicle moved ${moved.toFixed(1)} mi during ${label}`);
      }
    }

    let classification = st.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
    if (st === 'personal_conveyance') classification = 'Personal Conveyance (PC)';
    else if (st === 'yard_move') classification = 'Yard Move (YM)';
    else if (st === 'driving') classification = originL.includes('unidentified') || originL.includes('unassigned') ? 'Unidentified Trip' : 'Regular Driving';
    else if (checks.some((c) => c[1] === 'loc' && c[0] === 'fail')) classification = 'Unverified Movement';

    let level = 'pass';
    for (const [lv, cat] of checks) {
      if (LEVEL_RANK[lv] > LEVEL_RANK[level]) level = lv;
      const statKey = `${cat}_${lv}` as keyof typeof stats;
      if (statKey in stats) stats[statKey] += 1;
    }

    detailed.push({
      time: ev.start_time || '',
      status: label,
      classification,
      duration: start !== null && endWindow !== null && endWindow >= start ? fmtDuration(endWindow - start) : '—',
      gap: gapStr,
      recorded_location: locText || (curCoords ? `(${curCoords[0].toFixed(4)}, ${curCoords[1].toFixed(4)})` : '—'),
      matched_gps: matched,
      delta: deltaS,
      moved: movedS,
      origin,
      audit_check: checks.length ? checks.map((c) => c[2]).join('; ') : gpsCompared ? 'Verified against GPS' : 'No issues found (log review)',
      check_level: level,
      manual: originL.includes('manual') || originL.includes('edit'),
      eld_issue: Boolean(ev.malfunction || ev.diagnostic || blob.includes('malfunction') || blob.includes('diagnostic')),
    });

    prevEnd = explicitEnd;
    prevSt = st;
    prevLoc = locText;
    prevCoords = curCoords;
  }
  return { detailed, stats };
}

function classifyInspection(rep: AnyRecord): 'pre' | 'post' | 'spot' | 'other' {
  const t = String(rep.inspection_type || rep.type || '').toLowerCase().replace(/[-\s]+/g, '_');
  if (t.includes('post')) return 'post';
  if (t.includes('pre')) return 'pre';
  if (t.includes('spot')) return 'spot';
  return 'other';
}

function auditDvirs(
  reports: AnyRecord[],
  vehicleById: Map<string, AnyRecord>,
  activityKeys: Set<string>,
  activityNums: Set<string>,
  fallbackNum: string,
  targetDate: string,
  assetList: string[]
) {
  const detailed: AnyRecord[] = [];
  let unresolved = 0;
  const kinds = new Set<string>();
  let worst = 'pass';
  const assetSet = new Set(assetList.map((a) => a.trim().toLowerCase()));
  const closedStatuses = new Set(['acceptable', 'corrected', 'harmless', 'no_repair_needed', 'resolved', 'satisfactory', 'with_no_defects']);
  const openStatuses = new Set(['open', 'with_defects']);

  for (const rep of reports) {
    const kind = classifyInspection(rep);
    kinds.add(kind);
    const st = String(rep.status || 'unknown').trim().toLowerCase();
    const inspectedParts = Array.isArray(rep.inspected_parts) ? (rep.inspected_parts as AnyRecord[]) : [];
    const openParts = inspectedParts.filter((p) => p && typeof p === 'object' && String(p.status || '').trim().toLowerCase() === 'open');
    let defects: AnyRecord[] = [];
    let hasOpen = false;
    if (openParts.length) {
      for (const p of openParts) {
        const pd = Array.isArray(p.defects) ? p.defects : [];
        if (pd.length) defects.push(...pd);
        else defects.push(p);
      }
      hasOpen = true;
    } else if (!closedStatuses.has(st)) {
      defects = Array.isArray(rep.defects) ? rep.defects : [];
      hasOpen = openStatuses.has(st) || defects.length > 0;
      if (hasOpen && !defects.length) defects = [{}];
    }
    const nDef = defects.length;
    if (hasOpen) unresolved += Math.max(1, nDef);

    const mechSigned = Boolean(
      rep.mechanic_signed_at ||
      rep.mechanic_signature_url ||
      (openParts.length > 0 && openParts.every((p) => p.mechanic_signed_at || p.mechanic_signature_url || p.mechanic_details?.mechanic_signed_at || p.mechanic_details?.mechanic_signature))
    );
    const mechStr = hasOpen ? (mechSigned ? 'Yes' : 'No (Required)') : mechSigned ? 'Yes' : 'N/A';

    const defectNotes: string[] = [];
    let hasComment = Boolean(rep.notes);
    for (const rawDf of defects) {
      if (rawDf && typeof rawDf === 'object') {
        const df = unwrap(rawDf, 'defect');
        const part = df.category || df.defect_name || df.title || 'Defect';
        const note = df.notes || df.description || '';
        if (note) hasComment = true;
        defectNotes.push(`DEFECT: ${part}${note ? ` — ${note}` : ''}`);
      } else {
        defectNotes.push(`DEFECT: ${rawDf}`);
      }
    }
    if (rep.notes) defectNotes.push(String(rep.notes));

    const checks: Array<[string, string]> = [];
    const when = rep.time || rep.date || rep.inspected_at;
    if (!when) checks.push(['review', 'Missing inspection time']);
    else if (String(when).slice(0, 10) !== targetDate) checks.push(['review', `Inspection dated ${String(when).slice(0, 10)}, not log date ${targetDate}`]);

    const [repVid, rawRepVnum] = extractVehicle(rep, vehicleById);
    const entityType = String(rep.entity_type || '').trim().toLowerCase();
    const asset = rep.asset && typeof rep.asset === 'object' ? (rep.asset as AnyRecord) : {};
    const isAsset = entityType === 'asset' ? true : entityType === 'vehicle' ? false : Boolean(
      (rawRepVnum && assetSet.has(rawRepVnum.trim().toLowerCase())) ||
      (repVid && assetSet.has(repVid.trim().toLowerCase()))
    );
    const entityNum = String(rep.entity_num || '').trim();
    const repVnum = isAsset
      ? entityNum || asset.name || asset.number || rep.asset_number || rep.asset_num || (asset.id ? `ID ${asset.id}` : '')
      : rawRepVnum || entityNum || rep.vehicle_number || '';

    const entityLabel = isAsset ? 'Asset' : 'Vehicle';
    const tripLabel = kind === 'pre' ? 'Pre-Trip' : kind === 'post' ? 'Post-Trip' : kind === 'spot' ? 'Spot Inspection' : 'Inspection';
    let odoStr = 'Verified';
    if (!isAsset) {
      if (!repVid && !repVnum) checks.push(['review', 'No vehicle recorded on DVIR']);
      else if ((activityKeys.size || activityNums.size) && (!repVid || !activityKeys.has(repVid)) && (!repVnum || !activityNums.has(String(repVnum)))) {
        checks.push(['review', `DVIR vehicle ${repVnum || repVid} differs from log vehicle (${[...activityNums].sort().join(', ') || 'unknown'})`]);
      }
      const odo = numericValue(rep.odometer);
      if (odo === null || odo === 0) checks.push(['review', 'Odometer missing']);
      odoStr = odo ? Math.round(odo).toLocaleString() : '—';
    }
    if (hasOpen) checks.push(['fail', `${Math.max(1, nDef)} unresolved defect(s)${mechSigned ? '' : ' - mechanic sign-off required'}`]);
    else if (defects.length && !mechSigned) checks.push(['review', 'Defect marked addressed without mechanic signature']);
    if (defects.length && !hasComment) checks.push(['review', 'Defect reported without a comment']);

    let level = 'pass';
    for (const [lv] of checks) if (LEVEL_RANK[lv] > LEVEL_RANK[level]) level = lv;
    if (LEVEL_RANK[level] > LEVEL_RANK[worst]) worst = level;

    detailed.push({
      type: `${entityLabel} ${tripLabel}`,
      datetime: when || targetDate,
      vehicle: String(repVnum || (isAsset ? '' : fallbackNum) || '—'),
      odometer: odoStr,
      status: hasOpen ? `Open Defect (${Math.max(1, nDef)})` : st,
      is_defect: hasOpen,
      mechanic_signed: mechStr,
      notes: defectNotes.length ? defectNotes.join('; ') : 'All systems satisfactory.',
      resolution: hasOpen ? 'Open' : defects.length ? 'Addressed' : 'No defects',
      audit_check: checks.length ? checks.map((c) => c[1]).join('; ') : 'Verified',
      check_level: level,
    });
  }
  return { detailed, unresolved, kinds, worst };
}

export async function buildFleetAudit(targetDate: string, refreshSources = false): Promise<AnyRecord> {
  const t0 = Date.now();
  const warnings: string[] = [];
  const timings: Record<string, number> = {};

  const timed = async <T>(name: string, fn: () => Promise<T>): Promise<T> => {
    const ts = Date.now();
    try {
      return await fn();
    } finally {
      timings[name] = Math.round((Date.now() - ts) / 100) / 10;
    }
  };

  const cachedList = async (key: string, ttl: number, fn: () => Promise<AnyRecord[]>): Promise<AnyRecord[]> => {
    if (!refreshSources) {
      const hit = cacheGet<AnyRecord[]>(key, ttl);
      if (hit !== null) return hit;
    }
    const val = await fn();
    cacheSet(key, val);
    return val;
  };

  const dayParams = { start_date: targetDate, end_date: targetDate, status: 'all', per_page: 100, page_no: 1 };
  const histParams = {
    start_date: addDaysIso(targetDate, -config.hosLookbackDays),
    end_date: addDaysIso(targetDate, -1),
    status: 'all',
    per_page: 100,
    page_no: 1,
  };

  const failed = new Set<string>();
  const results: Record<string, AnyRecord[]> = {};
  const jobs: Array<[string, boolean, string, () => Promise<AnyRecord[]>]> = [
    ['users', true, 'Active Drivers', () => cachedList('users', 300, () => motiveGetAll('/v1/users', 'users', 'user', { role: 'driver', status: 'active' }, { warnings }))],
    ['vehicles', true, 'Vehicles', () => cachedList('vehicles', 600, () => motiveGetAll('/v1/vehicles', 'vehicles', 'vehicle', {}, { maxPages: Math.max(config.maxPages, 20), warnings }))],
    ['logs', true, 'Daily Logs', () => motiveGetAll('/v2/logs', 'logs', 'log', dayParams, { warnings })],
    ['violations', false, 'HOS Violations', () => motiveGetAll('/v1/hos_violations', 'hos_violations', 'hos_violation', dayParams, { warnings })],
    ['inspections', false, 'DVIR Inspection Reports', () => motiveGetAll('/v3/inspection_reports', 'inspection_reports', 'inspection_report', dayParams, { warnings })],
    ['driving_periods', false, 'Driving Periods', () => motiveGetAll('/v1/driving_periods', 'driving_periods', 'driving_period', { start_date: targetDate, end_date: targetDate, per_page: 100, page_no: 1 }, { warnings })],
  ];
  if (config.hosLookbackDays > 0) {
    jobs.push(['history_logs', false, 'Previous-day logs', () => motiveGetAll('/v2/logs', 'logs', 'log', histParams, { warnings })]);
  }

  await Promise.all(
    jobs.map(async ([name, required, label, fn]) => {
      try {
        results[name] = await timed(name, fn);
      } catch (err) {
        if (required) throw err;
        results[name] = [];
        failed.add(name);
        warnings.push(`${label} skipped: ${err instanceof Error ? err.message : String(err)}`);
      }
    })
  );

  const users = results.users || [];
  const vehicles = results.vehicles || [];
  const logs = results.logs || [];
  const violations = results.violations || [];
  const inspections = results.inspections || [];
  const drivingPeriods = results.driving_periods || [];
  const vehicleById = new Map<string, AnyRecord>();
  for (const v of vehicles) {
    const k = vidKey(v.id);
    if (k) vehicleById.set(k, v);
  }

  // Collect vehicle IDs needing GPS
  const gpsVehicleIds = new Set<string>();
  for (const lg of logs) {
    const recs = [lg, ...((lg.events as AnyRecord[]) || []).map((e) => unwrap(e, 'event'))];
    for (const r of recs) {
      const [vk] = extractVehicle(r, vehicleById);
      if (vk) gpsVehicleIds.add(vk);
    }
    for (const v of (lg.vehicles as AnyRecord[]) || []) {
      const uv = unwrap(v, 'vehicle');
      if (uv?.id) gpsVehicleIds.add(String(uv.id));
    }
  }
  for (const dp of drivingPeriods) {
    const [vk] = extractVehicle(dp, vehicleById);
    if (vk) gpsVehicleIds.add(vk);
  }

  const gpsStart = Date.now();
  const gpsByVehicle: Record<string, AnyRecord[]> = {};
  const gpsFetchFailed = new Set<string>();
  const vidList = [...gpsVehicleIds];
  for (let i = 0; i < vidList.length; i += 8) {
    const chunk = vidList.slice(i, i + 8);
    await Promise.all(
      chunk.map(async (vid) => {
        try {
          gpsByVehicle[vid] = await fetchVehicleGpsForDate(vid, targetDate);
        } catch (err) {
          gpsFetchFailed.add(vid);
          const vNum = vehicleById.get(vid)?.number || vid;
          warnings.push(`Vehicle GPS for ${vNum} skipped: ${err instanceof Error ? err.message : String(err)}`);
        }
      })
    );
  }
  timings.gps = Math.round((Date.now() - gpsStart) / 100) / 10;
  if (gpsFetchFailed.size) failed.add('gps');

  const gpsIndex: Record<string, { pts: GpsPoint[]; tss: number[] }> = {};
  let totalGpsPts = 0;
  for (const [vid, lst] of Object.entries(gpsByVehicle)) {
    gpsIndex[vid] = buildGpsIndex(lst);
    totalGpsPts += lst.length;
  }

  const sources: Record<string, { ok: boolean; count: number }> = {};
  for (const [name] of jobs) {
    sources[name] = { ok: !failed.has(name), count: (results[name] || []).length };
  }
  sources.gps = { ok: vidList.length > 0 && gpsFetchFailed.size === 0, count: totalGpsPts };

  const logByDriver = new Map<string, AnyRecord>();
  for (const lg of logs) {
    const did = lg.driver?.id ?? lg.driver_id;
    if (did !== undefined && did !== null) logByDriver.set(String(did), lg);
  }
  const historyByDriver = new Map<string, AnyRecord[]>();
  for (const hl of results.history_logs || []) {
    const did = hl.driver?.id ?? hl.driver_id;
    if (did !== undefined && did !== null) {
      const k = String(did);
      if (!historyByDriver.has(k)) historyByDriver.set(k, []);
      historyByDriver.get(k)!.push(hl);
    }
  }
  const violByDriver = new Map<string, AnyRecord[]>();
  for (const v of violations) {
    const rec = unwrap(v, 'hos_violation');
    const did = rec.driver?.id ?? rec.user?.id ?? rec.driver_id ?? rec.user_id;
    if (did !== undefined && did !== null) {
      const k = String(did);
      if (!violByDriver.has(k)) violByDriver.set(k, []);
      violByDriver.get(k)!.push(rec);
    }
  }
  const dvirByDriver = new Map<string, AnyRecord[]>();
  const dvirByVehicle = new Map<string, AnyRecord[]>();
  for (const rep of inspections) {
    const did = rep.driver?.id ?? rep.driver_id;
    const [vid] = extractVehicle(rep, vehicleById);
    if (did !== undefined && did !== null) {
      const k = String(did);
      if (!dvirByDriver.has(k)) dvirByDriver.set(k, []);
      dvirByDriver.get(k)!.push(rep);
    }
    if (vid) {
      if (!dvirByVehicle.has(vid)) dvirByVehicle.set(vid, []);
      dvirByVehicle.get(vid)!.push(rep);
    }
  }
  const dpByDriver = new Map<string, AnyRecord[]>();
  const unassignedDpByVehicle = new Map<string, AnyRecord[]>();
  for (const dp of drivingPeriods) {
    const did = dp.driver?.id ?? dp.driver_id;
    const [vid] = extractVehicle(dp, vehicleById);
    if (did !== undefined && did !== null && dp.source !== 3) {
      const k = String(did);
      if (!dpByDriver.has(k)) dpByDriver.set(k, []);
      dpByDriver.get(k)!.push(dp);
    } else if (vid) {
      if (!unassignedDpByVehicle.has(vid)) unassignedDpByVehicle.set(vid, []);
      unassignedDpByVehicle.get(vid)!.push(dp);
    }
  }

  const driversMap = new Map<string, AnyRecord>();
  for (const u of users) if (u.id !== undefined && u.id !== null) driversMap.set(String(u.id), u);
  for (const [did, lg] of logByDriver.entries()) {
    if (!driversMap.has(did) && lg.driver) driversMap.set(did, lg.driver);
  }

  // Build local stationary stops report
  const stopsByVehicle: Record<string, AnyRecord[]> = {};
  const vehiclesWithGps = new Set<string>();
  for (const [vid, locs] of Object.entries(gpsByVehicle)) {
    const num = String(vehicleById.get(vid)?.number || `ID ${vid}`);
    stopsByVehicle[vid] = stationaryStops(locs, num);
    if (gpsIndex[vid]?.pts.length) vehiclesWithGps.add(vid);
  }
  const localStationaryByDriver: Record<string, AnyRecord> = {};
  for (const [did, drv] of driversMap.entries()) {
    const name = `${drv.first_name || ''} ${drv.last_name || ''}`.trim();
    if (!name.toLowerCase().startsWith('local')) continue;
    const lg = logByDriver.get(did) || {};
    const dps = dpByDriver.get(did) || [];
    const vids = new Set<string>();
    for (const r of [lg, ...((lg.events as AnyRecord[]) || []), ...dps]) {
      const [vk] = extractVehicle(unwrap(r, 'event'), vehicleById);
      if (vk) vids.add(vk);
    }
    for (const v of (lg.vehicles as AnyRecord[]) || []) {
      const uv = unwrap(v, 'vehicle');
      if (uv?.id) vids.add(String(uv.id));
    }
    const curVid = vidKey(drv.current_vehicle_id);
    if (curVid) vids.add(curVid);
    localStationaryByDriver[did] = {
      vehicles: [...vids].map((v) => String(vehicleById.get(v)?.number || `ID ${v}`)).sort(),
      gps_vehicles: [...vids].filter((v) => vehiclesWithGps.has(v)).map((v) => String(vehicleById.get(v)?.number || `ID ${v}`)).sort(),
      stops: [...vids].sort().flatMap((v) => stopsByVehicle[v] || []),
    };
  }

  // Exclude Local drivers from daily audit rows
  let excludedCount = 0;
  const excludedKeys = new Set<string>();
  for (const [did, drv] of [...driversMap.entries()]) {
    if (isExcludedDriver(drv)) {
      driversMap.delete(did);
      excludedCount += 1;
      excludedKeys.add(normName(`${drv.first_name || ''} ${drv.last_name || ''}`));
      excludedKeys.add(normName(drv.driver_company_id));
      excludedKeys.add(normName(did));
    }
  }

  const rows: AnyRecord[] = [];
  const sortedDrivers = [...driversMap.entries()].sort((a, b) =>
    `${a[1].last_name || ''} ${a[1].first_name || ''}`.toLowerCase().localeCompare(`${b[1].last_name || ''} ${b[1].first_name || ''}`.toLowerCase())
  );

  const dayStart = Date.parse(`${targetDate}T00:00:00Z`) / 1000;
  const dayEnd = dayStart + 86400;

  for (const [did, drv] of sortedDrivers) {
    const lg = logByDriver.get(did) || null;
    const drvViols = filterHosViolationsForDate(violByDriver.get(did) || [], targetDate);
    const drvPeriods = dpByDriver.get(did) || [];
    const fullName = `${drv.first_name || ''} ${drv.last_name || ''}`.trim() || String(drv.username || `Driver ${did}`);
    const driverCode = String(drv.driver_company_id || `DRV-${did}`);

    const coNames: string[] = [];
    for (const c of ((lg?.co_drivers as AnyRecord[]) || [])) {
      const cd = unwrap(c, 'co_driver');
      if (cd && typeof cd === 'object') {
        const n = `${cd.first_name || ''} ${cd.last_name || ''}`.trim();
        coNames.push(n || (hasAssignment(cd.id) ? `ID ${cd.id}` : ''));
      } else if (hasAssignment(cd)) {
        coNames.push(String(cd).trim());
      }
    }
    const coDriverStr = coNames.filter(Boolean).join(', ') || 'None';

    const rawEvents = (lg?.events as AnyRecord[]) || [];
    const events = rawEvents
      .map((e) => unwrap(e, 'event'))
      .filter((e): e is AnyRecord => Boolean(e && typeof e === 'object'))
      .sort((a, b) => (parseIsoTs(a.start_time) || 0) - (parseIsoTs(b.start_time) || 0));
    const drivingSecs = Number(lg?.driving_duration || 0);
    const hasActivity = events.length > 0 || drivingSecs > 0 || drvPeriods.length > 0;
    const ownDvirs = dvirByDriver.get(did) || [];

    const found: Array<[string | null, string | null, string]> = [];
    for (const v of ((lg?.vehicles as AnyRecord[]) || [])) {
      const uv = unwrap(v, 'vehicle');
      if (uv && typeof uv === 'object') {
        const k = vidKey(uv.id);
        const n = uv.number || (k ? vehicleById.get(k)?.number : null);
        found.push([k, n ? String(n) : null, 'form']);
      }
    }
    if (lg) {
      const [k, n] = extractVehicle(lg, vehicleById);
      found.push([k, n, 'form']);
    }
    for (const ev of events) {
      const [k, n] = extractVehicle(ev, vehicleById);
      found.push([k, n, 'event']);
    }
    for (const dp of drvPeriods) {
      const [k, n] = extractVehicle(dp, vehicleById);
      found.push([k, n, 'period']);
    }
    const activityKeys = new Set(found.map((f) => f[0]).filter((x): x is string => Boolean(x)));
    const activityNums = new Set(found.map((f) => f[1]).filter((x): x is string => Boolean(x)));
    for (const r of ownDvirs) {
      const [k, n] = extractVehicle(r, vehicleById);
      found.push([k, n, 'dvir']);
    }
    const curVid = vidKey(drv.current_vehicle_id);
    if (curVid && !found.length) {
      const vNum = vehicleById.get(curVid)?.number;
      found.push([curVid, vNum ? String(vNum) : null, 'current']);
    }
    const seenVeh = new Set<string>();
    const vehicleList: Array<[string | null, string]> = [];
    for (const [k, n] of found) {
      const ident = n || k;
      if (!ident || seenVeh.has(ident)) continue;
      seenVeh.add(ident);
      vehicleList.push([k, n || `ID ${k}`]);
    }
    const assignedVid = vehicleList.find(([k]) => Boolean(k))?.[0] || null;
    const formNums = [...new Set(found.filter((f) => f[2] === 'form').map(([k, n]) => n || (k ? `ID ${k}` : '')).filter(Boolean))];
    const vehicleNum = formNums.join(', ') || 'Unassigned';

    if (!hasAssignment(vehicleNum) && !hasAssignment(coDriverStr)) {
      excludedKeys.add(normName(fullName));
      excludedKeys.add(normName(driverCode));
      excludedKeys.add(normName(did));
      excludedKeys.add(normName(drv.username));
      continue;
    }

    const drove = drivingSecs > 0 || drvPeriods.length > 0 || events.some((e) => normalizeStatus(e.type) === 'driving');
    const vehicleStatus = formNums.length ? 'Pass' : drove ? 'Fail' : 'Review';
    const vehicleFinding = formNums.length ? `${formNums.length} vehicle(s) recorded on the log form` : 'No vehicle entered on the log form';
    const driverInfoStatus = drv.first_name || drv.last_name ? 'Pass' : 'Fail';

    let form13: AnyRecord[] = [];
    let assetList: string[] = [];
    let assetsDetail: Array<{ name: string; has_dvir: boolean | null }> = [];
    let formRaw: Array<[string, string]> = [];
    let missingFormCount = 0;
    let logFormStatus = 'Pass';
    let hasAdverseException = false;

    if (!lg) {
      logFormStatus = hasActivity ? 'Fail' : 'Pass';
      missingFormCount = hasActivity ? 13 : 0;
      const absentStatus = hasActivity ? 'Fail' : 'Pass';
      const absentFinding = hasActivity
        ? 'No daily log returned despite recorded driving / vehicle activity'
        : 'No recorded activity found for this driver on the selected date';
      form13 = [
        { num: 1, field: 'Driver', value: fullName, status: 'Pass', finding: 'Verified active driver profile' },
        { num: 2, field: 'Co-Drivers', value: coDriverStr, status: absentStatus, finding: absentFinding },
        ...['Asset(s)', 'Vehicle(s)', 'Distance', 'Carrier', 'Main Office', 'Home Terminal', 'From', 'To', 'Shipping Documents', 'Log Form Notes', 'Signature'].map((label, idx) => ({
          num: idx + 3,
          field: label,
          value: '—',
          status: absentStatus,
          finding: hasActivity ? absentFinding : 'No log/activity record returned; confirm whether a log was required',
        })),
      ];
    } else {
      assetList = [...new Set(['trailers', 'assets', 'trailer', 'asset'].flatMap((k) => fieldList(lg[k])))];
      const dvirIds = new Set<string>();
      const nid = (x: unknown) => String(x || '').trim().toLowerCase();
      for (const r of ownDvirs) {
        const [k, n] = extractVehicle(r, vehicleById);
        if (k) dvirIds.add(nid(k));
        if (n) dvirIds.add(nid(n));
        if (r.entity_num) dvirIds.add(nid(r.entity_num));
        if (r.asset && typeof r.asset === 'object') {
          for (const ak of ['name', 'number', 'id']) if (r.asset[ak]) dvirIds.add(nid(r.asset[ak]));
        }
        for (const fld of ['trailers', 'assets', 'trailer', 'asset']) {
          for (const item of fieldList(r[fld])) dvirIds.add(nid(item));
        }
      }
      const dvirKnown = !failed.has('inspections');
      assetsDetail = assetList.map((a) => ({ name: a, has_dvir: dvirKnown ? dvirIds.has(nid(a)) : null }));
      const assetsNoDvir = assetsDetail.filter((a) => a.has_dvir === false).map((a) => a.name);

      const mainOffice = [lg.carrier_street, lg.carrier_city, lg.carrier_state, lg.carrier_zip].filter(Boolean).join(', ');
      const flat = flattenLog(lg);
      const [fromForm, fromPaths] = scanForm(flat, ['from', 'from_location', 'from_address', 'start_location'], ['from', 'origin', 'departure']);
      const [toForm, toPaths] = scanForm(flat, ['to', 'to_location', 'to_address', 'end_location'], ['to', 'destination', 'arrival']);
      let homeTerm = findHomeTerminal(lg);
      let homePaths = homeTerm ? ['home_terminal'] : [];
      if (!homeTerm) {
        [homeTerm, homePaths] = scanForm(flat, [], ['terminal']);
      }
      formRaw = flat.slice(0, 150).map(([p, t]) => [p, t.slice(0, 140)]);

      const totalMiles = lg.total_miles;
      const hasMovement = drivingSecs > 0 || drvPeriods.length > 0 || events.some((e) => ['driving', 'personal_conveyance', 'yard_move'].includes(normalizeStatus(e.type)) || isPcEvent(e));
      const distVal = totalMiles !== null && totalMiles !== undefined ? `${totalMiles} mi` : '0 mi';
      const distStatus = totalMiles !== null && totalMiles !== undefined ? 'Pass' : hasMovement ? 'Review' : 'Pass';
      const distFinding = totalMiles !== null && totalMiles !== undefined ? 'ELD-reported distance available' : hasMovement ? 'Driving or vehicle movement recorded, but distance is missing' : 'No driving or vehicle movement recorded; 0 mi is expected';

      const carrierName = lg.carrier_name ? String(lg.carrier_name) : '';
      const shippingDocs = lg.shipping_docs ? String(lg.shipping_docs) : '';
      const notes = String(lg.notes || lg.remarks || '');
      const signed = Boolean(lg.driver_signed_at || lg.driver_signature_url);
      hasAdverseException = Boolean(lg.exception_adverse_driving || lg.adverse_driving);

      const mkRow = (num: number, field: string, value: string, status: string, finding: string) => ({ num, field, value: value || '—', status, finding });
      form13 = [
        mkRow(1, 'Driver', fullName, 'Pass', 'Verified active driver profile'),
        mkRow(2, 'Co-Drivers', coDriverStr, coDriverStr === 'None' ? 'Pass' : 'Review', coDriverStr === 'None' ? 'Solo operation confirmed' : 'Co-driver recorded - review team-driving log'),
        mkRow(3, 'Asset(s)', assetList.join(', '), assetList.length ? 'Pass' : drove ? 'Review' : 'Pass', assetList.length ? `${assetList.length} asset(s) recorded${assetsNoDvir.length ? `; no DVIR for ${assetsNoDvir.join(', ')}` : ''}` : 'No trailer / asset recorded on the log form'),
        mkRow(4, 'Vehicle(s)', formNums.join(', '), vehicleStatus, vehicleFinding),
        mkRow(5, 'Distance', distVal, distStatus, distFinding),
        mkRow(6, 'Carrier', carrierName, carrierName ? 'Pass' : 'Fail', carrierName ? 'Carrier name valid' : 'Missing carrier name'),
        mkRow(7, 'Main Office', mainOffice, mainOffice ? 'Pass' : 'Review', mainOffice ? 'Main office address present' : 'Main office address missing'),
        mkRow(8, 'Home Terminal', homeTerm, homeTerm ? 'Pass' : 'Review', homeTerm ? `Read from log form (${homePaths.join(', ')})` : 'Not found on the log form data returned by Motive'),
        mkRow(9, 'From', fromForm, 'Pass', fromForm ? `Read from log form (${fromPaths.join(', ')})` : 'Optional field (not mandatory)'),
        mkRow(10, 'To', toForm, 'Pass', toForm ? `Read from log form (${toPaths.join(', ')})` : 'Optional field (not mandatory)'),
        mkRow(11, 'Shipping Documents', shippingDocs, shippingDocs ? 'Pass' : drivingSecs > 0 ? 'Fail' : 'Pass', shippingDocs ? 'Shipping doc / BOL recorded' : 'Missing BOL / Shipping document number'),
        mkRow(12, 'Log Form Notes', notes, 'Pass', notes ? `Notes present: ${notes}` : 'Optional field / exception note not mandatory'),
        mkRow(13, 'Signature', signed ? 'Signed' : 'Unsigned', signed || !hasActivity ? 'Pass' : 'Fail', signed ? 'Daily log certified by driver' : 'CRITICAL: Daily log not certified by driver'),
      ];
      missingFormCount = form13.filter((f) => f.status !== 'Pass').length;
      logFormStatus = form13.some((f) => f.status === 'Fail') ? 'Fail' : form13.some((f) => f.status === 'Review') ? 'Review' : 'Pass';
    }

    const unassignedForTruck = assignedVid ? unassignedDpByVehicle.get(assignedVid) || [] : [];
    const vehIdx = assignedVid ? gpsIndex[assignedVid] || null : null;
    const gpsRequired = events.length > 0 || drvPeriods.length > 0 || drivingSecs > 0;
    const gpsAvailable = !gpsRequired || Boolean(vehIdx && vehIdx.pts.length);
    const { detailed: eventsDetailed, stats: evStats } = auditEvents(events, vehIdx, gpsAvailable);
    let gpsDiscrepancyCount = evStats.loc_fail;
    if (drivingPeriodsHaveLocationDiscrepancy(drvPeriods)) gpsDiscrepancyCount += 1;

    const eventsStatus = unassignedForTruck.length || evStats.evt_fail ? 'Fail' : evStats.evt_review || failed.has('driving_periods') ? 'Review' : 'Pass';
    const gpsStatus = gpsDiscrepancyCount > 0 ? 'Fail' : evStats.loc_review || !gpsAvailable ? 'Review' : 'Pass';
    let gpsSummary = `${gpsDiscrepancyCount} location discrepancy(ies), ${evStats.loc_review} event(s) could not be fully verified against GPS`;
    if (!gpsAvailable) {
      const reason = !assignedVid ? 'GPS unavailable (no assigned vehicle ID)' : gpsFetchFailed.has(assignedVid) ? `GPS fetch failed for ${vehicleNum}` : `No usable GPS data for ${vehicleNum}`;
      gpsSummary = `${reason}; ${gpsSummary}`;
    }

    const motiveViols = drvViols.map((v) => ({
      key: motiveViolKey(v.violation_type || v.name),
      type: String(v.violation_type || v.name || 'HOS Violation').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
      timestamp: v.start_time || v.created_at || targetDate,
      details: v.notes || v.description || `Rule violation recorded (${v.violation_type || 'FMCSA HOS'}).`,
      source: 'Motive',
    }));

    const driverHistory = historyByDriver.get(did) || [];
    const histEvents: AnyRecord[] = [];
    const historyDates = new Set<string>();
    for (const hl of driverHistory) {
      for (const e of (hl.events as AnyRecord[]) || []) {
        const ue = unwrap(e, 'event');
        if (ue && typeof ue === 'object') histEvents.push(ue);
      }
      const rawDay = hl.date || hl.log_date || hl.start_date || hl.log_day;
      if (rawDay) historyDates.add(String(rawDay).slice(0, 10));
    }
    const expectedDates = Array.from({ length: config.hosCycleDays - 1 }, (_, i) => addDaysIso(targetDate, -(i + 1)));
    const cycleComplete = config.hosLookbackDays >= config.hosCycleDays - 1 && expectedDates.every((d) => historyDates.has(d));

    let calcViols: AnyRecord[] = [];
    let hosSummary: AnyRecord | null = null;
    if (events.length) {
      const endCap = Math.min(dayEnd, Date.now() / 1000);
      const segs = buildSegments([...histEvents, ...events], endCap);
      const audited = hosAudit(segs, dayStart, dayEnd, cycleComplete, hasAdverseException);
      calcViols = audited.viols;
      hosSummary = {
        ...audited.summary,
        history_logs: driverHistory.length,
        history_days: historyDates.size,
        cycle_history_complete: cycleComplete,
        cycle_hours_limit: Math.floor(config.hosCycleHours),
      };
      if (!cycleComplete) hosSummary.cycle = 'Not evaluated - incomplete prior-day log coverage';
    }
    const motiveKeys = new Set(motiveViols.map((m) => m.key).filter(Boolean));
    const hosDetailed = [...motiveViols, ...calcViols.filter((c) => !motiveKeys.has(c.key))];
    const hosStatus = hosDetailed.length ? 'Fail' : (hasActivity && !events.length) || failed.has('violations') || !cycleComplete ? 'Review' : 'Pass';

    const ownDvirSet = new Set(ownDvirs);
    const otherDriverDvirs = (assignedVid ? dvirByVehicle.get(assignedVid) || [] : []).filter((r) => !ownDvirSet.has(r));
    const { detailed: dvirsDetailed, unresolved: unresolvedDefectsCount, kinds, worst: dvirWorst } = auditDvirs(
      ownDvirs, vehicleById, activityKeys, new Set([...activityNums, ...assetList]), vehicleNum, targetDate, assetList
    );
    const missing: string[] = [];
    const dvirAvail = !failed.has('inspections');
    if (drove && dvirAvail && !kinds.has('pre')) missing.push('Pre-Trip');
    const dvirStatus = unresolvedDefectsCount > 0 || dvirWorst === 'fail' ? 'Fail' : missing.length || dvirWorst === 'review' || !dvirAvail ? 'Review' : 'Pass';
    const dvirSummary = {
      pre_trip: kinds.has('pre') ? 'Filed' : missing.includes('Pre-Trip') ? 'Missing' : kinds.has('other') ? 'Type not specified' : 'N/A (no driving)',
      post_trip: kinds.has('post') ? 'Filed' : 'Not universally required (review defects / company policy)',
      other_driver_note: otherDriverDvirs.length && missing.length ? `${otherDriverDvirs.length} DVIR(s) for this vehicle were filed by another driver and are not counted.` : '',
      maintenance: dvirAvail ? 'Not compared - no maintenance / work-order data source is connected yet.' : 'DVIR source unavailable - inspection checks not completed',
    };

    const { setting: pcSet, field: pcField } = pcSetting(drv);
    const pcUse = events.length ? pcUsage(events, Math.min(dayEnd, Date.now() / 1000), vehIdx) : pcUsage([], 0, null);
    const pcSum = `${pcUse.events} PC event(s), ${pcUse.moves} move(s), ${pcUse.miles}`;
    const pcStatus = pcUse.used ? 'Review' : 'Pass';
    const pcNote = pcUse.used
      ? `${pcSum} - verify off-duty purpose, route, and company PC policy${pcSet === 'Disabled' ? '; PC is disabled in the driver profile' : `; profile setting: ${pcSet}`}`
      : 'No personal conveyance on this date';
    const yardEvents = events.filter((e) => normalizeStatus(e.type) === 'yard_move');
    const yardInfo = {
      events: yardEvents.length,
      status: yardEvents.length ? 'Review' : 'Pass',
      note: yardEvents.length ? `${yardEvents.length} Yard Move event(s) require yard/geofence verification` : 'No Yard Move events on this date',
    };
    const pcYmStatus = pcUse.used || yardEvents.length ? 'Review' : 'Pass';
    const pcInfo = { setting: pcSet, field: pcField, status: pcStatus, note: pcNote, yard_move: yardInfo, combined_status: pcYmStatus, ...pcUse };

    const allStatuses = [driverInfoStatus, logFormStatus, eventsStatus, gpsStatus, hosStatus, dvirStatus, pcYmStatus];
    const overall = allStatuses.includes('Fail') ? 'Critical' : allStatuses.includes('Review') ? 'Needs Review' : 'Compliant';
    const verifiedFields = form13.filter((f) => f.status === 'Pass').length;

    const scorecard = [
      { category: 'Driver Information', result: driverInfoStatus, summary: 'Identity, date, vehicle & co-driver verification' },
      { category: 'Log Form (13 Fields)', result: lg === null ? 'Pass' : logFormStatus, summary: lg ? `${verifiedFields}/13 fields verified (${13 - verifiedFields} missing/incomplete)` : 'No daily log recorded' },
      { category: 'Event Review', result: eventsStatus, summary: `${events.length} events inspected: ${evStats.gaps} gap(s)/overlap(s), ${evStats.manual} manual edit(s), ${evStats.eld} ELD issue(s), ${evStats.status} status issue(s)${unassignedForTruck.length ? `, ${unassignedForTruck.length} unassigned driving period(s)` : ''}` },
      { category: 'Location Verification', result: gpsStatus, summary: gpsSummary },
      { category: 'HOS Compliance', result: hosStatus, summary: `${hosDetailed.length} FMCSA/DOT HOS violations` },
      { category: 'DVIR Inspection Reports', result: dvirStatus, summary: `${dvirsDetailed.length} report(s) filed${missing.length ? `; missing ${missing.join(', ')}` : ''}; ${unresolvedDefectsCount} unresolved defect(s)` },
      { category: 'PC / Yard Move', result: pcYmStatus, summary: `${pcSum}; ${yardInfo.events} Yard Move event(s). Review purpose and qualifying location before deciding compliance.` },
      {
        category: 'OVERALL AUDIT',
        result: overall,
        summary: overall === 'Critical' ? 'One or more categories failed' : overall === 'Needs Review' ? 'One or more categories require review' : 'All categories passed - no violations found',
      },
    ];

    rows.push({
      driver_id: did,
      driver_code: driverCode,
      driver_name: fullName,
      date: targetDate,
      vehicle_number: vehicleNum,
      vehicles: formNums,
      assets: assetList,
      assets_detail: assetsDetail,
      vehicle_on_form: formNums.length > 0,
      pc: pcInfo,
      co_driver: coDriverStr,
      driver_info: driverInfoStatus,
      log_form: logFormStatus,
      events: eventsStatus,
      gps_location: gpsStatus,
      hos: hosStatus,
      dvir: dvirStatus,
      overall,
      has_log: Boolean(lg),
      missing_log_info: missingFormCount > 0,
      has_location_discrepancy: gpsDiscrepancyCount > 0,
      hos_violations_count: hosDetailed.length,
      missing_dvir: missing.length > 0,
      missing_dvir_count: missing.length,
      unresolved_defects_count: unresolvedDefectsCount,
      reviewers: [] as string[],
      reviewer_entries: [] as Array<{ reviewer: string; driver: string }>,
      report: {
        scorecard,
        form_13: form13,
        events: eventsDetailed,
        hos_violations: hosDetailed,
        dvirs: dvirsDetailed,
        dvir_summary: dvirSummary,
        hos_summary: hosSummary,
        pc_ym: pcInfo,
        form_raw: formRaw,
      },
    });
  }

  // Apply configured reviewers from store
  const db = getDb();
  const lookup = new Map<string, Array<{ name: string; entry: string }>>();
  for (const rv of db.reviewers || []) {
    for (const entry of rv.drivers || []) {
      const k = normName(entry);
      if (!lookup.has(k)) lookup.set(k, []);
      lookup.get(k)!.push({ name: rv.name, entry });
    }
  }
  for (const r of rows) {
    const drv = driversMap.get(r.driver_id) || {};
    const keys = new Set([normName(r.driver_name), normName(r.driver_code), normName(r.driver_id), normName(drv.username)]);
    keys.delete('');
    const rvNames: string[] = [];
    const entries: Array<{ reviewer: string; driver: string }> = [];
    for (const k of keys) {
      for (const hit of lookup.get(k) || []) {
        if (!rvNames.includes(hit.name)) rvNames.push(hit.name);
        if (!entries.some((e) => e.reviewer === hit.name && e.driver === hit.entry)) {
          entries.push({ reviewer: hit.name, driver: hit.entry });
        }
      }
    }
    r.reviewers = rvNames;
    r.reviewer_entries = entries;
  }

  const summary = {
    total_active_drivers: rows.length,
    total_logs_audited: rows.filter((r) => r.has_log).length,
    logs_passed: rows.filter((r) => r.overall === 'Compliant').length,
    logs_failed: rows.filter((r) => r.overall === 'Critical').length,
    logs_review: rows.filter((r) => r.overall === 'Needs Review').length,
    missing_log_info: rows.filter((r) => r.missing_log_info).length,
    location_discrepancies: rows.filter((r) => r.has_location_discrepancy).length,
    hos_violations: rows.reduce((a, r) => a + r.hos_violations_count, 0),
    missing_dvirs: rows.reduce((a, r) => a + r.missing_dvir_count, 0),
    unresolved_defects: rows.reduce((a, r) => a + r.unresolved_defects_count, 0),
  };

  return {
    date: targetDate,
    summary,
    rows,
    local_stationary_by_driver: localStationaryByDriver,
    warnings,
    reviewers: (db.reviewers || []).map((rv) => ({ name: rv.name, listed: rv.drivers.length, drivers: rv.drivers })),
    excluded_count: excludedCount,
    elapsed: Math.round((Date.now() - t0) / 100) / 10,
    timings,
    sources,
  };
}

export function filterUnassignedAuditPayload(payload: AnyRecord): AnyRecord {
  const originalRows = (payload.rows as AnyRecord[]) || [];
  const rows = originalRows.filter(
    (row) =>
      hasAssignment(row.vehicles) ||
      hasAssignment(row.vehicle_number) ||
      hasAssignment(row.co_driver) ||
      (Array.isArray(row.reviewers) && row.reviewers.length > 0)
  );
  if (rows.length === originalRows.length) return payload;
  return {
    ...payload,
    rows,
    summary: {
      ...(payload.summary || {}),
      total_active_drivers: rows.length,
      total_logs_audited: rows.filter((r) => r.has_log).length,
      logs_passed: rows.filter((r) => r.overall === 'Compliant').length,
      logs_failed: rows.filter((r) => r.overall === 'Critical').length,
      logs_review: rows.filter((r) => r.overall === 'Needs Review').length,
      missing_log_info: rows.filter((r) => r.missing_log_info).length,
      location_discrepancies: rows.filter((r) => r.has_location_discrepancy).length,
      hos_violations: rows.reduce((a, r) => a + (r.hos_violations_count || 0), 0),
      missing_dvirs: rows.reduce((a, r) => a + (r.missing_dvir_count || 0), 0),
      unresolved_defects: rows.reduce((a, r) => a + (r.unresolved_defects_count || 0), 0),
    },
  };
}

const SUMMARY_ROW_FIELDS = [
  'driver_id', 'driver_code', 'driver_name', 'date', 'vehicle_number',
  'vehicles', 'assets', 'assets_detail', 'vehicle_on_form', 'co_driver',
  'has_log', 'overall', 'missing_log_info', 'has_location_discrepancy',
  'hos_violations_count', 'missing_dvir', 'missing_dvir_count',
  'unresolved_defects_count', 'reviewers', 'reviewer_entries',
];
const TABLE_ROW_FIELDS = [...SUMMARY_ROW_FIELDS, 'driver_info', 'log_form', 'events', 'gps_location', 'hos', 'dvir'];

export function auditContractResponse(
  payload: AnyRecord,
  mode: 'summary' | 'table',
  reportRevision: string | null,
  savedAt: number | null,
  cached = false
): AnyRecord {
  const fields = mode === 'summary' ? SUMMARY_ROW_FIELDS : TABLE_ROW_FIELDS;
  const rows = ((payload.rows as AnyRecord[]) || []).map((row) => {
    const out: AnyRecord = {};
    for (const f of fields) out[f] = row[f];
    return out;
  });
  return {
    date: payload.date,
    mode,
    report_revision: reportRevision,
    summary: payload.summary || {},
    rows,
    reviewers: payload.reviewers || [],
    local_stationary_by_driver: payload.local_stationary_by_driver || {},
    warnings: payload.warnings || [],
    excluded_count: payload.excluded_count || 0,
    elapsed: payload.elapsed,
    timings: payload.timings || {},
    sources: payload.sources || {},
    cached,
    saved_at: savedAt,
  };
}

// ---------- Yard Overstay Monitoring ----------
function yardDriverName(driver: AnyRecord): string {
  const name = `${driver?.first_name || ''} ${driver?.last_name || ''}`.trim();
  return name || String(driver?.name || driver?.full_name || '').trim();
}

function yardFormatDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h) return `${h} hour${h === 1 ? '' : 's'} ${m} minute${m === 1 ? '' : 's'}`;
  return `${m} minute${m === 1 ? '' : 's'}`;
}

export async function refreshYardOverstay(forceRefresh = false): Promise<AnyRecord> {
  let users: AnyRecord[] = [];
  let profilesAvailable = false;
  try {
    users = await motiveGetAll('/v1/users', 'users', 'user', { role: 'driver', status: 'active' }, { maxPages: 10 });
    profilesAvailable = true;
  } catch {
    users = [];
  }
  let vehicleCatalog = forceRefresh ? null : cacheGet<AnyRecord[]>('yard_vehicle_catalog', 300);
  let vehicleCatalogAvailable = vehicleCatalog !== null;
  if (!vehicleCatalog) {
    try {
      vehicleCatalog = await motiveGetAll('/v1/vehicles', 'vehicles', 'vehicle', {}, { maxPages: Math.max(config.maxPages, 20) });
      cacheSet('yard_vehicle_catalog', vehicleCatalog);
      vehicleCatalogAvailable = true;
    } catch {
      vehicleCatalog = [];
      vehicleCatalogAvailable = false;
    }
  }

  const vehiclesByNumber = new Map<string, AnyRecord>();
  const vehiclesByDriver = new Map<string, AnyRecord>();
  for (const v of vehicleCatalog) {
    const num = String(v.number || '').trim();
    if (num) vehiclesByNumber.set(num, v);
    const did = vidKey(v.current_driver?.id);
    if (did) vehiclesByDriver.set(did, v);
  }

  const vehicles: Array<{ id: string; number: string }> = [];
  const driversByVehicle: Record<string, AnyRecord> = {};
  const seenVids = new Set<string>();
  let monitoredProfileCount = 0;

  for (const u of users) {
    if (String(u.status || '').trim().toLowerCase() !== 'active') continue;
    if (!yardDriverName(u).toLowerCase().startsWith('local')) continue;
    monitoredProfileCount += 1;

    let veh: AnyRecord = u.current_vehicle || u.vehicle || u.assigned_vehicle || {};
    let vid = vidKey(u.current_vehicle_id ?? u.vehicle_id ?? veh?.id);
    if (!vid && u.id !== undefined) {
      veh = vehiclesByDriver.get(String(u.id)) || veh;
      vid = vidKey(veh?.id);
    }
    if (!vid) {
      const pNum = String(u.vehicle_number || u.last_name || '').trim();
      veh = vehiclesByNumber.get(pNum) || veh;
      vid = vidKey(veh?.id);
    }
    if (!vid || seenVids.has(vid)) continue;
    seenVids.add(vid);
    vehicles.push({ id: vid, number: String(veh?.number || veh?.unit_number || u.vehicle_number || vid) });
    driversByVehicle[vid] = u;
  }

  const targetDate = todayInMotiveTz();
  const locationsByVehicle: Record<string, AnyRecord[] | null> = {};
  const gpsFetchFailures: string[] = [];
  for (let i = 0; i < vehicles.length; i += 8) {
    const chunk = vehicles.slice(i, i + 8);
    await Promise.all(
      chunk.map(async (v) => {
        try {
          locationsByVehicle[v.id] = await fetchVehicleGpsForDate(v.id, targetDate);
        } catch {
          locationsByVehicle[v.id] = null;
          gpsFetchFailures.push(v.id);
        }
      })
    );
  }

  const db = getDb();
  const now = Date.now() / 1000;
  const thresholdSecs = config.yardGeofence.alertAfterMinutes * 60;
  const retainUnlisted = !(profilesAvailable && vehicleCatalogAvailable);

  if (!retainUnlisted) {
    const activeIds = new Set(vehicles.map((v) => v.id));
    for (const vid of Object.keys(db.yardPresence)) {
      if (!activeIds.has(vid)) delete db.yardPresence[vid];
    }
    db.yardOverstayAlerts = db.yardOverstayAlerts.filter((a) => a.closed_at !== null || activeIds.has(a.vehicle_id));
  }

  const unknownVehicles: AnyRecord[] = [];
  for (const v of vehicles) {
    const state = db.yardPresence[v.id] || {
      vehicle_id: v.id,
      vehicle_number: v.number,
      driver_name: '',
      entry_time: null,
      status: 'unknown' as const,
      alert_active: false,
      last_gps_at: null,
      last_lat: null,
      last_lon: null,
      last_location: '',
      updated_at: now,
    };
    const driverName = yardDriverName(driversByVehicle[v.id]) || state.driver_name || 'Not assigned';
    const rawLocs = locationsByVehicle[v.id] || [];
    const snapshots = rawLocs
      .map((l) => ({
        ts: parseIsoTs(l.located_at || l.time || l.recorded_at),
        lat: numericValue(l.lat ?? l.latitude),
        lon: numericValue(l.lon ?? l.lng ?? l.longitude),
        loc: String(l.description || l.location || '').trim(),
      }))
      .filter((s): s is { ts: number; lat: number; lon: number; loc: string } => s.ts !== null && s.lat !== null && s.lon !== null)
      .sort((a, b) => a.ts - b.ts);
    const latest = snapshots[snapshots.length - 1] || null;
    const fresh = Boolean(latest && latest.ts <= now + 300 && now - latest.ts <= config.yardGpsStaleSeconds);

    let { entry_time: entryTime, alert_active: alertActive, last_gps_at: lastGpsAt, last_lat: lastLat, last_lon: lastLon, last_location: lastLocation } = state;
    const prevEntryTime = entryTime;
    const prevAlertActive = alertActive;
    let status: 'inside' | 'outside' | 'unknown' = 'unknown';

    if (latest) {
      lastGpsAt = latest.ts;
      lastLat = latest.lat;
      lastLon = latest.lon;
      lastLocation = latest.loc || `${latest.lat.toFixed(5)}, ${latest.lon.toFixed(5)}`;
    }

    if (fresh && latest) {
      const inside = havRaw(latest.lat, latest.lon, config.yardGeofence.latitude, config.yardGeofence.longitude) <= config.yardGeofence.radiusMiles;
      if (inside) {
        if (entryTime === null) {
          let backfill = latest.ts;
          for (let i = snapshots.length - 2; i >= 0; i--) {
            const p = snapshots[i];
            if (backfill - p.ts > config.yardGpsStaleSeconds) break;
            if (havRaw(p.lat, p.lon, config.yardGeofence.latitude, config.yardGeofence.longitude) > config.yardGeofence.radiusMiles) break;
            backfill = p.ts;
          }
          entryTime = backfill;
        }
        status = 'inside';
        alertActive = alertActive || Math.max(0, now - entryTime) > thresholdSecs;
      } else {
        for (const a of db.yardOverstayAlerts) {
          if (a.vehicle_id === v.id && a.closed_at === null) {
            a.closed_at = now;
            a.updated_at = now;
          }
        }
        entryTime = null;
        alertActive = false;
        status = 'outside';
      }
    }

    const alertEntry = fresh && status === 'inside' && alertActive && entryTime !== null
      ? entryTime
      : prevAlertActive && prevEntryTime !== null
        ? prevEntryTime
        : null;

    if (alertEntry !== null) {
      const dur = Math.max(0, now - alertEntry);
      const alertStatus = status === 'inside' ? 'STILL INSIDE YARD' : status === 'outside' ? 'EXITED YARD' : 'UNKNOWN GPS STATUS';
      const sameEntry = db.yardOverstayAlerts.find((a) => a.vehicle_id === v.id && Math.abs(a.entry_time - alertEntry) < 1);
      if (!sameEntry || sameEntry.closed_at === null) {
        const openAlert = db.yardOverstayAlerts.find((a) => a.vehicle_id === v.id && a.closed_at === null);
        if (openAlert) {
          Object.assign(openAlert, {
            vehicle_number: v.number,
            driver_name: driverName,
            entry_time: alertEntry,
            triggered_at: now,
            status: alertStatus,
            last_gps_at: lastGpsAt,
            last_location: lastLocation,
            time_inside_seconds: Math.floor(dur),
            overstay_seconds: Math.floor(Math.max(0, dur - thresholdSecs)),
            updated_at: now,
          });
        } else {
          db.seq.yardAlert += 1;
          db.yardOverstayAlerts.push({
            id: db.seq.yardAlert,
            vehicle_id: v.id,
            vehicle_number: v.number,
            driver_name: driverName,
            entry_time: alertEntry,
            triggered_at: now,
            status: alertStatus,
            last_gps_at: lastGpsAt,
            last_location: lastLocation,
            time_inside_seconds: Math.floor(dur),
            overstay_seconds: Math.floor(Math.max(0, dur - thresholdSecs)),
            closed_at: null,
            updated_at: now,
          });
        }
      }
    }

    db.yardPresence[v.id] = {
      vehicle_id: v.id,
      vehicle_number: v.number,
      driver_name: driverName,
      entry_time: entryTime,
      status,
      alert_active: alertActive,
      last_gps_at: lastGpsAt,
      last_lat: lastLat,
      last_lon: lastLon,
      last_location: lastLocation,
      updated_at: now,
    };

    if (status === 'unknown') {
      unknownVehicles.push({ vehicle_id: v.id, vehicle_number: v.number, last_gps_at: lastGpsAt });
    }
  }
  saveDb();

  const alerts = db.yardOverstayAlerts
    .filter((a) => a.closed_at === null)
    .sort((a, b) => a.vehicle_number.localeCompare(b.vehicle_number))
    .map((a) => ({
      alert_id: a.id,
      vehicle_id: a.vehicle_id,
      vehicle_number: a.vehicle_number,
      driver_name: a.driver_name || 'Not assigned',
      current_location: a.status === 'UNKNOWN GPS STATUS' ? 'UNKNOWN GPS STATUS' : a.last_location || 'Unknown',
      last_known_location: a.last_location || 'Unknown',
      entered_at: formatTimeInMotiveTz(a.entry_time),
      entered_at_iso: new Date(a.entry_time * 1000).toISOString(),
      time_inside_seconds: a.time_inside_seconds,
      time_inside: yardFormatDuration(a.time_inside_seconds),
      overstay_seconds: a.overstay_seconds,
      overstay: yardFormatDuration(a.overstay_seconds),
      last_gps_update: formatTimeInMotiveTz(a.last_gps_at),
      status: a.status,
      gps_status: a.status === 'UNKNOWN GPS STATUS' ? 'UNKNOWN GPS STATUS' : 'FRESH',
    }));

  return {
    geofence: config.yardGeofence,
    gps_stale_after_minutes: config.yardGpsStaleMinutes,
    timezone: config.motiveTimezone,
    alerts,
    alert_count: alerts.length,
    unknown_vehicles: unknownVehicles,
    unknown_count: unknownVehicles.length,
    monitored_profile_count: monitoredProfileCount,
    gps_fetch_failures: gpsFetchFailures,
    gps_data_status: !vehicles.length || gpsFetchFailures.length === vehicles.length ? 'UNAVAILABLE' : gpsFetchFailures.length ? 'PARTIAL' : 'AVAILABLE',
    updated_at: new Date(now * 1000).toISOString(),
  };
}
