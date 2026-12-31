import React, { useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw, Search, Upload, X } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { DateRangePicker } from './DateRangePicker';
import { StatusPill } from './StatusPill';

interface DisconnectsViewProps {
  today: string;
  motiveConfigured: boolean;
}

type AnyRec = Record<string, any>;

function driverName(ref: AnyRec | undefined): string {
  if (!ref || typeof ref !== 'object') return '';
  const name = `${ref.first_name || ''} ${ref.last_name || ''}`.trim();
  return name || ref.username || (ref.id ? `ID ${ref.id}` : '');
}

function primaryDriver(d: AnyRec): string {
  return driverName(d.previous_driver) || driverName(d.driver) || driverName(d.next_driver) || '';
}

function primaryDriverId(d: AnyRec): string {
  const ref = d.previous_driver || d.driver || d.next_driver;
  if (ref && typeof ref === 'object') {
    return String(ref.driver_company_id || ref.id || '');
  }
  return '';
}

const SHORT_DT_FORMATTER = new Intl.DateTimeFormat('en-US', {
  month: '2-digit',
  day: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const DETAIL_DT_FORMATTER = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  second: '2-digit',
  hour12: true,
});

function fmtShortDateTime(raw: unknown): string {
  if (!raw) return '—';
  const dt = new Date(String(raw));
  if (Number.isNaN(dt.getTime())) return String(raw);
  return SHORT_DT_FORMATTER.format(dt);
}

function fmtDetailDateTime(raw: unknown): string {
  if (!raw) return '—';
  const dt = new Date(String(raw));
  if (Number.isNaN(dt.getTime())) return String(raw);
  return DETAIL_DT_FORMATTER.format(dt);
}

function fmtOdometer(val: unknown, includeUnit = false): string {
  if (val === null || val === undefined || val === '') return '—';
  const n = Number(val);
  if (!Number.isFinite(n)) return '—';
  const formatted = n.toLocaleString('en-US', {
    minimumFractionDigits: n % 1 === 0 ? 0 : 1,
    maximumFractionDigits: 1,
  });
  return includeUnit ? `${formatted} mi` : formatted;
}

function fmtDistance(val: unknown): string {
  if (val === null || val === undefined || val === '') return '—';
  const n = Number(val);
  if (!Number.isFinite(n)) return '—';
  return `${n.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} mi`;
}

function fmtEngineHours(val: unknown): string {
  if (val === null || val === undefined || val === '') return '—';
  const totalHrs = Number(val);
  if (!Number.isFinite(totalHrs) || totalHrs < 0) return '—';
  const totalSecs = Math.round(totalHrs * 3600);
  const hrs = Math.floor(totalSecs / 3600);
  const mins = Math.floor((totalSecs % 3600) / 60);
  const secs = totalSecs % 60;
  return `${hrs.toLocaleString('en-US')} hrs ${mins} mins ${secs} secs`;
}

export const DisconnectsView: React.FC<DisconnectsViewProps> = ({ today, motiveConfigured }) => {
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(today);
  const [items, setItems] = useState<AnyRec[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [metricsWarning, setMetricsWarning] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [selected, setSelected] = useState<AnyRec | null>(null);
  const csvInputRef = useRef<HTMLInputElement>(null);

  const handleImportCsv = async (file: File | null) => {
    if (!file) return;
    setImporting(true);
    setError(null);
    setNotice(null);
    try {
      const contentBase64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const s = String(reader.result || '');
          const idx = s.indexOf(',');
          resolve(idx >= 0 ? s.slice(idx + 1) : s);
        };
        reader.onerror = () => reject(new Error(`Unable to read ${file.name}.`));
        reader.readAsDataURL(file);
      });
      const res = await apiFetch<{ imported: number; filename: string }>('/api/disconnects/import-csv', {
        method: 'POST',
        body: JSON.stringify({ filename: file.name, contentBase64 }),
      });
      setNotice(`Imported ${res.imported} authoritative disconnect metric(s) from ${res.filename}.`);
      await load(startDate, endDate);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to import Motive Disconnects Detail CSV.');
    } finally {
      setImporting(false);
      if (csvInputRef.current) csvInputRef.current.value = '';
    }
  };

  const load = async (s = startDate, e = endDate) => {
    if (!motiveConfigured) return;
    setLoading(true);
    setError(null);
    setMetricsWarning(null);
    try {
      const data = await apiFetch<{ eld_disconnects: AnyRec[]; metrics_warning?: string }>(
        `/api/disconnects?start_date=${encodeURIComponent(s)}&end_date=${encodeURIComponent(e)}`
      );
      setItems((data.eld_disconnects || []).map((x) => (x && x.eld_disconnect ? x.eld_disconnect : x)));
      if (data.metrics_warning) setMetricsWarning(data.metrics_warning);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load ELD disconnects.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load(startDate, endDate);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startDate, endDate, motiveConfigured]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((d) => {
      const isResolved = Boolean(d.end_time);
      if (statusFilter === 'active' && isResolved) return false;
      if (statusFilter === 'resolved' && !isResolved) return false;
      if (!q) return true;
      const blob = [
        d.vehicle?.number,
        d.vehicle_number,
        driverName(d.previous_driver),
        driverName(d.next_driver),
        driverName(d.driver),
        d.disconnect_location,
        d.reconnect_location,
        d.start_location,
        d.end_location,
        d.location,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return blob.includes(q);
    });
  }, [items, search, statusFilter]);

  const uniqueVehicles = new Set(items.map((d) => d.vehicle?.number || d.vehicle_number || d.vehicle_id).filter(Boolean)).size;
  const openCount = items.filter((d) => !d.end_time).length;
  const resolvedCount = items.length - openCount;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-[#162849]">ELD Disconnects</h2>
          <p className="text-xs text-[#647184]">
            Track ELD disconnection events with Motive v3 odometer, reconnect location, and disconnect distance.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <DateRangePicker
            startDate={startDate}
            endDate={endDate}
            today={today}
            onChange={(s, e) => {
              setStartDate(s);
              setEndDate(e);
            }}
          />
          <input
            ref={csvInputRef}
            type="file"
            accept=".csv"
            className="hidden"
            onChange={(e) => handleImportCsv(e.target.files?.[0] || null)}
          />
          <button
            type="button"
            onClick={() => csvInputRef.current?.click()}
            disabled={importing}
            title="Import Motive's Disconnects Detail By Vehicles CSV for exact odometer & distance values"
            className="flex items-center gap-1.5 rounded-lg border border-[#dfe5ef] bg-white px-3 py-2 text-xs font-semibold text-[#162849] hover:bg-slate-50 disabled:opacity-50"
          >
            <Upload className="h-3.5 w-3.5" /> {importing ? 'Importing...' : 'Import Motive CSV'}
          </button>
          <button
            type="button"
            onClick={() => load()}
            disabled={!motiveConfigured || loading}
            className="flex items-center gap-1.5 rounded-lg border border-[#dfe5ef] bg-white px-3 py-2 text-xs font-semibold text-[#172b4d] hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">{error}</div>
      )}
      {notice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800">{notice}</div>
      )}
      {metricsWarning && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
          {metricsWarning}
        </div>
      )}

      <div className="space-y-3">
        <h3 className="text-sm font-bold text-[#162849]">Disconnects Detail By Vehicles and Groups</h3>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-xl border border-[#dfe5ef] bg-white p-4 shadow-xs">
            <div className="text-[11px] font-semibold text-[#647184]">Total Disconnects</div>
            <div className="mt-1 text-2xl font-bold text-[#c8102e]">{items.length}</div>
          </div>
          <div className="rounded-xl border border-[#dfe5ef] bg-white p-4 shadow-xs">
            <div className="text-[11px] font-semibold text-[#647184]">Active Disconnects</div>
            <div className="mt-1 text-2xl font-bold text-[#d97706]">{openCount}</div>
          </div>
          <div className="rounded-xl border border-[#dfe5ef] bg-white p-4 shadow-xs">
            <div className="text-[11px] font-semibold text-[#647184]">Resolved Disconnects</div>
            <div className="mt-1 text-2xl font-bold text-[#128653]">{resolvedCount}</div>
          </div>
          <div className="rounded-xl border border-[#dfe5ef] bg-white p-4 shadow-xs">
            <div className="text-[11px] font-semibold text-[#647184]">Unique Vehicles</div>
            <div className="mt-1 text-2xl font-bold text-[#162849]">{uniqueVehicles}</div>
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-2.5 rounded-xl border border-[#dfe5ef] bg-white p-3 shadow-xs sm:flex-row sm:items-center">
        <div className="relative flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#647184]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search Vehicle ID, Driver, or Location..."
            className="w-full rounded-lg border border-[#dfe5ef] bg-white py-2 pr-3 pl-9 text-xs"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-lg border border-[#dfe5ef] bg-white px-3 py-2 text-xs"
        >
          <option value="all">All Disconnect Statuses</option>
          <option value="active">Active Disconnects</option>
          <option value="resolved">Resolved Disconnects</option>
        </select>
        <div className="text-[11px] text-[#647184] sm:ml-auto">
          Click any row to inspect disconnect &amp; reconnect odometer details.
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-[#dfe5ef] bg-white shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[980px] text-left text-xs">
            <thead className="border-b border-[#dfe5ef] bg-slate-50 text-[11px] font-semibold text-[#647184] uppercase">
              <tr>
                <th className="px-4 py-3">Vehicle ID</th>
                <th className="px-3 py-3">Disconnect Time</th>
                <th className="px-3 py-3">Disconnect Location</th>
                <th className="px-3 py-3">Reconnect Time</th>
                <th className="px-3 py-3">Reconnect Location</th>
                <th className="px-3 py-3">Disconnect Odometer</th>
                <th className="px-3 py-3">Total Disconnect Distance</th>
                <th className="px-4 py-3 text-right">Disconnect Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-[#647184]">
                    {loading
                      ? 'Loading ELD disconnects & Motive v3 vehicle locations...'
                      : !motiveConfigured
                        ? 'Add GOMOTIVE_API_KEY in Settings → Secrets to inspect ELD disconnects.'
                        : 'No ELD disconnects found for this date range.'}
                  </td>
                </tr>
              ) : (
                filtered.map((d, idx) => {
                  const unit = d.vehicle?.number || d.vehicle_number || d.vehicle_id || '—';
                  const drv = primaryDriver(d);
                  const discLoc = d.disconnect_location || d.start_location || d.location || '—';
                  const recLoc = d.end_time ? (d.reconnect_location || d.end_location || '—') : '—';
                  const odoTitle = d.odometer_source === 'true_odometer'
                    ? 'Source: Motive true_odometer (/v3/vehicle_locations)'
                    : d.odometer_source === 'odometer'
                      ? 'Source: Motive virtual odometer (/v3/vehicle_locations)'
                      : undefined;
                  return (
                    <tr
                      key={d.id ?? idx}
                      onClick={() => setSelected(d)}
                      className="cursor-pointer hover:bg-blue-50/50"
                    >
                      <td className="px-4 py-3 align-top">
                        <div className="font-bold text-[#162849]">{unit}</div>
                        {drv && <div className="mt-0.5 text-[11px] text-[#647184]">{drv}</div>}
                      </td>
                      <td className="px-3 py-3 align-top whitespace-nowrap tabular-nums text-[#172b4d]">
                        {fmtShortDateTime(d.start_time || d.disconnected_at)}
                      </td>
                      <td className="px-3 py-3 align-top max-w-[230px] text-[#172b4d]">{discLoc}</td>
                      <td className="px-3 py-3 align-top whitespace-nowrap tabular-nums text-[#172b4d]">
                        {d.end_time ? fmtShortDateTime(d.end_time) : '—'}
                      </td>
                      <td className="px-3 py-3 align-top max-w-[230px] text-[#172b4d]">{recLoc}</td>
                      <td className="px-3 py-3 align-top whitespace-nowrap tabular-nums font-medium text-[#162849]" title={odoTitle}>
                        {fmtOdometer(d.disconnect_odometer)}
                      </td>
                      <td
                        className="px-3 py-3 align-top whitespace-nowrap tabular-nums font-medium text-[#162849]"
                        title={d.distance_note || undefined}
                      >
                        <div className="inline-flex items-center gap-1.5">
                          <span>{fmtDistance(d.total_disconnect_distance)}</span>
                          {d.total_disconnect_distance !== null && d.distance_source === 'v3_estimated' && (
                            <span className="rounded border border-amber-200 bg-amber-50 px-1 py-0.5 text-[10px] font-semibold text-amber-800">
                              Est.
                            </span>
                          )}
                          {d.total_disconnect_distance !== null && d.distance_source === 'motive_csv' && (
                            <span className="rounded border border-emerald-200 bg-emerald-50 px-1 py-0.5 text-[10px] font-semibold text-emerald-700">
                              CSV
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 align-top text-right">
                        <StatusPill value={d.end_time ? 'Resolved' : 'Unresolved'} />
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Disconnect Details Slide-Over Modal */}
      {selected && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-slate-900/35"
          onClick={() => setSelected(null)}
        >
          <div
            className="flex h-full w-full max-w-md flex-col bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#dfe5ef] px-5 py-4">
              <h3 className="text-base font-bold text-[#162849]">Disconnect details</h3>
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="rounded-lg p-1.5 text-[#647184] hover:bg-slate-100 hover:text-[#162849]"
                aria-label="Close disconnect details"
              >
                <X className="h-4.5 w-4.5" />
              </button>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4 text-xs">
              <div className="space-y-3">
                <div>
                  <StatusPill value={selected.end_time ? 'Resolved' : 'Unresolved'} />
                </div>
                <div className="flex items-center justify-between rounded-lg bg-slate-50 px-3.5 py-2.5">
                  <span className="text-[#647184]">Vehicle</span>
                  <span className="font-bold text-[#162849]">
                    {selected.vehicle?.number || selected.vehicle_number || selected.vehicle_id || '—'}
                  </span>
                </div>
              </div>

              <div className="space-y-2">
                <div className="text-xs font-bold text-[#162849]">Disconnect</div>
                <div className="divide-y divide-slate-100 rounded-lg border border-[#dfe5ef] bg-slate-50/70">
                  <div className="flex items-start justify-between gap-4 px-3.5 py-2.5">
                    <span className="text-[#647184]">Driver</span>
                    <span className="text-right font-medium text-[#172b4d]">
                      {primaryDriver(selected) || 'Unidentified'}
                    </span>
                  </div>
                  <div className="flex items-start justify-between gap-4 px-3.5 py-2.5">
                    <span className="text-[#647184]">Driver ID</span>
                    <span className="text-right font-medium text-[#172b4d]">
                      {primaryDriverId(selected) || '—'}
                    </span>
                  </div>
                  <div className="flex items-start justify-between gap-4 px-3.5 py-2.5">
                    <span className="text-[#647184]">Time</span>
                    <span className="text-right tabular-nums font-medium text-[#172b4d]">
                      {fmtDetailDateTime(selected.start_time || selected.disconnected_at)}
                    </span>
                  </div>
                  <div className="flex items-start justify-between gap-4 px-3.5 py-2.5">
                    <span className="shrink-0 text-[#647184]">Location</span>
                    <span className="text-right font-medium text-[#172b4d]">
                      {selected.disconnect_location || selected.start_location || selected.location || '—'}
                    </span>
                  </div>
                  <div className="flex items-start justify-between gap-4 px-3.5 py-2.5">
                    <span className="text-[#647184]">Engine hours</span>
                    <span className="text-right tabular-nums font-medium text-[#172b4d]">
                      {fmtEngineHours(selected.disconnect_engine_hours)}
                    </span>
                  </div>
                  <div className="flex items-start justify-between gap-4 px-3.5 py-2.5">
                    <span className="text-[#647184]">Odometer</span>
                    <span className="text-right tabular-nums font-semibold text-[#162849]">
                      {fmtOdometer(selected.disconnect_odometer, true)}
                    </span>
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <div className="text-xs font-bold text-[#162849]">Reconnect</div>
                <div className="divide-y divide-slate-100 rounded-lg border border-[#dfe5ef] bg-slate-50/70">
                  <div className="flex items-start justify-between gap-4 px-3.5 py-2.5">
                    <span className="text-[#647184]">Time</span>
                    <span className="text-right tabular-nums font-medium text-[#172b4d]">
                      {selected.end_time ? fmtDetailDateTime(selected.end_time) : '—'}
                    </span>
                  </div>
                  <div className="flex items-start justify-between gap-4 px-3.5 py-2.5">
                    <span className="shrink-0 text-[#647184]">Location</span>
                    <span className="text-right font-medium text-[#172b4d]">
                      {selected.end_time ? (selected.reconnect_location || selected.end_location || '—') : '—'}
                    </span>
                  </div>
                  <div className="flex items-start justify-between gap-4 px-3.5 py-2.5">
                    <span className="text-[#647184]">Engine hours</span>
                    <span className="text-right tabular-nums font-medium text-[#172b4d]">
                      {selected.end_time ? fmtEngineHours(selected.reconnect_engine_hours) : '—'}
                    </span>
                  </div>
                  <div className="flex items-start justify-between gap-4 px-3.5 py-2.5">
                    <span className="text-[#647184]">Odometer</span>
                    <span className="text-right tabular-nums font-semibold text-[#162849]">
                      {selected.end_time ? fmtOdometer(selected.reconnect_odometer, true) : '—'}
                    </span>
                  </div>
                  <div className="flex items-start justify-between gap-4 px-3.5 py-2.5">
                    <span className="text-[#647184]">Distance travelled</span>
                    <span className="text-right tabular-nums font-semibold text-[#162849]">
                      {selected.end_time ? fmtDistance(selected.total_disconnect_distance) : '—'}
                    </span>
                  </div>
                </div>
              </div>

              {selected.distance_note && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
                  {selected.distance_note}
                </div>
              )}

              {selected.odometer_source && (
                <p className="text-[11px] text-[#647184]">
                  Odometer &amp; location readings sourced from Motive{' '}
                  <span className="font-mono">/v3/vehicle_locations</span> ({selected.odometer_source}).
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
