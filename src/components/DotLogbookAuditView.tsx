import React, { useEffect, useMemo, useRef, useState } from 'react';
import { hasUserPermission } from '../lib/permissions';
import {
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  Fuel,
  Plus,
  Printer,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { apiFetch, downloadFile } from '../lib/api';
import type { DotAuditFinding, DotAuditSession, PortalUser } from '../types';
import { StatusPill } from './StatusPill';

interface DotLogbookAuditViewProps {
  user: PortalUser;
  motiveConfigured: boolean;
  today: string;
}

const CATEGORIES = [
  'All Categories',
  'Daily Driver Audit',
  'ELD Compliance',
  'GPS & Movement Verification',
  'HOS Compliance',
  'DVIR / Inspection Reports',
  'BOL Verification',
  'Fuel Transaction Verification',
];

const MAX_FILE_BYTES = 5 * 1024 * 1024;

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const idx = result.indexOf(',');
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(new Error(`Unable to read ${file.name}.`));
    reader.readAsDataURL(file);
  });
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const DotLogbookAuditView: React.FC<DotLogbookAuditViewProps> = ({
  user,
  motiveConfigured,
  today,
}) => {
  const [sessions, setSessions] = useState<DotAuditSession[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [findings, setFindings] = useState<DotAuditFinding[]>([]);
  const [selectedFinding, setSelectedFinding] = useState<DotAuditFinding | null>(null);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [uploadingKind, setUploadingKind] = useState<'bol' | 'fuel' | null>(null);
  const [refreshingId, setRefreshingId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Session creation form
  const [name, setName] = useState('');
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(today);
  const [driverIds, setDriverIds] = useState('');
  const [vehicleNumber, setVehicleNumber] = useState('');
  const [coDriver, setCoDriver] = useState('');
  const [bolFile, setBolFile] = useState<File | null>(null);
  const [fuelFile, setFuelFile] = useState<File | null>(null);

  const createBolInputRef = useRef<HTMLInputElement>(null);
  const createFuelInputRef = useRef<HTMLInputElement>(null);
  const replaceBolInputRef = useRef<HTMLInputElement>(null);
  const replaceFuelInputRef = useRef<HTMLInputElement>(null);

  // Finding filters
  const [catTab, setCatTab] = useState('All Categories');
  const [clsFilter, setClsFilter] = useState('ALL');
  const [sevFilter, setSevFilter] = useState('ALL');

  const canEdit = hasUserPermission(user, 'dot_audit.manage', user.role === 'admin' || user.role === 'auditor');
  const isAdmin = hasUserPermission(user, 'dot_audit.delete', user.role === 'admin');

  const loadSessions = async (selectId?: number) => {
    setLoading(true);
    try {
      const data = await apiFetch<{ sessions: DotAuditSession[] }>('/api/dot-audit/sessions');
      const list = data.sessions || [];
      setSessions(list);
      const nextId = selectId ?? selectedId ?? list[0]?.id ?? null;
      if (nextId && list.some((s) => s.id === nextId)) {
        setSelectedId(nextId);
      } else {
        setSelectedId(list[0]?.id ?? null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load DOT audit sessions.');
    } finally {
      setLoading(false);
    }
  };

  const loadFindings = async (id: number) => {
    try {
      const data = await apiFetch<{ session: DotAuditSession; findings: DotAuditFinding[] }>(
        `/api/dot-audit/sessions/${id}/findings`
      );
      setFindings(data.findings || []);
      setSelectedFinding(data.findings?.[0] || null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load session findings.');
    }
  };

  useEffect(() => {
    loadSessions();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (selectedId) loadFindings(selectedId);
    else {
      setFindings([]);
      setSelectedFinding(null);
    }
  }, [selectedId]);

  const validatePickedFile = (file: File | null, kind: 'bol' | 'fuel'): string | null => {
    if (!file) return null;
    const lower = file.name.toLowerCase();
    if (kind === 'bol' && !lower.endsWith('.csv')) {
      return 'BOL Details file must be a .csv file.';
    }
    if (kind === 'fuel' && !lower.endsWith('.pdf') && !lower.endsWith('.csv')) {
      return 'Fuel Transactions file must be a .pdf or .csv file.';
    }
    if (file.size === 0) return `${file.name} is empty.`;
    if (file.size > MAX_FILE_BYTES) return `${file.name} exceeds the 5 MB limit.`;
    return null;
  };

  const uploadSupportingFile = async (sessionId: number, kind: 'bol' | 'fuel', file: File): Promise<DotAuditSession> => {
    const contentBase64 = await fileToBase64(file);
    const data = await apiFetch<{ session: DotAuditSession }>(`/api/dot-audit/sessions/${sessionId}/files/${kind}`, {
      method: 'POST',
      body: JSON.stringify({ filename: file.name, contentBase64 }),
    });
    return data.session;
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    if (!bolFile || !fuelFile) {
      setError('Both required files must be attached: BOL Details (CSV) and Fuel Transactions (PDF or CSV).');
      return;
    }
    const bolErr = validatePickedFile(bolFile, 'bol');
    const fuelErr = validatePickedFile(fuelFile, 'fuel');
    if (bolErr || fuelErr) {
      setError(bolErr || fuelErr);
      return;
    }

    setCreating(true);
    setError(null);
    setNotice(null);
    let createdId: number | null = null;
    try {
      const created = await apiFetch<{ session: DotAuditSession }>('/api/dot-audit/sessions', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          start_date: startDate,
          end_date: endDate,
          driver_ids: driverIds,
          vehicle_number: vehicleNumber.trim(),
          co_driver: coDriver.trim(),
        }),
      });
      createdId = created.session.id;

      await uploadSupportingFile(createdId, 'bol', bolFile);
      await uploadSupportingFile(createdId, 'fuel', fuelFile);

      setName('');
      setDriverIds('');
      setVehicleNumber('');
      setCoDriver('');
      setBolFile(null);
      setFuelFile(null);
      if (createBolInputRef.current) createBolInputRef.current.value = '';
      if (createFuelInputRef.current) createFuelInputRef.current.value = '';

      setNotice('Audit session created with BOL Details and Fuel Transactions attached. Click Run to start the audit.');
      await loadSessions(createdId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create session or upload supporting files.');
      if (createdId) {
        await loadSessions(createdId);
      }
    } finally {
      setCreating(false);
    }
  };

  const handleReplaceFile = async (sessionId: number, kind: 'bol' | 'fuel', file: File | null) => {
    if (!file) return;
    const validationErr = validatePickedFile(file, kind);
    if (validationErr) {
      setError(validationErr);
      return;
    }
    setUploadingKind(kind);
    setError(null);
    setNotice(null);
    try {
      const updated = await uploadSupportingFile(sessionId, kind, file);
      setSessions((prev) => prev.map((s) => (s.id === sessionId ? updated : s)));
      setNotice(
        kind === 'bol'
          ? `Uploaded BOL Details: ${updated.bol_file?.filename} (${updated.bol_file?.row_count ?? 0} shipment(s)).`
          : `Uploaded Fuel Transactions: ${updated.fuel_file?.filename}.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to upload ${kind === 'bol' ? 'BOL Details' : 'Fuel Transactions'} file.`);
    } finally {
      setUploadingKind(null);
      if (kind === 'bol' && replaceBolInputRef.current) replaceBolInputRef.current.value = '';
      if (kind === 'fuel' && replaceFuelInputRef.current) replaceFuelInputRef.current.value = '';
    }
  };

  const handleRemoveFile = async (sessionId: number, kind: 'bol' | 'fuel') => {
    setUploadingKind(kind);
    setError(null);
    setNotice(null);
    try {
      const data = await apiFetch<{ session: DotAuditSession }>(`/api/dot-audit/sessions/${sessionId}/files/${kind}`, {
        method: 'DELETE',
      });
      setSessions((prev) => prev.map((s) => (s.id === sessionId ? data.session : s)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove supporting document.');
    } finally {
      setUploadingKind(null);
    }
  };

  const hasRunning = sessions.some((s) => s.state === 'Running' || s.progress?.state === 'running');

  useEffect(() => {
    if (!hasRunning) return;
    let cancelled = false;
    let inFlight = false;

    const tick = async () => {
      if (cancelled || inFlight || document.hidden) return;
      inFlight = true;
      try {
        const data = await apiFetch<{ sessions: DotAuditSession[] }>('/api/dot-audit/sessions');
        if (cancelled) return;
        const list = data.sessions || [];
        setSessions(list);
        const failed = list.find((s) => s.state === 'Failed' && s.id === selectedId && s.progress?.error);
        if (failed?.progress?.error) {
          setError(failed.progress.error);
        }
        const active = list.find((s) => s.id === selectedId);
        if (active && active.state === 'Complete') {
          await loadFindings(active.id);
        }
      } catch {
        // retry on next tick
      } finally {
        inFlight = false;
      }
    };

    const onVisibility = () => {
      if (!document.hidden) void tick();
    };

    const timer = setInterval(() => {
      void tick();
    }, 3500);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasRunning, selectedId]);

  const handleRefresh = async (id: number) => {
    setRefreshingId(id);
    setError(null);
    setNotice(null);
    try {
      const resp = await apiFetch<{ session: DotAuditSession }>(`/api/dot-audit/sessions/${id}/refresh`, { method: 'POST' });
      setSessions((prev) => prev.map((s) => (s.id === id ? resp.session : s)));
      await loadSessions(id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start DOT audit session.');
    } finally {
      setRefreshingId(null);
    }
  };

  const handleDelete = async (id: number) => {
    setError(null);
    setNotice(null);
    try {
      await apiFetch(`/api/dot-audit/sessions/${id}`, { method: 'DELETE' });
      await loadSessions();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete session.');
    }
  };

  const handleExport = async (id: number) => {
    try {
      await downloadFile(`/api/dot-audit/sessions/${id}/export.xlsx`, `dot-logbook-audit-${id}.xlsx`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to export Excel workbook.');
    }
  };

  const activeSession = sessions.find((s) => s.id === selectedId) || null;
  const isCreateReady = Boolean(name.trim() && startDate && endDate && bolFile && fuelFile);

  const filteredFindings = useMemo(() => {
    return findings.filter((f) => {
      if (catTab !== 'All Categories' && f.category !== catTab) return false;
      if (clsFilter !== 'ALL' && f.classification !== clsFilter) return false;
      if (sevFilter !== 'ALL' && f.severity !== sevFilter) return false;
      return true;
    });
  }, [findings, catTab, clsFilter, sevFilter]);

  const kpis = useMemo(() => {
    const uniqueDrivers = new Set(findings.map((f) => f.driver_id || f.driver_name)).size;
    const potential = findings.filter((f) => f.classification === 'POTENTIAL VIOLATION').length;
    const investigation = findings.filter((f) => f.requires_investigation === 1).length;
    const missing = findings.filter((f) => f.classification === 'MISSING INFORMATION').length;
    const compliant = findings.filter((f) => f.classification === 'COMPLIANT').length;
    const highSev = findings.filter((f) => f.severity === 'High' || f.severity === 'Critical').length;
    const medSev = findings.filter((f) => f.severity === 'Medium').length;
    const hosCount = findings.filter((f) => f.category === 'HOS Compliance').length;
    return [
      { label: 'Sessions', value: sessions.length },
      { label: 'Total Findings', value: findings.length },
      { label: 'Drivers Reviewed', value: uniqueDrivers },
      { label: 'Potential Violations', value: potential, accent: 'text-[#c8102e]' },
      { label: 'Requires Investigation', value: investigation, accent: 'text-[#d97706]' },
      { label: 'Missing Info', value: missing },
      { label: 'Compliant Checks', value: compliant, accent: 'text-[#128653]' },
      { label: 'High / Critical', value: highSev, accent: 'text-[#c8102e]' },
      { label: 'Medium Severity', value: medSev, accent: 'text-[#d97706]' },
      { label: 'HOS Findings', value: hosCount },
    ];
  }, [sessions.length, findings]);

  const categoryCounts = useMemo(() => {
    const map = new Map<string, number>();
    CATEGORIES.slice(1).forEach((c) => map.set(c, 0));
    findings.forEach((f) => map.set(f.category, (map.get(f.category) || 0) + 1));
    return [...map.entries()];
  }, [findings]);
  const maxCat = Math.max(1, ...categoryCounts.map(([, v]) => v));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-[#162849]">DOT Logbook Audit</h2>
          <p className="text-xs text-[#647184]">
            Multi-day Motive-backed compliance sessions requiring BOL Details &amp; Fuel Transactions (49 CFR Parts 395 &amp; 396).
          </p>
        </div>
        <div className="no-print flex items-center gap-2">
          {activeSession && (
            <button
              type="button"
              onClick={() => handleExport(activeSession.id)}
              className="flex items-center gap-1.5 rounded-lg border border-[#dfe5ef] bg-white px-3 py-2 text-xs font-semibold text-[#172b4d] hover:bg-slate-50"
            >
              <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-700" /> Export Excel
            </button>
          )}
          <button
            type="button"
            onClick={() => window.print()}
            className="flex items-center gap-1.5 rounded-lg border border-[#dfe5ef] bg-white px-3 py-2 text-xs font-semibold text-[#172b4d] hover:bg-slate-50"
          >
            <Printer className="h-3.5 w-3.5" /> Print
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">{error}</div>
      )}
      {notice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-800">{notice}</div>
      )}

      {/* Create Session Form */}
      {canEdit && (
        <form onSubmit={handleCreate} className="no-print rounded-xl border border-[#dfe5ef] bg-white p-4 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-[#162849] uppercase">
              <Plus className="h-4 w-4 text-[#c8102e]" /> Create Audit Session
            </div>
            <span className="text-[11px] font-medium text-[#647184]">
              Both supporting files (BOL CSV + Fuel PDF/CSV) are required
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Session name (e.g. Fouad Barakat — Nov 2026)"
              className="rounded-lg border border-[#dfe5ef] px-3 py-2 text-xs lg:col-span-2"
            />
            <input
              type="date"
              required
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="rounded-lg border border-[#dfe5ef] px-3 py-2 text-xs"
            />
            <input
              type="date"
              required
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="rounded-lg border border-[#dfe5ef] px-3 py-2 text-xs"
            />
            <input
              type="text"
              value={driverIds}
              onChange={(e) => setDriverIds(e.target.value)}
              placeholder="Driver IDs (e.g. 3302)"
              className="rounded-lg border border-[#dfe5ef] px-3 py-2 text-xs"
            />
            <button
              type="submit"
              disabled={!isCreateReady || creating}
              title={!bolFile || !fuelFile ? 'Upload both BOL Details (CSV) and Fuel Transactions (PDF/CSV)' : undefined}
              className="rounded-lg bg-[#162849] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0c1935] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {creating ? 'Creating...' : 'Create Session'}
            </button>
            <input
              type="text"
              value={vehicleNumber}
              onChange={(e) => setVehicleNumber(e.target.value)}
              placeholder="Filter unit # (optional)"
              className="rounded-lg border border-[#dfe5ef] px-3 py-2 text-xs sm:col-span-1 lg:col-span-3"
            />
            <input
              type="text"
              value={coDriver}
              onChange={(e) => setCoDriver(e.target.value)}
              placeholder="Filter co-driver name (optional)"
              className="rounded-lg border border-[#dfe5ef] px-3 py-2 text-xs sm:col-span-1 lg:col-span-3"
            />
          </div>

          {/* Required Supporting Files Pickers */}
          <div className="grid grid-cols-1 gap-3 border-t border-slate-100 pt-3 md:grid-cols-2">
            {/* BOL Details CSV */}
            <div
              className={`flex items-center justify-between gap-3 rounded-lg border border-dashed px-3.5 py-2.5 ${
                bolFile ? 'border-emerald-300 bg-emerald-50/50' : 'border-[#cbd5e1] bg-slate-50/70'
              }`}
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <FileText className={`h-4 w-4 shrink-0 ${bolFile ? 'text-emerald-700' : 'text-[#647184]'}`} />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[#162849]">
                    BOL Details (CSV) <span className="text-[#c8102e]">*</span>
                  </div>
                  <div className="truncate text-[11px] text-[#647184]">
                    {bolFile ? `${bolFile.name} (${formatBytes(bolFile.size)})` : 'Shipments / BOL export for the selected dates (.csv)'}
                  </div>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <input
                  ref={createBolInputRef}
                  type="file"
                  accept=".csv"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0] || null;
                    const err = validatePickedFile(f, 'bol');
                    if (err) {
                      setError(err);
                      e.target.value = '';
                      return;
                    }
                    setError(null);
                    setBolFile(f);
                  }}
                />
                <button
                  type="button"
                  onClick={() => createBolInputRef.current?.click()}
                  className="inline-flex items-center gap-1 rounded border border-[#dfe5ef] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#162849] hover:bg-slate-50"
                >
                  <Upload className="h-3 w-3" /> {bolFile ? 'Change' : 'Choose CSV'}
                </button>
                {bolFile && (
                  <button
                    type="button"
                    onClick={() => {
                      setBolFile(null);
                      if (createBolInputRef.current) createBolInputRef.current.value = '';
                    }}
                    className="rounded p-1 text-[#647184] hover:bg-white hover:text-red-600"
                    aria-label="Clear BOL file"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* Fuel Transactions PDF / CSV */}
            <div
              className={`flex items-center justify-between gap-3 rounded-lg border border-dashed px-3.5 py-2.5 ${
                fuelFile ? 'border-emerald-300 bg-emerald-50/50' : 'border-[#cbd5e1] bg-slate-50/70'
              }`}
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <Fuel className={`h-4 w-4 shrink-0 ${fuelFile ? 'text-emerald-700' : 'text-[#647184]'}`} />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[#162849]">
                    Fuel Transactions (PDF or CSV) <span className="text-[#c8102e]">*</span>
                  </div>
                  <div className="truncate text-[11px] text-[#647184]">
                    {fuelFile ? `${fuelFile.name} (${formatBytes(fuelFile.size)})` : 'Fuel card report (.pdf or .csv, including empty reports)'}
                  </div>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <input
                  ref={createFuelInputRef}
                  type="file"
                  accept=".pdf,.csv"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0] || null;
                    const err = validatePickedFile(f, 'fuel');
                    if (err) {
                      setError(err);
                      e.target.value = '';
                      return;
                    }
                    setError(null);
                    setFuelFile(f);
                  }}
                />
                <button
                  type="button"
                  onClick={() => createFuelInputRef.current?.click()}
                  className="inline-flex items-center gap-1 rounded border border-[#dfe5ef] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#162849] hover:bg-slate-50"
                >
                  <Upload className="h-3 w-3" /> {fuelFile ? 'Change' : 'Choose File'}
                </button>
                {fuelFile && (
                  <button
                    type="button"
                    onClick={() => {
                      setFuelFile(null);
                      if (createFuelInputRef.current) createFuelInputRef.current.value = '';
                    }}
                    className="rounded p-1 text-[#647184] hover:bg-white hover:text-red-600"
                    aria-label="Clear Fuel file"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          </div>
        </form>
      )}

      {/* 10 KPIs */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {kpis.map((k) => (
          <div key={k.label} className="rounded-xl border border-[#dfe5ef] bg-white p-3.5 shadow-xs">
            <div className="text-[11px] font-semibold text-[#647184]">{k.label}</div>
            <div className={`mt-1 text-xl font-bold ${k.accent || 'text-[#162849]'}`}>{k.value}</div>
          </div>
        ))}
      </div>

      {/* Sessions & Category Chart */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <div className="overflow-hidden rounded-xl border border-[#dfe5ef] bg-white shadow-xs xl:col-span-2">
          <div className="border-b border-[#dfe5ef] bg-slate-50 px-4 py-2.5 text-xs font-bold text-[#162849]">
            Audit Sessions
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-xs">
              <thead className="border-b border-[#dfe5ef] text-[11px] font-semibold text-[#647184] uppercase">
                <tr>
                  <th className="px-4 py-2.5">Name</th>
                  <th className="px-3 py-2.5">Period</th>
                  <th className="px-3 py-2.5">Docs</th>
                  <th className="px-3 py-2.5">State</th>
                  <th className="px-3 py-2.5">Findings</th>
                  <th className="no-print px-4 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {sessions.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-[#647184]">
                      {loading ? 'Loading sessions...' : 'No DOT audit sessions yet. Create one above with both required files.'}
                    </td>
                  </tr>
                ) : (
                  sessions.map((s) => {
                    const isRunning = s.state === 'Running' || s.progress?.state === 'running';
                    const docsCount = (s.bol_file ? 1 : 0) + (s.fuel_file ? 1 : 0);
                    const ready = Boolean(s.ready_to_run ?? docsCount === 2);
                    return (
                      <tr
                        key={s.id}
                        onClick={() => setSelectedId(s.id)}
                        className={`cursor-pointer ${selectedId === s.id ? 'bg-blue-50/70' : 'hover:bg-slate-50'}`}
                      >
                        <td className="px-4 py-2.5 font-semibold text-[#162849]">{s.name}</td>
                        <td className="px-3 py-2.5 text-[#647184]">{s.start_date} → {s.end_date}</td>
                        <td className="px-3 py-2.5">
                          <span
                            className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-semibold ${
                              ready ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800'
                            }`}
                          >
                            {ready ? <CheckCircle2 className="h-3 w-3" /> : <AlertTriangle className="h-3 w-3" />}
                            {docsCount}/2
                          </span>
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="flex flex-col gap-0.5">
                            <StatusPill value={s.state} />
                            {isRunning && s.progress && (
                              <span className="text-[10px] font-medium text-blue-700">
                                Day {s.progress.completed_days + 1}/{s.progress.total_days} ({s.progress.current_date})
                              </span>
                            )}
                            {s.state === 'Failed' && s.progress?.error && (
                              <span className="max-w-[200px] truncate text-[10px] text-red-700" title={s.progress.error}>
                                {s.progress.error}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 font-medium">{s.findings}</td>
                        <td className="no-print px-4 py-2.5 text-right">
                          <div className="inline-flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                            {canEdit && (
                              <button
                                type="button"
                                disabled={!motiveConfigured || refreshingId === s.id || isRunning || !ready}
                                title={!ready ? 'Upload both BOL Details (CSV) and Fuel Transactions (PDF/CSV) before running' : undefined}
                                onClick={() => handleRefresh(s.id)}
                                className="inline-flex items-center gap-1 rounded border border-[#dfe5ef] bg-white px-2 py-1 text-[11px] font-semibold text-[#162849] hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                              >
                                <RefreshCw className={`h-3 w-3 ${refreshingId === s.id || isRunning ? 'animate-spin' : ''}`} />
                                {isRunning ? 'Running' : ready ? 'Run' : 'Upload 2 files'}
                              </button>
                            )}
                            {isAdmin && (
                              <button
                                type="button"
                                onClick={() => handleDelete(s.id)}
                                className="rounded border border-red-200 bg-white p-1 text-red-600 hover:bg-red-50"
                                aria-label="Delete session"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Findings by Category Bar Chart */}
        <div className="rounded-xl border border-[#dfe5ef] bg-white p-4 shadow-xs">
          <div className="mb-3 text-xs font-bold text-[#162849]">Findings by Category</div>
          <div className="space-y-2.5">
            {categoryCounts.map(([cat, count]) => (
              <div key={cat}>
                <div className="mb-1 flex items-center justify-between text-[11px]">
                  <span className="truncate font-medium text-[#172b4d]">{cat}</span>
                  <span className="font-bold text-[#162849]">{count}</span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                  <div
                    className="h-full rounded-full bg-[#162849] transition-all"
                    style={{ width: `${Math.round((count / maxCat) * 100)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Required Supporting Documents Panel for Selected Session */}
      {activeSession && (
        <div className="rounded-xl border border-[#dfe5ef] bg-white p-4 shadow-xs space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-bold text-[#162849] uppercase">
                Required Supporting Documents — {activeSession.name}
              </div>
              <p className="text-[11px] text-[#647184]">
                Audit dates: {activeSession.start_date} to {activeSession.end_date}
                {activeSession.driver_ids.length > 0 ? ` • Driver ID(s): ${activeSession.driver_ids.join(', ')}` : ''}
              </p>
            </div>
            {!(activeSession.bol_file && activeSession.fuel_file) && (
              <span className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-800">
                <AlertTriangle className="h-3.5 w-3.5" /> Both files are required before running this audit
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {/* BOL Details Card */}
            <div className={`rounded-lg border p-3.5 ${activeSession.bol_file ? 'border-emerald-200 bg-emerald-50/40' : 'border-amber-200 bg-amber-50/40'}`}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-[#162849]">
                    <FileText className="h-4 w-4 shrink-0 text-[#162849]" />
                    BOL Details (CSV)
                  </div>
                  {activeSession.bol_file ? (
                    <div className="mt-1.5 space-y-0.5 text-[11px] text-[#172b4d]">
                      <div className="truncate font-semibold">{activeSession.bol_file.filename}</div>
                      <div className="text-[#647184]">
                        {activeSession.bol_file.row_count} shipment(s)
                        {activeSession.bol_file.date_min && activeSession.bol_file.date_max
                          ? ` • Dates: ${activeSession.bol_file.date_min} to ${activeSession.bol_file.date_max}`
                          : ''}
                      </div>
                    </div>
                  ) : (
                    <p className="mt-1 text-[11px] text-amber-900">
                      Not uploaded yet. Attach the BOL Details / Shipments CSV covering the selected dates.
                    </p>
                  )}
                </div>
                {canEdit && (
                  <div className="no-print flex shrink-0 items-center gap-1.5">
                    <input
                      ref={replaceBolInputRef}
                      type="file"
                      accept=".csv"
                      className="hidden"
                      onChange={(e) => handleReplaceFile(activeSession.id, 'bol', e.target.files?.[0] || null)}
                    />
                    <button
                      type="button"
                      disabled={uploadingKind === 'bol'}
                      onClick={() => replaceBolInputRef.current?.click()}
                      className="inline-flex items-center gap-1 rounded border border-[#dfe5ef] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#162849] hover:bg-slate-50 disabled:opacity-50"
                    >
                      <Upload className="h-3 w-3" />
                      {uploadingKind === 'bol' ? 'Uploading...' : activeSession.bol_file ? 'Replace' : 'Upload CSV'}
                    </button>
                    {activeSession.bol_file && (
                      <button
                        type="button"
                        disabled={uploadingKind === 'bol'}
                        onClick={() => handleRemoveFile(activeSession.id, 'bol')}
                        className="rounded border border-red-200 bg-white p-1 text-red-600 hover:bg-red-50 disabled:opacity-50"
                        aria-label="Remove BOL file"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Fuel Transactions Card */}
            <div className={`rounded-lg border p-3.5 ${activeSession.fuel_file ? 'border-emerald-200 bg-emerald-50/40' : 'border-amber-200 bg-amber-50/40'}`}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-[#162849]">
                    <Fuel className="h-4 w-4 shrink-0 text-[#162849]" />
                    Fuel Transactions (PDF / CSV)
                  </div>
                  {activeSession.fuel_file ? (
                    <div className="mt-1.5 space-y-0.5 text-[11px] text-[#172b4d]">
                      <div className="truncate font-semibold">{activeSession.fuel_file.filename}</div>
                      <div className="text-[#647184]">
                        {activeSession.fuel_file.no_records_found
                          ? 'Verified — 0 transactions found'
                          : `${activeSession.fuel_file.row_count} transaction(s)`}
                        {activeSession.fuel_file.date_range ? ` • Range: ${activeSession.fuel_file.date_range}` : ''}
                      </div>
                      {activeSession.fuel_file.summary_note && (
                        <div className="text-[11px] text-emerald-800">{activeSession.fuel_file.summary_note}</div>
                      )}
                    </div>
                  ) : (
                    <p className="mt-1 text-[11px] text-amber-900">
                      Not uploaded yet. Attach the Fuel Transactions report (.pdf or .csv) for the selected dates.
                    </p>
                  )}
                </div>
                {canEdit && (
                  <div className="no-print flex shrink-0 items-center gap-1.5">
                    <input
                      ref={replaceFuelInputRef}
                      type="file"
                      accept=".pdf,.csv"
                      className="hidden"
                      onChange={(e) => handleReplaceFile(activeSession.id, 'fuel', e.target.files?.[0] || null)}
                    />
                    <button
                      type="button"
                      disabled={uploadingKind === 'fuel'}
                      onClick={() => replaceFuelInputRef.current?.click()}
                      className="inline-flex items-center gap-1 rounded border border-[#dfe5ef] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#162849] hover:bg-slate-50 disabled:opacity-50"
                    >
                      <Upload className="h-3 w-3" />
                      {uploadingKind === 'fuel' ? 'Uploading...' : activeSession.fuel_file ? 'Replace' : 'Upload File'}
                    </button>
                    {activeSession.fuel_file && (
                      <button
                        type="button"
                        disabled={uploadingKind === 'fuel'}
                        onClick={() => handleRemoveFile(activeSession.id, 'fuel')}
                        className="rounded border border-red-200 bg-white p-1 text-red-600 hover:bg-red-50 disabled:opacity-50"
                        aria-label="Remove Fuel file"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Category Tabs & Filters */}
      {activeSession && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            {CATEGORIES.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setCatTab(c)}
                className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                  catTab === c
                    ? 'border-[#162849] bg-[#162849] text-white'
                    : 'border-[#dfe5ef] bg-white text-[#172b4d] hover:bg-slate-50'
                }`}
              >
                {c}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={clsFilter}
              onChange={(e) => setClsFilter(e.target.value)}
              className="rounded-lg border border-[#dfe5ef] bg-white px-3 py-1.5 text-xs"
            >
              <option value="ALL">All Classifications</option>
              <option value="POTENTIAL VIOLATION">Potential Violation</option>
              <option value="REQUIRES INVESTIGATION">Requires Investigation</option>
              <option value="MISSING INFORMATION">Missing Information</option>
              <option value="COMPLIANT">Compliant</option>
            </select>
            <select
              value={sevFilter}
              onChange={(e) => setSevFilter(e.target.value)}
              className="rounded-lg border border-[#dfe5ef] bg-white px-3 py-1.5 text-xs"
            >
              <option value="ALL">All Severities</option>
              <option value="High">High</option>
              <option value="Medium">Medium</option>
              <option value="Informational">Informational</option>
            </select>
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
            <div className="overflow-hidden rounded-xl border border-[#dfe5ef] bg-white shadow-xs xl:col-span-2">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[680px] text-left text-xs">
                  <thead className="border-b border-[#dfe5ef] bg-slate-50 text-[11px] font-semibold text-[#647184] uppercase">
                    <tr>
                      <th className="px-3 py-2.5">Driver / Date</th>
                      <th className="px-3 py-2.5">Category</th>
                      <th className="px-3 py-2.5">Classification</th>
                      <th className="px-3 py-2.5">Severity</th>
                      <th className="px-3 py-2.5">Summary</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredFindings.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-4 py-8 text-center text-[#647184]">
                          No findings match the selected filters.
                        </td>
                      </tr>
                    ) : (
                      filteredFindings.map((f) => (
                        <tr
                          key={f.id}
                          onClick={() => setSelectedFinding(f)}
                          className={`cursor-pointer ${selectedFinding?.id === f.id ? 'bg-blue-50/70' : 'hover:bg-slate-50'}`}
                        >
                          <td className="px-3 py-2.5">
                            <div className="font-semibold text-[#162849]">{f.driver_name}</div>
                            <div className="text-[11px] text-[#647184]">{f.audit_date} • Unit {f.vehicle_number || '—'}</div>
                          </td>
                          <td className="px-3 py-2.5 text-[#172b4d]">{f.category}</td>
                          <td className="px-3 py-2.5"><StatusPill value={f.classification} /></td>
                          <td className="px-3 py-2.5"><StatusPill value={f.severity} /></td>
                          <td className="max-w-xs truncate px-3 py-2.5 text-[#647184]">{f.summary}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Finding Detail Panel */}
            <div className="rounded-xl border border-[#dfe5ef] bg-white p-4 shadow-xs text-xs">
              <div className="mb-3 font-bold text-[#162849]">Finding Details</div>
              {!selectedFinding ? (
                <p className="text-[#647184]">Select a finding row to inspect its regulatory reference and evidence.</p>
              ) : (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <StatusPill value={selectedFinding.classification} />
                    <StatusPill value={selectedFinding.severity} />
                  </div>
                  <div>
                    <div className="text-[11px] font-semibold text-[#647184]">Driver &amp; Date</div>
                    <div className="font-semibold text-[#172b4d]">{selectedFinding.driver_name} ({selectedFinding.audit_date})</div>
                  </div>
                  <div>
                    <div className="text-[11px] font-semibold text-[#647184]">Regulatory Reference</div>
                    <div className="font-semibold text-[#162849]">{selectedFinding.regulatory_reference}</div>
                  </div>
                  <div>
                    <div className="text-[11px] font-semibold text-[#647184]">Summary</div>
                    <p className="mt-0.5 text-[#172b4d]">{selectedFinding.summary}</p>
                  </div>
                  {selectedFinding.description && selectedFinding.description !== selectedFinding.summary && (
                    <div>
                      <div className="text-[11px] font-semibold text-[#647184]">Description</div>
                      <p className="mt-0.5 text-[#647184]">{selectedFinding.description}</p>
                    </div>
                  )}
                  <div>
                    <div className="text-[11px] font-semibold text-[#647184]">Evidence Sources</div>
                    <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[#647184]">
                      {(selectedFinding.evidence_json || []).map((ev, i) => (
                        <li key={i}>{ev}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
