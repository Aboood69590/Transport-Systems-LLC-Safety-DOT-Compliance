import type { Timestamp } from 'firebase/firestore';

export type WorkItemType =
  | 'project'
  | 'subproject'
  | 'task'
  | 'subtask'
  | 'activity'
  | 'note'
  | 'instruction'
  | 'decision'
  | 'meeting'
  | 'documentation'
  | 'document'
  | 'report'
  | 'issue'
  | 'followup'
  | 'deadline'
  | 'communication';

export type WorkItemStatus = 'pending' | 'in_progress' | 'completed' | 'blocked' | 'archived';

export type WorkItemPriority = 'low' | 'medium' | 'high' | 'critical';

export type WorkSourceModule =
  | 'manual'
  | 'daily_audit'
  | 'dot_audit'
  | 'disconnects'
  | 'driver_docs'
  | 'hos_review'
  | 'pc_status'
  | 'local_profiles'
  | 'team_chat';

export type WorkChangeType =
  | 'created'
  | 'updated'
  | 'status_changed'
  | 'archived'
  | 'unarchived'
  | 'soft_deleted'
  | 'restored'
  | 'version_restored'
  | 'attachment_updated'
  | 'linked';

export interface WorkItem {
  id: string;
  code: string;
  type: WorkItemType;
  status: WorkItemStatus;
  priority: WorkItemPriority;
  title: string;
  summary: string;
  body: string;
  category: string;
  tags: string[];
  projectId: string;
  parentId: string;
  relatedIds: string[];
  sourceModule: WorkSourceModule;
  sourceRef: string;
  startedAt: string;
  dueDate: string;
  completedAt: string;
  fileName: string;
  fileMimeType: string;
  fileSize: number;
  fileStoragePath: string;
  fileDownloadUrl: string;
  version: number;
  isArchived: boolean;
  isDeleted: boolean;
  ownerId: string;
  createdByEmail: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface WorkVersionSnapshot {
  id: string;
  itemId: string;
  version: number;
  changeType: WorkChangeType;
  changeSummary: string;
  changedFields: string[];
  snapshotTitle: string;
  snapshotSummary: string;
  snapshotBody: string;
  snapshotStatus: WorkItemStatus;
  snapshotPriority: WorkItemPriority;
  snapshotCategory: string;
  snapshotTags: string[];
  snapshotProjectId: string;
  snapshotParentId: string;
  snapshotDueDate: string;
  ownerId: string;
  createdByEmail: string;
  createdAt: Timestamp | null;
}

export interface WorkTimelineEvent {
  id: string;
  itemId: string;
  itemCode: string;
  itemType: WorkItemType;
  itemTitle: string;
  projectId: string;
  eventType: WorkChangeType;
  eventSummary: string;
  version: number;
  eventDate: string;
  ownerId: string;
  createdByEmail: string;
  createdAt: Timestamp | null;
}

export interface WorkBackupLog {
  id: string;
  label: string;
  triggerType: 'manual' | 'auto_daily' | 'pre_restore';
  recordCount: number;
  activeCount: number;
  archivedCount: number;
  deletedCount: number;
  backupDate: string;
  storagePath: string;
  notes: string;
  ownerId: string;
  createdByEmail: string;
  createdAt: Timestamp | null;
}

export interface WorkAiSummary {
  id: string;
  scope: 'daily' | 'weekly' | 'project' | 'custom';
  scopeRef: string;
  title: string;
  content: string;
  recordCount: number;
  ownerId: string;
  createdByEmail: string;
  createdAt: Timestamp | null;
}

export interface WorkItemDraft {
  type: WorkItemType;
  status: WorkItemStatus;
  priority: WorkItemPriority;
  title: string;
  summary: string;
  body: string;
  category: string;
  tags: string[];
  projectId: string;
  parentId: string;
  relatedIds: string[];
  sourceModule?: WorkSourceModule;
  sourceRef?: string;
  startedAt: string;
  dueDate: string;
  completedAt: string;
}

// Constraints synced verbatim with firebase-blueprint.json & firestore.rules
export const WORK_LIMITS = {
  codeMax: 40,
  titleMax: 240,
  summaryMax: 2000,
  bodyMax: 30000,
  categoryMax: 100,
  tagsMax: 10,
  relatedIdsMax: 20,
  sourceRefMax: 200,
  dateMax: 32,
  fileNameMax: 240,
  fileMimeMax: 120,
  fileSizeMax: 52428800,
  storagePathMax: 400,
  downloadUrlMax: 1500,
  changeSummaryMax: 400,
  idMax: 128,
} as const;

export const WORK_ITEM_TYPES: Array<{ value: WorkItemType; label: string; group: string }> = [
  { value: 'project', label: 'Project', group: 'Hierarchy' },
  { value: 'subproject', label: 'Subproject', group: 'Hierarchy' },
  { value: 'task', label: 'Task', group: 'Hierarchy' },
  { value: 'subtask', label: 'Subtask', group: 'Hierarchy' },
  { value: 'activity', label: 'Daily Activity', group: 'Work Log' },
  { value: 'followup', label: 'Follow-up', group: 'Work Log' },
  { value: 'deadline', label: 'Deadline', group: 'Work Log' },
  { value: 'note', label: 'Personal Note', group: 'Knowledge' },
  { value: 'instruction', label: 'Instruction', group: 'Knowledge' },
  { value: 'decision', label: 'Business Decision', group: 'Knowledge' },
  { value: 'meeting', label: 'Meeting Notes', group: 'Knowledge' },
  { value: 'documentation', label: 'Technical Doc', group: 'Knowledge' },
  { value: 'communication', label: 'Communication', group: 'Knowledge' },
  { value: 'document', label: 'Attachment / File', group: 'Records' },
  { value: 'report', label: 'Report / Export', group: 'Records' },
  { value: 'issue', label: 'Problem / Solution', group: 'Records' },
];

export const WORK_TYPE_LABELS: Record<WorkItemType, string> = Object.fromEntries(
  WORK_ITEM_TYPES.map((t) => [t.value, t.label])
) as Record<WorkItemType, string>;

export const WORK_STATUS_LABELS: Record<WorkItemStatus, string> = {
  pending: 'Pending',
  in_progress: 'In Progress',
  completed: 'Completed',
  blocked: 'Blocked',
  archived: 'Archived',
};

export const WORK_PRIORITY_LABELS: Record<WorkItemPriority, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  critical: 'Critical',
};

export const WORK_SOURCE_LABELS: Record<WorkSourceModule, string> = {
  manual: 'Manual Entry',
  daily_audit: 'Daily Audit',
  dot_audit: 'DOT Logbook Audit',
  disconnects: 'ELD Disconnects',
  driver_docs: 'Driver Docs Expiry',
  hos_review: 'HOS & DVIR Review',
  pc_status: 'PC Status',
  local_profiles: 'Local Profiles',
  team_chat: 'Team Chat',
};

export const WORK_CATEGORIES = [
  'Operations',
  'Safety & Compliance',
  'DOT Audit',
  'ELD & Telematics',
  'Driver Management',
  'Maintenance',
  'Documentation',
  'Administration',
  'Technical / IT',
  'General',
];

export const SAFE_ID_RE = /^[a-zA-Z0-9_-]+$/;

export function sanitizeId(raw: string): string {
  const cleaned = String(raw || '').trim().slice(0, WORK_LIMITS.idMax);
  return SAFE_ID_RE.test(cleaned) ? cleaned : '';
}

export function sanitizeTags(tags: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const t of tags) {
    const clean = String(t || '').trim().slice(0, 48);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= WORK_LIMITS.tagsMax) break;
  }
  return out;
}

export function sanitizeRelatedIds(ids: string[], selfId = ''): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    const clean = sanitizeId(id);
    if (!clean || clean === selfId || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= WORK_LIMITS.relatedIdsMax) break;
  }
  return out;
}

export function timestampToDate(ts: Timestamp | null | undefined): Date | null {
  if (!ts) return null;
  if (typeof (ts as Timestamp).toDate === 'function') {
    return (ts as Timestamp).toDate();
  }
  return null;
}

export function timestampToIso(ts: Timestamp | null | undefined): string {
  const d = timestampToDate(ts);
  return d ? d.toISOString() : '';
}

export function formatWorkDateTime(ts: Timestamp | null | undefined): string {
  const d = timestampToDate(ts);
  if (!d) return '—';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}
