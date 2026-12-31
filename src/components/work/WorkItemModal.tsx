import React, { useMemo, useState } from 'react';
import { AlertTriangle, Loader2, Paperclip, Sparkles, X } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import {
  todayIsoDate,
  WORK_CATEGORIES,
  WORK_ITEM_TYPES,
  WORK_LIMITS,
  type WorkItem,
  type WorkItemDraft,
  type WorkItemPriority,
  type WorkItemStatus,
  type WorkItemType,
} from '../../types/workDatabase';
import { toCompactWorkRecord } from './WorkBadges';

interface WorkItemModalProps {
  existing?: WorkItem | null;
  allItems: WorkItem[];
  defaultType?: WorkItemType;
  defaultProjectId?: string;
  defaultParentId?: string;
  onClose: () => void;
  onSave: (draft: WorkItemDraft, file?: File | null) => Promise<void>;
}

interface AiCatSuggestion {
  suggestedType: string;
  suggestedCategory: string;
  suggestedPriority: string;
  suggestedTags: string[];
  suggestedSummary: string;
  rationale: string;
}

interface AiRelatedSuggestion {
  duplicates: Array<{ id: string; code: string; title: string; reason: string; confidence: string }>;
  related: Array<{ id: string; code: string; title: string; reason: string }>;
}

export const WorkItemModal: React.FC<WorkItemModalProps> = ({
  existing,
  allItems,
  defaultType = 'task',
  defaultProjectId = '',
  defaultParentId = '',
  onClose,
  onSave,
}) => {
  const [type, setType] = useState<WorkItemType>(existing?.type || defaultType);
  const [status, setStatus] = useState<WorkItemStatus>(existing?.status || 'pending');
  const [priority, setPriority] = useState<WorkItemPriority>(existing?.priority || 'medium');
  const [title, setTitle] = useState(existing?.title || '');
  const [summary, setSummary] = useState(existing?.summary || '');
  const [body, setBody] = useState(existing?.body || '');
  const [category, setCategory] = useState(existing?.category || 'Operations');
  const [tagsText, setTagsText] = useState((existing?.tags || []).join(', '));
  const [projectId, setProjectId] = useState(existing?.projectId || defaultProjectId);
  const [parentId, setParentId] = useState(existing?.parentId || defaultParentId);
  const [relatedIds, setRelatedIds] = useState<string[]>(existing?.relatedIds || []);
  const [startedAt, setStartedAt] = useState(existing?.startedAt || todayIsoDate());
  const [dueDate, setDueDate] = useState(existing?.dueDate || '');
  const [completedAt, setCompletedAt] = useState(existing?.completedAt || '');
  const [file, setFile] = useState<File | null>(null);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [aiLoading, setAiLoading] = useState<'cat' | 'rel' | null>(null);
  const [aiCat, setAiCat] = useState<AiCatSuggestion | null>(null);
  const [aiRel, setAiRel] = useState<AiRelatedSuggestion | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);

  const projects = useMemo(
    () => allItems.filter((i) => !i.isDeleted && (i.type === 'project' || i.type === 'subproject') && i.id !== existing?.id),
    [allItems, existing?.id]
  );

  const parentCandidates = useMemo(
    () => allItems.filter((i) => !i.isDeleted && i.id !== existing?.id).slice(0, 120),
    [allItems, existing?.id]
  );

  const handleAiCategorize = async () => {
    if (!title.trim() && !body.trim()) {
      setAiError('Enter a title or notes first so AI can suggest categories.');
      return;
    }
    setAiError(null);
    setAiLoading('cat');
    try {
      const res = await apiFetch<AiCatSuggestion>('/api/work-ai', {
        method: 'POST',
        body: JSON.stringify({ action: 'categorize', title, body, currentType: type }),
      });
      setAiCat(res);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'AI categorization unavailable.');
    } finally {
      setAiLoading(null);
    }
  };

  const applyAiCat = () => {
    if (!aiCat) return;
    const allowedTypes = new Set(WORK_ITEM_TYPES.map((t) => t.value));
    if (allowedTypes.has(aiCat.suggestedType as WorkItemType)) {
      setType(aiCat.suggestedType as WorkItemType);
    }
    if (['low', 'medium', 'high', 'critical'].includes(aiCat.suggestedPriority)) {
      setPriority(aiCat.suggestedPriority as WorkItemPriority);
    }
    if (aiCat.suggestedCategory) setCategory(aiCat.suggestedCategory.slice(0, WORK_LIMITS.categoryMax));
    if (aiCat.suggestedSummary) setSummary(aiCat.suggestedSummary.slice(0, WORK_LIMITS.summaryMax));
    if (Array.isArray(aiCat.suggestedTags) && aiCat.suggestedTags.length > 0) {
      const current = tagsText
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      const merged = Array.from(new Set([...current, ...aiCat.suggestedTags])).slice(0, WORK_LIMITS.tagsMax);
      setTagsText(merged.join(', '));
    }
    setAiCat(null);
  };

  const handleAiCheckRelated = async () => {
    if (!title.trim()) {
      setAiError('Enter a title first so AI can check duplicates and related records.');
      return;
    }
    setAiError(null);
    setAiLoading('rel');
    try {
      const res = await apiFetch<AiRelatedSuggestion>('/api/work-ai', {
        method: 'POST',
        body: JSON.stringify({
          action: 'find_related',
          target: { id: existing?.id, title, body, type, category },
          candidates: allItems.filter((i) => !i.isDeleted).slice(0, 80).map(toCompactWorkRecord),
        }),
      });
      setAiRel(res);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'AI similarity check unavailable.');
    } finally {
      setAiLoading(null);
    }
  };

  const toggleRelated = (id: string) => {
    setRelatedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id].slice(0, WORK_LIMITS.relatedIdsMax)
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setError('Please enter a title.');
      return;
    }
    setError(null);
    setSaving(true);
    try {
      const tags = tagsText
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, WORK_LIMITS.tagsMax);
      await onSave(
        {
          type,
          status,
          priority,
          title: title.trim().slice(0, WORK_LIMITS.titleMax),
          summary: summary.trim().slice(0, WORK_LIMITS.summaryMax),
          body: body.slice(0, WORK_LIMITS.bodyMax),
          category: category.trim().slice(0, WORK_LIMITS.categoryMax) || 'General',
          tags,
          projectId,
          parentId,
          relatedIds,
          startedAt,
          dueDate,
          completedAt: status === 'completed' ? completedAt || todayIsoDate() : completedAt,
        },
        file
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save work record.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4" onClick={onClose}>
      <div
        className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#dfe5ef] px-5 py-4">
          <div>
            <h2 className="text-base font-bold text-[#162849]">
              {existing ? `Edit Record — ${existing.code}` : 'New Work Archive Record'}
            </h2>
            <p className="text-[11px] text-[#647184]">
              Saved automatically to Cloud Firestore with full immutable version history.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#647184] hover:bg-slate-100 hover:text-[#162849]"
            aria-label="Close modal"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 space-y-4 overflow-y-auto px-5 py-4 text-xs">
          {error && (
            <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[#c8102e]">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Primary Classification */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <label className="space-y-1">
              <span className="font-semibold text-[#162849]">Record Type</span>
              <select
                value={type}
                onChange={(e) => setType(e.target.value as WorkItemType)}
                className="w-full rounded-lg border border-[#dfe5ef] bg-white px-2.5 py-2"
              >
                {WORK_ITEM_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="font-semibold text-[#162849]">Status</span>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as WorkItemStatus)}
                className="w-full rounded-lg border border-[#dfe5ef] bg-white px-2.5 py-2"
              >
                <option value="pending">Pending</option>
                <option value="in_progress">In Progress</option>
                <option value="completed">Completed</option>
                <option value="blocked">Blocked</option>
                <option value="archived">Archived</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="font-semibold text-[#162849]">Priority</span>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as WorkItemPriority)}
                className="w-full rounded-lg border border-[#dfe5ef] bg-white px-2.5 py-2"
              >
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="critical">Critical</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="font-semibold text-[#162849]">Category</span>
              <input
                list="work-categories"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                maxLength={WORK_LIMITS.categoryMax}
                className="w-full rounded-lg border border-[#dfe5ef] bg-white px-2.5 py-2"
              />
              <datalist id="work-categories">
                {WORK_CATEGORIES.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </label>
          </div>

          <label className="block space-y-1">
            <span className="font-semibold text-[#162849]">Title *</span>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={WORK_LIMITS.titleMax}
              placeholder="e.g., Q4 DOT Compliance Audit — Fouad Barakat, ELD Disconnect Investigation, Safety SOP..."
              className="w-full rounded-lg border border-[#dfe5ef] px-3 py-2 text-sm text-[#162849]"
            />
          </label>

          <label className="block space-y-1">
            <span className="font-semibold text-[#162849]">Summary</span>
            <textarea
              rows={2}
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              maxLength={WORK_LIMITS.summaryMax}
              placeholder="Short executive summary for search results and overview dashboards..."
              className="w-full rounded-lg border border-[#dfe5ef] px-3 py-2"
            />
          </label>

          <label className="block space-y-1">
            <span className="font-semibold text-[#162849]">Full Details / Notes / Solution</span>
            <textarea
              rows={5}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              maxLength={WORK_LIMITS.bodyMax}
              placeholder="Document instructions, decisions, meeting minutes, steps taken, root causes, and outcomes..."
              className="w-full rounded-lg border border-[#dfe5ef] px-3 py-2 font-mono text-[11px]"
            />
          </label>

          {/* AI Assist Toolbar (Strictly Suggestion-Only) */}
          <div className="rounded-xl border border-blue-200 bg-blue-50/60 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5 font-semibold text-[#162849]">
                <Sparkles className="h-3.5 w-3.5 text-blue-700" />
                <span>AI Organization Assistant</span>
              </div>
              <span className="text-[11px] text-[#647184]">(Suggests only — never edits without your click)</span>
              <div className="ml-auto flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={aiLoading !== null}
                  onClick={handleAiCategorize}
                  className="inline-flex items-center gap-1 rounded-lg border border-blue-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-blue-800 hover:bg-blue-50 disabled:opacity-50"
                >
                  {aiLoading === 'cat' && <Loader2 className="h-3 w-3 animate-spin" />}
                  Suggest Category &amp; Summary
                </button>
                <button
                  type="button"
                  disabled={aiLoading !== null}
                  onClick={handleAiCheckRelated}
                  className="inline-flex items-center gap-1 rounded-lg border border-blue-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-blue-800 hover:bg-blue-50 disabled:opacity-50"
                >
                  {aiLoading === 'rel' && <Loader2 className="h-3 w-3 animate-spin" />}
                  Check Duplicates &amp; Links
                </button>
              </div>
            </div>

            {aiError && <div className="mt-2 text-[11px] text-[#c8102e]">{aiError}</div>}

            {aiCat && (
              <div className="mt-2.5 rounded-lg border border-blue-200 bg-white p-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-[#162849]">
                    Suggested: {aiCat.suggestedType} · {aiCat.suggestedCategory} · {aiCat.suggestedPriority} priority
                  </div>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={applyAiCat}
                      className="rounded-md bg-[#162849] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#0c1935]"
                    >
                      Apply Suggestions
                    </button>
                    <button
                      type="button"
                      onClick={() => setAiCat(null)}
                      className="rounded-md border border-[#dfe5ef] px-2 py-1 text-[11px] text-[#647184]"
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
                <p className="mt-1 text-[11px] text-[#172b4d]">{aiCat.suggestedSummary}</p>
                {aiCat.suggestedTags?.length > 0 && (
                  <p className="mt-1 text-[10px] text-[#647184]">Tags: {aiCat.suggestedTags.join(', ')}</p>
                )}
              </div>
            )}

            {aiRel && (
              <div className="mt-2.5 space-y-2 rounded-lg border border-blue-200 bg-white p-2.5">
                {aiRel.duplicates.length === 0 && aiRel.related.length === 0 ? (
                  <div className="text-[11px] text-[#647184]">No close duplicates or related records detected.</div>
                ) : (
                  <>
                    {aiRel.duplicates.length > 0 && (
                      <div>
                        <div className="font-semibold text-[#c8102e]">Possible Duplicates:</div>
                        {aiRel.duplicates.map((d) => (
                          <div key={d.id} className="mt-1 flex items-center justify-between gap-2 rounded bg-red-50 px-2 py-1">
                            <span>
                              <strong>{d.code}</strong> {d.title} — <span className="text-[#647184]">{d.reason}</span>
                            </span>
                            <button
                              type="button"
                              onClick={() => toggleRelated(d.id)}
                              className="shrink-0 rounded border border-red-200 bg-white px-2 py-0.5 text-[10px] font-semibold text-[#c8102e]"
                            >
                              {relatedIds.includes(d.id) ? 'Linked' : 'Link'}
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                    {aiRel.related.length > 0 && (
                      <div>
                        <div className="font-semibold text-[#162849]">Suggested Related Records:</div>
                        {aiRel.related.map((r) => (
                          <div key={r.id} className="mt-1 flex items-center justify-between gap-2 rounded bg-slate-50 px-2 py-1">
                            <span>
                              <strong>{r.code}</strong> {r.title} — <span className="text-[#647184]">{r.reason}</span>
                            </span>
                            <button
                              type="button"
                              onClick={() => toggleRelated(r.id)}
                              className="shrink-0 rounded border border-[#dfe5ef] bg-white px-2 py-0.5 text-[10px] font-semibold text-[#162849]"
                            >
                              {relatedIds.includes(r.id) ? 'Linked' : 'Link'}
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </div>

          {/* Relationships & Dates */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="font-semibold text-[#162849]">Belongs to Project</span>
              <select
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                className="w-full rounded-lg border border-[#dfe5ef] bg-white px-2.5 py-2"
              >
                <option value="">None (Standalone Record)</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} — {p.title}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="font-semibold text-[#162849]">Parent Record (Optional)</span>
              <select
                value={parentId}
                onChange={(e) => setParentId(e.target.value)}
                className="w-full rounded-lg border border-[#dfe5ef] bg-white px-2.5 py-2"
              >
                <option value="">None</option>
                {parentCandidates.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} — {p.title}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="space-y-1">
              <span className="font-semibold text-[#162849]">Start Date</span>
              <input
                type="date"
                value={startedAt}
                onChange={(e) => setStartedAt(e.target.value)}
                className="w-full rounded-lg border border-[#dfe5ef] px-2.5 py-2"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold text-[#162849]">Deadline / Due Date</span>
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full rounded-lg border border-[#dfe5ef] px-2.5 py-2"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold text-[#162849]">Completed Date</span>
              <input
                type="date"
                value={completedAt}
                onChange={(e) => setCompletedAt(e.target.value)}
                className="w-full rounded-lg border border-[#dfe5ef] px-2.5 py-2"
              />
            </label>
          </div>

          <label className="block space-y-1">
            <span className="font-semibold text-[#162849]">Tags (comma-separated, max {WORK_LIMITS.tagsMax})</span>
            <input
              type="text"
              value={tagsText}
              onChange={(e) => setTagsText(e.target.value)}
              placeholder="e.g., dot, eld, urgent, 2026-q4"
              className="w-full rounded-lg border border-[#dfe5ef] px-3 py-2"
            />
          </label>

          {!existing && (
            <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-[#cbd5e1] bg-slate-50 px-3 py-2.5 hover:bg-slate-100">
              <Paperclip className="h-4 w-4 text-[#647184]" />
              <span className="text-[#172b4d]">
                {file ? `Selected attachment: ${file.name} (${Math.round(file.size / 1024)} KB)` : 'Optional: Attach document, report, CSV, or PDF (stored in Firebase Storage)'}
              </span>
              <input
                type="file"
                className="hidden"
                onChange={(e) => setFile(e.target.files?.[0] || null)}
              />
            </label>
          )}
        </form>

        <div className="flex items-center justify-end gap-2 border-t border-[#dfe5ef] bg-slate-50 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[#dfe5ef] bg-white px-4 py-2 text-xs font-semibold text-[#162849] hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSubmit}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#162849] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0c1935] disabled:opacity-50"
          >
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {existing ? `Save New Version (v${existing.version + 1})` : 'Save to Cloud Archive'}
          </button>
        </div>
      </div>
    </div>
  );
};
