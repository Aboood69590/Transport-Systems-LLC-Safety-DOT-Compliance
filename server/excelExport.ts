import ExcelJS from 'exceljs';
import type { AnyRecord } from './motiveClient.ts';
import type { DotAuditFinding } from './store.ts';

function styleHeaderRow(sheet: ExcelJS.Worksheet, bgHex = '162849', freezeRow = 1) {
  const row = sheet.getRow(1);
  row.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${bgHex}` } };
  });
  sheet.views = [{ state: 'frozen', ySplit: freezeRow }];
  sheet.columns.forEach((col) => {
    let maxLen = 12;
    col.eachCell?.({ includeEmpty: false }, (cell) => {
      const len = String(cell.value ?? '').length;
      if (len > maxLen) maxLen = len;
    });
    col.width = Math.min(55, maxLen + 3);
  });
}

export async function buildAuditExcelBuffer(payload: AnyRecord, targetDate: string): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const summaryWs = wb.addWorksheet('Fleet Summary');
  summaryWs.addRow(['Transport Systems LLC - Daily ELD Audit', targetDate]);
  summaryWs.addRow(['Metric', 'Value']);
  for (const [k, v] of Object.entries((payload.summary as AnyRecord) || {})) {
    summaryWs.addRow([k.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()), String(v ?? '')]);
  }
  styleHeaderRow(summaryWs, '1E293B', 2);

  const driverWs = wb.addWorksheet('Driver Audit');
  driverWs.addRow(['Driver ID', 'Driver Code', 'Driver Name', 'Date', 'Vehicle', 'Co-Driver', 'Log Form', 'Events', 'GPS', 'HOS', 'DVIR', 'PC / YM', 'Overall']);
  const findingsWs = wb.addWorksheet('Audit Findings');
  findingsWs.addRow(['Driver', 'Driver ID', 'Category', 'Result', 'Details']);
  const eventsWs = wb.addWorksheet('Events');
  eventsWs.addRow(['Driver', 'Driver ID', 'Event Time', 'Status', 'Duration', 'Location', 'Matched GPS', 'Audit Check', 'Level']);
  const formWs = wb.addWorksheet('Log Form');
  formWs.addRow(['Driver', 'Driver ID', 'Field', 'Value', 'Status', 'Finding']);
  const hosWs = wb.addWorksheet('HOS Findings');
  hosWs.addRow(['Driver', 'Driver ID', 'Rule', 'Timestamp', 'Details', 'Source']);
  const dvirWs = wb.addWorksheet('DVIR');
  dvirWs.addRow(['Driver', 'Driver ID', 'Type', 'Date/Time', 'Vehicle', 'Odometer', 'Status', 'Defects / Notes', 'Audit Check']);

  for (const row of (payload.rows as AnyRecord[]) || []) {
    const rep = (row.report as AnyRecord) || {};
    const pc = (rep.pc_ym as AnyRecord) || {};
    driverWs.addRow([
      row.driver_id, row.driver_code, row.driver_name, row.date,
      row.vehicle_number, row.co_driver, row.log_form, row.events,
      row.gps_location, row.hos, row.dvir, pc.combined_status || '', row.overall,
    ]);
    for (const f of (rep.scorecard as AnyRecord[]) || []) {
      if (!['Pass', 'N/A'].includes(String(f.result))) {
        findingsWs.addRow([row.driver_name, row.driver_id, f.category, f.result, f.summary]);
      }
    }
    for (const ev of (rep.events as AnyRecord[]) || []) {
      eventsWs.addRow([row.driver_name, row.driver_id, ev.time, ev.status, ev.duration, ev.recorded_location, ev.matched_gps, ev.audit_check, ev.check_level]);
    }
    for (const f of (rep.form_13 as AnyRecord[]) || []) {
      formWs.addRow([row.driver_name, row.driver_id, f.field, f.value, f.status, f.finding]);
    }
    for (const v of (rep.hos_violations as AnyRecord[]) || []) {
      hosWs.addRow([row.driver_name, row.driver_id, v.type, v.timestamp, v.details, v.source]);
    }
    for (const d of (rep.dvirs as AnyRecord[]) || []) {
      dvirWs.addRow([row.driver_name, row.driver_id, d.type, d.datetime, d.vehicle, d.odometer, d.status, d.notes, d.audit_check]);
    }
  }

  for (const ws of [driverWs, findingsWs, eventsWs, formWs, hosWs, dvirWs]) {
    styleHeaderRow(ws, '1E293B', 1);
  }
  const ab = await wb.xlsx.writeBuffer();
  return Buffer.from(ab);
}

export async function buildDotAuditExcelBuffer(auditSession: AnyRecord, findings: DotAuditFinding[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const summaryWs = wb.addWorksheet('Audit Summary');
  summaryWs.addRow(['DOT Logbook Audit', String(auditSession.name || '')]);
  summaryWs.addRow(['Period', `${auditSession.start_date} through ${auditSession.end_date}`]);
  summaryWs.addRow(['State', String(auditSession.state || '')]);
  summaryWs.addRow(['Findings', Number(auditSession.findings || 0)]);
  summaryWs.addRow(['High / critical', Number(auditSession.high_critical || 0)]);
  summaryWs.addRow(['Requires investigation', Number(auditSession.requires_investigation || 0)]);
  const bol = auditSession.bol_file as AnyRecord | null | undefined;
  const fuel = auditSession.fuel_file as AnyRecord | null | undefined;
  summaryWs.addRow(['BOL Details File', bol ? `${bol.filename} (${bol.row_count} shipments)` : 'Not uploaded']);
  summaryWs.addRow(['Fuel Transactions File', fuel ? `${fuel.filename} (${fuel.no_records_found ? '0 transactions - none found' : `${fuel.row_count} transactions`})` : 'Not uploaded']);
  styleHeaderRow(summaryWs, '162849', 1);

  const findingsWs = wb.addWorksheet('Audit Findings');
  findingsWs.addRow(['ID', 'Driver', 'Vehicle', 'Date', 'Category', 'Classification', 'Severity', 'Reference', 'Investigation', 'Status', 'Summary']);
  for (const f of findings) {
    findingsWs.addRow([
      f.id, f.driver_name, f.vehicle_number, f.audit_date, f.category, f.classification,
      f.severity, f.regulatory_reference, f.requires_investigation ? 'Yes' : 'No', f.status, f.summary,
    ]);
  }
  styleHeaderRow(findingsWs, '162849', 1);

  const ab = await wb.xlsx.writeBuffer();
  return Buffer.from(ab);
}
