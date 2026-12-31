import { parse } from 'node-html-parser';
import { config } from './config.ts';
import { motiveGetAll, todayInMotiveTz, unwrap, type AnyRecord } from './motiveClient.ts';
import { cacheGet, cacheSet, docKey, getDb, saveDb } from './store.ts';

const DOCUMENT_CONTAINER_KEYS = new Set([
  'documents', 'driver_documents', 'compliance_documents', 'licenses',
  'certifications', 'medical_cards', 'annual_reviews', 'document_records',
]);
const DOCUMENT_DATE_KEYS = [
  'expires_on', 'expiration_date', 'expiration', 'expires_at', 'expiry_date',
  'expires', 'valid_until', 'end_date',
];
const DOCUMENT_NAME_KEYS = ['document', 'document_name', 'document_type', 'type', 'name', 'title', 'label'];

export function parseExpiryDate(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number' && value > 100000000) {
    const dt = new Date(value * 1000);
    return Number.isNaN(dt.getTime()) ? null : dt.toISOString().slice(0, 10);
  }
  const text = String(value).trim();
  if (!text) return null;
  const iso = /\b(\d{4})[-/](\d{1,2})[-/](\d{1,2})\b/.exec(text);
  if (iso) {
    const y = Number(iso[1]);
    const m = Number(iso[2]);
    const d = Number(iso[3]);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d) {
      return dt.toISOString().slice(0, 10);
    }
  }
  const us = /\b(\d{1,2})[-/](\d{1,2})[-/](\d{4})\b/.exec(text);
  if (us) {
    const m = Number(us[1]);
    const d = Number(us[2]);
    const y = Number(us[3]);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d) {
      return dt.toISOString().slice(0, 10);
    }
  }
  return null;
}

function daysBetween(fromIso: string, toIso: string): number {
  const a = Date.parse(`${fromIso}T00:00:00Z`);
  const b = Date.parse(`${toIso}T00:00:00Z`);
  return Math.round((b - a) / 86400000);
}

function decodeBase64Url(data: string): string {
  const padded = data.replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(padded, 'base64').toString('utf-8');
}

function extractMessageHtml(payload: AnyRecord | undefined): string {
  const parts: AnyRecord[] = [];
  const collect = (node: AnyRecord | undefined) => {
    if (!node || typeof node !== 'object') return;
    parts.push(node);
    if (Array.isArray(node.parts)) {
      for (const child of node.parts) collect(child as AnyRecord);
    }
  };
  collect(payload);
  let fallback = '';
  for (const p of parts) {
    const b64 = p.body?.data;
    if (!b64 || typeof b64 !== 'string') continue;
    const decoded = decodeBase64Url(b64);
    if (String(p.mimeType || '').toLowerCase() === 'text/html') return decoded;
    if (!fallback) fallback = decoded;
  }
  return fallback;
}

export function parseDriverDocsEmailHtml(html: string): Array<{ driver_name: string; document: string; expires_on: string }> {
  const root = parse(html);
  const rows: Array<{ driver_name: string; document: string; expires_on: string }> = [];
  const tables = root.querySelectorAll('table');
  for (const table of tables) {
    const trs = table.querySelectorAll('tr');
    for (let i = 0; i < trs.length; i++) {
      const cells = trs[i].querySelectorAll('th, td').map((c) => c.text.replace(/\s+/g, ' ').trim());
      const lower = cells.map((c) => c.toLowerCase());
      const driverIdx = lower.indexOf('driver');
      const docIdx = lower.indexOf('document');
      const dateIdx = lower.findIndex((c) => c.includes('on') && (c.includes('expire') || c.includes('expiry')));
      if (driverIdx === -1 || docIdx === -1 || dateIdx === -1) continue;

      for (let j = i + 1; j < trs.length; j++) {
        const vals = trs[j].querySelectorAll('td, th').map((c) => c.text.replace(/\s+/g, ' ').trim());
        if (vals.length <= Math.max(driverIdx, docIdx, dateIdx)) continue;
        const driverName = vals[driverIdx];
        const documentName = vals[docIdx];
        const expiresOn = parseExpiryDate(vals[dateIdx]);
        if (!driverName || !documentName || !expiresOn) continue;
        rows.push({ driver_name: driverName, document: documentName, expires_on: expiresOn });
      }
      break;
    }
  }
  return rows;
}

export async function syncDriverDocsFromGmail(accessToken: string | undefined, force = false): Promise<AnyRecord> {
  if (!accessToken) {
    return { configured: false, status: 'authentication_required', imported_messages: 0, rows: 0 };
  }
  if (!force) {
    const cached = cacheGet<AnyRecord>('driver_docs_gmail_sync', 300);
    if (cached) return cached;
  }

  const db = getDb();
  const fetchWithTimeout = async (url: string, init: RequestInit, timeoutMs = 15_000): Promise<Response> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(url, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  };

  try {
    const listUrl = new URL('https://gmail.googleapis.com/gmail/v1/users/me/messages');
    listUrl.searchParams.set('q', config.gmailDriverDocsQuery);
    listUrl.searchParams.set('maxResults', String(config.gmailMaxMessages));
    listUrl.searchParams.set('includeSpamTrash', 'false');

    const listResp = await fetchWithTimeout(listUrl.toString(), {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
    });
    if (listResp.status === 401 || listResp.status === 403) {
      db.gmailSyncState.last_error = 'authentication_required';
      saveDb();
      return { configured: true, status: 'authentication_required', imported_messages: 0, rows: 0 };
    }
    if (!listResp.ok) {
      const errBody = await listResp.text().catch(() => '');
      throw new Error(`Gmail API returned HTTP ${listResp.status}: ${errBody.slice(0, 140)}`);
    }
    const listing = (await listResp.json()) as { messages?: Array<{ id?: string }> };
    const refs = listing.messages || [];
    const now = Date.now() / 1000;
    let imported = 0;
    let parsedRows = 0;
    let newMessageProcessed = false;
    let clearedStatuses = 0;

    const sortedExisting = [...db.driverDocMessages].sort((a, b) => b.received_at - a.received_at || b.imported_at - a.imported_at);
    const prevMsg = sortedExisting[0] || null;

    for (const ref of refs.slice(0, config.gmailMaxMessages)) {
      const msgId = String(ref.id || '').trim();
      if (!msgId) continue;
      const msgResp = await fetchWithTimeout(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(msgId)}?format=full`,
        { headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' } }
      );
      if (!msgResp.ok) {
        if (msgResp.status === 401 || msgResp.status === 403) {
          db.gmailSyncState.last_error = 'authentication_required';
          saveDb();
          return { configured: true, status: 'authentication_required', imported_messages: 0, rows: 0 };
        }
        throw new Error(`Gmail message fetch failed (HTTP ${msgResp.status})`);
      }
      const msg = (await msgResp.json()) as AnyRecord;
      const html = extractMessageHtml(msg.payload);
      const rows = parseDriverDocsEmailHtml(html);
      const receivedAt = Number(msg.internalDate || 0) / 1000;
      const headers = (msg.payload?.headers as Array<{ name?: string; value?: string }>) || [];
      const subject = headers.find((h) => String(h.name || '').toLowerCase() === 'subject')?.value || '';

      const existingIdx = db.driverDocMessages.findIndex((m) => m.message_id === msgId);
      const entry = { message_id: msgId, received_at: receivedAt, subject, rows, imported_at: now };
      if (existingIdx >= 0) db.driverDocMessages[existingIdx] = entry;
      else db.driverDocMessages.push(entry);

      if (!prevMsg || (msgId !== prevMsg.message_id && receivedAt >= prevMsg.received_at)) {
        newMessageProcessed = true;
      }
      imported += 1;
      parsedRows += rows.length;
    }

    db.driverDocMessages.sort((a, b) => b.received_at - a.received_at || b.imported_at - a.imported_at);
    if (db.driverDocMessages.length > 5) db.driverDocMessages = db.driverDocMessages.slice(0, 5);

    if (newMessageProcessed) {
      for (const st of Object.values(db.driverDocRenewalStatuses)) {
        if (st.status === 'UPDATED' || st.status === 'ON HOLD') {
          st.status = '';
          st.note = '';
          st.cleared_at = now;
          clearedStatuses += 1;
        }
      }
    }

    db.gmailSyncState = { last_successful_sync: now, last_error: '' };
    saveDb();

    const summary = {
      configured: true,
      status: 'connected',
      imported_messages: imported,
      rows: parsedRows,
      new_message_processed: newMessageProcessed,
      cleared_statuses: clearedStatuses,
      last_sync: now,
      query: config.gmailDriverDocsQuery,
    };
    cacheSet('driver_docs_gmail_sync', summary);
    return summary;
  } catch (err) {
    db.gmailSyncState.last_error = err instanceof Error ? err.message.slice(0, 200) : 'sync_failed';
    saveDb();
    return {
      configured: true,
      status: 'sync_failed',
      imported_messages: 0,
      rows: 0,
      error: db.gmailSyncState.last_error,
    };
  }
}

function classifyDocumentRows(rows: Array<{ driver_name: string; document: string; expires_on: string }>) {
  const today = todayInMotiveTz();
  const seen = new Set<string>();
  const out: AnyRecord[] = [];
  for (const row of rows) {
    const expiry = parseExpiryDate(row.expires_on);
    if (!expiry) continue;
    const daysLeft = daysBetween(today, expiry);
    if (daysLeft > 30) continue;
    const id = `${row.driver_name.toLowerCase()}|${row.document.toLowerCase()}|${expiry}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({
      driver_name: row.driver_name,
      document: row.document,
      expires_on: expiry,
      days_left: daysLeft,
      status: daysLeft < 0 ? 'Expired' : 'Expiring soon',
    });
  }
  out.sort((a, b) => a.expires_on.localeCompare(b.expires_on) || a.driver_name.toLowerCase().localeCompare(b.driver_name.toLowerCase()));
  return out;
}

function extractDocsFromProfile(profile: AnyRecord): Array<{ driver_name: string; document: string; expires_on: string }> {
  const unwrapped = unwrap(profile, 'user');
  const driverName = `${unwrapped.first_name || ''} ${unwrapped.last_name || ''}`.trim() || String(unwrapped.name || unwrapped.username || 'Unknown driver');
  const rows: Array<{ driver_name: string; document: string; expires_on: string }> = [];
  const seen = new Set<object>();

  const walk = (val: unknown, fallback: string, inContainer: boolean) => {
    if (Array.isArray(val)) {
      val.forEach((it) => walk(it, fallback, inContainer));
      return;
    }
    if (!val || typeof val !== 'object') return;
    const obj = val as AnyRecord;
    const expiryKey = DOCUMENT_DATE_KEYS.find((k) => obj[k] !== null && obj[k] !== undefined && obj[k] !== '');
    if (expiryKey && (inContainer || DOCUMENT_NAME_KEYS.some((k) => k in obj)) && !seen.has(obj)) {
      seen.add(obj);
      const expiry = parseExpiryDate(obj[expiryKey]);
      if (expiry) {
        let name = fallback;
        for (const k of DOCUMENT_NAME_KEYS) {
          if (obj[k]) {
            const raw = typeof obj[k] === 'object' ? obj[k].name || obj[k].title || obj[k].type : obj[k];
            if (raw) {
              name = String(raw).replace(/_/g, ' ').trim().replace(/\b\w/g, (c) => c.toUpperCase());
              break;
            }
          }
        }
        rows.push({ driver_name: driverName, document: name, expires_on: expiry });
      }
    }
    for (const [k, child] of Object.entries(obj)) {
      if (DOCUMENT_DATE_KEYS.includes(k)) continue;
      const isCont = DOCUMENT_CONTAINER_KEYS.has(k.toLowerCase());
      walk(child, isCont ? fallback : k.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()), inContainer || isCont);
    }
  };
  walk(unwrapped, 'Driver document', false);
  return rows;
}

export async function getDriverDocsExpiryPayload(gmailAccessToken: string | undefined, forceRefresh: boolean): Promise<AnyRecord> {
  const emailSync = await syncDriverDocsFromGmail(gmailAccessToken, forceRefresh);
  const db = getDb();

  let rows: AnyRecord[] | null = null;
  let source = 'Gmail Driver Docs Expiry emails';
  let driversScanned = 0;

  if (db.driverDocMessages.length > 0) {
    const latestMsg = db.driverDocMessages[0];
    const dedup = new Set<string>();
    const rawRows: Array<{ driver_name: string; document: string; expires_on: string }> = [];
    for (const r of latestMsg.rows) {
      const k = `${r.driver_name.toLowerCase()}|${r.document.toLowerCase()}`;
      if (!dedup.has(k)) {
        dedup.add(k);
        rawRows.push(r);
      }
    }
    rows = classifyDocumentRows(rawRows);
    driversScanned = new Set(rows.map((r) => r.driver_name)).size;
    source = emailSync.configured ? 'Gmail Driver Docs Expiry emails' : 'Gmail Driver Docs Expiry emails (saved)';
  } else if (emailSync.configured) {
    rows = [];
    driversScanned = 0;
  }

  if (rows === null) {
    let profiles = forceRefresh ? null : cacheGet<AnyRecord[]>('driver_docs_expiry_profiles', 300);
    if (!profiles && config.motiveConfigured) {
      const [active, deactivated] = await Promise.all([
        motiveGetAll('/v1/users', 'users', 'user', { role: 'driver', status: 'active' }, { maxPages: 10 }),
        motiveGetAll('/v1/users', 'users', 'user', { role: 'driver', status: 'deactivated' }, { maxPages: 10 }),
      ]);
      const uniq = new Map<string, AnyRecord>();
      for (const p of [...active, ...deactivated]) {
        const up = unwrap(p, 'user');
        const id = up.id !== undefined ? String(up.id) : Math.random().toString();
        if (!uniq.has(id)) uniq.set(id, up);
      }
      profiles = [...uniq.values()];
      cacheSet('driver_docs_expiry_profiles', profiles);
    }
    if (profiles) {
      rows = classifyDocumentRows(profiles.flatMap(extractDocsFromProfile));
      source = 'Motive driver profiles';
      driversScanned = profiles.length;
    } else {
      rows = [];
      source = 'Gmail not connected';
    }
  }

  // Detect new drivers vs prior message
  const newDriverKeys = new Set<string>();
  if (source.startsWith('Gmail Driver Docs Expiry emails') && db.driverDocMessages.length >= 2) {
    const latestKeys = new Set(db.driverDocMessages[0].rows.map((r) => docKey(r.driver_name)));
    const prevKeys = new Set(db.driverDocMessages[1].rows.map((r) => docKey(r.driver_name)));
    for (const k of latestKeys) if (!prevKeys.has(k)) newDriverKeys.add(k);
  }

  const decorated: AnyRecord[] = rows.map((row) => {
    const dk = docKey(row.driver_name);
    const ck = docKey(row.document);
    const history = db.driverDocReminders
      .filter((r) => r.driver_name_key === dk && r.document_key === ck)
      .sort((a, b) => a.reminder_number - b.reminder_number)
      .map((r) => ({ reminder_number: r.reminder_number, sent_at: r.sent_at, sender: r.sent_by, note: r.note }));
    const renewal = db.driverDocRenewalStatuses[`${dk}||${ck}`] || { status: '', note: '' };
    return {
      ...row,
      is_new_driver: newDriverKeys.has(dk),
      reminder_history: history,
      reminder_count: history.length,
      renewal_status: renewal.status,
      renewal_note: renewal.note,
    };
  });

  const gmailStatus = !gmailAccessToken
    ? { code: 'authentication_required', label: 'Gmail Permission Needed', last_successful_sync: db.gmailSyncState.last_successful_sync }
    : emailSync.status === 'connected'
      ? { code: 'connected', label: 'Connected', last_successful_sync: db.gmailSyncState.last_successful_sync }
      : emailSync.status === 'authentication_required'
        ? { code: 'authentication_required', label: 'Reconnect Required', last_successful_sync: db.gmailSyncState.last_successful_sync }
        : { code: 'sync_failed', label: 'Sync Failed', last_successful_sync: db.gmailSyncState.last_successful_sync };

  return {
    today: todayInMotiveTz(),
    window_days: 30,
    drivers_scanned: driversScanned,
    documents: decorated,
    expired: decorated.filter((r) => r.status === 'Expired'),
    expiring: decorated.filter((r) => r.status === 'Expiring soon'),
    source,
    new_driver_names: [...new Set(decorated.filter((r) => r.is_new_driver).map((r) => r.driver_name))].sort((a, b) => a.localeCompare(b)),
    email_sync: emailSync,
    gmail_status: gmailStatus,
  };
}
