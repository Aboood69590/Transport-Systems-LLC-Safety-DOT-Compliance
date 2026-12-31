import React, { useState } from 'react';
import { hasUserPermission } from '../lib/permissions';
import { BellPlus, Mail, RefreshCw, Sparkles } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { requestGmailAccess } from '../lib/firebase';
import type { DriverDocRow, DriverDocsPayload, PortalUser } from '../types';
import { StatusPill } from './StatusPill';

interface DriverDocsExpiryViewProps {
  user: PortalUser;
  data: DriverDocsPayload | null;
  loading: boolean;
  onRefresh: () => Promise<void>;
}

export const DriverDocsExpiryView: React.FC<DriverDocsExpiryViewProps> = ({
  user,
  data,
  loading,
  onRefresh,
}) => {
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [statusNoteDrafts, setStatusNoteDrafts] = useState<Record<string, string>>({});
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const canEdit = hasUserPermission(user, 'driver_docs.manage', user.role === 'admin' || user.role === 'auditor');

  const handleConnectGmail = async () => {
    setConnecting(true);
    setError(null);
    try {
      await requestGmailAccess();
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to grant Gmail read-only access.');
    } finally {
      setConnecting(false);
    }
  };

  const addReminder = async (row: DriverDocRow) => {
    const key = `${row.driver_name}||${row.document}`;
    setBusyKey(key);
    setError(null);
    try {
      await apiFetch('/api/driver-docs-expiry/reminders', {
        method: 'POST',
        body: JSON.stringify({
          driver_name: row.driver_name,
          document: row.document,
          note: (noteDrafts[key] || '').trim(),
        }),
      });
      setNoteDrafts((prev) => ({ ...prev, [key]: '' }));
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to log reminder.');
    } finally {
      setBusyKey(null);
    }
  };

  const updateRenewalStatus = async (row: DriverDocRow, status: '' | 'UPDATED' | 'ON HOLD') => {
    const key = `${row.driver_name}||${row.document}`;
    setBusyKey(key);
    setError(null);
    try {
      await apiFetch('/api/driver-docs-expiry/status', {
        method: 'POST',
        body: JSON.stringify({
          driver_name: row.driver_name,
          document: row.document,
          status,
          note: (statusNoteDrafts[key] ?? row.renewal_note ?? '').trim(),
        }),
      });
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update renewal status.');
    } finally {
      setBusyKey(null);
    }
  };

  const renderTable = (title: string, rows: DriverDocRow[], accent: string) => (
    <div className="overflow-hidden rounded-xl border border-[#dfe5ef] bg-white shadow-xs">
      <div className={`flex items-center justify-between border-b border-[#dfe5ef] px-4 py-3 ${accent}`}>
        <h3 className="text-xs font-bold uppercase tracking-wide">{title} ({rows.length})</h3>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[780px] text-left text-xs">
          <thead className="border-b border-[#dfe5ef] bg-slate-50 text-[11px] font-semibold text-[#647184] uppercase">
            <tr>
              <th className="px-4 py-2.5">Driver</th>
              <th className="px-3 py-2.5">Document</th>
              <th className="px-3 py-2.5">Expires</th>
              <th className="px-3 py-2.5">Days Left</th>
              <th className="px-3 py-2.5">Reminders (Max 3)</th>
              <th className="px-4 py-2.5">Renewal Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-[#647184]">
                  No documents in this category.
                </td>
              </tr>
            ) : (
              rows.map((row) => {
                const key = `${row.driver_name}||${row.document}`;
                const busy = busyKey === key;
                return (
                  <tr key={key} className="align-top hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1.5">
                        <span className="font-semibold text-[#162849]">{row.driver_name}</span>
                        {row.is_new_driver && (
                          <span className="inline-flex items-center gap-0.5 rounded bg-blue-100 px-1.5 py-0.5 text-[10px] font-bold text-blue-800">
                            <Sparkles className="h-2.5 w-2.5" /> NEW
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-3 text-[#172b4d]">{row.document}</td>
                    <td className="px-3 py-3 whitespace-nowrap font-mono text-[11px]">{row.expires_on}</td>
                    <td className="px-3 py-3 whitespace-nowrap font-semibold">
                      <span className={row.days_left < 0 ? 'text-[#c8102e]' : 'text-[#d97706]'}>
                        {row.days_left < 0 ? `${Math.abs(row.days_left)}d overdue` : `${row.days_left}d`}
                      </span>
                    </td>
                    <td className="px-3 py-3">
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-semibold text-[#647184]">
                          {row.reminder_count}/3 sent
                        </div>
                        {row.reminder_history.length > 0 && (
                          <ul className="space-y-1 text-[11px] text-[#647184]">
                            {row.reminder_history.map((rem) => (
                              <li key={rem.reminder_number}>
                                #{rem.reminder_number} • {new Date(rem.sent_at * 1000).toLocaleDateString()} ({rem.sender})
                                {rem.note ? ` — ${rem.note}` : ''}
                              </li>
                            ))}
                          </ul>
                        )}
                        {canEdit && row.reminder_count < 3 && (
                          <div className="flex items-center gap-1.5 pt-1">
                            <input
                              type="text"
                              value={noteDrafts[key] || ''}
                              onChange={(e) => setNoteDrafts((prev) => ({ ...prev, [key]: e.target.value }))}
                              placeholder="Note..."
                              className="w-28 rounded border border-[#dfe5ef] px-2 py-1 text-[11px]"
                            />
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => addReminder(row)}
                              className="inline-flex items-center gap-1 rounded bg-[#162849] px-2 py-1 text-[11px] font-semibold text-white hover:bg-[#0c1935] disabled:opacity-50"
                            >
                              <BellPlus className="h-3 w-3" /> Log
                            </button>
                          </div>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="space-y-1.5">
                        {row.renewal_status ? <StatusPill value={row.renewal_status} /> : <span className="text-[11px] text-[#647184]">Unmarked</span>}
                        {canEdit && (
                          <div className="flex flex-col gap-1 pt-1">
                            <select
                              value={row.renewal_status}
                              disabled={busy}
                              onChange={(e) => updateRenewalStatus(row, e.target.value as '' | 'UPDATED' | 'ON HOLD')}
                              className="rounded border border-[#dfe5ef] bg-white px-2 py-1 text-[11px]"
                            >
                              <option value="">Clear / Pending</option>
                              <option value="UPDATED">UPDATED</option>
                              <option value="ON HOLD">ON HOLD</option>
                            </select>
                            <input
                              type="text"
                              defaultValue={row.renewal_note}
                              onChange={(e) => setStatusNoteDrafts((prev) => ({ ...prev, [key]: e.target.value }))}
                              placeholder="Renewal note"
                              className="rounded border border-[#dfe5ef] px-2 py-1 text-[11px]"
                            />
                          </div>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );

  const expired = data?.expired || [];
  const expiring = data?.expiring || [];
  const total = data?.documents?.length || 0;
  const remindersSent = data?.documents?.reduce((acc, d) => acc + d.reminder_count, 0) || 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-[#162849]">Driver Docs Expiry</h2>
          <p className="text-xs text-[#647184]">
            Source: {data?.source || 'Gmail / Motive fallback'} • 30-day lookahead window
            {data?.gmail_status?.last_successful_sync
              ? ` • Last Gmail sync: ${new Date(data.gmail_status.last_successful_sync * 1000).toLocaleString()}`
              : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {data?.gmail_status && (
            <StatusPill
              value={
                data.gmail_status.code === 'connected'
                  ? 'Connected'
                  : data.gmail_status.code === 'authentication_required'
                    ? 'Needs Review'
                    : 'Fail'
              }
            />
          )}
          <button
            type="button"
            onClick={handleConnectGmail}
            disabled={connecting}
            className="flex items-center gap-1.5 rounded-lg bg-[#c8102e] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#a90d26] disabled:opacity-50"
          >
            <Mail className="h-3.5 w-3.5" />
            <span>{connecting ? 'Connecting...' : data?.gmail_status?.code === 'connected' ? 'Reconnect Gmail' : 'Connect Gmail'}</span>
          </button>
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="flex items-center gap-1.5 rounded-lg border border-[#dfe5ef] bg-white px-3 py-2 text-xs font-semibold text-[#172b4d] hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">{error}</div>
      )}

      {data?.new_driver_names?.length ? (
        <div className="flex items-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-xs text-blue-900">
          <Sparkles className="h-4 w-4 shrink-0 text-blue-700" />
          <span>
            <strong>New driver(s) in latest email:</strong> {data.new_driver_names.join(', ')}
          </span>
        </div>
      ) : null}

      {/* 5 KPIs */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <div className="rounded-xl border border-[#dfe5ef] bg-white p-3.5 shadow-xs">
          <div className="text-[11px] font-semibold text-[#647184]">Expired</div>
          <div className="mt-1 text-2xl font-bold text-[#c8102e]">{expired.length}</div>
        </div>
        <div className="rounded-xl border border-[#dfe5ef] bg-white p-3.5 shadow-xs">
          <div className="text-[11px] font-semibold text-[#647184]">Expiring in 30d</div>
          <div className="mt-1 text-2xl font-bold text-[#d97706]">{expiring.length}</div>
        </div>
        <div className="rounded-xl border border-[#dfe5ef] bg-white p-3.5 shadow-xs">
          <div className="text-[11px] font-semibold text-[#647184]">Total Flagged</div>
          <div className="mt-1 text-2xl font-bold text-[#162849]">{total}</div>
        </div>
        <div className="rounded-xl border border-[#dfe5ef] bg-white p-3.5 shadow-xs">
          <div className="text-[11px] font-semibold text-[#647184]">Drivers Scanned</div>
          <div className="mt-1 text-2xl font-bold text-[#162849]">{data?.drivers_scanned ?? 0}</div>
        </div>
        <div className="rounded-xl border border-[#dfe5ef] bg-white p-3.5 shadow-xs">
          <div className="text-[11px] font-semibold text-[#647184]">Reminders Logged</div>
          <div className="mt-1 text-2xl font-bold text-[#128653]">{remindersSent}</div>
        </div>
      </div>

      {renderTable('Expired Documents', expired, 'bg-red-50 text-[#c8102e]')}
      {renderTable('Expiring in 30 Days', expiring, 'bg-amber-50 text-amber-900')}
    </div>
  );
};
