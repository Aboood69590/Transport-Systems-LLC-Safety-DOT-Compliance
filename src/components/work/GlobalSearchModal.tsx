import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Search, Sparkles, X } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import type { WorkItem } from '../../types/workDatabase';
import { toCompactWorkRecord, WorkStatusBadge, WorkTypeBadge } from './WorkBadges';

interface GlobalSearchModalProps {
  items: WorkItem[];
  onClose: () => void;
  onSelectItem: (item: WorkItem) => void;
}

export const GlobalSearchModal: React.FC<GlobalSearchModalProps> = ({
  items,
  onClose,
  onSelectItem,
}) => {
  const [query, setQuery] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiResultIds, setAiResultIds] = useState<string[] | null>(null);
  const [aiNote, setAiNote] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const keywordMatches = useMemo(() => {
    const q = query.trim().toLowerCase();
    const base = items.filter((i) => !i.isDeleted);
    if (!q) return base.slice(0, 12);
    return base
      .filter((i) => {
        const hay = `${i.code} ${i.type} ${i.status} ${i.title} ${i.summary} ${i.body} ${i.category} ${i.tags.join(' ')} ${i.startedAt} ${i.dueDate} ${i.completedAt} ${i.fileName}`.toLowerCase();
        return hay.includes(q);
      })
      .slice(0, 30);
  }, [items, query]);

  const displayed = useMemo(() => {
    if (!aiResultIds) return keywordMatches;
    const map = new Map(items.map((i) => [i.id, i]));
    return aiResultIds.map((id) => map.get(id)).filter((x): x is WorkItem => Boolean(x));
  }, [aiResultIds, items, keywordMatches]);

  const runAiSearch = async () => {
    if (!query.trim()) return;
    setAiError(null);
    setAiLoading(true);
    try {
      const res = await apiFetch<{ matchedIds: string[]; interpretation: string }>('/api/work-ai', {
        method: 'POST',
        body: JSON.stringify({
          action: 'nl_search',
          query: query.trim(),
          records: items.filter((i) => !i.isDeleted).slice(0, 120).map(toCompactWorkRecord),
        }),
      });
      setAiResultIds(res.matchedIds || []);
      setAiNote(res.interpretation || null);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'AI search unavailable.');
    } finally {
      setAiLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/50 p-4 pt-16" onClick={onClose}>
      <div
        className="flex max-h-[80vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-[#dfe5ef] px-4 py-3">
          <Search className="h-4.5 w-4.5 shrink-0 text-[#647184]" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              if (aiResultIds) {
                setAiResultIds(null);
                setAiNote(null);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && query.trim() && keywordMatches.length === 0) {
                void runAiSearch();
              }
            }}
            placeholder="Search projects, tasks, notes, decisions, docs, IDs, or dates (YYYY-MM-DD)..."
            className="flex-1 bg-transparent text-sm text-[#162849] focus:outline-none"
          />
          <button
            type="button"
            disabled={aiLoading || !query.trim()}
            onClick={runAiSearch}
            className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-[11px] font-semibold text-blue-800 hover:bg-blue-100 disabled:opacity-50"
          >
            {aiLoading ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />}
            AI Search
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-[#647184] hover:bg-slate-100"
            aria-label="Close search"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {(aiNote || aiError) && (
          <div className={`border-b px-4 py-2 text-xs ${aiError ? 'bg-red-50 text-[#c8102e]' : 'bg-blue-50/70 text-blue-900'}`}>
            {aiError || `AI Search: ${aiNote}`}
          </div>
        )}

        <div className="flex-1 divide-y divide-slate-100 overflow-y-auto">
          {displayed.length === 0 ? (
            <div className="px-4 py-12 text-center text-xs text-[#647184]">
              No matching records found. Try broader keywords or click <strong>AI Search</strong> for natural-language matching.
            </div>
          ) : (
            displayed.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onSelectItem(item);
                  onClose();
                }}
                className="flex w-full items-start justify-between gap-3 px-4 py-3 text-left hover:bg-blue-50/50"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-[10px] font-bold text-[#647184]">{item.code}</span>
                    <WorkTypeBadge type={item.type} />
                    <span className="text-[10px] text-[#647184]">{item.category}</span>
                  </div>
                  <div className="mt-1 truncate text-xs font-bold text-[#162849]">{item.title}</div>
                  {item.summary && (
                    <div className="mt-0.5 line-clamp-1 text-[11px] text-[#647184]">{item.summary}</div>
                  )}
                </div>
                <div className="shrink-0 text-right">
                  <WorkStatusBadge status={item.status} />
                  <div className="mt-1 text-[10px] tabular-nums text-[#647184]">
                    {item.dueDate || item.completedAt || item.startedAt || ''}
                  </div>
                </div>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
