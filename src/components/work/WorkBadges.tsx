import React from 'react';
import {
  WORK_PRIORITY_LABELS,
  WORK_STATUS_LABELS,
  WORK_TYPE_LABELS,
  type WorkItem,
  type WorkItemPriority,
  type WorkItemStatus,
  type WorkItemType,
} from '../../types/workDatabase';

const STATUS_STYLES: Record<WorkItemStatus, string> = {
  pending: 'bg-amber-50 text-amber-800 border-amber-200',
  in_progress: 'bg-blue-50 text-blue-800 border-blue-200',
  completed: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  blocked: 'bg-red-50 text-[#c8102e] border-red-200',
  archived: 'bg-slate-100 text-slate-600 border-slate-200',
};

const PRIORITY_STYLES: Record<WorkItemPriority, string> = {
  low: 'bg-slate-50 text-slate-600 border-slate-200',
  medium: 'bg-blue-50 text-blue-700 border-blue-200',
  high: 'bg-amber-50 text-amber-800 border-amber-200',
  critical: 'bg-red-50 text-[#c8102e] border-red-200',
};

const TYPE_STYLES: Partial<Record<WorkItemType, string>> = {
  project: 'bg-[#162849] text-white border-[#162849]',
  subproject: 'bg-[#162849]/85 text-white border-[#162849]/85',
  decision: 'bg-purple-50 text-purple-800 border-purple-200',
  issue: 'bg-red-50 text-[#c8102e] border-red-200',
  report: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  document: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  documentation: 'bg-cyan-50 text-cyan-800 border-cyan-200',
  deadline: 'bg-orange-50 text-orange-800 border-orange-200',
};

export const WorkStatusBadge: React.FC<{ status: WorkItemStatus }> = ({ status }) => (
  <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold ${STATUS_STYLES[status]}`}>
    {WORK_STATUS_LABELS[status]}
  </span>
);

export const WorkPriorityBadge: React.FC<{ priority: WorkItemPriority }> = ({ priority }) => (
  <span className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${PRIORITY_STYLES[priority]}`}>
    {WORK_PRIORITY_LABELS[priority]}
  </span>
);

export const WorkTypeBadge: React.FC<{ type: WorkItemType }> = ({ type }) => (
  <span
    className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10px] font-semibold tracking-wide ${
      TYPE_STYLES[type] || 'bg-slate-100 text-[#162849] border-slate-200'
    }`}
  >
    {WORK_TYPE_LABELS[type]}
  </span>
);

export function toCompactWorkRecord(item: WorkItem) {
  return {
    id: item.id,
    code: item.code,
    type: item.type,
    status: item.status,
    priority: item.priority,
    title: item.title,
    summary: item.summary,
    category: item.category,
    tags: item.tags,
    projectId: item.projectId,
    startedAt: item.startedAt,
    dueDate: item.dueDate,
    completedAt: item.completedAt,
  };
}
