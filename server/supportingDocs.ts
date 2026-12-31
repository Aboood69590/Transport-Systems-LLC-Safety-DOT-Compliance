import { extractText } from 'unpdf';
import { normName } from './auditEngine.ts';
import type { AnyRecord } from './motiveClient.ts';

export interface BolShipmentRecord {
  shipment_no: string;
  bol_no: string;
  driver_raw: string;
  driver_norm: string;
  pickup_date: string;
  pickup_iso: string | null;
  from_location: string;
  delivery_date: string;
  delivery_iso: string | null;
  to_location: string;
  truck: string;
  trailer: string;
  customer_ref: string;
  customer_name: string;
  status: string;
}

export interface FuelTransactionRecord {
  tx_date: string;
  tx_time: string;
  driver_raw: string;
  driver_norm: string;
  truck: string;
  location: string;
  city_state: string;
  merchant: string;
  gallons: number | null;
  amount: number | null;
  raw_line: string;
}

export interface FuelParseResult {
  no_records_found: boolean;
  date_range: string;
  carrier: string;
  summary_note: string;
  transactions: FuelTransactionRecord[];
}

export interface BolFileMeta {
  filename: string;
  uploaded_at: string;
  uploaded_by: string;
  row_count: number;
  date_min: string | null;
  date_max: string | null;
}

export interface FuelFileMeta {
  filename: string;
  uploaded_at: string;
  uploaded_by: string;
  row_count: number;
  no_records_found: boolean;
  date_range: string;
  summary_note: string;
}

// RFC-4180 CSV parser (handles quoted commas, escaped quotes, CRLF, BOM)
export function parseCsv(input: string): Record<string, string>[] {
  const text = input.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i += 1;
      row.push(field.trim());
      field = '';
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
    } else if (ch === '\n') {
      row.push(field.trim());
      field = '';
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((c) => c !== '')) rows.push(row);

  if (rows.length < 2) return [];
  const headers = rows[0].map((h) => h.trim());
  const out: Record<string, string>[] = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    const obj: Record<string, string> = {};
    for (let j = 0; j < headers.length; j++) {
      obj[headers[j]] = (r[j] ?? '').trim();
    }
    out.push(obj);
  }
  return out;
}

function pickField(record: Record<string, string>, patterns: RegExp[]): string {
  const entries = Object.entries(record);
  for (const pat of patterns) {
    const hit = entries.find(([k]) => pat.test(k.trim()));
    if (hit && hit[1]) return hit[1].trim();
  }
  return '';
}

function parseUsOrIsoDate(raw: string): string | null {
  const s = String(raw || '').trim();
  if (!s) return null;
  const iso = /\b(\d{4})[-/](\d{1,2})[-/](\d{1,2})\b/.exec(s);
  if (iso) {
    const y = Number(iso[1]);
    const m = Number(iso[2]);
    const d = Number(iso[3]);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d) {
      return dt.toISOString().slice(0, 10);
    }
  }
  const us = /\b(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})\b/.exec(s);
  if (us) {
    const m = Number(us[1]);
    const d = Number(us[2]);
    let y = Number(us[3]);
    if (y < 100) y += 2000;
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d) {
      return dt.toISOString().slice(0, 10);
    }
  }
  return null;
}

function cleanDriverName(raw: string): string {
  return String(raw || '')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeBolToken(value: string): string {
  const cleaned = String(value || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  return cleaned.replace(/^0+/, '') || cleaned;
}

export function parseBolCsv(buffer: Buffer): { records: BolShipmentRecord[]; dateMin: string | null; dateMax: string | null } {
  const text = buffer.toString('utf-8');
  const parsed = parseCsv(text);
  if (!parsed.length) {
    throw new Error('BOL Details CSV contains no shipment rows. Verify the file has a header row and at least one shipment.');
  }
  const headers = Object.keys(parsed[0] || {});
  const hasBolOrShipment = headers.some((h) => /bol|shipment|pickup|delivery/i.test(h));
  if (!hasBolOrShipment) {
    throw new Error('This CSV does not look like a BOL Details / Shipments report. Expected columns such as Shipment No#, Bol No#, Pickup Date, Delivery Date, Truck, or Trailer.');
  }

  const records: BolShipmentRecord[] = [];
  const dates: string[] = [];

  for (const row of parsed) {
    const shipmentNo = pickField(row, [/^shipment\s*no/i, /shipment/i]);
    const bolNo = pickField(row, [/^bol\s*no/i, /\bbol\b/i, /shipping\s*doc/i, /bill\s*of\s*lading/i]);
    const driverRaw = pickField(row, [/^driver$/i, /driver\s*name/i, /driver/i]);
    const pickupDate = pickField(row, [/^pickup\s*date/i, /pickup/i, /origin\s*date/i]);
    const fromLoc = pickField(row, [/^from\s*location/i, /from/i, /origin/i, /shipper/i]);
    const deliveryDate = pickField(row, [/^delivery\s*date/i, /delivery/i, /dest.*date/i]);
    const toLoc = pickField(row, [/^to\s*location/i, /to\s*loc/i, /destination/i, /consignee/i]);
    const truck = pickField(row, [/^truck$/i, /unit/i, /vehicle/i, /tractor/i]);
    const trailer = pickField(row, [/^trailer$/i, /asset/i]);
    const customerRef = pickField(row, [/customer\s*ref/i, /ref/i]);
    const customerName = pickField(row, [/customer\s*name/i, /customer/i, /broker/i]);
    const status = pickField(row, [/^status$/i]);

    const pickupIso = parseUsOrIsoDate(pickupDate);
    const deliveryIso = parseUsOrIsoDate(deliveryDate);
    if (pickupIso) dates.push(pickupIso);
    if (deliveryIso) dates.push(deliveryIso);

    if (!shipmentNo && !bolNo && !pickupIso && !deliveryIso) continue;
    records.push({
      shipment_no: shipmentNo,
      bol_no: bolNo,
      driver_raw: driverRaw,
      driver_norm: normName(cleanDriverName(driverRaw)),
      pickup_date: pickupDate,
      pickup_iso: pickupIso,
      from_location: fromLoc,
      delivery_date: deliveryDate,
      delivery_iso: deliveryIso,
      to_location: toLoc,
      truck: truck.replace(/\.0+$/, '').trim(),
      trailer: trailer.replace(/\.0+$/, '').trim(),
      customer_ref: customerRef,
      customer_name: customerName,
      status,
    });
  }

  if (!records.length) {
    throw new Error('No valid shipment/BOL records could be parsed from the uploaded CSV.');
  }

  dates.sort();
  return {
    records,
    dateMin: dates[0] || null,
    dateMax: dates[dates.length - 1] || null,
  };
}

function parseNumberOrNull(raw: string): number | null {
  const cleaned = String(raw || '').replace(/[$,\s]/g, '');
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function parseFuelCsv(buffer: Buffer): FuelParseResult {
  const text = buffer.toString('utf-8');
  if (/no\s+record\s+(was\s+)?found|no\s+transactions?\s+found/i.test(text)) {
    return {
      no_records_found: true,
      date_range: '',
      carrier: '',
      summary_note: 'No fuel transactions found in the uploaded CSV report.',
      transactions: [],
    };
  }
  const rows = parseCsv(text);
  const transactions: FuelTransactionRecord[] = [];
  for (const r of rows) {
    const dateRaw = pickField(r, [/trans.*date/i, /^date$/i, /post.*date/i, /date/i]);
    const txDate = parseUsOrIsoDate(dateRaw);
    if (!txDate) continue;
    const txTime = pickField(r, [/trans.*time/i, /^time$/i]) || (/(\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AP]M)?)/i.exec(dateRaw)?.[1] || '');
    const driverRaw = pickField(r, [/driver\s*name/i, /^driver$/i, /card\s*holder/i]);
    const truck = pickField(r, [/^truck$/i, /unit/i, /vehicle/i]).replace(/\.0+$/, '').trim();
    const city = pickField(r, [/^city$/i]);
    const state = pickField(r, [/^state$/i, /prov/i]);
    const location = pickField(r, [/location/i, /address/i, /site/i]);
    const merchant = pickField(r, [/merchant/i, /vendor/i, /station/i, /store/i]);
    const gallons = parseNumberOrNull(pickField(r, [/gallons?/i, /qty/i, /quantity/i, /volume/i]));
    const amount = parseNumberOrNull(pickField(r, [/amount/i, /total/i, /cost/i, /net/i]));
    const cityState = [city, state].filter(Boolean).join(', ') || location;

    transactions.push({
      tx_date: txDate,
      tx_time: txTime,
      driver_raw: driverRaw,
      driver_norm: normName(cleanDriverName(driverRaw)),
      truck,
      location: location || cityState,
      city_state: cityState,
      merchant,
      gallons,
      amount,
      raw_line: `${txDate} ${txTime} ${truck ? `Unit ${truck}` : ''} ${merchant} ${cityState}`.trim(),
    });
  }

  return {
    no_records_found: transactions.length === 0,
    date_range: '',
    carrier: '',
    summary_note: transactions.length
      ? `Parsed ${transactions.length} fuel transaction(s) from CSV.`
      : 'Fuel CSV uploaded with 0 parsed fuel transactions.',
    transactions,
  };
}

function parseFuelPdfText(rawText: string): FuelParseResult {
  const text = String(rawText || '').replace(/\r/g, '\n');
  const startMatch = /Start\s*Date\s*:?\s*(\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{2,4})/i.exec(text);
  const endMatch = /End\s*Date\s*:?\s*(\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{2,4})/i.exec(text);
  const carrierMatch = /Carrier\s*:?\s*([^\n]+?)(?:\s+Contract|\s+Carrier\s*Id|\n|$)/i.exec(text);
  const dateRange = startMatch && endMatch ? `${startMatch[1]} to ${endMatch[1]}` : '';
  const carrier = carrierMatch ? carrierMatch[1].trim() : '';

  if (/sorry,?\s*no\s+record\s+(was\s+)?found|no\s+transactions?\s+found/i.test(text)) {
    return {
      no_records_found: true,
      date_range: dateRange,
      carrier,
      summary_note: `Report confirmed no fuel transactions found${dateRange ? ` for ${dateRange}` : ''}.`,
      transactions: [],
    };
  }

  const lines = text.split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const transactions: FuelTransactionRecord[] = [];
  const lineDateRe = /\b(\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{2,4})\b/;
  const cityStateRe = /\b([A-Za-z][A-Za-z .'-]{2,25}),?\s+([A-Z]{2})\b/;
  const timeRe = /\b(\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AP]M)?)\b/i;
  const amountRe = /\$\s*(\d{1,4}(?:,\d{3})*(?:\.\d{2}))/;
  const headerSkipRe = /^(start\s*date|end\s*date|transaction\s*report|carrier|contract|page\s+\d+|totals?\b)/i;

  for (const line of lines) {
    if (headerSkipRe.test(line)) continue;
    const dm = lineDateRe.exec(line);
    if (!dm) continue;
    const txDate = parseUsOrIsoDate(dm[1]);
    if (!txDate) continue;
    // Ignore report print timestamps unless line contains fuel/location/money cues
    const cs = cityStateRe.exec(line);
    const amt = amountRe.exec(line);
    if (!cs && !amt && !/fuel|diesel|def|gal|pilot|loves|flying\s*j|ta\s|petro|speedway/i.test(line)) {
      continue;
    }
    const tm = timeRe.exec(line);
    const unitMatch = /\b(?:unit|trk|truck|#)\s*[:#]?\s*(\d{2,6})\b/i.exec(line);
    const galMatch = /\b(\d{1,3}(?:\.\d{1,3})?)\s*(?:gal|gals|gallons?)\b/i.exec(line);

    transactions.push({
      tx_date: txDate,
      tx_time: tm ? tm[1] : '',
      driver_raw: '',
      driver_norm: '',
      truck: unitMatch ? unitMatch[1] : '',
      location: cs ? `${cs[1].trim()}, ${cs[2]}` : line.slice(0, 80),
      city_state: cs ? `${cs[1].trim()}, ${cs[2]}` : '',
      merchant: '',
      gallons: galMatch ? Number(galMatch[1]) : null,
      amount: amt ? Number(amt[1].replace(/,/g, '')) : null,
      raw_line: line.slice(0, 220),
    });
  }

  return {
    no_records_found: transactions.length === 0,
    date_range: dateRange,
    carrier,
    summary_note: transactions.length
      ? `Parsed ${transactions.length} fuel transaction(s) from PDF${dateRange ? ` (${dateRange})` : ''}.`
      : `PDF uploaded and checked${dateRange ? ` (${dateRange})` : ''}; 0 transaction rows detected.`,
    transactions,
  };
}

export async function parseFuelFile(buffer: Buffer, filename: string): Promise<FuelParseResult> {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.csv')) {
    return parseFuelCsv(buffer);
  }
  if (!lower.endsWith('.pdf')) {
    throw new Error('Fuel Transactions file must be a PDF or CSV.');
  }
  const { text } = await extractText(new Uint8Array(buffer), { mergePages: true });
  return parseFuelPdfText(Array.isArray(text) ? text.join('\n') : String(text || ''));
}

function driverNamesCompatible(aNorm: string, bNorm: string): boolean {
  if (!aNorm || !bNorm) return false;
  if (aNorm === bNorm) return true;
  const aTokens = aNorm.split(' ').filter((t) => t.length > 1);
  const bTokens = bNorm.split(' ').filter((t) => t.length > 1);
  if (!aTokens.length || !bTokens.length) return false;
  const overlap = aTokens.filter((t) => bTokens.includes(t));
  return overlap.length >= Math.min(2, aTokens.length, bTokens.length);
}

function extractShippingDocsText(row: AnyRecord): string {
  const form13 = ((row.report?.form_13 as AnyRecord[]) || []);
  const shipField = form13.find((f) => /shipping\s*doc/i.test(String(f.field || '')));
  const parts: string[] = [];
  if (shipField?.value && shipField.value !== '—') parts.push(String(shipField.value));
  for (const [k, v] of ((row.report?.form_raw as Array<[string, string]>) || [])) {
    if (/shipping|bol|bill_of_lading/i.test(k) && v) parts.push(String(v));
  }
  return parts.join(' ');
}

function parseClockMinutes(raw: string): number | null {
  const m = /\b(\d{1,2}):(\d{2})(?::\d{2})?\s*([AP]M)?\b/i.exec(raw || '');
  if (!m) return null;
  let hh = Number(m[1]);
  const mm = Number(m[2]);
  const ampm = (m[3] || '').toUpperCase();
  if (ampm === 'PM' && hh < 12) hh += 12;
  if (ampm === 'AM' && hh === 12) hh = 0;
  if (hh > 23 || mm > 59) return null;
  return hh * 60 + mm;
}

export interface RawSupportingFinding {
  category: 'BOL Verification' | 'Fuel Transaction Verification';
  result: 'Pass' | 'Review' | 'Fail';
  summary: string;
  description: string;
  reference: string;
  evidence: string[];
}

export function crossCheckSupportingDocsForRow(
  row: AnyRecord,
  bolShipments: BolShipmentRecord[],
  fuelResult: FuelParseResult | null
): RawSupportingFinding[] {
  const findings: RawSupportingFinding[] = [];
  const rowDate = String(row.date || '');
  const rowDriverNorm = normName(row.driver_name);
  const rowVehicles = new Set<string>(
    [String(row.vehicle_number || ''), ...((row.vehicles as string[]) || [])]
      .flatMap((v) => v.split(','))
      .map((v) => v.trim().toLowerCase())
      .filter((v) => v && v !== 'unassigned')
  );
  const rowAssets = new Set<string>(
    ((row.assets as string[]) || []).map((a) => a.trim().toLowerCase()).filter(Boolean)
  );
  const shippingText = extractShippingDocsText(row);
  const shippingNorm = normalizeBolToken(shippingText);

  // 1) Cross-check BOL Shipments for this driver & date
  for (const sh of bolShipments) {
    const driverMatch = sh.driver_norm ? driverNamesCompatible(sh.driver_norm, rowDriverNorm) : false;
    const truckMatch = sh.truck ? rowVehicles.has(sh.truck.toLowerCase()) : false;
    if (!driverMatch && !truckMatch) continue;

    const isPickup = sh.pickup_iso === rowDate;
    const isDelivery = sh.delivery_iso === rowDate;
    const inTransit = Boolean(sh.pickup_iso && sh.delivery_iso && rowDate > sh.pickup_iso && rowDate < sh.delivery_iso);
    if (!isPickup && !isDelivery && !inTransit) continue;

    const phase = isPickup && isDelivery ? 'Pickup & Delivery' : isPickup ? 'Pickup' : isDelivery ? 'Delivery' : 'In Transit';
    const label = `${sh.shipment_no || 'Shipment'} / BOL ${sh.bol_no || '—'} (${phase})`;
    const evidence = [
      `BOL CSV: ${sh.shipment_no || '—'} | BOL ${sh.bol_no || '—'}`,
      `Route: ${sh.from_location || '—'} → ${sh.to_location || '—'}`,
      `Equipment: Truck ${sh.truck || '—'}, Trailer ${sh.trailer || '—'}`,
      `Motive Shipping Docs: ${shippingText || '(empty)'}`,
    ];

    if (!row.has_log && (isPickup || isDelivery)) {
      findings.push({
        category: 'BOL Verification',
        result: 'Fail',
        summary: `Missing daily log on ${phase} date for ${label}`,
        description: `BOL Details shows active ${phase.toLowerCase()} for ${sh.driver_raw || row.driver_name} on ${rowDate} (${sh.from_location} → ${sh.to_location}), but no Motive daily log was returned.`,
        reference: '49 CFR 395.8(a), 395.11',
        evidence,
      });
      continue;
    }

    const bolNorm = normalizeBolToken(sh.bol_no);
    const bolMatched = Boolean(
      bolNorm &&
        (shippingNorm.includes(bolNorm) ||
          (sh.customer_ref && shippingNorm.includes(normalizeBolToken(sh.customer_ref))) ||
          (sh.shipment_no && shippingNorm.includes(normalizeBolToken(sh.shipment_no))))
    );

    if (bolNorm && !bolMatched) {
      findings.push({
        category: 'BOL Verification',
        result: 'Fail',
        summary: `BOL ${sh.bol_no} not found on Motive log Shipping Documents (${phase})`,
        description: `${label} is missing or differs from the log form Shipping Documents field ("${shippingText || 'blank'}").`,
        reference: '49 CFR 395.8(d)(11)',
        evidence,
      });
    } else if (bolNorm && bolMatched) {
      findings.push({
        category: 'BOL Verification',
        result: 'Pass',
        summary: `BOL ${sh.bol_no} verified on Motive log (${phase})`,
        description: `Shipment ${sh.shipment_no} matches the Motive log Shipping Documents field for ${rowDate}.`,
        reference: '49 CFR 395.8(d)(11)',
        evidence,
      });
    }

    if (sh.truck && rowVehicles.size > 0 && !rowVehicles.has(sh.truck.toLowerCase())) {
      findings.push({
        category: 'BOL Verification',
        result: 'Review',
        summary: `Truck mismatch on ${label}: BOL lists ${sh.truck}, log shows ${[...rowVehicles].join(', ')}`,
        description: `Verify assigned power unit for ${sh.shipment_no} on ${rowDate}.`,
        reference: '49 CFR 395.8(d)(4)',
        evidence,
      });
    }

    if (sh.trailer && (isPickup || isDelivery) && !rowAssets.has(sh.trailer.toLowerCase())) {
      findings.push({
        category: 'BOL Verification',
        result: 'Review',
        summary: `Trailer ${sh.trailer} from BOL not listed on Motive log assets (${phase})`,
        description: `Log assets recorded: ${[...rowAssets].join(', ') || '(none)'}. Verify trailer number entered on the daily log.`,
        reference: '49 CFR 395.8(d)(4)',
        evidence,
      });
    }
  }

  // 2) Cross-check Fuel Transactions for this driver/truck & date
  if (fuelResult && fuelResult.transactions.length > 0) {
    const events = ((row.report?.events as AnyRecord[]) || []);
    const allLocText = events.map((e) => `${e.recorded_location || ''} ${e.matched_gps || ''}`).join(' ').toLowerCase();

    for (const tx of fuelResult.transactions) {
      if (tx.tx_date !== rowDate) continue;
      const driverOk = tx.driver_norm ? driverNamesCompatible(tx.driver_norm, rowDriverNorm) : false;
      const truckOk = tx.truck ? rowVehicles.has(tx.truck.toLowerCase()) : false;
      if (tx.driver_norm && !driverOk && !truckOk) continue;
      if (!tx.driver_norm && tx.truck && !truckOk) continue;

      const evidence = [
        `Fuel Report: ${tx.raw_line}`,
        tx.gallons !== null ? `Gallons: ${tx.gallons}` : '',
        tx.amount !== null ? `Amount: $${tx.amount.toFixed(2)}` : '',
        tx.city_state ? `Location: ${tx.city_state}` : '',
      ].filter(Boolean);

      if (!row.has_log) {
        findings.push({
          category: 'Fuel Transaction Verification',
          result: 'Fail',
          summary: `Fuel purchase recorded on ${rowDate} with no daily log`,
          description: `Fuel transaction at ${tx.city_state || tx.location} found, but no Motive daily log exists for ${rowDate}.`,
          reference: '49 CFR 395.8, 395.11',
          evidence,
        });
        continue;
      }

      // Check duty status near transaction time if clock time is known
      const txMin = parseClockMinutes(tx.tx_time);
      let statusWarning = '';
      if (txMin !== null && events.length > 0) {
        let bestEvent: AnyRecord | null = null;
        for (const ev of events) {
          const evDate = new Date(String(ev.time || ''));
          if (Number.isNaN(evDate.getTime())) continue;
          const evMin = evDate.getHours() * 60 + evDate.getMinutes();
          if (evMin <= txMin) bestEvent = ev;
        }
        if (bestEvent) {
          const st = String(bestEvent.status || '').toUpperCase();
          if (st.includes('OFF') || st.includes('SLEEPER')) {
            statusWarning = `Driver log showed ${bestEvent.status} around ${tx.tx_time}.`;
          }
        }
      }

      const cityToken = tx.city_state.split(',')[0]?.trim().toLowerCase() || '';
      const locMatched = !cityToken || allLocText.includes(cityToken);

      if (statusWarning) {
        findings.push({
          category: 'Fuel Transaction Verification',
          result: 'Fail',
          summary: `Fueling at ${tx.city_state || tx.location} during ${tx.tx_time} conflicts with duty status`,
          description: `${statusWarning} Fueling must be logged On-Duty (Not Driving).`,
          reference: '49 CFR 395.8(e), 395.2',
          evidence,
        });
      } else if (!locMatched) {
        findings.push({
          category: 'Fuel Transaction Verification',
          result: 'Review',
          summary: `Fuel location (${tx.city_state}) not matched on ${rowDate} log/GPS locations`,
          description: `Review ELD event locations and GPS trail against fuel purchase location.`,
          reference: '49 CFR 395.8, 395.11',
          evidence,
        });
      } else {
        findings.push({
          category: 'Fuel Transaction Verification',
          result: 'Pass',
          summary: `Fuel transaction verified (${tx.city_state || tx.location})`,
          description: `Fuel purchase matches date and recorded location on Motive log.`,
          reference: '49 CFR 395.11',
          evidence,
        });
      }
    }
  }

  return findings;
}
