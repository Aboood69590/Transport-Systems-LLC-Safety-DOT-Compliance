import React, { useCallback, useEffect, useRef, useState } from 'react';
import { MessageSquare, Send, X } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { TeamChatMessage } from '../types';

const OPEN_POLL_MS = 8_000;
const CLOSED_POLL_MS = 60_000;
const IDLE_PAUSE_MS = 10 * 60_000;
const MAX_BACKOFF_MS = 60_000;
const MAX_MESSAGES_IN_MEMORY = 150;

export const TeamChatWidget: React.FC = () => {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<TeamChatMessage[]>([]);
  const [unread, setUnread] = useState(0);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lastIdRef = useRef(0);
  const openRef = useRef(open);
  const inFlightRef = useRef(false);
  const initialLoadedRef = useRef(false);
  const failCountRef = useRef(0);
  const lastActivityRef = useRef(Date.now());
  const idlePausedRef = useRef(false);
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const clearScheduledPoll = useCallback(() => {
    if (pollTimerRef.current) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const poll = useCallback(async (forceInitial = false): Promise<boolean> => {
    if (inFlightRef.current || document.hidden) return false;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
    inFlightRef.current = true;
    try {
      const useInitial = forceInitial || !initialLoadedRef.current;
      const qs = !useInitial && lastIdRef.current > 0 ? `?after_id=${lastIdRef.current}` : '';
      const data = await apiFetch<{ messages: TeamChatMessage[] }>(`/api/chat${qs}`);
      failCountRef.current = 0;
      initialLoadedRef.current = true;
      if (!data.messages?.length) return true;
      if (useInitial) {
        const trimmed = data.messages.slice(-MAX_MESSAGES_IN_MEMORY);
        setMessages(trimmed);
        lastIdRef.current = trimmed[trimmed.length - 1].id;
      } else {
        setMessages((prev) => {
          const seen = new Set(prev.map((m) => m.id));
          const fresh = data.messages.filter((m) => !seen.has(m.id));
          if (!fresh.length) return prev;
          lastIdRef.current = fresh[fresh.length - 1].id;
          if (!openRef.current) setUnread((u) => u + fresh.length);
          return [...prev, ...fresh].slice(-MAX_MESSAGES_IN_MEMORY);
        });
      }
      return true;
    } catch {
      failCountRef.current = Math.min(failCountRef.current + 1, 6);
      return false;
    } finally {
      inFlightRef.current = false;
    }
  }, []);

  useEffect(() => {
    openRef.current = open;
    if (open) {
      lastActivityRef.current = Date.now();
      failCountRef.current = 0;
      setUnread(0);
      setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: 'smooth' }), 50);
    }
  }, [open]);

  useEffect(() => {
    let cancelled = false;

    const scheduleNext = () => {
      clearScheduledPoll();
      if (cancelled || document.hidden) return;
      if (!openRef.current && Date.now() - lastActivityRef.current >= IDLE_PAUSE_MS) {
        // Pause background polling after extended inactivity while closed so Railway Free can sleep
        idlePausedRef.current = true;
        return;
      }
      idlePausedRef.current = false;
      const baseMs = openRef.current ? OPEN_POLL_MS : CLOSED_POLL_MS;
      const delayMs =
        failCountRef.current > 0
          ? Math.min(baseMs * Math.pow(2, failCountRef.current), MAX_BACKOFF_MS)
          : baseMs;
      pollTimerRef.current = setTimeout(() => {
        void runCycle(false);
      }, delayMs);
    };

    const runCycle = async (forceInitial: boolean) => {
      if (cancelled || document.hidden) return;
      idlePausedRef.current = false;
      await poll(forceInitial);
      scheduleNext();
    };

    const markActiveAndResume = () => {
      const wasIdlePaused = idlePausedRef.current;
      lastActivityRef.current = Date.now();
      if (!document.hidden && wasIdlePaused) {
        idlePausedRef.current = false;
        void runCycle(false);
      }
    };

    const handleVisibilityChange = () => {
      clearScheduledPoll();
      if (!document.hidden) {
        lastActivityRef.current = Date.now();
        failCountRef.current = 0;
        void runCycle(false);
      }
    };

    const handleOnline = () => {
      if (!document.hidden) {
        failCountRef.current = 0;
        void runCycle(false);
      }
    };

    void runCycle(!initialLoadedRef.current);

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('online', handleOnline);
    window.addEventListener('pointerdown', markActiveAndResume, { passive: true });
    window.addEventListener('keydown', markActiveAndResume, { passive: true });
    window.addEventListener('focus', markActiveAndResume);

    return () => {
      cancelled = true;
      clearScheduledPoll();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('pointerdown', markActiveAndResume);
      window.removeEventListener('keydown', markActiveAndResume);
      window.removeEventListener('focus', markActiveAndResume);
    };
  }, [open, poll, clearScheduledPoll]);

  useEffect(() => {
    if (open) {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages.length, open]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const body = draft.trim();
    if (!body) return;
    lastActivityRef.current = Date.now();
    setSending(true);
    setError(null);
    try {
      const data = await apiFetch<{ message: TeamChatMessage }>('/api/chat', {
        method: 'POST',
        body: JSON.stringify({ body }),
      });
      setMessages((prev) => [...prev, data.message].slice(-MAX_MESSAGES_IN_MEMORY));
      lastIdRef.current = Math.max(lastIdRef.current, data.message.id);
      setDraft('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send message.');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="no-print fixed right-5 bottom-5 z-40">
      {open && (
        <div className="mb-3 flex h-[420px] w-[min(92vw,340px)] flex-col overflow-hidden rounded-2xl border border-[#dfe5ef] bg-white shadow-2xl">
          <div className="flex items-center justify-between bg-[#162849] px-4 py-3 text-white">
            <div className="flex items-center gap-2">
              <MessageSquare className="h-4 w-4" />
              <span className="text-sm font-semibold">Team Chat</span>
            </div>
            <button type="button" onClick={() => setOpen(false)} className="rounded p-1 hover:bg-white/15" aria-label="Close team chat">
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="flex-1 space-y-2.5 overflow-y-auto bg-[#f2f5fa] p-3">
            {messages.length === 0 ? (
              <div className="py-12 text-center text-xs text-[#647184]">
                No messages yet. Coordinate audits and driver follow-ups with your team here.
              </div>
            ) : (
              messages.map((m) => (
                <div key={m.id} className="rounded-lg border border-[#dfe5ef] bg-white px-3 py-2 shadow-xs">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-semibold text-[#162849]">{m.author}</span>
                    <span className="text-[#647184]">
                      {new Date(m.created_at * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                  <p className="mt-1 whitespace-pre-wrap break-words text-xs text-[#172b4d]">{m.body}</p>
                </div>
              ))
            )}
            <div ref={bottomRef} />
          </div>
          {error && <div className="border-t border-red-200 bg-red-50 px-3 py-1.5 text-[11px] text-red-700">{error}</div>}
          <form onSubmit={handleSend} className="flex items-center gap-2 border-t border-[#dfe5ef] bg-white p-2.5">
            <input
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              maxLength={1000}
              placeholder="Write a message..."
              className="flex-1 rounded-lg border border-[#dfe5ef] px-3 py-1.5 text-xs text-[#172b4d] focus:border-[#162849] focus:outline-none"
            />
            <button
              type="submit"
              disabled={sending || !draft.trim()}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#162849] text-white hover:bg-[#0c1935] disabled:opacity-50"
              aria-label="Send message"
            >
              <Send className="h-3.5 w-3.5" />
            </button>
          </form>
        </div>
      )}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="relative ml-auto flex items-center gap-2 rounded-full bg-[#162849] px-4 py-2.5 text-sm font-semibold text-white shadow-lg transition hover:bg-[#0c1935]"
      >
        <MessageSquare className="h-4 w-4" />
        <span>Team Chat</span>
        {unread > 0 && (
          <span className="absolute -top-1 -right-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-[#c8102e] px-1 text-[10px] font-bold text-white">
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>
    </div>
  );
};
