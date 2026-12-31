import React, { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  Download,
  History,
  Link2,
  Loader2,
  Paperclip,
  Pencil,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import {
  attachFileToWorkItem,
  loadItemVersions,
  restoreWorkItemVersion,
  saveAiSummaryToArchive,
  setWorkItemArchived,
  setWorkItemDeleted,
  updateWorkItem,
} from '../../lib/workArchive';
import {
  formatWorkDateTime,
  WORK_SOURCE_LABELS,
  type WorkItem,
  type WorkItemStatus,
  type WorkItemType,
  type WorkVersionSnapshot,
} from '../../types/workDatabase';
import { toCompactWorkRecord, WorkPriorityBadge, WorkStatusBadge, WorkTypeBadge } from './WorkBadges';

interface WorkItemDrawerProps {
  item: WorkItem;
  allItems: WorkItem[];
  onClose: () => void;
  onEdit: (item: WorkItem) => void;
  onSelectItem: (item: WorkItem) => void;
  onCreateChild: (opts: { type: WorkItemType; projectId: string; parentId: string }) => void;
  onRefresh: () => Promise<void>;
}

export const WorkItemDrawer: React.FC<WorkItemDrawerProps> = ({
  item,
  allItems,
  onClose,
  onEdit,
  onSelectItem,
  onCreateChild,
  onRefresh,
}) => {
  const [tab, setTab] = useState<'overview' | 'links' | 'history'>('overview');
  const [versions, setVersions] = useState<WorkVersionSnapshot[]>([]);
  const [versionsLoading, setVersionsLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [aiSummary, setAiSummary] = useState<string | null>(null);
  const [aiLoading, setAiLoading] = useState(false);

  const isProjectLike = item.type === 'project' || item.type === 'subproject';

  const children = useMemo(
    () =>
      allItems.filter(
        (other) =>
          other.id !== item.id &&
          !other.isDeleted &&
          (other.parentId === item.id || (isProjectLike && other.projectId === item.id))
      ),
    [allItems, item.id, isProjectLike]
  );

  const relatedItems = useMemo(() => {
    const idSet = new Set(item.relatedIds || []);
    return allItems.filter(
      (other) => other.id !== item.id && !other.isDeleted && (idSet.has(other.id) || (other.relatedIds || []).includes(item.id))
    );
  }, [allItems, item.id, item.relatedIds]);

  const parentItem = useMemo(
    () => allItems.find((x) => x.id === item.parentId) || null,
    [allItems, item.parentId]
  );

  const projectItem = useMemo(
    () => allItems.find((x) => x.id === item.projectId) || null,
    [allItems, item.projectId]
  );

  useEffect(() => {
    if (tab !== 'history') return;
    setVersionsLoading(true);
    loadItemVersions(item.id)
      .then(setVersions)
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load version history.'))
      .finally(() => setVersionsLoading(false));
  }, [tab, item.id, item.version]);

  const handleStatusChange = async (next: WorkItemStatus) => {
    setBusy(true);
    setError(null);
    try {
      await updateWorkItem(item, { status: next });
      await onRefresh();
      setNotice(`Status updated to ${next.replace('_', ' ')}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update status.');
    } finally {
      setBusy(false);
    }
  };

  const handleArchiveToggle = async () => {
    setBusy(true);
    setError(null);
    try {
      await setWorkItemArchived(item, !item.isArchived);
      await onRefresh();
      setNotice(item.isArchived ? 'Record unarchived.' : 'Record archived.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update archive state.');
    } finally {
      setBusy(false);
    }
  };

  const handleSoftDeleteToggle = async () => {
    setBusy(true);
    setError(null);
    try {
      await setWorkItemDeleted(item, !item.isDeleted);
      await onRefresh();
      setNotice(item.isDeleted ? 'Record recovered from trash.' : 'Moved to recoverable trash (never permanently deleted).');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update deletion state.');
    } finally {
      setBusy(false);
    }
  };

  const handleFileUpload = async (file: File) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await attachFileToWorkItem(item, file);
      await onRefresh();
      setNotice(result.storageWarning || `Attached "${file.name}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to attach file.');
    } finally {
      setBusy(false);
    }
  };

  const handleRestoreVersion = async (v: WorkVersionSnapshot) => {
    setBusy(true);
    setError(null);
    try {
      await restoreWorkItemVersion(item, v);
      await onRefresh();
      setNotice(`Restored content from version v${v.version} as a new revision.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to restore version.');
    } finally {
      setBusy(false);
    }
  };

  const handleGenerateAiSummary = async () => {
    setAiLoading(true);
    setError(null);
    try {
      const scope = isProjectLike ? 'project' : 'record';
      const records = isProjectLike
        ? [item, ...children].map(toCompactWorkRecord)
        : [toCompactWorkRecord(item), ...relatedItems.map(toCompactWorkRecord)];
      const res = await apiFetch<{ summary: string }>('/api/work-ai', {
        method: 'POST',
        body: JSON.stringify({
          action: 'summarize',
          scope,
          label: `${item.code} — ${item.title}`,
          records,
          extraContext: item.body.slice(0, 6000),
        }),
      });
      setAiSummary(res.summary);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI summary unavailable.');
    } finally {
      setAiLoading(false);
    }
  };

  const handleSaveAiSummary = async () => {
    if (!aiSummary) return;
    setBusy(true);
    try {
      await saveAiSummaryToArchive(
        isProjectLike ? 'project' : 'custom',
        item.id,
        `${isProjectLike ? 'Project Summary' : 'Record Summary'}: ${item.title}`,
        aiSummary,
        isProjectLike ? children.length + 1 : 1
      );
      setNotice('AI summary saved permanently to your archive.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save AI summary.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/40" onClick={onClose}>
      <div
        className="flex h-full w-full max-w-2xl flex-col bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="border-b border-[#dfe5ef] px-5 py-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-mono text-[11px] font-bold text-[#647184]">{item.code}</span>
                <WorkTypeBadge type={item.type} />
                <WorkStatusBadge status={item.status} />
                <WorkPriorityBadge priority={item.priority} />
                <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                  v{item.version}
                </span>
                {item.isDeleted && (
                  <span className="rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-semibold text-[#c8102e]">
                    In Trash
                  </span>
                )}
              </div>
              <h2 className="mt-1.5 text-lg font-bold text-[#162849]">{item.title}</h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-[#647184] hover:bg-slate-100 hover:text-[#162849]"
              aria-label="Close drawer"
            >
              <X className="h-4.5 w-4.5" />
            </button>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => onEdit(item)}
              className="inline-flex items-center gap-1 rounded-lg bg-[#162849] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0c1935]"
            >
              <Pencil className="h-3.5 w-3.5" />
              Edit
            </button>
            <select
              disabled={busy}
              value={item.status}
              onChange={(e) => handleStatusChange(e.target.value as WorkItemStatus)}
              className="rounded-lg border border-[#dfe5ef] bg-white px-2.5 py-1.5 text-xs font-medium text-[#162849]"
            >
              <option value="pending">Pending</option>
              <option value="in_progress">In Progress</option>
              <option value="completed">Completed</option>
              <option value="blocked">Blocked</option>
              <option value="archived">Archived</option>
            </select>
            <button
              type="button"
              disabled={busy}
              onClick={handleArchiveToggle}
              className="inline-flex items-center gap-1 rounded-lg border border-[#dfe5ef] px-2.5 py-1.5 text-xs font-semibold text-[#162849] hover:bg-slate-50"
            >
              {item.isArchived ? <ArchiveRestore className="h-3.5 w-3.5" /> : <Archive className="h-3.5 w-3.5" />}
              {item.isArchived ? 'Unarchive' : 'Archive'}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleSoftDeleteToggle}
              className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-2.5 py-1.5 text-xs font-semibold text-[#c8102e] hover:bg-red-50"
            >
              {item.isDeleted ? <RotateCcw className="h-3.5 w-3.5" /> : <Trash2 className="h-3.5 w-3.5" />}
              {item.isDeleted ? 'Recover' : 'Trash'}
            </button>
          </div>

          <div className="mt-3 flex gap-1 border-b border-transparent">
            {[
              { id: 'overview', label: 'Details & Notes' },
              { id: 'links', label: `Connected Records (${children.length + relatedItems.length})` },
              { id: 'history', label: `Version History (v${item.version})` },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id as 'overview' | 'links' | 'history')}
                className={`rounded-t-lg px-3 py-1.5 text-xs font-semibold ${
                  tab === t.id
                    ? 'bg-slate-100 text-[#162849]'
                    : 'text-[#647184] hover:text-[#162849]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4 text-xs">
          {notice && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-emerald-800">{notice}</div>
          )}
          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[#c8102e]">{error}</div>
          )}

          {tab === 'overview' && (
            <>
              <div className="grid grid-cols-2 gap-3 rounded-xl border border-[#dfe5ef] bg-slate-50/70 p-3 sm:grid-cols-3">
                <div>
                  <div className="text-[10px] font-semibold text-[#647184] uppercase">Category</div>
                  <div className="mt-0.5 font-semibold text-[#162849]">{item.category}</div>
                </div>
                <div>
                  <div className="text-[10px] font-semibold text-[#647184] uppercase">Source Module</div>
                  <div className="mt-0.5 font-medium text-[#172b4d]">{WORK_SOURCE_LABELS[item.sourceModule]}</div>
                </div>
                <div>
                  <div className="text-[10px] font-semibold text-[#647184] uppercase">Started</div>
                  <div className="mt-0.5 tabular-nums text-[#172b4d]">{item.startedAt || '—'}</div>
                </div>
                <div>
                  <div className="text-[10px] font-semibold text-[#647184] uppercase">Due Date</div>
                  <div className="mt-0.5 tabular-nums text-[#172b4d]">{item.dueDate || '—'}</div>
                </div>
                <div>
                  <div className="text-[10px] font-semibold text-[#647184] uppercase">Completed</div>
                  <div className="mt-0.5 tabular-nums text-[#172b4d]">{item.completedAt || '—'}</div>
                </div>
                <div>
                  <div className="text-[10px] font-semibold text-[#647184] uppercase">Last Saved</div>
                  <div className="mt-0.5 text-[#172b4d]">{formatWorkDateTime(item.updatedAt)}</div>
                </div>
              </div>

              {(projectItem || parentItem) && (
                <div className="flex flex-wrap gap-2">
                  {projectItem && (
                    <button
                      type="button"
                      onClick={() => onSelectItem(projectItem)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#dfe5ef] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#162849] hover:bg-blue-50"
                    >
                      Project: {projectItem.code} — {projectItem.title}
                    </button>
                  )}
                  {parentItem && parentItem.id !== projectItem?.id && (
                    <button
                      type="button"
                      onClick={() => onSelectItem(parentItem)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#dfe5ef] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#162849] hover:bg-blue-50"
                    >
                      Parent: {parentItem.code} — {parentItem.title}
                    </button>
                  )}
                </div>
              )}

              {item.summary && (
                <div>
                  <div className="mb-1 text-[11px] font-bold text-[#162849]">Summary</div>
                  <p className="rounded-lg border border-[#dfe5ef] bg-white p-3 leading-relaxed text-[#172b4d]">
                    {item.summary}
                  </p>
                </div>
              )}

              <div>
                <div className="mb-1 text-[11px] font-bold text-[#162849]">Full Details / Documentation</div>
                <pre className="whitespace-pre-wrap rounded-lg border border-[#dfe5ef] bg-white p-3 font-sans text-xs leading-relaxed text-[#172b4d]">
                  {item.body || 'No detailed notes recorded yet.'}
                </pre>
              </div>

              {item.tags.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {item.tags.map((t) => (
                    <span key={t} className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-[#162849]">
                      #{t}
                    </span>
                  ))}
                </div>
              )}

              {/* Attachment */}
              <div className="rounded-xl border border-[#dfe5ef] bg-slate-50 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-semibold text-[#162849]">
                    <Paperclip className="h-4 w-4 text-[#647184]" />
                    <span>Document Attachment</span>
                  </div>
                  <label className="cursor-pointer rounded-lg border border-[#dfe5ef] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#162849] hover:bg-slate-50">
                    {item.fileName ? 'Replace File' : 'Upload File'}
                    <input
                      type="file"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void handleFileUpload(f);
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>
                {item.fileName ? (
                  <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-[#dfe5ef] bg-white px-3 py-2">
                    <div className="min-w-0">
                      <div className="truncate font-semibold text-[#162849]">{item.fileName}</div>
                      <div className="text-[11px] text-[#647184]">
                        {Math.round(item.fileSize / 1024)} KB · {item.fileMimeType || 'file'}
                      </div>
                    </div>
                    {item.fileDownloadUrl && (
                      <a
                        href={item.fileDownloadUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg bg-[#162849] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#0c1935]"
                      >
                        <Download className="h-3 w-3" />
                        Open
                      </a>
                    )}
                  </div>
                ) : (
                  <p className="mt-1.5 text-[11px] text-[#647184]">No file attached yet.</p>
                )}
              </div>

              {/* AI Progress Summary */}
              <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 font-semibold text-[#162849]">
                    <Sparkles className="h-4 w-4 text-blue-700" />
                    <span>{isProjectLike ? 'AI Project Progress Summary' : 'AI Record Summary'}</span>
                  </div>
                  <button
                    type="button"
                    disabled={aiLoading}
                    onClick={handleGenerateAiSummary}
                    className="inline-flex items-center gap-1 rounded-lg border border-blue-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-blue-800 hover:bg-blue-50 disabled:opacity-50"
                  >
                    {aiLoading && <Loader2 className="h-3 w-3 animate-spin" />}
                    Generate Summary
                  </button>
                </div>
                {aiSummary && (
                  <div className="mt-2.5 space-y-2">
                    <pre className="whitespace-pre-wrap rounded-lg border border-blue-200 bg-white p-3 font-sans text-xs leading-relaxed text-[#172b4d]">
                      {aiSummary}
                    </pre>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleSaveAiSummary}
                      className="rounded-lg bg-[#162849] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#0c1935]"
                    >
                      Save Summary to Archive
                    </button>
                  </div>
                )}
              </div>
            </>
          )}

          {tab === 'links' && (
            <div className="space-y-4">
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() =>
                    onCreateChild({
                      type: isProjectLike ? 'task' : 'activity',
                      projectId: isProjectLike ? item.id : item.projectId,
                      parentId: item.id,
                    })
                  }
                  className="inline-flex items-center gap-1 rounded-lg bg-[#162849] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0c1935]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add {isProjectLike ? 'Task' : 'Activity'}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onCreateChild({
                      type: 'note',
                      projectId: isProjectLike ? item.id : item.projectId,
                      parentId: item.id,
                    })
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-[#dfe5ef] bg-white px-3 py-1.5 text-xs font-semibold text-[#162849] hover:bg-slate-50"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Note
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onCreateChild({
                      type: 'report',
                      projectId: isProjectLike ? item.id : item.projectId,
                      parentId: item.id,
                    })
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-[#dfe5ef] bg-white px-3 py-1.5 text-xs font-semibold text-[#162849] hover:bg-slate-50"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Report
                </button>
              </div>

              <div>
                <div className="mb-2 font-bold text-[#162849]">
                  Contained / Child Records ({children.length})
                </div>
                {children.length === 0 ? (
                  <p className="rounded-lg border border-[#dfe5ef] bg-slate-50 p-4 text-center text-[#647184]">
                    No child tasks, activities, notes, or reports linked yet.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {children.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => onSelectItem(c)}
                        className="flex w-full items-center justify-between gap-2 rounded-lg border border-[#dfe5ef] bg-white px-3 py-2 text-left hover:bg-blue-50/50"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono text-[10px] font-bold text-[#647184]">{c.code}</span>
                            <WorkTypeBadge type={c.type} />
                          </div>
                          <div className="mt-0.5 truncate font-semibold text-[#162849]">{c.title}</div>
                        </div>
                        <WorkStatusBadge status={c.status} />
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <div className="mb-2 flex items-center gap-1.5 font-bold text-[#162849]">
                  <Link2 className="h-3.5 w-3.5" />
                  Cross-Linked Related Records ({relatedItems.length})
                </div>
                {relatedItems.length === 0 ? (
                  <p className="rounded-lg border border-[#dfe5ef] bg-slate-50 p-4 text-center text-[#647184]">
                    Use Edit → Check Duplicates &amp; Links to cross-link related records.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {relatedItems.map((r) => (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => onSelectItem(r)}
                        className="flex w-full items-center justify-between gap-2 rounded-lg border border-[#dfe5ef] bg-white px-3 py-2 text-left hover:bg-blue-50/50"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono text-[10px] font-bold text-[#647184]">{r.code}</span>
                            <WorkTypeBadge type={r.type} />
                          </div>
                          <div className="mt-0.5 truncate font-semibold text-[#162849]">{r.title}</div>
                        </div>
                        <WorkStatusBadge status={r.status} />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'history' && (
            <div className="space-y-2.5">
              <div className="flex items-center gap-1.5 text-[11px] text-[#647184]">
                <History className="h-3.5 w-3.5" />
                <span>Every revision is stored permanently and cannot be deleted or overwritten.</span>
              </div>
              {versionsLoading ? (
                <div className="flex items-center justify-center py-8 text-[#647184]">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading version history...
                </div>
              ) : versions.length === 0 ? (
                <div className="rounded-lg border border-[#dfe5ef] bg-slate-50 p-6 text-center text-[#647184]">
                  No historical snapshots found.
                </div>
              ) : (
                versions.map((v) => (
                  <div key={v.id} className="rounded-xl border border-[#dfe5ef] bg-white p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="rounded bg-[#162849] px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                          v{v.version}
                        </span>
                        <span className="font-semibold text-[#162849]">{v.changeSummary}</span>
                      </div>
                      {v.version !== item.version && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleRestoreVersion(v)}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#dfe5ef] px-2 py-1 text-[10px] font-semibold text-[#162849] hover:bg-slate-50"
                        >
                          <RotateCcw className="h-3 w-3" />
                          Restore This Version
                        </button>
                      )}
                    </div>
                    <div className="mt-1 text-[11px] text-[#647184]">
                      {formatWorkDateTime(v.createdAt)} · {v.createdByEmail || 'user'} · Status:{' '}
                      <strong>{v.snapshotStatus}</strong>
                    </div>
                    <div className="mt-2 rounded bg-slate-50 p-2 text-[11px] text-[#172b4d]">
                      <div className="font-semibold">{v.snapshotTitle}</div>
                      {v.snapshotSummary && <div className="mt-0.5 text-[#647184]">{v.snapshotSummary}</div>}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
