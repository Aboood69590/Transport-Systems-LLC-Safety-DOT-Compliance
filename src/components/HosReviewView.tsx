import React, { useEffect, useState } from 'react';
import { hasUserPermission } from '../lib/permissions';
import { Check, RefreshCw } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { PortalUser } from '../types';
import { DateRangePicker } from './DateRangePicker';
import { StatusPill } from './StatusPill';

interface HosReviewViewProps {
  user: PortalUser;
  today: string;
  motiveConfigured: boolean;
}

type SubTab = 'violations' | 'logs' | 'suggestions';
type AnyRec = Record<string, any>;

function driverLabel(rec: AnyRec): string {
  const d = rec.driver || rec.user || {};
  const name = `${d.first_name || ''} ${d.last_name || ''}`.trim();
  return name || d.username || (rec.driver_id ? `Driver ${rec.driver_id}` : '—');
}

export const HosReviewView: React.FC<HosReviewViewProps> = ({ user, today, motiveConfigured }) => {
  const [subTab, setSubTab] = useState<SubTab>('violations');
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(today);
  const [violations, setViolations] = useState<AnyRec[]>([]);
  const [logs, setLogs] = useState<AnyRec[]>([]);
  const [suggestions, setSuggestions] = useState<AnyRec[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const canEdit = hasUserPermission(user, 'hos_review.manage', user.role === 'admin' || user.role === 'auditor');

  const loadTab = async (tab: SubTab = subTab, s = startDate, e = endDate) => {
    if (!motiveConfigured) return;
    setLoading(true);
    setError(null);
    try {
      if (tab === 'violations') {
        const data = await apiFetch<{ hos_violations: AnyRec[] }>(
          `/api/violations?start_date=${encodeURIComponent(s)}&end_date=${encodeURIComponent(e)}`
        );
        setViolations((data.hos_violations || []).map((v) => v.hos_violation || v));
      } else if (tab === 'logs') {
        const data = await apiFetch<{ logs: AnyRec[] }>(
          `/api/logs?start_date=${encodeURIComponent(s)}&end_date=${encodeURIComponent(e)}`
        );
        setLogs((data.logs || []).map((l) => l.log || l));
      } else {
        const data = await apiFetch<{ log_suggestions: AnyRec[] }>('/api/suggestions');
        setSuggestions((data.log_suggestions || []).map((sg) => sg.log_suggestion || sg));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Motive data.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadTab(subTab, startDate, endDate);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subTab, startDate, endDate, motiveConfigured]);

  const approveSuggestion = async (id: string | number) => {
    setBusyId(String(id));
    setError(null);
    try {
      await apiFetch(`/api/suggestions/${encodeURIComponent(String(id))}`, {
        method: 'PUT',
        body: JSON.stringify({ status: 'approved' }),
      });
      await loadTab('suggestions');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to approve log suggestion.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-[#162849]">HOS &amp; DVIR Review</h2>
          <p className="text-xs text-[#647184]">
            Direct GoMotive HOS violations, daily driver logs, and log review suggestions.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {subTab !== 'suggestions' && (
            <DateRangePicker
              startDate={startDate}
              endDate={endDate}
              today={today}
              onChange={(s, e) => {
                setStartDate(s);
                setEndDate(e);
              }}
            />
          )}
          <button
            type="button"
            onClick={() => loadTab()}
            disabled={!motiveConfigured || loading}
            className="flex items-center gap-1.5 rounded-lg border border-[#dfe5ef] bg-white px-3 py-2 text-xs font-semibold text-[#172b4d] hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>
      </div>

      {/* Subtabs */}
      <div className="flex flex-wrap gap-2">
        {[
          { id: 'violations' as SubTab, label: `HOS Violations (${violations.length})` },
          { id: 'logs' as SubTab, label: `Driver HOS Logs (${logs.length})` },
          { id: 'suggestions' as SubTab, label: `Log Suggestions (${suggestions.length})` },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSubTab(t.id)}
            className={`rounded-lg border px-3.5 py-1.5 text-xs font-semibold transition ${
              subTab === t.id
                ? 'border-[#162849] bg-[#162849] text-white'
                : 'border-[#dfe5ef] bg-white text-[#172b4d] hover:bg-slate-50'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">{error}</div>
      )}

      {subTab === 'violations' && (
        <div className="overflow-hidden rounded-xl border border-[#dfe5ef] bg-white shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[700px] text-left text-xs">
              <thead className="border-b border-[#dfe5ef] bg-slate-50 text-[11px] font-semibold text-[#647184] uppercase">
                <tr>
                  <th className="px-4 py-3">Driver</th>
                  <th className="px-3 py-3">Category</th>
                  <th className="px-3 py-3">Violation Type</th>
                  <th className="px-3 py-3">Start Time</th>
                  <th className="px-4 py-3">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {violations.length === 0 ? (
                  <tr><td colSpan={5} className="px-4 py-10 text-center text-[#647184]">{loading ? 'Loading...' : motiveConfigured ? 'No HOS violations for this range.' : 'Add GOMOTIVE_API_KEY in Settings → Secrets.'}</td></tr>
                ) : (
                  violations.map((v, i) => (
                    <tr key={v.id ?? i} className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-semibold text-[#162849]">{driverLabel(v)}</td>
                      <td className="px-3 py-3"><StatusPill value={v.category || 'other'} /></td>
                      <td className="px-3 py-3 font-medium text-[#172b4d]">{String(v.violation_type || v.name || '—').replace(/_/g, ' ')}</td>
                      <td className="px-3 py-3 whitespace-nowrap font-mono text-[11px]">{v.start_time || v.created_at || '—'}</td>
                      <td className="px-4 py-3 text-[#647184]">{v.notes || v.description || '—'}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {subTab === 'logs' && (
        <div className="overflow-hidden rounded-xl border border-[#dfe5ef] bg-white shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[700px] text-left text-xs">
              <thead className="border-b border-[#dfe5ef] bg-slate-50 text-[11px] font-semibold text-[#647184] uppercase">
                <tr>
                  <th className="px-4 py-3">Driver</th>
                  <th className="px-3 py-3">Date</th>
                  <th className="px-3 py-3">Driving (min)</th>
                  <th className="px-3 py-3">Miles</th>
                  <th className="px-3 py-3">Events</th>
                  <th className="px-4 py-3 text-right">Signed</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {logs.length === 0 ? (
                  <tr><td colSpan={6} className="px-4 py-10 text-center text-[#647184]">{loading ? 'Loading...' : motiveConfigured ? 'No logs found for this range.' : 'Add GOMOTIVE_API_KEY in Settings → Secrets.'}</td></tr>
                ) : (
                  logs.map((lg, i) => (
                    <tr key={lg.id ?? i} className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-semibold text-[#162849]">{driverLabel(lg)}</td>
                      <td className="px-3 py-3 font-mono text-[11px]">{lg.date || lg.log_date || '—'}</td>
                      <td className="px-3 py-3">{Math.round(Number(lg.driving_duration || 0) / 60)}</td>
                      <td className="px-3 py-3">{lg.total_miles ?? '—'}</td>
                      <td className="px-3 py-3">{Array.isArray(lg.events) ? lg.events.length : 0}</td>
                      <td className="px-4 py-3 text-right"><StatusPill value={lg.driver_signed_at || lg.driver_signature_url ? 'Pass' : 'Review'} /></td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {subTab === 'suggestions' && (
        <div className="overflow-hidden rounded-xl border border-[#dfe5ef] bg-white shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-xs">
              <thead className="border-b border-[#dfe5ef] bg-slate-50 text-[11px] font-semibold text-[#647184] uppercase">
                <tr>
                  <th className="px-4 py-3">Driver</th>
                  <th className="px-3 py-3">Type</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="px-3 py-3">Reviewed By</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {suggestions.length === 0 ? (
                  <tr><td colSpan={5} className="px-4 py-10 text-center text-[#647184]">{loading ? 'Loading...' : motiveConfigured ? 'No log suggestions pending.' : 'Add GOMOTIVE_API_KEY in Settings → Secrets.'}</td></tr>
                ) : (
                  suggestions.map((sg, i) => (
                    <tr key={sg.id ?? i} className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-semibold text-[#162849]">{driverLabel(sg)}</td>
                      <td className="px-3 py-3">{String(sg.suggestion_type || sg.type || 'Log edit').replace(/_/g, ' ')}</td>
                      <td className="px-3 py-3"><StatusPill value={sg.status || 'Open'} /></td>
                      <td className="px-3 py-3 text-[#647184]">{sg.reviewed_by ? `${sg.reviewed_by}` : '—'}</td>
                      <td className="px-4 py-3 text-right">
                        {canEdit && sg.id && String(sg.status || '').toLowerCase() !== 'approved' && (
                          <button
                            type="button"
                            disabled={busyId === String(sg.id)}
                            onClick={() => approveSuggestion(sg.id)}
                            className="inline-flex items-center gap-1 rounded bg-[#128653] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                          >
                            <Check className="h-3 w-3" /> Approve
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
