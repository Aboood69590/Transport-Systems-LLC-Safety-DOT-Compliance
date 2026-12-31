import { buildFleetAudit, filterUnassignedAuditPayload } from './auditEngine.ts';
import { addDaysIso, type AnyRecord } from './motiveClient.ts';
import {
  cacheGet,
  cacheSet,
  getDb,
  loadLatestAuditRun,
  nextId,
  saveAuditRun,
  saveDb,
  type DotAuditFinding,
  type DotAuditSession,
} from './store.ts';
import {
  crossCheckSupportingDocsForRow,
  parseBolCsv,
  parseFuelFile,
} from './supportingDocs.ts';

export interface DotSessionProgress {
  state: 'running' | 'completed' | 'failed';
  completed_days: number;
  total_days: number;
  current_date: string;
  error: string;
  started_at: number;
}

const dotJobProgress = new Map<number, DotSessionProgress>();
const activeDotRuns = new Set<number>();

function classification(result: unknown, summary: unknown): string {
  const r = String(result || 'Review').trim().toLowerCase();
  const s = String(summary || '').toLowerCase();
  if (['pass', 'compliant', 'n/a'].includes(r)) return 'COMPLIANT';
  if (s.includes('missing') || s.includes('no daily log') || s.includes('unavailable')) return 'MISSING INFORMATION';
  if (['fail', 'critical'].includes(r)) return 'POTENTIAL VIOLATION';
  return 'REQUIRES INVESTIGATION';
}

function severity(result: unknown, overall = ''): string {
  const v = String(result || 'Review').toLowerCase();
  if (['critical', 'fail'].includes(v) || String(overall).toLowerCase() === 'critical') return 'High';
  if (['review', 'needs review'].includes(v)) return 'Medium';
  return 'Informational';
}

function sessionSummary(s: DotAuditSession) {
  const db = getDb();
  const findings = db.dotAuditFindings.filter((f) => f.session_id === s.id);
  const progress = dotJobProgress.get(s.id) || null;
  const bolFile = s.bol_file || null;
  const fuelFile = s.fuel_file || null;
  return {
    ...s,
    bol_file: bolFile,
    fuel_file: fuelFile,
    ready_to_run: Boolean(bolFile && fuelFile),
    findings: findings.length,
    high_critical: findings.filter((f) => ['High', 'Critical'].includes(f.severity)).length,
    requires_investigation: findings.filter((f) => f.requires_investigation === 1).length,
    open_corrective_actions: 0,
    progress,
  };
}

export function listDotSessions() {
  return getDb()
    .dotAuditSessions.filter((s) => s.source === 'live_motive')
    .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id - a.id)
    .map(sessionSummary);
}

export function getDotSession(id: number) {
  const s = getDb().dotAuditSessions.find((item) => item.id === id);
  return s ? sessionSummary(s) : null;
}

export function createDotSession(values: {
  name: string;
  start_date: string;
  end_date: string;
  driver_ids: string[];
  vehicle_number: string;
  co_driver: string;
  created_by: string;
}) {
  const db = getDb();
  const session: DotAuditSession = {
    id: nextId('dotSession'),
    name: values.name,
    start_date: values.start_date,
    end_date: values.end_date,
    driver_ids: values.driver_ids,
    vehicle_number: values.vehicle_number,
    co_driver: values.co_driver,
    state: 'Draft',
    created_by: values.created_by,
    created_at: new Date().toISOString(),
    last_run_at: null,
    source: 'live_motive',
    bol_file: null,
    fuel_file: null,
  };
  db.dotAuditSessions.push(session);
  saveDb();
  return sessionSummary(session);
}

export function attachDotBolFile(sessionId: number, filename: string, buffer: Buffer, actor: string) {
  const db = getDb();
  const session = db.dotAuditSessions.find((s) => s.id === sessionId);
  if (!session) return null;
  const parsed = parseBolCsv(buffer);
  if (!db.dotSessionDocs) db.dotSessionDocs = {};
  const existing = db.dotSessionDocs[String(sessionId)] || { bol: [], fuel: null };
  db.dotSessionDocs[String(sessionId)] = { ...existing, bol: parsed.records };
  session.bol_file = {
    filename: filename.slice(0, 180),
    uploaded_at: new Date().toISOString(),
    uploaded_by: actor,
    row_count: parsed.records.length,
    date_min: parsed.dateMin,
    date_max: parsed.dateMax,
  };
  db.dotAuditHistory.push({
    id: nextId('dotHistory'),
    session_id: sessionId,
    action: `BOL Details uploaded (${filename}, ${parsed.records.length} shipment(s))`,
    actor,
    created_at: new Date().toISOString(),
  });
  saveDb();
  return sessionSummary(session);
}

export async function attachDotFuelFile(sessionId: number, filename: string, buffer: Buffer, actor: string) {
  const db = getDb();
  const session = db.dotAuditSessions.find((s) => s.id === sessionId);
  if (!session) return null;
  const parsed = await parseFuelFile(buffer, filename);
  if (!db.dotSessionDocs) db.dotSessionDocs = {};
  const existing = db.dotSessionDocs[String(sessionId)] || { bol: [], fuel: null };
  db.dotSessionDocs[String(sessionId)] = { ...existing, fuel: parsed };
  session.fuel_file = {
    filename: filename.slice(0, 180),
    uploaded_at: new Date().toISOString(),
    uploaded_by: actor,
    row_count: parsed.transactions.length,
    no_records_found: parsed.no_records_found,
    date_range: parsed.date_range,
    summary_note: parsed.summary_note,
  };
  db.dotAuditHistory.push({
    id: nextId('dotHistory'),
    session_id: sessionId,
    action: `Fuel Transactions uploaded (${filename}, ${parsed.transactions.length} tx)`,
    actor,
    created_at: new Date().toISOString(),
  });
  saveDb();
  return sessionSummary(session);
}

export function removeDotFile(sessionId: number, kind: 'bol' | 'fuel') {
  const db = getDb();
  const session = db.dotAuditSessions.find((s) => s.id === sessionId);
  if (!session) return null;
  if (db.dotSessionDocs?.[String(sessionId)]) {
    if (kind === 'bol') db.dotSessionDocs[String(sessionId)].bol = [];
    else db.dotSessionDocs[String(sessionId)].fuel = null;
  }
  if (kind === 'bol') session.bol_file = null;
  else session.fuel_file = null;
  saveDb();
  return sessionSummary(session);
}

export function listDotFindings(sessionId: number): DotAuditFinding[] {
  return getDb().dotAuditFindings.filter((f) => f.session_id === sessionId).sort((a, b) => a.id - b.id);
}

export function deleteDotSession(sessionId: number): boolean {
  const db = getDb();
  const idx = db.dotAuditSessions.findIndex((s) => s.id === sessionId);
  if (idx === -1) return false;
  db.dotAuditSessions.splice(idx, 1);
  db.dotAuditFindings = db.dotAuditFindings.filter((f) => f.session_id !== sessionId);
  db.dotAuditHistory = db.dotAuditHistory.filter((h) => h.session_id !== sessionId);
  if (db.dotSessionDocs) delete db.dotSessionDocs[String(sessionId)];
  dotJobProgress.delete(sessionId);
  activeDotRuns.delete(sessionId);
  saveDb();
  return true;
}

const CATEGORY_MAP: Record<string, [string, string]> = {
  'Driver Information': ['Daily Driver Audit', '49 CFR 395.8'],
  'Log Form (13 Fields)': ['Daily Driver Audit', '49 CFR 395.8'],
  'Event Review': ['ELD Compliance', '49 CFR 395.22, 395.24'],
  'Location Verification': ['GPS & Movement Verification', '49 CFR 395.26'],
  'HOS Compliance': ['HOS Compliance', '49 CFR 395.3, 395.5'],
  'DVIR Inspection Reports': ['DVIR / Inspection Reports', '49 CFR 396.11'],
  'PC / Yard Move': ['ELD Compliance', '49 CFR 395.28'],
  'OVERALL AUDIT': ['Daily Driver Audit', '49 CFR 395.8'],
};

function makeFinding(
  sessionId: number,
  row: AnyRecord,
  category: string,
  result: unknown,
  summaryText: unknown,
  reference: string,
  evidence: unknown[],
  description?: string
): DotAuditFinding {
  const summary = String(summaryText || 'Automated check completed; auditor review required.');
  const cls = classification(result, summary);
  return {
    id: nextId('dotFinding'),
    session_id: sessionId,
    category,
    severity: severity(result, String(row.overall || '')),
    requires_investigation: ['POTENTIAL VIOLATION', 'MISSING INFORMATION', 'REQUIRES INVESTIGATION'].includes(cls) ? 1 : 0,
    status: 'Open',
    summary,
    driver_id: String(row.driver_id || ''),
    driver_name: String(row.driver_name || 'Unknown driver'),
    vehicle_number: String(row.vehicle_number || ''),
    audit_date: String(row.date || ''),
    regulatory_reference: reference,
    classification: cls,
    description: description || summary,
    evidence_json: evidence.filter(Boolean).map(String),
    auditor_comments: '',
    resolution_status: 'OPEN',
    resolution_date: null,
  };
}

function collectDates(startDate: string, endDate: string, maxDays = 31): string[] {
  const days: string[] = [];
  let cur = startDate;
  while (cur <= endDate && days.length < maxDays) {
    days.push(cur);
    cur = addDaysIso(cur, 1);
  }
  return days;
}

async function loadOrBuildDayReport(day: string, actor: string): Promise<AnyRecord> {
  const cached = cacheGet<AnyRecord>(`audit:${day}`, 300);
  if (cached) return cached;

  const saved = loadLatestAuditRun(day);
  if (saved?.payload) {
    const filtered = filterUnassignedAuditPayload(saved.payload as AnyRecord);
    cacheSet(`audit:${day}`, filtered);
    return filtered;
  }

  const built = await buildFleetAudit(day, false);
  const filtered = filterUnassignedAuditPayload(built);
  saveAuditRun(filtered, actor);
  cacheSet(`audit:${day}`, filtered);
  return filtered;
}

export async function refreshDotSession(sessionId: number, actor: string) {
  const db = getDb();
  const session = db.dotAuditSessions.find((s) => s.id === sessionId && s.source === 'live_motive');
  if (!session) return null;

  const docs = db.dotSessionDocs?.[String(sessionId)] || { bol: [], fuel: null };
  const bolShipments = docs.bol || [];
  const fuelResult = docs.fuel || null;

  const selectedDrivers = new Set(session.driver_ids.map((id) => id.trim().toLowerCase()).filter(Boolean));
  const selectedVehicle = session.vehicle_number.trim().toLowerCase();
  const selectedCoDriver = session.co_driver.trim().toLowerCase();
  const days = collectDates(session.start_date, session.end_date, 31);

  dotJobProgress.set(sessionId, {
    state: 'running',
    completed_days: 0,
    total_days: days.length,
    current_date: days[0] || session.start_date,
    error: '',
    started_at: Date.now() / 1000,
  });

  const findings: DotAuditFinding[] = [];
  const matchedBolKeys = new Set<string>();

  for (let i = 0; i < days.length; i++) {
    if (!db.dotAuditSessions.some((s) => s.id === sessionId)) return null;
    const day = days[i];
    dotJobProgress.set(sessionId, {
      state: 'running',
      completed_days: i,
      total_days: days.length,
      current_date: day,
      error: '',
      started_at: dotJobProgress.get(sessionId)?.started_at || Date.now() / 1000,
    });

    const report = await loadOrBuildDayReport(day, actor);
    for (const row of (report.rows as AnyRecord[]) || []) {
      const rowIds = [String(row.driver_id || '').trim().toLowerCase(), String(row.driver_code || '').trim().toLowerCase()];
      if (selectedDrivers.size > 0 && !rowIds.some((id) => selectedDrivers.has(id))) continue;
      if (selectedVehicle && !String(row.vehicle_number || '').toLowerCase().includes(selectedVehicle)) continue;
      if (selectedCoDriver && !String(row.co_driver || '').toLowerCase().includes(selectedCoDriver)) continue;

      const detail = (row.report as AnyRecord) || {};
      for (const item of (detail.scorecard as AnyRecord[]) || []) {
        const label = String(item.category || 'Audit check');
        const [category, reference] = CATEGORY_MAP[label] || ['Daily Driver Audit', '49 CFR 395'];
        findings.push(makeFinding(session.id, row, category, item.result, item.summary, reference, ['Existing Motive-backed daily audit report', label]));
      }
      for (const viol of (detail.hos_violations as AnyRecord[]) || []) {
        findings.push(makeFinding(session.id, row, 'HOS Compliance', 'Fail', viol.details, '49 CFR 395.3 / applicable rule', [viol.source || 'Motive HOS record', viol.timestamp], String(viol.type || 'HOS event requires auditor review')));
      }
      for (const ev of (detail.events as AnyRecord[]) || []) {
        const lv = String(ev.check_level || '').toLowerCase();
        if (lv === 'fail' || lv === 'review' || ev.eld_issue || ev.manual) {
          findings.push(
            makeFinding(
              session.id,
              row,
              'ELD Compliance',
              lv === 'fail' ? 'Fail' : 'Review',
              ev.audit_check || 'ELD event requires review',
              '49 CFR 395.22, 395.24, 395.34',
              ['Motive ELD event', ev.time],
              'ELD event sequence or data-quality review'
            )
          );
        }
      }

      // Cross-check BOL Details & Fuel Transactions
      const docFindings = crossCheckSupportingDocsForRow(row, bolShipments, fuelResult);
      for (const df of docFindings) {
        for (const ev of df.evidence) {
          const hit = /^BOL CSV:\s*([^|]+)\|/.exec(ev);
          if (hit) matchedBolKeys.add(hit[1].trim());
        }
        findings.push(makeFinding(session.id, row, df.category, df.result, df.summary, df.reference, df.evidence, df.description));
      }
    }
  }

  // Flag any uploaded BOL shipments inside the audit period that had no matching driver/log row
  for (const sh of bolShipments) {
    const key = sh.shipment_no || '—';
    const overlaps =
      (sh.pickup_iso && sh.pickup_iso >= session.start_date && sh.pickup_iso <= session.end_date) ||
      (sh.delivery_iso && sh.delivery_iso >= session.start_date && sh.delivery_iso <= session.end_date);
    if (!overlaps || matchedBolKeys.has(key)) continue;
    findings.push(
      makeFinding(
        session.id,
        {
          driver_id: '',
          driver_name: sh.driver_raw || 'Unmatched Driver',
          vehicle_number: sh.truck || '',
          date: sh.pickup_iso || sh.delivery_iso || session.start_date,
          overall: 'Needs Review',
        },
        'BOL Verification',
        'Review',
        `BOL ${sh.bol_no || sh.shipment_no} had no matching Motive log row in this session`,
        '49 CFR 395.8(d)(11), 395.11',
        [
          `BOL CSV: ${sh.shipment_no || '—'} | BOL ${sh.bol_no || '—'}`,
          `Route: ${sh.from_location || '—'} → ${sh.to_location || '—'}`,
          `Pickup: ${sh.pickup_date || '—'} | Delivery: ${sh.delivery_date || '—'}`,
        ],
        'Verify that the driver ID, unit number, and date range match the uploaded BOL Details CSV.'
      )
    );
  }

  // Record Fuel Transactions file verification summary if report had 0 transactions
  if (fuelResult && (fuelResult.no_records_found || fuelResult.transactions.length === 0)) {
    findings.push(
      makeFinding(
        session.id,
        {
          driver_id: session.driver_ids.join(', '),
          driver_name: 'Session Supporting Document',
          vehicle_number: session.vehicle_number || '',
          date: `${session.start_date}`,
          overall: 'Compliant',
        },
        'Fuel Transaction Verification',
        'Pass',
        fuelResult.summary_note || 'Fuel Transactions report uploaded with 0 transactions found for this period.',
        '49 CFR 395.11',
        [
          session.fuel_file?.filename ? `File: ${session.fuel_file.filename}` : 'Fuel Transactions Report',
          fuelResult.date_range ? `Report Range: ${fuelResult.date_range}` : '',
        ],
        'Fuel transaction report was received and verified as having no fuel purchases recorded during the selected dates.'
      )
    );
  }

  const liveSession = db.dotAuditSessions.find((s) => s.id === sessionId);
  if (!liveSession) return null;

  db.dotAuditFindings = db.dotAuditFindings.filter((f) => f.session_id !== liveSession.id);
  db.dotAuditFindings.push(...findings);
  const ranAt = new Date().toISOString();
  liveSession.state = 'Complete';
  liveSession.last_run_at = ranAt;
  db.dotAuditHistory.push({
    id: nextId('dotHistory'),
    session_id: liveSession.id,
    action: 'Motive-backed audit + BOL & Fuel cross-check completed',
    actor,
    created_at: ranAt,
  });
  dotJobProgress.set(sessionId, {
    state: 'completed',
    completed_days: days.length,
    total_days: days.length,
    current_date: days[days.length - 1] || liveSession.end_date,
    error: '',
    started_at: dotJobProgress.get(sessionId)?.started_at || Date.now() / 1000,
  });
  saveDb();
  return sessionSummary(liveSession);
}

export function startDotSessionRefresh(sessionId: number, actor: string): { session: ReturnType<typeof sessionSummary> | null; error?: string } {
  const db = getDb();
  const session = db.dotAuditSessions.find((s) => s.id === sessionId && s.source === 'live_motive');
  if (!session) return { session: null };

  if (!session.bol_file || !session.fuel_file) {
    const missing: string[] = [];
    if (!session.bol_file) missing.push('BOL Details (CSV)');
    if (!session.fuel_file) missing.push('Fuel Transactions (PDF/CSV)');
    return {
      session: sessionSummary(session),
      error: `Upload required file(s) before running this DOT Logbook Audit: ${missing.join(' and ')}.`,
    };
  }

  if (activeDotRuns.has(sessionId)) {
    return { session: sessionSummary(session) };
  }

  const days = collectDates(session.start_date, session.end_date, 31);
  session.state = 'Running';
  dotJobProgress.set(sessionId, {
    state: 'running',
    completed_days: 0,
    total_days: days.length,
    current_date: days[0] || session.start_date,
    error: '',
    started_at: Date.now() / 1000,
  });
  saveDb();
  activeDotRuns.add(sessionId);

  void (async () => {
    try {
      await refreshDotSession(sessionId, actor);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const liveSession = getDb().dotAuditSessions.find((s) => s.id === sessionId);
      if (liveSession) {
        liveSession.state = 'Failed';
        saveDb();
      }
      const prev = dotJobProgress.get(sessionId);
      dotJobProgress.set(sessionId, {
        state: 'failed',
        completed_days: prev?.completed_days || 0,
        total_days: prev?.total_days || days.length,
        current_date: prev?.current_date || session.start_date,
        error: msg.slice(0, 300),
        started_at: prev?.started_at || Date.now() / 1000,
      });
    } finally {
      activeDotRuns.delete(sessionId);
    }
  })();

  return { session: sessionSummary(session) };
}
