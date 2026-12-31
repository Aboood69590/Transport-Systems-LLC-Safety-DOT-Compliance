import React, { useMemo, useState } from 'react';
import { hasUserPermission } from '../lib/permissions';
import {
  Download,
  FileSpreadsheet,
  Printer,
  RefreshCw,
  Search,
  Settings2,
  Trash2,
  Plus,
  X,
} from 'lucide-react';
import { downloadFile, exportCsv } from '../lib/api';
import type { AuditReport, DriverAuditRow, PortalUser, ReviewerConfig } from '../types';
import { StatusPill } from './StatusPill';
import { DriverAuditModal } from './DriverAuditModal';

interface DailyAuditViewProps {
  user: PortalUser;
  motiveConfigured: boolean;
  auditDate: string;
  report: AuditReport | null;
  loading: boolean;
  error: string | null;
  reviewers: ReviewerConfig[];
  onRefreshAudit: (fresh: boolean) => void;
  onSaveReviewers: (next: ReviewerConfig[]) => Promise<void>;
}

export const DailyAuditView: React.FC<DailyAuditViewProps> = ({
  user,
  motiveConfigured,
  auditDate,
  report,
  loading,
  error,
  reviewers,
  onRefreshAudit,
  onSaveReviewers,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'Compliant' | 'Needs Review' | 'Critical'>('all');
  const [selectedReviewer, setSelectedReviewer] = useState<string>('ALL');
  const [selectedRow, setSelectedRow] = useState<DriverAuditRow | null>(null);
  const [exportErr, setExportErr] = useState<string | null>(null);
  const [showReviewerModal, setShowReviewerModal] = useState(false);
  const [draftReviewers, setDraftReviewers] = useState<Array<{ name: string; driversText: string }>>([]);
  const [savingReviewers, setSavingReviewers] = useState(false);

  const canEdit = hasUserPermission(user, 'daily_audit.manage', user.role === 'admin' || user.role === 'auditor');
  const rows = report?.rows || [];

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (statusFilter !== 'all' && r.overall !== statusFilter) return false;
      if (selectedReviewer !== 'ALL') {
        if (selectedReviewer === 'UNASSIGNED') {
          if (r.reviewers?.length) return false;
        } else if (!r.reviewers?.includes(selectedReviewer)) {
          return false;
        }
      }
      if (!q) return true;
      return (
        r.driver_name.toLowerCase().includes(q) ||
        r.driver_code.toLowerCase().includes(q) ||
        r.vehicle_number.toLowerCase().includes(q) ||
        r.co_driver.toLowerCase().includes(q)
      );
    });
  }, [rows, search, statusFilter, selectedReviewer]);

  const handleExportCsv = () => {
    exportCsv(
      `daily-eld-audit-${auditDate}.csv`,
      ['Driver', 'Driver Code', 'Date', 'Vehicle', 'Co-Driver', 'Log Form', 'Events', 'GPS', 'HOS', 'DVIR', 'PC / YM', 'Overall', 'Reviewers'],
      filteredRows.map((r) => [
        r.driver_name,
        r.driver_code,
        r.date,
        r.vehicle_number,
        r.co_driver,
        r.log_form,
        r.events,
        r.gps_location,
        r.hos,
        r.dvir,
        r.pc?.combined_status || '—',
        r.overall,
        (r.reviewers || []).join(', '),
      ])
    );
  };

  const handleExportExcel = async () => {
    setExportErr(null);
    try {
      await downloadFile(`/api/audit/export.xlsx?date=${encodeURIComponent(auditDate)}`, `daily-eld-audit-${auditDate}.xlsx`);
    } catch (err) {
      setExportErr(err instanceof Error ? err.message : 'Unable to export Excel workbook.');
    }
  };

  const openReviewerEditor = () => {
    setDraftReviewers(
      reviewers.length
        ? reviewers.map((rv) => ({ name: rv.name, driversText: rv.drivers.join('\n') }))
        : [{ name: '', driversText: '' }]
    );
    setShowReviewerModal(true);
  };

  const saveReviewerEditor = async () => {
    setSavingReviewers(true);
    try {
      const cleaned: ReviewerConfig[] = draftReviewers
        .map((item) => ({
          name: item.name.trim(),
          drivers: item.driversText
            .split(/[\n,]/)
            .map((d) => d.trim())
            .filter(Boolean),
        }))
        .filter((item) => item.name.length > 0);
      await onSaveReviewers(cleaned);
      setShowReviewerModal(false);
    } finally {
      setSavingReviewers(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="flex flex-col gap-3 rounded-xl border border-[#dfe5ef] bg-white p-4 shadow-xs lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h2 className="text-lg font-bold text-[#162849]">Daily HOS, ELD &amp; DVIR Audit</h2>
          <p className="text-xs text-[#647184]">
            {report
              ? `${report.summary.total_active_drivers} drivers audited for ${report.date}${report.saved_at ? ` • Saved ${new Date(report.saved_at * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}${report.elapsed !== undefined ? ` • ${report.elapsed}s` : ''}`
              : `No audit loaded yet for ${auditDate}.`}
          </p>
        </div>

        <div className="no-print flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onRefreshAudit(true)}
            disabled={!motiveConfigured || loading}
            className="flex items-center gap-1.5 rounded-lg bg-[#c8102e] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#a90d26] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{loading ? 'Running...' : 'Run Live Audit'}</span>
          </button>
          {canEdit && (
            <button
              type="button"
              onClick={openReviewerEditor}
              className="flex items-center gap-1.5 rounded-lg border border-[#dfe5ef] bg-white px-3 py-2 text-xs font-semibold text-[#172b4d] hover:bg-slate-50"
            >
              <Settings2 className="h-3.5 w-3.5" />
              <span>Reviewer Teams</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filteredRows.length === 0}
            className="flex items-center gap-1.5 rounded-lg border border-[#dfe5ef] bg-white px-3 py-2 text-xs font-semibold text-[#172b4d] hover:bg-slate-50 disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" />
            <span>CSV</span>
          </button>
          <button
            type="button"
            onClick={handleExportExcel}
            disabled={!report}
            className="flex items-center gap-1.5 rounded-lg border border-[#dfe5ef] bg-white px-3 py-2 text-xs font-semibold text-[#172b4d] hover:bg-slate-50 disabled:opacity-50"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-700" />
            <span>Excel</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="flex items-center gap-1.5 rounded-lg border border-[#dfe5ef] bg-white px-3 py-2 text-xs font-semibold text-[#172b4d] hover:bg-slate-50"
          >
            <Printer className="h-3.5 w-3.5" />
            <span>Print</span>
          </button>
        </div>
      </div>

      {(error || exportErr) && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
          {error || exportErr}
        </div>
      )}

      {report?.warnings?.length ? (
        <details className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
          <summary className="cursor-pointer font-semibold">
            {report.warnings.length} data source warning(s)
          </summary>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {report.warnings.slice(0, 20).map((w, idx) => (
              <li key={idx}>{w}</li>
            ))}
          </ul>
        </details>
      ) : null}

      {/* Reviewer Tabs */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setSelectedReviewer('ALL')}
          className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
            selectedReviewer === 'ALL'
              ? 'border-[#162849] bg-[#162849] text-white'
              : 'border-[#dfe5ef] bg-white text-[#172b4d] hover:bg-slate-50'
          }`}
        >
          All Drivers ({rows.length})
        </button>
        {reviewers.map((rv) => {
          const count = rows.filter((r) => r.reviewers?.includes(rv.name)).length;
          return (
            <button
              key={rv.name}
              type="button"
              onClick={() => setSelectedReviewer(rv.name)}
              className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                selectedReviewer === rv.name
                  ? 'border-[#c8102e] bg-[#c8102e] text-white'
                  : 'border-[#dfe5ef] bg-white text-[#172b4d] hover:bg-slate-50'
              }`}
            >
              {rv.name} ({count})
            </button>
          );
        })}
        {reviewers.length > 0 && (
          <button
            type="button"
            onClick={() => setSelectedReviewer('UNASSIGNED')}
            className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
              selectedReviewer === 'UNASSIGNED'
                ? 'border-[#162849] bg-[#162849] text-white'
                : 'border-[#dfe5ef] bg-white text-[#647184] hover:bg-slate-50'
            }`}
          >
            Unassigned ({rows.filter((r) => !r.reviewers?.length).length})
          </button>
        )}
      </div>

      {/* Filters */}
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#647184]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search driver, code, unit, or co-driver..."
            className="w-full rounded-lg border border-[#dfe5ef] bg-white py-2 pr-3 pl-9 text-xs text-[#172b4d] focus:border-[#162849] focus:outline-none"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
          className="rounded-lg border border-[#dfe5ef] bg-white px-3 py-2 text-xs font-medium text-[#172b4d] focus:border-[#162849] focus:outline-none"
        >
          <option value="all">All Statuses</option>
          <option value="Critical">Critical</option>
          <option value="Needs Review">Needs Review</option>
          <option value="Compliant">Compliant</option>
        </select>
      </div>

      {/* 10-column Driver Audit Table */}
      <div className="overflow-hidden rounded-xl border border-[#dfe5ef] bg-white shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[920px] text-left text-xs">
            <thead className="border-b border-[#dfe5ef] bg-slate-50 text-[11px] font-semibold tracking-wide text-[#647184] uppercase">
              <tr>
                <th className="px-4 py-3">Driver</th>
                <th className="px-3 py-3">Unit</th>
                <th className="px-3 py-3">Co-Driver</th>
                <th className="px-3 py-3">Log Form</th>
                <th className="px-3 py-3">Events</th>
                <th className="px-3 py-3">GPS</th>
                <th className="px-3 py-3">HOS</th>
                <th className="px-3 py-3">DVIR</th>
                <th className="px-3 py-3">PC / YM</th>
                <th className="px-4 py-3 text-right">Overall</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-4 py-10 text-center text-xs text-[#647184]">
                    {loading
                      ? 'Fetching live logs, HOS, DVIRs, and vehicle GPS from Motive...'
                      : !motiveConfigured
                        ? 'Add GOMOTIVE_API_KEY in Settings → Secrets to run live daily fleet audits.'
                        : report
                          ? 'No drivers match your current filters.'
                          : 'Click "Run Live Audit" to fetch today’s fleet compliance data from Motive.'}
                  </td>
                </tr>
              ) : (
                filteredRows.map((row) => (
                  <tr
                    key={`${row.driver_id}-${row.date}`}
                    onClick={() => setSelectedRow(row)}
                    className="cursor-pointer transition hover:bg-blue-50/40"
                  >
                    <td className="px-4 py-3">
                      <div className="font-semibold text-[#162849]">{row.driver_name}</div>
                      <div className="text-[11px] text-[#647184]">
                        {row.driver_code}
                        {row.reviewers?.length ? ` • ${row.reviewers.join(', ')}` : ''}
                      </div>
                    </td>
                    <td className="px-3 py-3 font-medium text-[#172b4d]">{row.vehicle_number}</td>
                    <td className="px-3 py-3 text-[#647184]">{row.co_driver}</td>
                    <td className="px-3 py-3"><StatusPill value={row.log_form} /></td>
                    <td className="px-3 py-3"><StatusPill value={row.events} /></td>
                    <td className="px-3 py-3"><StatusPill value={row.gps_location} /></td>
                    <td className="px-3 py-3"><StatusPill value={row.hos} /></td>
                    <td className="px-3 py-3"><StatusPill value={row.dvir} /></td>
                    <td className="px-3 py-3"><StatusPill value={row.pc?.combined_status || 'Pass'} /></td>
                    <td className="px-4 py-3 text-right"><StatusPill value={row.overall} /></td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {selectedRow && (
        <DriverAuditModal
          row={selectedRow}
          user={user}
          motiveConfigured={motiveConfigured}
          onClose={() => setSelectedRow(null)}
        />
      )}

      {/* Reviewer Teams Modal */}
      {showReviewerModal && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
            <div className="flex items-center justify-between bg-[#162849] px-5 py-4 text-white">
              <h3 className="text-sm font-bold">Manage Reviewer Teams</h3>
              <button type="button" onClick={() => setShowReviewerModal(false)} className="rounded p-1 hover:bg-white/15" aria-label="Close reviewer teams modal">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 space-y-4 overflow-y-auto p-5">
              <p className="text-xs text-[#647184]">
                Assign driver names, driver codes, or Motive IDs (one per line or comma-separated) to each auditor tab.
              </p>
              {draftReviewers.map((item, idx) => (
                <div key={idx} className="rounded-xl border border-[#dfe5ef] bg-slate-50 p-3.5 space-y-2">
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={item.name}
                      onChange={(e) =>
                        setDraftReviewers((prev) => prev.map((r, i) => (i === idx ? { ...r, name: e.target.value } : r)))
                      }
                      placeholder="Reviewer name (e.g. Sarah M.)"
                      className="flex-1 rounded-lg border border-[#dfe5ef] bg-white px-3 py-1.5 text-xs font-medium text-[#172b4d] focus:border-[#162849] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setDraftReviewers((prev) => prev.filter((_, i) => i !== idx))}
                      className="rounded-lg border border-red-200 bg-white p-1.5 text-red-600 hover:bg-red-50"
                      aria-label="Remove reviewer"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                  <textarea
                    rows={3}
                    value={item.driversText}
                    onChange={(e) =>
                      setDraftReviewers((prev) => prev.map((r, i) => (i === idx ? { ...r, driversText: e.target.value } : r)))
                    }
                    placeholder="Driver names or IDs, one per line..."
                    className="w-full rounded-lg border border-[#dfe5ef] bg-white px-3 py-2 text-xs text-[#172b4d] focus:border-[#162849] focus:outline-none"
                  />
                </div>
              ))}
              <button
                type="button"
                onClick={() => setDraftReviewers((prev) => [...prev, { name: '', driversText: '' }])}
                className="flex items-center gap-1.5 rounded-lg border border-dashed border-[#162849]/40 px-3 py-2 text-xs font-semibold text-[#162849] hover:bg-slate-50"
              >
                <Plus className="h-3.5 w-3.5" /> Add Reviewer
              </button>
            </div>
            <div className="flex justify-end gap-2 border-t border-[#dfe5ef] bg-slate-50 px-5 py-3">
              <button
                type="button"
                onClick={() => setShowReviewerModal(false)}
                className="rounded-lg border border-[#dfe5ef] bg-white px-3.5 py-2 text-xs font-semibold text-[#647184] hover:bg-slate-100"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingReviewers}
                onClick={saveReviewerEditor}
                className="rounded-lg bg-[#162849] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0c1935] disabled:opacity-50"
              >
                {savingReviewers ? 'Saving...' : 'Save Teams'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
