import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { getDownloadURL, ref as storageRef, uploadBytes } from 'firebase/storage';
import { apiFetch } from './api';
import { auth, db, handleFirestoreError, OperationType, storage } from './firebase';
import {
  sanitizeId,
  sanitizeRelatedIds,
  sanitizeTags,
  timestampToIso,
  todayIsoDate,
  WORK_LIMITS,
  type WorkAiSummary,
  type WorkBackupLog,
  type WorkChangeType,
  type WorkItem,
  type WorkItemDraft,
  type WorkItemType,
  type WorkSourceModule,
  type WorkTimelineEvent,
  type WorkVersionSnapshot,
} from '../types/workDatabase';
import type { DotAuditSession, TeamChatMessage } from '../types';

const WORK_ITEMS_COL = 'work_items';
const WORK_TIMELINE_COL = 'work_timeline';
const WORK_BACKUPS_COL = 'work_backups';
const WORK_AI_SUMMARIES_COL = 'work_ai_summaries';

function makeSafeId(prefix: string): string {
  const cleanPrefix = prefix.replace(/[^a-zA-Z0-9]/g, '').slice(0, 10) || 'id';
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `${cleanPrefix}-${Date.now().toString(36)}-${rand}`.slice(0, 80);
}

export function generateWorkCode(type: WorkItemType): string {
  const prefixMap: Record<WorkItemType, string> = {
    project: 'PRJ',
    subproject: 'SPG',
    task: 'TSK',
    subtask: 'SUB',
    activity: 'ACT',
    note: 'NOT',
    instruction: 'INS',
    decision: 'DEC',
    meeting: 'MTG',
    documentation: 'DOC',
    document: 'FIL',
    report: 'RPT',
    issue: 'ISS',
    followup: 'FUP',
    deadline: 'DDL',
    communication: 'COM',
  };
  const yr = new Date().getFullYear();
  const suffix = Math.random().toString(36).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6).padEnd(6, 'X');
  return `${prefixMap[type] || 'WRK'}-${yr}-${suffix}`;
}

function requireVerifiedAuth(): { uid: string; email: string } {
  const u = auth.currentUser;
  if (!u) {
    throw new Error('Sign in with Google to access the Universal Work Database.');
  }
  if (!u.emailVerified) {
    throw new Error('Your Google account email must be verified to write to the cloud archive.');
  }
  return { uid: u.uid, email: (u.email || '').slice(0, 200) };
}

function normalizeIsoDate(raw: string): string {
  return String(raw || '').trim().slice(0, WORK_LIMITS.dateMax);
}

function clampString(raw: string, max: number): string {
  return String(raw ?? '').trim().slice(0, max);
}

// ---------- Read Operations ----------

export async function loadWorkItems(): Promise<WorkItem[]> {
  const u = auth.currentUser;
  if (!u) return [];
  try {
    const q = query(
      collection(db, WORK_ITEMS_COL),
      where('ownerId', '==', u.uid),
      limit(500)
    );
    const snap = await getDocs(q);
    const items = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<WorkItem, 'id'>) }));
    items.sort((a, b) => {
      const ta = a.updatedAt?.toMillis?.() ?? 0;
      const tb = b.updatedAt?.toMillis?.() ?? 0;
      return tb - ta;
    });
    return items;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, WORK_ITEMS_COL);
  }
}

export async function loadWorkTimeline(maxRows = 250): Promise<WorkTimelineEvent[]> {
  const u = auth.currentUser;
  if (!u) return [];
  try {
    const q = query(
      collection(db, WORK_TIMELINE_COL),
      where('ownerId', '==', u.uid),
      limit(Math.min(maxRows, 400))
    );
    const snap = await getDocs(q);
    const rows = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<WorkTimelineEvent, 'id'>) }));
    rows.sort((a, b) => {
      const ta = a.createdAt?.toMillis?.() ?? 0;
      const tb = b.createdAt?.toMillis?.() ?? 0;
      return tb - ta;
    });
    return rows;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, WORK_TIMELINE_COL);
  }
}

export async function loadItemVersions(itemId: string): Promise<WorkVersionSnapshot[]> {
  const u = auth.currentUser;
  if (!u) return [];
  const safeItemId = sanitizeId(itemId);
  if (!safeItemId) return [];
  const path = `${WORK_ITEMS_COL}/${safeItemId}/versions`;
  try {
    const q = query(collection(db, path), where('ownerId', '==', u.uid), limit(100));
    const snap = await getDocs(q);
    const versions = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<WorkVersionSnapshot, 'id'>) }));
    versions.sort((a, b) => b.version - a.version);
    return versions;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function loadWorkBackups(): Promise<WorkBackupLog[]> {
  const u = auth.currentUser;
  if (!u) return [];
  try {
    const q = query(collection(db, WORK_BACKUPS_COL), where('ownerId', '==', u.uid), limit(60));
    const snap = await getDocs(q);
    const rows = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<WorkBackupLog, 'id'>) }));
    rows.sort((a, b) => {
      const ta = a.createdAt?.toMillis?.() ?? 0;
      const tb = b.createdAt?.toMillis?.() ?? 0;
      return tb - ta;
    });
    return rows;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, WORK_BACKUPS_COL);
  }
}

export async function loadAiSummaries(): Promise<WorkAiSummary[]> {
  const u = auth.currentUser;
  if (!u) return [];
  try {
    const q = query(collection(db, WORK_AI_SUMMARIES_COL), where('ownerId', '==', u.uid), limit(40));
    const snap = await getDocs(q);
    const rows = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<WorkAiSummary, 'id'>) }));
    rows.sort((a, b) => {
      const ta = a.createdAt?.toMillis?.() ?? 0;
      const tb = b.createdAt?.toMillis?.() ?? 0;
      return tb - ta;
    });
    return rows;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, WORK_AI_SUMMARIES_COL);
  }
}

// ---------- Atomic Mutations (Item + Version Snapshot + Timeline Event) ----------

export async function createWorkItem(
  draft: WorkItemDraft,
  opts?: { customCode?: string; changeSummary?: string; customId?: string }
): Promise<string> {
  const { uid, email } = requireVerifiedAuth();
  const itemId = opts?.customId ? sanitizeId(opts.customId) || makeSafeId('wi') : makeSafeId('wi');
  const code =
    opts?.customCode && /^[A-Z0-9-]{3,40}$/.test(opts.customCode)
      ? opts.customCode
      : generateWorkCode(draft.type);

  const title = clampString(draft.title, WORK_LIMITS.titleMax);
  if (!title) throw new Error('A record title is required.');
  const summary = clampString(draft.summary, WORK_LIMITS.summaryMax);
  const body = String(draft.body || '').slice(0, WORK_LIMITS.bodyMax);
  const category = clampString(draft.category || 'General', WORK_LIMITS.categoryMax) || 'General';
  const tags = sanitizeTags(draft.tags || []);
  const projectId = sanitizeId(draft.projectId || '');
  const parentId = sanitizeId(draft.parentId || '');
  const relatedIds = sanitizeRelatedIds(draft.relatedIds || [], itemId);
  const sourceModule: WorkSourceModule = draft.sourceModule || 'manual';
  const sourceRef = clampString(draft.sourceRef || '', WORK_LIMITS.sourceRefMax);
  const startedAt = normalizeIsoDate(draft.startedAt || todayIsoDate());
  const dueDate = normalizeIsoDate(draft.dueDate || '');
  const completedAt =
    draft.status === 'completed' ? normalizeIsoDate(draft.completedAt || todayIsoDate()) : normalizeIsoDate(draft.completedAt || '');
  const isArchived = draft.status === 'archived';

  const versionId = `v1-${makeSafeId('ver').slice(-12)}`;
  const eventId = makeSafeId('ev');
  const changeSummary = clampString(
    opts?.changeSummary || `Created ${draft.type} "${title}"`,
    WORK_LIMITS.changeSummaryMax
  );

  try {
    const batch = writeBatch(db);
    const itemRef = doc(db, WORK_ITEMS_COL, itemId);
    const versionRef = doc(db, WORK_ITEMS_COL, itemId, 'versions', versionId);
    const eventRef = doc(db, WORK_TIMELINE_COL, eventId);

    batch.set(itemRef, {
      code,
      type: draft.type,
      status: draft.status,
      priority: draft.priority,
      title,
      summary,
      body,
      category,
      tags,
      projectId,
      parentId,
      relatedIds,
      sourceModule,
      sourceRef,
      startedAt,
      dueDate,
      completedAt,
      fileName: '',
      fileMimeType: '',
      fileSize: 0,
      fileStoragePath: '',
      fileDownloadUrl: '',
      version: 1,
      isArchived,
      isDeleted: false,
      ownerId: uid,
      createdByEmail: email,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(versionRef, {
      itemId,
      version: 1,
      changeType: 'created' as WorkChangeType,
      changeSummary,
      changedFields: ['created'],
      snapshotTitle: title,
      snapshotSummary: summary,
      snapshotBody: body,
      snapshotStatus: draft.status,
      snapshotPriority: draft.priority,
      snapshotCategory: category,
      snapshotTags: tags,
      snapshotProjectId: projectId,
      snapshotParentId: parentId,
      snapshotDueDate: dueDate,
      ownerId: uid,
      createdByEmail: email,
      createdAt: serverTimestamp(),
    });

    batch.set(eventRef, {
      itemId,
      itemCode: code,
      itemType: draft.type,
      itemTitle: title,
      projectId,
      eventType: 'created' as WorkChangeType,
      eventSummary: changeSummary,
      version: 1,
      eventDate: todayIsoDate(),
      ownerId: uid,
      createdByEmail: email,
      createdAt: serverTimestamp(),
    });

    await batch.commit();
    return itemId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `${WORK_ITEMS_COL}/${itemId}`);
  }
}

export async function updateWorkItem(
  existing: WorkItem,
  patch: Partial<WorkItemDraft>,
  changeSummaryOverride?: string,
  changeTypeOverride?: WorkChangeType
): Promise<void> {
  const { uid, email } = requireVerifiedAuth();
  const nextType = patch.type ?? existing.type;
  const nextStatus = patch.status ?? existing.status;
  const nextPriority = patch.priority ?? existing.priority;
  const nextTitle = clampString(patch.title ?? existing.title, WORK_LIMITS.titleMax);
  if (!nextTitle) throw new Error('A record title is required.');
  const nextSummary = clampString(patch.summary ?? existing.summary, WORK_LIMITS.summaryMax);
  const nextBody = String(patch.body ?? existing.body).slice(0, WORK_LIMITS.bodyMax);
  const nextCategory = clampString(patch.category ?? existing.category, WORK_LIMITS.categoryMax) || 'General';
  const nextTags = sanitizeTags(patch.tags ?? existing.tags);
  const nextProjectId = sanitizeId(patch.projectId ?? existing.projectId);
  const nextParentId = sanitizeId(patch.parentId ?? existing.parentId);
  const nextRelatedIds = sanitizeRelatedIds(patch.relatedIds ?? existing.relatedIds, existing.id);
  const nextStartedAt = normalizeIsoDate(patch.startedAt ?? existing.startedAt);
  const nextDueDate = normalizeIsoDate(patch.dueDate ?? existing.dueDate);
  const nextCompletedAt =
    nextStatus === 'completed' && !patch.completedAt && !existing.completedAt
      ? todayIsoDate()
      : normalizeIsoDate(patch.completedAt ?? existing.completedAt);

  const changedFields: string[] = [];
  if (nextType !== existing.type) changedFields.push('type');
  if (nextStatus !== existing.status) changedFields.push('status');
  if (nextPriority !== existing.priority) changedFields.push('priority');
  if (nextTitle !== existing.title) changedFields.push('title');
  if (nextSummary !== existing.summary) changedFields.push('summary');
  if (nextBody !== existing.body) changedFields.push('body');
  if (nextCategory !== existing.category) changedFields.push('category');
  if (JSON.stringify(nextTags) !== JSON.stringify(existing.tags)) changedFields.push('tags');
  if (nextProjectId !== existing.projectId) changedFields.push('projectId');
  if (nextParentId !== existing.parentId) changedFields.push('parentId');
  if (JSON.stringify(nextRelatedIds) !== JSON.stringify(existing.relatedIds)) changedFields.push('relatedIds');
  if (nextStartedAt !== existing.startedAt) changedFields.push('startedAt');
  if (nextDueDate !== existing.dueDate) changedFields.push('dueDate');
  if (nextCompletedAt !== existing.completedAt) changedFields.push('completedAt');

  if (changedFields.length === 0) return;

  const nextVersion = existing.version + 1;
  const changeType: WorkChangeType =
    changeTypeOverride ||
    (changedFields.length === 1 && changedFields[0] === 'status'
      ? 'status_changed'
      : changedFields.length === 1 && changedFields[0] === 'relatedIds'
        ? 'linked'
        : 'updated');

  const changeSummary = clampString(
    changeSummaryOverride ||
      (changeType === 'status_changed'
        ? `Status changed from ${existing.status} to ${nextStatus}`
        : `Updated ${changedFields.join(', ')}`),
    WORK_LIMITS.changeSummaryMax
  );

  const versionId = `v${nextVersion}-${makeSafeId('ver').slice(-10)}`;
  const eventId = makeSafeId('ev');

  try {
    const batch = writeBatch(db);
    const itemRef = doc(db, WORK_ITEMS_COL, existing.id);
    const versionRef = doc(db, WORK_ITEMS_COL, existing.id, 'versions', versionId);
    const eventRef = doc(db, WORK_TIMELINE_COL, eventId);

    batch.update(itemRef, {
      type: nextType,
      status: nextStatus,
      priority: nextPriority,
      title: nextTitle,
      summary: nextSummary,
      body: nextBody,
      category: nextCategory,
      tags: nextTags,
      projectId: nextProjectId,
      parentId: nextParentId,
      relatedIds: nextRelatedIds,
      startedAt: nextStartedAt,
      dueDate: nextDueDate,
      completedAt: nextCompletedAt,
      version: nextVersion,
      updatedAt: serverTimestamp(),
    });

    batch.set(versionRef, {
      itemId: existing.id,
      version: nextVersion,
      changeType,
      changeSummary,
      changedFields: changedFields.slice(0, 20),
      snapshotTitle: nextTitle,
      snapshotSummary: nextSummary,
      snapshotBody: nextBody,
      snapshotStatus: nextStatus,
      snapshotPriority: nextPriority,
      snapshotCategory: nextCategory,
      snapshotTags: nextTags,
      snapshotProjectId: nextProjectId,
      snapshotParentId: nextParentId,
      snapshotDueDate: nextDueDate,
      ownerId: uid,
      createdByEmail: email,
      createdAt: serverTimestamp(),
    });

    batch.set(eventRef, {
      itemId: existing.id,
      itemCode: existing.code,
      itemType: nextType,
      itemTitle: nextTitle,
      projectId: nextProjectId,
      eventType: changeType,
      eventSummary: changeSummary,
      version: nextVersion,
      eventDate: todayIsoDate(),
      ownerId: uid,
      createdByEmail: email,
      createdAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `${WORK_ITEMS_COL}/${existing.id}`);
  }
}

export async function restoreWorkItemVersion(
  existing: WorkItem,
  snapshot: WorkVersionSnapshot
): Promise<void> {
  await updateWorkItem(
    existing,
    {
      title: snapshot.snapshotTitle,
      summary: snapshot.snapshotSummary,
      body: snapshot.snapshotBody,
      status: snapshot.snapshotStatus,
      priority: snapshot.snapshotPriority,
      category: snapshot.snapshotCategory,
      tags: snapshot.snapshotTags,
      projectId: snapshot.snapshotProjectId,
      parentId: snapshot.snapshotParentId,
      dueDate: snapshot.snapshotDueDate,
    },
    `Restored content from version v${snapshot.version}`,
    'version_restored'
  );
}

export async function setWorkItemArchived(existing: WorkItem, archive: boolean): Promise<void> {
  const { uid, email } = requireVerifiedAuth();
  const nextVersion = existing.version + 1;
  const nextStatus = archive ? 'archived' : existing.status === 'archived' ? 'completed' : existing.status;
  const changeType: WorkChangeType = archive ? 'archived' : 'unarchived';
  const changeSummary = archive ? `Archived "${existing.title}"` : `Unarchived "${existing.title}"`;
  const versionId = `v${nextVersion}-${makeSafeId('ver').slice(-10)}`;
  const eventId = makeSafeId('ev');

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, WORK_ITEMS_COL, existing.id), {
      isArchived: archive,
      status: nextStatus,
      version: nextVersion,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, WORK_ITEMS_COL, existing.id, 'versions', versionId), {
      itemId: existing.id,
      version: nextVersion,
      changeType,
      changeSummary,
      changedFields: ['isArchived', 'status'],
      snapshotTitle: existing.title,
      snapshotSummary: existing.summary,
      snapshotBody: existing.body,
      snapshotStatus: nextStatus,
      snapshotPriority: existing.priority,
      snapshotCategory: existing.category,
      snapshotTags: existing.tags,
      snapshotProjectId: existing.projectId,
      snapshotParentId: existing.parentId,
      snapshotDueDate: existing.dueDate,
      ownerId: uid,
      createdByEmail: email,
      createdAt: serverTimestamp(),
    });
    batch.set(doc(db, WORK_TIMELINE_COL, eventId), {
      itemId: existing.id,
      itemCode: existing.code,
      itemType: existing.type,
      itemTitle: existing.title,
      projectId: existing.projectId,
      eventType: changeType,
      eventSummary: changeSummary,
      version: nextVersion,
      eventDate: todayIsoDate(),
      ownerId: uid,
      createdByEmail: email,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `${WORK_ITEMS_COL}/${existing.id}`);
  }
}

export async function setWorkItemDeleted(existing: WorkItem, deleted: boolean): Promise<void> {
  const { uid, email } = requireVerifiedAuth();
  const nextVersion = existing.version + 1;
  const changeType: WorkChangeType = deleted ? 'soft_deleted' : 'restored';
  const changeSummary = deleted
    ? `Moved "${existing.title}" to recoverable trash`
    : `Recovered "${existing.title}" from trash`;
  const versionId = `v${nextVersion}-${makeSafeId('ver').slice(-10)}`;
  const eventId = makeSafeId('ev');

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, WORK_ITEMS_COL, existing.id), {
      isDeleted: deleted,
      version: nextVersion,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, WORK_ITEMS_COL, existing.id, 'versions', versionId), {
      itemId: existing.id,
      version: nextVersion,
      changeType,
      changeSummary,
      changedFields: ['isDeleted'],
      snapshotTitle: existing.title,
      snapshotSummary: existing.summary,
      snapshotBody: existing.body,
      snapshotStatus: existing.status,
      snapshotPriority: existing.priority,
      snapshotCategory: existing.category,
      snapshotTags: existing.tags,
      snapshotProjectId: existing.projectId,
      snapshotParentId: existing.parentId,
      snapshotDueDate: existing.dueDate,
      ownerId: uid,
      createdByEmail: email,
      createdAt: serverTimestamp(),
    });
    batch.set(doc(db, WORK_TIMELINE_COL, eventId), {
      itemId: existing.id,
      itemCode: existing.code,
      itemType: existing.type,
      itemTitle: existing.title,
      projectId: existing.projectId,
      eventType: changeType,
      eventSummary: changeSummary,
      version: nextVersion,
      eventDate: todayIsoDate(),
      ownerId: uid,
      createdByEmail: email,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `${WORK_ITEMS_COL}/${existing.id}`);
  }
}

export async function attachFileToWorkItem(existing: WorkItem, file: File): Promise<{ storageWarning?: string }> {
  const { uid, email } = requireVerifiedAuth();
  if (file.size > WORK_LIMITS.fileSizeMax) {
    throw new Error('File exceeds the 50 MB upload limit.');
  }
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, WORK_LIMITS.fileNameMax) || 'attachment';
  const storagePath = `work-archive/${uid}/attachments/${existing.id}/${Date.now()}-${safeName}`.slice(
    0,
    WORK_LIMITS.storagePathMax
  );

  let downloadUrl = '';
  let storageWarning: string | undefined;
  let savedStoragePath = storagePath;
  try {
    const fileRef = storageRef(storage, storagePath);
    await uploadBytes(fileRef, file, {
      contentType: file.type || 'application/octet-stream',
    });
    downloadUrl = (await getDownloadURL(fileRef)).slice(0, WORK_LIMITS.downloadUrlMax);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    savedStoragePath = '';
    storageWarning = `File metadata saved to Firestore, but Firebase Storage upload was denied or unavailable (${msg}). Check Storage rules in the Firebase console.`;
  }

  const nextVersion = existing.version + 1;
  const changeSummary = clampString(
    `Attached file "${safeName}" (${Math.round(file.size / 1024)} KB)`,
    WORK_LIMITS.changeSummaryMax
  );
  const versionId = `v${nextVersion}-${makeSafeId('ver').slice(-10)}`;
  const eventId = makeSafeId('ev');

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, WORK_ITEMS_COL, existing.id), {
      fileName: safeName,
      fileMimeType: (file.type || 'application/octet-stream').slice(0, WORK_LIMITS.fileMimeMax),
      fileSize: file.size,
      fileStoragePath: savedStoragePath,
      fileDownloadUrl: downloadUrl,
      version: nextVersion,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, WORK_ITEMS_COL, existing.id, 'versions', versionId), {
      itemId: existing.id,
      version: nextVersion,
      changeType: 'attachment_updated' as WorkChangeType,
      changeSummary,
      changedFields: ['fileName', 'fileSize'],
      snapshotTitle: existing.title,
      snapshotSummary: existing.summary,
      snapshotBody: existing.body,
      snapshotStatus: existing.status,
      snapshotPriority: existing.priority,
      snapshotCategory: existing.category,
      snapshotTags: existing.tags,
      snapshotProjectId: existing.projectId,
      snapshotParentId: existing.parentId,
      snapshotDueDate: existing.dueDate,
      ownerId: uid,
      createdByEmail: email,
      createdAt: serverTimestamp(),
    });
    batch.set(doc(db, WORK_TIMELINE_COL, eventId), {
      itemId: existing.id,
      itemCode: existing.code,
      itemType: existing.type,
      itemTitle: existing.title,
      projectId: existing.projectId,
      eventType: 'attachment_updated' as WorkChangeType,
      eventSummary: changeSummary,
      version: nextVersion,
      eventDate: todayIsoDate(),
      ownerId: uid,
      createdByEmail: email,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    return { storageWarning };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `${WORK_ITEMS_COL}/${existing.id}`);
  }
}

// ---------- Backups, Recovery & Export ----------

export interface FullArchiveExport {
  schemaVersion: number;
  exportedAt: string;
  exportedBy: string;
  items: Array<Omit<WorkItem, 'createdAt' | 'updatedAt'> & { createdAt: string; updatedAt: string }>;
  timeline: Array<Omit<WorkTimelineEvent, 'createdAt'> & { createdAt: string }>;
}

export function buildArchiveExportPayload(items: WorkItem[], timeline: WorkTimelineEvent[]): FullArchiveExport {
  return {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    exportedBy: auth.currentUser?.email || '',
    items: items.map((i) => ({
      ...i,
      createdAt: timestampToIso(i.createdAt),
      updatedAt: timestampToIso(i.updatedAt),
    })),
    timeline: timeline.map((e) => ({
      ...e,
      createdAt: timestampToIso(e.createdAt),
    })),
  };
}

export function downloadJsonBackup(payload: FullArchiveExport): void {
  const filename = `universal-work-archive-${todayIsoDate()}.json`;
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export async function recordBackupSnapshot(
  items: WorkItem[],
  timeline: WorkTimelineEvent[],
  triggerType: 'manual' | 'auto_daily' | 'pre_restore',
  label: string,
  notes = ''
): Promise<{ backupId: string; storageUploaded: boolean }> {
  const { uid, email } = requireVerifiedAuth();
  const backupId = makeSafeId('bkp');
  const backupDate = todayIsoDate();
  const payload = buildArchiveExportPayload(items, timeline);
  let savedStoragePath = '';
  let storageUploaded = false;

  try {
    const path = `work-archive/${uid}/backups/${backupDate}-${backupId}.json`.slice(0, WORK_LIMITS.storagePathMax);
    const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
    await uploadBytes(storageRef(storage, path), blob, { contentType: 'application/json' });
    savedStoragePath = path;
    storageUploaded = true;
  } catch {
    // Cloud backup metadata log still persists in Firestore even if Storage bucket rules are restricted.
  }

  const activeCount = items.filter((i) => !i.isDeleted && !i.isArchived).length;
  const archivedCount = items.filter((i) => !i.isDeleted && i.isArchived).length;
  const deletedCount = items.filter((i) => i.isDeleted).length;

  try {
    await setDoc(doc(db, WORK_BACKUPS_COL, backupId), {
      label: clampString(label, 180) || `Archive Backup (${backupDate})`,
      triggerType,
      recordCount: items.length,
      activeCount,
      archivedCount,
      deletedCount,
      backupDate,
      storagePath: savedStoragePath,
      notes: clampString(notes, 500),
      ownerId: uid,
      createdByEmail: email,
      createdAt: serverTimestamp(),
    });
    return { backupId, storageUploaded };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `${WORK_BACKUPS_COL}/${backupId}`);
  }
}

export async function restoreFromBackupJson(
  rawJson: string,
  existingItems: WorkItem[],
  timeline: WorkTimelineEvent[]
): Promise<{ imported: number; skipped: number }> {
  requireVerifiedAuth();
  let parsed: Partial<FullArchiveExport>;
  try {
    parsed = JSON.parse(rawJson) as Partial<FullArchiveExport>;
  } catch {
    throw new Error('Backup file is not valid JSON.');
  }
  const incomingItems = Array.isArray(parsed.items) ? parsed.items : [];
  if (incomingItems.length === 0) {
    throw new Error('Backup file contains no work archive records.');
  }

  // Always capture a pre-restore safety log first
  await recordBackupSnapshot(
    existingItems,
    timeline,
    'pre_restore',
    `Pre-restore safety snapshot (${todayIsoDate()})`,
    `Captured before importing ${incomingItems.length} record(s).`
  );

  const existingIds = new Set(existingItems.map((i) => i.id));
  const existingCodes = new Set(existingItems.map((i) => i.code));
  const existingRefs = new Set(existingItems.map((i) => i.sourceRef).filter(Boolean));
  let imported = 0;
  let skipped = 0;

  for (const row of incomingItems) {
    if (!row || typeof row !== 'object' || !row.title) {
      skipped += 1;
      continue;
    }
    if (
      (row.id && existingIds.has(row.id)) ||
      (row.code && existingCodes.has(row.code)) ||
      (row.sourceRef && existingRefs.has(row.sourceRef))
    ) {
      skipped += 1;
      continue;
    }
    await createWorkItem(
      {
        type: row.type || 'note',
        status: row.status === 'archived' ? 'archived' : row.status || 'pending',
        priority: row.priority || 'medium',
        title: String(row.title),
        summary: String(row.summary || ''),
        body: String(row.body || ''),
        category: String(row.category || 'General'),
        tags: Array.isArray(row.tags) ? row.tags : [],
        projectId: String(row.projectId || ''),
        parentId: String(row.parentId || ''),
        relatedIds: Array.isArray(row.relatedIds) ? row.relatedIds : [],
        sourceModule: row.sourceModule || 'manual',
        sourceRef: String(row.sourceRef || (row.code ? `backup:${row.code}` : '')),
        startedAt: String(row.startedAt || todayIsoDate()),
        dueDate: String(row.dueDate || ''),
        completedAt: String(row.completedAt || ''),
      },
      {
        customId: row.id,
        customCode: row.code,
        changeSummary: `Restored from JSON backup (${parsed.exportedAt?.slice(0, 10) || todayIsoDate()})`,
      }
    );
    imported += 1;
  }

  return { imported, skipped };
}

export async function saveAiSummaryToArchive(
  scope: 'daily' | 'weekly' | 'project' | 'custom',
  scopeRef: string,
  title: string,
  content: string,
  recordCount: number
): Promise<string> {
  const { uid, email } = requireVerifiedAuth();
  const id = makeSafeId('ais');
  try {
    await setDoc(doc(db, WORK_AI_SUMMARIES_COL, id), {
      scope,
      scopeRef: clampString(scopeRef, 128),
      title: clampString(title, 240) || 'AI Work Summary',
      content: String(content || '').slice(0, 15000),
      recordCount: Math.max(0, Math.floor(recordCount)),
      ownerId: uid,
      createdByEmail: email,
      createdAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `${WORK_AI_SUMMARIES_COL}/${id}`);
  }
}

// ---------- Non-Destructive Import from Existing Portal Modules ----------

export async function syncExistingPortalRecords(
  existingItems: WorkItem[]
): Promise<{ imported: number; skipped: number }> {
  requireVerifiedAuth();
  const existingRefs = new Set(existingItems.map((i) => i.sourceRef).filter(Boolean));
  let imported = 0;
  let skipped = 0;

  // 1. Existing DOT Audit Sessions (read-only fetch from /api/dot-audit/sessions)
  try {
    const res = await apiFetch<{ sessions: DotAuditSession[] }>('/api/dot-audit/sessions');
    for (const s of res.sessions || []) {
      const refKey = `dot_audit_session:${s.id}`;
      if (existingRefs.has(refKey)) {
        skipped += 1;
        continue;
      }
      await createWorkItem(
        {
          type: 'project',
          status: s.last_run_at ? 'completed' : 'in_progress',
          priority: s.high_critical > 0 ? 'high' : 'medium',
          title: `DOT Audit: ${s.name}`,
          summary: `Date range ${s.start_date} to ${s.end_date}. ${s.findings} finding(s), ${s.high_critical} high/critical.`,
          body: [
            `Session ID: ${s.id}`,
            `Period: ${s.start_date} to ${s.end_date}`,
            `Vehicle: ${s.vehicle_number || '—'}`,
            `Driver IDs: ${(s.driver_ids || []).join(', ') || '—'}`,
            `Co-Driver: ${s.co_driver || '—'}`,
            `BOL File: ${s.bol_file?.filename || 'Not attached'}`,
            `Fuel File: ${s.fuel_file?.filename || 'Not attached'}`,
            `Findings: ${s.findings} (${s.high_critical} high/critical)`,
          ].join('\n'),
          category: 'DOT Audit',
          tags: ['dot-audit', 'compliance', 'imported'],
          projectId: '',
          parentId: '',
          relatedIds: [],
          sourceModule: 'dot_audit',
          sourceRef: refKey,
          startedAt: s.start_date || todayIsoDate(),
          dueDate: s.end_date || '',
          completedAt: s.last_run_at ? s.last_run_at.slice(0, 10) : '',
        },
        { changeSummary: 'Imported existing DOT Audit session (non-destructive sync)' }
      );
      existingRefs.add(refKey);
      imported += 1;
    }
  } catch {
    // Skip silently if endpoint unavailable or empty
  }

  // 2. Existing Team Chat Messages (read-only fetch from /api/chat)
  try {
    const res = await apiFetch<{ messages: TeamChatMessage[] }>('/api/chat');
    for (const m of (res.messages || []).slice(-50)) {
      const refKey = `team_chat:${m.id}`;
      if (existingRefs.has(refKey)) {
        skipped += 1;
        continue;
      }
      const dateStr = m.created_at
        ? new Date(m.created_at * 1000).toISOString().slice(0, 10)
        : todayIsoDate();
      await createWorkItem(
        {
          type: 'communication',
          status: 'completed',
          priority: 'low',
          title: `Team Chat — ${m.author}: ${String(m.body || '').slice(0, 80)}`,
          summary: String(m.body || '').slice(0, 200),
          body: `Author: ${m.author}\nDate: ${dateStr}\n\n${m.body}`,
          category: 'Operations',
          tags: ['team-chat', 'communication', 'imported'],
          projectId: '',
          parentId: '',
          relatedIds: [],
          sourceModule: 'team_chat',
          sourceRef: refKey,
          startedAt: dateStr,
          dueDate: '',
          completedAt: dateStr,
        },
        { changeSummary: 'Imported team communication (non-destructive sync)' }
      );
      existingRefs.add(refKey);
      imported += 1;
    }
  } catch {
    // Skip silently
  }

  // 3. Existing Daily Audit Actions (read-only fetch from /api/audit/actions)
  try {
    const res = await apiFetch<{
      actions: Array<{
        id: number;
        audit_date: string;
        driver_id: string;
        action: string;
        status: string;
        note: string;
        created_by: string;
        created_at: number;
      }>;
    }>('/api/audit/actions');
    for (const a of (res.actions || []).slice(-100)) {
      const refKey = `audit_action:${a.id}`;
      if (existingRefs.has(refKey)) {
        skipped += 1;
        continue;
      }
      const statusMap: Record<string, 'pending' | 'in_progress' | 'completed' | 'blocked'> = {
        Open: 'pending',
        'In Progress': 'in_progress',
        Resolved: 'completed',
        Dismissed: 'completed',
      };
      const dateStr = a.audit_date || todayIsoDate();
      await createWorkItem(
        {
          type: 'followup',
          status: statusMap[a.status] || 'pending',
          priority: 'medium',
          title: `Audit Action (${a.driver_id || 'Driver'}): ${String(a.action || '').slice(0, 100)}`,
          summary: String(a.note || a.action || '').slice(0, 200),
          body: [
            `Audit Date: ${dateStr}`,
            `Driver ID: ${a.driver_id || '—'}`,
            `Action: ${a.action}`,
            `Status: ${a.status}`,
            `Logged by: ${a.created_by || '—'}`,
            a.note ? `\nNotes:\n${a.note}` : '',
          ]
            .filter(Boolean)
            .join('\n'),
          category: 'Safety & Compliance',
          tags: ['daily-audit', 'action', 'imported'],
          projectId: '',
          parentId: '',
          relatedIds: [],
          sourceModule: 'daily_audit',
          sourceRef: refKey,
          startedAt: dateStr,
          dueDate: '',
          completedAt: statusMap[a.status] === 'completed' ? dateStr : '',
        },
        { changeSummary: 'Imported existing Daily Audit action (non-destructive sync)' }
      );
      existingRefs.add(refKey);
      imported += 1;
    }
  } catch {
    // Skip silently
  }

  return { imported, skipped };
}
