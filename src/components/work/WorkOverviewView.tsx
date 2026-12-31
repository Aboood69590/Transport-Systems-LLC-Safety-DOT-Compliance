import React, { useMemo, useState } from 'react';
import {
  CalendarClock,
  CheckCircle2,
  Clock,
  FolderKanban,
  Layers,
  Loader2,
  Paperclip,
  Plus,
  Sparkles,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { saveAiSummaryToArchive } from '../../lib/workArchive';
import {
  formatWorkDateTime,
  todayIsoDate,
  type WorkAiSummary,
  type WorkItem,
  type WorkItemType,
  type WorkTimelineEvent,
} from '../../types/workDatabase';
import { toCompactWorkRecord, WorkStatusBadge, WorkTypeBadge } from './WorkBadges';

interface WorkOverviewViewProps {
  items: WorkItem[];
  timeline: WorkTimelineEvent[];
  aiSummaries: WorkAiSummary[];
  loading: boolean;
  onSelectItem: (item: WorkItem) => void;
  onOpenCreate: (defaultType?: WorkItemType) => void;
  onRefresh: () => Promise<void>;
}

type Period = 'day' | 'week' | 'month' | 'year';

export const WorkOverviewView: React.FC<WorkOverviewViewProps> = ({
  items,
  timeline,
  aiSummaries,
  loading,
  onSelectItem,
  onOpenCreate,
  onRefresh,
}) => {
  const [period, setPeriod] = useState<Period>('week');
  const [aiScope, setAiScope] = useState<'daily' | 'weekly'>('daily');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiDraft, setAiDraft] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [savingSummary, setSavingSummary] = useState(false);

  const liveItems = useMemo(() => items.filter((i) => !i.isDeleted), [items]);
  const activeProjects = useMemo(
    () => liveItems.filter((i) => i.type === 'project' || i.type === 'subproject'),
    [liveItems]
  );
  const tasks = useMemo(
    () => liveItems.filter((i) => i.type === 'task' || i.type === 'subtask'),
    [liveItems]
  );
  const completed = useMemo(
    () => liveItems.filter((i) => i.status === 'completed'),
    [liveItems]
  );
  const pending = useMemo(
    () => liveItems.filter((i) => i.status === 'pending' || i.status === 'in_progress' || i.status === 'blocked'),
    [liveItems]
  );
  const documents = useMemo(
    () => liveItems.filter((i) => Boolean(i.fileName) || i.type === 'document' || i.type === 'report'),
    [liveItems]
  );

  const upcomingDeadlines = useMemo(() => {
    const today = todayIsoDate();
    return liveItems
      .filter((i) => i.dueDate && i.status !== 'completed' && i.status !== 'archived' && i.dueDate >= today)
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
      .slice(0, 6);
  }, [liveItems]);

  const completedBuckets = useMemo(() => {
    const map = new Map<string, number>();
    const now = new Date();
    const bucketCount = period === 'day' ? 7 : period === 'week' ? 8 : period === 'month' ? 6 : 4;

    const getKey = (d: Date): string => {
      if (period === 'day') return d.toISOString().slice(0, 10);
      if (period === 'week') {
        const copy = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
        const day = copy.getUTCDay() || 7;
        copy.setUTCDate(copy.getUTCDate() - day + 1);
        return `Wk ${copy.toISOString().slice(5, 10)}`;
      }
      if (period === 'month') return d.toISOString().slice(0, 7);
      return String(d.getUTCFullYear());
    };

    const keys: string[] = [];
    for (let i = bucketCount - 1; i >= 0; i -= 1) {
      const d = new Date(now);
      if (period === 'day') d.setDate(d.getDate() - i);
      else if (period === 'week') d.setDate(d.getDate() - i * 7);
      else if (period === 'month') d.setMonth(d.getMonth() - i);
      else d.setFullYear(d.getFullYear() - i);
      const k = getKey(d);
      if (!map.has(k)) {
        map.set(k, 0);
        keys.push(k);
      }
    }

    for (const item of completed) {
      const dateStr = item.completedAt || item.startedAt;
      const d = dateStr ? new Date(`${dateStr}T12:00:00Z`) : item.updatedAt?.toDate?.();
      if (!d || Number.isNaN(d.getTime())) continue;
      const k = getKey(d);
      if (map.has(k)) {
        map.set(k, (map.get(k) || 0) + 1);
      }
    }

    const bars = keys.map((label) => ({ label, count: map.get(label) || 0 }));
    const max = Math.max(1, ...bars.map((b) => b.count));
    return { bars, max };
  }, [completed, period]);

  const handleGenerateSummary = async () => {
    setAiError(null);
    setAiLoading(true);
    try {
      const daysBack = aiScope === 'daily' ? 1 : 7;
      const cutoff = new Date();
      cutoff.setDate(cutoff.getDate() - daysBack);
      const cutoffIso = cutoff.toISOString().slice(0, 10);
      const relevant = liveItems.filter(
        (i) => i.startedAt >= cutoffIso || i.completedAt >= cutoffIso || (i.updatedAt?.toDate?.() || new Date(0)) >= cutoff
      );
      const pool = relevant.length > 0 ? relevant : liveItems.slice(0, 40);
      const res = await apiFetch<{ summary: string }>('/api/work-ai', {
        method: 'POST',
        body: JSON.stringify({
          action: 'summarize',
          scope: aiScope,
          label: `${aiScope === 'daily' ? 'Daily' : 'Weekly'} Work Digest (${todayIsoDate()})`,
          records: pool.slice(0, 80).map(toCompactWorkRecord),
        }),
      });
      setAiDraft(res.summary);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Unable to generate AI summary.');
    } finally {
      setAiLoading(false);
    }
  };

  const handleSaveAiDraft = async () => {
    if (!aiDraft) return;
    setSavingSummary(true);
    try {
      await saveAiSummaryToArchive(
        aiScope,
        todayIsoDate(),
        `${aiScope === 'daily' ? 'Daily' : 'Weekly'} Work Summary — ${todayIsoDate()}`,
        aiDraft,
        liveItems.length
      );
      setAiDraft(null);
      await onRefresh();
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Failed to save summary.');
    } finally {
      setSavingSummary(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-[#162849]">Universal Work Overview</h2>
          <p className="text-xs text-[#647184]">
            Permanent cloud archive synced to Firestore — projects, tasks, decisions, notes, documents &amp; history.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => onOpenCreate('project')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#dfe5ef] bg-white px-3 py-2 text-xs font-semibold text-[#162849] hover:bg-slate-50"
          >
            <Plus className="h-3.5 w-3.5" />
            New Project
          </button>
          <button
            type="button"
            onClick={() => onOpenCreate('task')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#162849] px-3 py-2 text-xs font-semibold text-white hover:bg-[#0c1935]"
          >
            <Plus className="h-3.5 w-3.5" />
            New Record
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
        {[
          { label: 'Total Work Records', value: liveItems.length, color: 'text-[#162849]', icon: Layers },
          { label: 'Projects', value: activeProjects.length, color: 'text-[#162849]', icon: FolderKanban },
          { label: 'Tasks & Subtasks', value: tasks.length, color: 'text-blue-700', icon: Clock },
          { label: 'Completed Work', value: completed.length, color: 'text-emerald-700', icon: CheckCircle2 },
          { label: 'Pending / Active', value: pending.length, color: 'text-amber-600', icon: CalendarClock },
          { label: 'Documents & Reports', value: documents.length, color: 'text-[#c8102e]', icon: Paperclip },
        ].map((k) => {
          const Icon = k.icon;
          return (
            <div key={k.label} className="rounded-xl border border-[#dfe5ef] bg-white p-4 shadow-xs">
              <div className="flex items-center justify-between text-[11px] font-medium text-[#647184]">
                <span>{k.label}</span>
                <Icon className="h-3.5 w-3.5 opacity-65" />
              </div>
              <div className={`mt-2 text-2xl font-extrabold tabular-nums ${k.color}`}>
                {loading ? '—' : k.value}
              </div>
            </div>
          );
        })}
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Completed Work Chart */}
        <div className="rounded-xl border border-[#dfe5ef] bg-white p-4 shadow-xs lg:col-span-2">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-[#162849]">Work Completed Over Time</h3>
              <p className="text-[11px] text-[#647184]">Track output by day, week, month, or year.</p>
            </div>
            <div className="flex rounded-lg border border-[#dfe5ef] bg-slate-50 p-0.5 text-[11px] font-semibold">
              {(['day', 'week', 'month', 'year'] as Period[]).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPeriod(p)}
                  className={`rounded-md px-2.5 py-1 capitalize ${
                    period === p ? 'bg-[#162849] text-white' : 'text-[#647184] hover:text-[#162849]'
                  }`}
                >
                  {p}
                </button>
              ))}
            </div>
          </div>

          <div className="flex h-44 items-end gap-2 pt-4">
            {completedBuckets.bars.map((b) => {
              const pct = Math.max(b.count > 0 ? 10 : 2, Math.round((b.count / completedBuckets.max) * 100));
              return (
                <div key={b.label} className="flex flex-1 flex-col items-center gap-1.5">
                  <div className="text-[11px] font-bold tabular-nums text-[#162849]">{b.count}</div>
                  <div className="flex h-32 w-full items-end justify-center rounded-t bg-slate-50 px-1">
                    <div
                      className={`w-full max-w-[44px] rounded-t transition-all ${
                        b.count > 0 ? 'bg-[#162849]' : 'bg-slate-200'
                      }`}
                      style={{ height: `${pct}%` }}
                    />
                  </div>
                  <div className="truncate text-[10px] font-medium text-[#647184]">{b.label}</div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Upcoming Deadlines */}
        <div className="rounded-xl border border-[#dfe5ef] bg-white p-4 shadow-xs">
          <h3 className="text-sm font-bold text-[#162849]">Upcoming Deadlines</h3>
          <p className="mb-3 text-[11px] text-[#647184]">Scheduled items not yet completed.</p>
          {upcomingDeadlines.length === 0 ? (
            <div className="rounded-lg bg-slate-50 p-6 text-center text-xs text-[#647184]">
              No upcoming deadlines scheduled.
            </div>
          ) : (
            <div className="space-y-2">
              {upcomingDeadlines.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => onSelectItem(d)}
                  className="flex w-full items-start justify-between gap-2 rounded-lg border border-[#dfe5ef] p-2.5 text-left hover:bg-blue-50/50"
                >
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-[#162849]">{d.title}</div>
                    <div className="mt-0.5 flex items-center gap-1.5">
                      <span className="font-mono text-[10px] text-[#647184]">{d.code}</span>
                      <WorkTypeBadge type={d.type} />
                    </div>
                  </div>
                  <span className="shrink-0 rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-amber-800">
                    {d.dueDate}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Bottom Panels */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Recent Updates */}
        <div className="rounded-xl border border-[#dfe5ef] bg-white p-4 shadow-xs">
          <h3 className="mb-3 text-sm font-bold text-[#162849]">Recent Updates</h3>
          {timeline.length === 0 ? (
            <div className="rounded-lg bg-slate-50 p-6 text-center text-xs text-[#647184]">
              Create your first project, note, or task to start building your permanent history.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {timeline.slice(0, 7).map((ev) => {
                const target = items.find((i) => i.id === ev.itemId);
                return (
                  <button
                    key={ev.id}
                    type="button"
                    disabled={!target}
                    onClick={() => target && onSelectItem(target)}
                    className="flex w-full items-start justify-between gap-2 py-2.5 text-left hover:bg-slate-50 disabled:cursor-default"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-[#162849]">{ev.eventSummary}</div>
                      <div className="mt-0.5 text-[11px] text-[#647184]">
                        <span className="font-mono font-semibold">{ev.itemCode}</span> · v{ev.version} ·{' '}
                        {formatWorkDateTime(ev.createdAt)}
                      </div>
                    </div>
                    <WorkTypeBadge type={ev.itemType} />
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Recently Uploaded Documents */}
        <div className="rounded-xl border border-[#dfe5ef] bg-white p-4 shadow-xs">
          <h3 className="mb-3 text-sm font-bold text-[#162849]">Recent Documents &amp; Reports</h3>
          {documents.length === 0 ? (
            <div className="rounded-lg bg-slate-50 p-6 text-center text-xs text-[#647184]">
              No uploaded documents or reports yet. Attach files inside any record.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {documents.slice(0, 7).map((docItem) => (
                <button
                  key={docItem.id}
                  type="button"
                  onClick={() => onSelectItem(docItem)}
                  className="flex w-full items-center justify-between gap-2 py-2.5 text-left hover:bg-slate-50"
                >
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-[#162849]">
                      {docItem.fileName || docItem.title}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[#647184]">
                      {docItem.code} · {docItem.category}
                      {docItem.fileSize > 0 ? ` · ${Math.round(docItem.fileSize / 1024)} KB` : ''}
                    </div>
                  </div>
                  <WorkStatusBadge status={docItem.status} />
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* AI Daily / Weekly Summary Panel */}
      <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4.5 w-4.5 text-blue-700" />
            <div>
              <h3 className="text-sm font-bold text-[#162849]">AI Daily &amp; Weekly Work Summaries</h3>
              <p className="text-[11px] text-[#647184]">
                Read-only synthesis — summaries are saved permanently only when you click Save.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={aiScope}
              onChange={(e) => setAiScope(e.target.value as 'daily' | 'weekly')}
              className="rounded-lg border border-blue-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-[#162849]"
            >
              <option value="daily">Daily Summary</option>
              <option value="weekly">Weekly Summary</option>
            </select>
            <button
              type="button"
              disabled={aiLoading || liveItems.length === 0}
              onClick={handleGenerateSummary}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#162849] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0c1935] disabled:opacity-50"
            >
              {aiLoading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Generate Summary
            </button>
          </div>
        </div>

        {aiError && <div className="mt-3 text-xs text-[#c8102e]">{aiError}</div>}

        {aiDraft && (
          <div className="mt-3 space-y-2">
            <pre className="whitespace-pre-wrap rounded-lg border border-blue-200 bg-white p-3 font-sans text-xs leading-relaxed text-[#172b4d]">
              {aiDraft}
            </pre>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={savingSummary}
                onClick={handleSaveAiDraft}
                className="rounded-lg bg-[#162849] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0c1935]"
              >
                {savingSummary ? 'Saving...' : 'Save Summary to Archive'}
              </button>
              <button
                type="button"
                onClick={() => setAiDraft(null)}
                className="rounded-lg border border-[#dfe5ef] bg-white px-3 py-1.5 text-xs font-semibold text-[#647184]"
              >
                Discard Draft
              </button>
            </div>
          </div>
        )}

        {aiSummaries.length > 0 && (
          <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
            {aiSummaries.slice(0, 4).map((s) => (
              <div key={s.id} className="rounded-lg border border-blue-200/80 bg-white p-3 text-xs">
                <div className="font-bold text-[#162849]">{s.title}</div>
                <div className="mt-0.5 text-[10px] text-[#647184]">
                  {formatWorkDateTime(s.createdAt)} · {s.recordCount} record(s)
                </div>
                <p className="mt-1.5 line-clamp-3 text-[11px] text-[#172b4d]">{s.content}</p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
