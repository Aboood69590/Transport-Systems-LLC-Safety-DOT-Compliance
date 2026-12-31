import React, { useMemo, useState } from 'react';
import {
  ArchiveRestore,
  CloudCheck,
  DatabaseBackup,
  Download,
  Loader2,
  RefreshCw,
  RotateCcw,
  Upload,
} from 'lucide-react';
import {
  buildArchiveExportPayload,
  downloadJsonBackup,
  recordBackupSnapshot,
  restoreFromBackupJson,
  setWorkItemArchived,
  setWorkItemDeleted,
  syncExistingPortalRecords,
} from '../../lib/workArchive';
import {
  formatWorkDateTime,
  todayIsoDate,
  type WorkBackupLog,
  type WorkItem,
  type WorkTimelineEvent,
} from '../../types/workDatabase';
import { WorkTypeBadge } from './WorkBadges';

interface WorkBackupsViewProps {
  items: WorkItem[];
  timeline: WorkTimelineEvent[];
  backups: WorkBackupLog[];
  loading: boolean;
  onRefresh: () => Promise<void>;
  onSelectItem: (item: WorkItem) => void;
}

export const WorkBackupsView: React.FC<WorkBackupsViewProps> = ({
  items,
  timeline,
  backups,
  loading,
  onRefresh,
  onSelectItem,
}) => {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const archivedItems = useMemo(() => items.filter((i) => !i.isDeleted && i.isArchived), [items]);
  const trashedItems = useMemo(() => items.filter((i) => i.isDeleted), [items]);

  const handleManualBackup = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await recordBackupSnapshot(
        items,
        timeline,
        'manual',
        `Manual Cloud Backup — ${todayIsoDate()}`,
        'Triggered from Backups & Recovery Center.'
      );
      await onRefresh();
      setNotice(
        res.storageUploaded
          ? 'Backup metadata logged in Firestore and full JSON snapshot uploaded to Firebase Storage.'
          : 'Backup catalog entry saved in Firestore. Use Download Full JSON Backup to keep an offline copy as well.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create cloud backup.');
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadJson = () => {
    const payload = buildArchiveExportPayload(items, timeline);
    downloadJsonBackup(payload);
    setNotice(`Exported ${items.length} record(s) and ${timeline.length} timeline event(s) to JSON.`);
  };

  const handleRestoreJson = async (file: File) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const text = await file.text();
      const res = await restoreFromBackupJson(text, items, timeline);
      await onRefresh();
      setNotice(`Restore complete: imported ${res.imported} missing record(s), skipped ${res.skipped} existing record(s) without overwriting.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to restore backup file.');
    } finally {
      setBusy(false);
    }
  };

  const handleSyncPortal = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await syncExistingPortalRecords(items);
      await onRefresh();
      setNotice(
        `Portal sync complete: archived ${res.imported} record(s) from DOT Audits, Daily Audit Actions, and Team Chat (${res.skipped} already archived).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to import existing portal records.');
    } finally {
      setBusy(false);
    }
  };

  const handleRecoverTrash = async (item: WorkItem) => {
    setBusy(true);
    setError(null);
    try {
      await setWorkItemDeleted(item, false);
      await onRefresh();
      setNotice(`Recovered "${item.title}" from trash.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to recover record.');
    } finally {
      setBusy(false);
    }
  };

  const handleUnarchive = async (item: WorkItem) => {
    setBusy(true);
    setError(null);
    try {
      await setWorkItemArchived(item, false);
      await onRefresh();
      setNotice(`Unarchived "${item.title}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to unarchive record.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-[#162849]">Backups, Recovery &amp; Data Sync</h2>
          <p className="text-xs text-[#647184]">
            Permanent cloud protection with automatic daily snapshots, immutable history, soft-delete recovery, and safe JSON restore.
          </p>
        </div>
        <button
          type="button"
          disabled={loading || busy}
          onClick={() => void onRefresh()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#dfe5ef] bg-white px-3 py-2 text-xs font-semibold text-[#162849] hover:bg-slate-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Cloud Storage Guarantee Banner */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900">
        <CloudCheck className="h-5 w-5 shrink-0 text-emerald-700" />
        <div className="flex-1">
          <div className="font-bold">Cloud Firestore Permanent Storage Active</div>
          <div className="text-[11px] text-emerald-800">
            All Universal Work Database records save directly to Cloud Firestore with immutable version snapshots and no client hard-delete.
            Browser localStorage is never used as permanent storage.
          </div>
        </div>
      </div>

      {notice && (
        <div className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900">{notice}</div>
      )}
      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-[#c8102e]">{error}</div>
      )}

      {/* Action Cards */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div className="rounded-xl border border-[#dfe5ef] bg-white p-4 shadow-xs">
          <div className="flex items-center gap-2 font-bold text-[#162849]">
            <DatabaseBackup className="h-4.5 w-4.5 text-[#162849]" />
            <span className="text-sm">Manual &amp; Daily Backups</span>
          </div>
          <p className="mt-1.5 text-xs text-[#647184]">
            An automatic daily backup runs once per day on sign-in. You can also capture or download a full snapshot anytime.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={handleManualBackup}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#162849] px-3 py-2 text-xs font-semibold text-white hover:bg-[#0c1935] disabled:opacity-50"
            >
              {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Run Backup Now
            </button>
            <button
              type="button"
              onClick={handleDownloadJson}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#dfe5ef] bg-white px-3 py-2 text-xs font-semibold text-[#162849] hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" />
              Export JSON
            </button>
          </div>
        </div>

        <div className="rounded-xl border border-[#dfe5ef] bg-white p-4 shadow-xs">
          <div className="flex items-center gap-2 font-bold text-[#162849]">
            <Upload className="h-4.5 w-4.5 text-blue-700" />
            <span className="text-sm">Restore / Merge Backup</span>
          </div>
          <p className="mt-1.5 text-xs text-[#647184]">
            Import a previously exported JSON backup. Existing records are never overwritten; a pre-restore snapshot is logged first.
          </p>
          <label className="mt-3 inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#dfe5ef] bg-white px-3 py-2 text-xs font-semibold text-[#162849] hover:bg-slate-50">
            <Upload className="h-3.5 w-3.5" />
            Choose Backup JSON
            <input
              type="file"
              accept=".json,application/json"
              className="hidden"
              disabled={busy}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleRestoreJson(f);
                e.target.value = '';
              }}
            />
          </label>
        </div>

        <div className="rounded-xl border border-[#dfe5ef] bg-white p-4 shadow-xs">
          <div className="flex items-center gap-2 font-bold text-[#162849]">
            <RefreshCw className="h-4.5 w-4.5 text-emerald-700" />
            <span className="text-sm">Sync Existing Portal Modules</span>
          </div>
          <p className="mt-1.5 text-xs text-[#647184]">
            Safely copy DOT Audit Sessions, Daily Audit Actions, and Team Chat messages into the cloud archive without duplicates.
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={handleSyncPortal}
            className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
          >
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Import Portal Records
          </button>
        </div>
      </div>

      {/* Recovery Sections */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-[#dfe5ef] bg-white p-4 shadow-xs">
          <h3 className="mb-3 text-sm font-bold text-[#162849]">
            Recoverable Trash ({trashedItems.length})
          </h3>
          {trashedItems.length === 0 ? (
            <div className="rounded-lg bg-slate-50 p-6 text-center text-xs text-[#647184]">
              No soft-deleted records in trash.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {trashedItems.map((item) => (
                <div key={item.id} className="flex items-center justify-between gap-2 py-2.5 text-xs">
                  <button
                    type="button"
                    onClick={() => onSelectItem(item)}
                    className="min-w-0 text-left hover:underline"
                  >
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono text-[10px] font-bold text-[#647184]">{item.code}</span>
                      <WorkTypeBadge type={item.type} />
                    </div>
                    <div className="mt-0.5 truncate font-semibold text-[#162849]">{item.title}</div>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleRecoverTrash(item)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Recover
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-[#dfe5ef] bg-white p-4 shadow-xs">
          <h3 className="mb-3 text-sm font-bold text-[#162849]">
            Archived Records ({archivedItems.length})
          </h3>
          {archivedItems.length === 0 ? (
            <div className="rounded-lg bg-slate-50 p-6 text-center text-xs text-[#647184]">
              No archived records yet.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {archivedItems.map((item) => (
                <div key={item.id} className="flex items-center justify-between gap-2 py-2.5 text-xs">
                  <button
                    type="button"
                    onClick={() => onSelectItem(item)}
                    className="min-w-0 text-left hover:underline"
                  >
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono text-[10px] font-bold text-[#647184]">{item.code}</span>
                      <WorkTypeBadge type={item.type} />
                    </div>
                    <div className="mt-0.5 truncate font-semibold text-[#162849]">{item.title}</div>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleUnarchive(item)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#dfe5ef] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#162849] hover:bg-slate-50"
                  >
                    <ArchiveRestore className="h-3 w-3" />
                    Restore
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Backup History Table */}
      <div className="overflow-hidden rounded-xl border border-[#dfe5ef] bg-white shadow-xs">
        <div className="border-b border-[#dfe5ef] px-4 py-3">
          <h3 className="text-sm font-bold text-[#162849]">Cloud Backup History</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] text-left text-xs">
            <thead className="border-b border-[#dfe5ef] bg-slate-50 text-[11px] font-semibold text-[#647184] uppercase">
              <tr>
                <th className="px-4 py-2.5">Snapshot Label</th>
                <th className="px-3 py-2.5">Trigger</th>
                <th className="px-3 py-2.5">Records</th>
                <th className="px-3 py-2.5">Storage File</th>
                <th className="px-4 py-2.5 text-right">Captured At</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {backups.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-[#647184]">
                    No backup snapshots logged yet.
                  </td>
                </tr>
              ) : (
                backups.map((b) => (
                  <tr key={b.id}>
                    <td className="px-4 py-2.5 font-semibold text-[#162849]">{b.label}</td>
                    <td className="px-3 py-2.5 capitalize text-[#647184]">{b.triggerType.replace('_', ' ')}</td>
                    <td className="px-3 py-2.5 tabular-nums text-[#172b4d]">
                      {b.recordCount} total ({b.activeCount} active · {b.archivedCount} archived · {b.deletedCount} trash)
                    </td>
                    <td className="px-3 py-2.5 text-[11px] text-[#647184]">
                      {b.storagePath ? 'Stored in Firebase Storage' : 'Catalog logged in Firestore'}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-[#647184]">
                      {formatWorkDateTime(b.createdAt)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
