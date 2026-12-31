import React, { useMemo, useState } from 'react';
import { History, RefreshCw } from 'lucide-react';
import {
  formatWorkDateTime,
  type WorkItem,
  type WorkTimelineEvent,
} from '../../types/workDatabase';
import { WorkTypeBadge } from './WorkBadges';

interface WorkTimelineViewProps {
  items: WorkItem[];
  timeline: WorkTimelineEvent[];
  loading: boolean;
  onSelectItem: (item: WorkItem) => void;
  onRefresh: () => Promise<void>;
}

const EVENT_COLORS: Record<string, string> = {
  created: 'bg-blue-600',
  updated: 'bg-[#162849]',
  status_changed: 'bg-emerald-600',
  archived: 'bg-slate-500',
  unarchived: 'bg-indigo-600',
  soft_deleted: 'bg-[#c8102e]',
  restored: 'bg-emerald-700',
  version_restored: 'bg-purple-600',
  attachment_updated: 'bg-cyan-600',
  linked: 'bg-amber-600',
};

export const WorkTimelineView: React.FC<WorkTimelineViewProps> = ({
  items,
  timeline,
  loading,
  onSelectItem,
  onRefresh,
}) => {
  const [dateFilter, setDateFilter] = useState('');
  const [eventFilter, setEventFilter] = useState('all');

  const itemMap = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  const filtered = useMemo(() => {
    return timeline.filter((ev) => {
      if (dateFilter && ev.eventDate !== dateFilter) return false;
      if (eventFilter !== 'all' && ev.eventType !== eventFilter) return false;
      return true;
    });
  }, [timeline, dateFilter, eventFilter]);

  const groupedByDate = useMemo(() => {
    const map = new Map<string, WorkTimelineEvent[]>();
    for (const ev of filtered) {
      const key = ev.eventDate || 'Undated';
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(ev);
    }
    return Array.from(map.entries()).sort((a, b) => b[0].localeCompare(a[0]));
  }, [filtered]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-[#162849]">Complete Work Timeline</h2>
          <p className="text-xs text-[#647184]">
            Immutable chronological history of everything started, changed, completed, archived, recovered, or attached.
          </p>
        </div>
        <button
          type="button"
          disabled={loading}
          onClick={() => void onRefresh()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#dfe5ef] bg-white px-3 py-2 text-xs font-semibold text-[#162849] hover:bg-slate-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#dfe5ef] bg-white p-2.5 shadow-xs">
        <input
          type="date"
          value={dateFilter}
          onChange={(e) => setDateFilter(e.target.value)}
          className="rounded-lg border border-[#dfe5ef] px-2.5 py-2 text-xs"
        />
        {dateFilter && (
          <button
            type="button"
            onClick={() => setDateFilter('')}
            className="text-xs font-semibold text-[#c8102e]"
          >
            Clear date
          </button>
        )}
        <select
          value={eventFilter}
          onChange={(e) => setEventFilter(e.target.value)}
          className="rounded-lg border border-[#dfe5ef] bg-white px-2.5 py-2 text-xs"
        >
          <option value="all">All Event Types</option>
          <option value="created">Created</option>
          <option value="updated">Updated</option>
          <option value="status_changed">Status Changed</option>
          <option value="attachment_updated">Attachment Updated</option>
          <option value="archived">Archived</option>
          <option value="unarchived">Unarchived</option>
          <option value="soft_deleted">Moved to Trash</option>
          <option value="restored">Recovered</option>
          <option value="version_restored">Version Restored</option>
        </select>
        <div className="ml-auto text-[11px] text-[#647184]">{filtered.length} timeline event(s)</div>
      </div>

      {groupedByDate.length === 0 ? (
        <div className="rounded-xl border border-[#dfe5ef] bg-white p-12 text-center text-xs text-[#647184]">
          <History className="mx-auto mb-2 h-6 w-6 opacity-50" />
          No chronological events recorded for this filter yet.
        </div>
      ) : (
        <div className="space-y-4">
          {groupedByDate.map(([dateKey, events]) => (
            <div key={dateKey} className="rounded-xl border border-[#dfe5ef] bg-white p-4 shadow-xs">
              <div className="mb-3 flex items-center justify-between border-b border-slate-100 pb-2">
                <h3 className="text-sm font-bold text-[#162849]">{dateKey}</h3>
                <span className="text-[11px] font-medium text-[#647184]">{events.length} event(s)</span>
              </div>
              <div className="relative space-y-3 pl-5">
                <div className="absolute top-1 bottom-1 left-[7px] w-px bg-[#dfe5ef]" />
                {events.map((ev) => {
                  const target = itemMap.get(ev.itemId);
                  return (
                    <div key={ev.id} className="relative">
                      <span
                        className={`absolute top-1.5 -left-5 h-3.5 w-3.5 rounded-full border-2 border-white shadow-xs ${
                          EVENT_COLORS[ev.eventType] || 'bg-[#162849]'
                        }`}
                      />
                      <button
                        type="button"
                        disabled={!target}
                        onClick={() => target && onSelectItem(target)}
                        className="block w-full rounded-lg border border-[#dfe5ef] bg-slate-50/50 p-3 text-left transition hover:bg-blue-50/60 disabled:cursor-default"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-[10px] font-bold text-[#647184]">{ev.itemCode}</span>
                            <WorkTypeBadge type={ev.itemType} />
                            <span className="rounded bg-white px-1.5 py-0.5 text-[10px] font-semibold text-[#162849] uppercase">
                              {ev.eventType.replace('_', ' ')}
                            </span>
                            <span className="text-[10px] text-[#647184]">v{ev.version}</span>
                          </div>
                          <span className="text-[10px] text-[#647184]">{formatWorkDateTime(ev.createdAt)}</span>
                        </div>
                        <div className="mt-1 text-xs font-bold text-[#162849]">{ev.itemTitle}</div>
                        <div className="mt-0.5 text-[11px] text-[#172b4d]">{ev.eventSummary}</div>
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
