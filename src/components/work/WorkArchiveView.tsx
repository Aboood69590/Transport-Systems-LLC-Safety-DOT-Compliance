import React, { useMemo, useState } from 'react';
import { Paperclip, Plus, RefreshCw, Search } from 'lucide-react';
import {
  WORK_ITEM_TYPES,
  WORK_SOURCE_LABELS,
  type WorkItem,
  type WorkItemType,
} from '../../types/workDatabase';
import { WorkPriorityBadge, WorkStatusBadge, WorkTypeBadge } from './WorkBadges';

interface WorkArchiveViewProps {
  items: WorkItem[];
  loading: boolean;
  onSelectItem: (item: WorkItem) => void;
  onOpenCreate: (defaultType?: WorkItemType) => void;
  onRefresh: () => Promise<void>;
}

export const WorkArchiveView: React.FC<WorkArchiveViewProps> = ({
  items,
  loading,
  onSelectItem,
  onOpenCreate,
  onRefresh,
}) => {
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [projectFilter, setProjectFilter] = useState<string>('all');
  const [viewMode, setViewMode] = useState<'active' | 'archived' | 'trash'>('active');

  const projects = useMemo(
    () => items.filter((i) => !i.isDeleted && (i.type === 'project' || i.type === 'subproject')),
    [items]
  );

  const projectMap = useMemo(
    () => new Map(items.map((i) => [i.id, i])),
    [items]
  );

  const counts = useMemo(
    () => ({
      active: items.filter((i) => !i.isDeleted && !i.isArchived).length,
      archived: items.filter((i) => !i.isDeleted && i.isArchived).length,
      trash: items.filter((i) => i.isDeleted).length,
    }),
    [items]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((i) => {
      if (viewMode === 'trash' ? !i.isDeleted : i.isDeleted) return false;
      if (viewMode === 'archived' && !i.isArchived) return false;
      if (viewMode === 'active' && i.isArchived) return false;
      if (typeFilter !== 'all' && i.type !== typeFilter) return false;
      if (statusFilter !== 'all' && i.status !== statusFilter) return false;
      if (projectFilter !== 'all' && i.projectId !== projectFilter && i.id !== projectFilter) return false;
      if (q) {
        const hay = `${i.code} ${i.title} ${i.summary} ${i.body} ${i.category} ${i.tags.join(' ')} ${i.startedAt} ${i.dueDate} ${i.completedAt} ${i.fileName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, viewMode, typeFilter, statusFilter, projectFilter, search]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-[#162849]">Centralized Work Archive</h2>
          <p className="text-xs text-[#647184]">
            One database for projects, tasks, daily activities, notes, decisions, docs, attachments, bugs, and reports.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={loading}
            onClick={() => void onRefresh()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#dfe5ef] bg-white px-3 py-2 text-xs font-semibold text-[#162849] hover:bg-slate-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => onOpenCreate('project')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#dfe5ef] bg-white px-3 py-2 text-xs font-semibold text-[#162849] hover:bg-slate-50"
          >
            <Plus className="h-3.5 w-3.5" />
            Project
          </button>
          <button
            type="button"
            onClick={() => onOpenCreate('note')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#dfe5ef] bg-white px-3 py-2 text-xs font-semibold text-[#162849] hover:bg-slate-50"
          >
            <Plus className="h-3.5 w-3.5" />
            Note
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

      {/* Mode Switcher */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#dfe5ef] bg-white p-2.5 shadow-xs">
        <div className="flex rounded-lg border border-[#dfe5ef] bg-slate-50 p-0.5 text-xs font-semibold">
          {(
            [
              { id: 'active', label: `Active (${counts.active})` },
              { id: 'archived', label: `Archived (${counts.archived})` },
              { id: 'trash', label: `Trash (${counts.trash})` },
            ] as const
          ).map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setViewMode(m.id)}
              className={`rounded-md px-3 py-1.5 ${
                viewMode === m.id ? 'bg-[#162849] text-white' : 'text-[#647184] hover:text-[#162849]'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>

        <label className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute top-2.5 left-3 h-3.5 w-3.5 text-[#647184]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by code, title, tag, note, or date..."
            className="w-full rounded-lg border border-[#dfe5ef] bg-white py-2 pr-3 pl-8 text-xs"
          />
        </label>

        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          className="rounded-lg border border-[#dfe5ef] bg-white px-2.5 py-2 text-xs"
        >
          <option value="all">All Types</option>
          {WORK_ITEM_TYPES.map((t) => (
            <option key={t.value} value={t.value}>
              {t.label}
            </option>
          ))}
        </select>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-lg border border-[#dfe5ef] bg-white px-2.5 py-2 text-xs"
        >
          <option value="all">All Statuses</option>
          <option value="pending">Pending</option>
          <option value="in_progress">In Progress</option>
          <option value="completed">Completed</option>
          <option value="blocked">Blocked</option>
          <option value="archived">Archived</option>
        </select>

        <select
          value={projectFilter}
          onChange={(e) => setProjectFilter(e.target.value)}
          className="max-w-[200px] rounded-lg border border-[#dfe5ef] bg-white px-2.5 py-2 text-xs"
        >
          <option value="all">All Projects</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.code} — {p.title}
            </option>
          ))}
        </select>
      </div>

      {/* Records Table */}
      <div className="overflow-hidden rounded-xl border border-[#dfe5ef] bg-white shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[920px] text-left text-xs">
            <thead className="border-b border-[#dfe5ef] bg-slate-50 text-[11px] font-semibold text-[#647184] uppercase">
              <tr>
                <th className="px-4 py-3">ID &amp; Type</th>
                <th className="px-3 py-3">Title &amp; Summary</th>
                <th className="px-3 py-3">Project / Category</th>
                <th className="px-3 py-3">Source</th>
                <th className="px-3 py-3">Dates</th>
                <th className="px-3 py-3">Priority</th>
                <th className="px-4 py-3 text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-12 text-center text-[#647184]">
                    {loading
                      ? 'Loading cloud work archive...'
                      : viewMode === 'trash'
                        ? 'Trash is empty. Soft-deleted records appear here for safe recovery.'
                        : 'No matching work records found.'}
                  </td>
                </tr>
              ) : (
                filtered.map((item) => {
                  const proj = item.projectId ? projectMap.get(item.projectId) : null;
                  return (
                    <tr
                      key={item.id}
                      onClick={() => onSelectItem(item)}
                      className="cursor-pointer hover:bg-blue-50/50"
                    >
                      <td className="px-4 py-3 align-top whitespace-nowrap">
                        <div className="font-mono text-[11px] font-bold text-[#162849]">{item.code}</div>
                        <div className="mt-1">
                          <WorkTypeBadge type={item.type} />
                        </div>
                      </td>
                      <td className="px-3 py-3 align-top max-w-[340px]">
                        <div className="flex items-center gap-1.5 font-semibold text-[#162849]">
                          <span className="truncate">{item.title}</span>
                          {item.fileName && <Paperclip className="h-3 w-3 shrink-0 text-[#647184]" />}
                          <span className="shrink-0 text-[10px] font-normal text-[#647184]">v{item.version}</span>
                        </div>
                        {item.summary && (
                          <div className="mt-0.5 line-clamp-2 text-[11px] text-[#647184]">{item.summary}</div>
                        )}
                      </td>
                      <td className="px-3 py-3 align-top">
                        <div className="font-medium text-[#172b4d]">{item.category}</div>
                        {proj && (
                          <div className="mt-0.5 truncate max-w-[160px] text-[10px] font-semibold text-blue-800">
                            {proj.code}: {proj.title}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-3 align-top whitespace-nowrap text-[11px] text-[#647184]">
                        {WORK_SOURCE_LABELS[item.sourceModule]}
                      </td>
                      <td className="px-3 py-3 align-top whitespace-nowrap tabular-nums text-[11px] text-[#172b4d]">
                        <div>Start: {item.startedAt || '—'}</div>
                        {item.dueDate && <div className="text-amber-700">Due: {item.dueDate}</div>}
                        {item.completedAt && <div className="text-emerald-700">Done: {item.completedAt}</div>}
                      </td>
                      <td className="px-3 py-3 align-top">
                        <WorkPriorityBadge priority={item.priority} />
                      </td>
                      <td className="px-4 py-3 align-top text-right">
                        <WorkStatusBadge status={item.status} />
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
