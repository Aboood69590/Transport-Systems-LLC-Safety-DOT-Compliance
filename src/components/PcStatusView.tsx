import React, { useMemo, useState } from 'react';
import { RefreshCw, Search } from 'lucide-react';
import type { PcStatusDriver } from '../types';
import { StatusPill } from './StatusPill';

interface PcStatusViewProps {
  drivers: PcStatusDriver[];
  loading: boolean;
  motiveConfigured: boolean;
  onRefresh: () => void;
}

function fmtElapsed(sinceSec: number | null): string {
  if (!sinceSec) return '—';
  const diff = Math.max(0, Math.floor(Date.now() / 1000 - sinceSec));
  const days = Math.floor(diff / 86400);
  const hrs = Math.floor((diff % 86400) / 3600);
  const mins = Math.floor((diff % 3600) / 60);
  if (days > 0) return `${days}d ${hrs}h`;
  if (hrs > 0) return `${hrs}h ${mins}m`;
  return `${mins}m`;
}

export const PcStatusView: React.FC<PcStatusViewProps> = ({
  drivers,
  loading,
  motiveConfigured,
  onRefresh,
}) => {
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return drivers;
    return drivers.filter((d) =>
      d.driver_name.toLowerCase().includes(q) ||
      String(d.driver_company_id || '').toLowerCase().includes(q) ||
      String(d.driver_id || '').toLowerCase().includes(q)
    );
  }, [drivers, search]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-[#162849]">PC Status (Personal Conveyance Enabled)</h2>
          <p className="text-xs text-[#647184]">
            Active non-local drivers currently allowed Personal Conveyance in Motive, with observed-since duration.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-[#dfe5ef] bg-white p-4 shadow-xs">
          <div className="text-[11px] font-semibold text-[#647184]">Active PC</div>
          <div className="mt-1 text-2xl font-bold text-[#128653]">{drivers.length}</div>
        </div>
      </div>

      <p className="text-xs text-[#647184]">
        Duration starts when this dashboard first observes PC enabled; it may not be the actual time PC was turned on in Motive.
      </p>

      <div className="flex flex-col gap-2.5 rounded-xl border border-[#dfe5ef] bg-white p-3 shadow-xs sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#647184]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by driver name or ID..."
            className="w-full rounded-lg border border-[#dfe5ef] bg-white py-2 pr-3 pl-9 text-xs"
          />
        </div>
        <button
          type="button"
          onClick={onRefresh}
          disabled={!motiveConfigured || loading}
          className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg border border-[#dfe5ef] bg-white px-3.5 py-2 text-xs font-semibold text-[#162849] hover:bg-slate-50 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh now
        </button>
      </div>

      <div className="overflow-hidden rounded-xl border border-[#dfe5ef] bg-white shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[600px] text-left text-xs">
            <thead className="border-b border-[#dfe5ef] bg-slate-50 text-[11px] font-semibold text-[#647184] uppercase">
              <tr>
                <th className="px-4 py-3">Driver</th>
                <th className="px-3 py-3">Driver ID</th>
                <th className="px-3 py-3">Profile Status</th>
                <th className="px-3 py-3">Observed Enabled Since</th>
                <th className="px-4 py-3 text-right">Duration</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-[#647184]">
                    {loading
                      ? 'Checking Motive driver profiles...'
                      : !motiveConfigured
                        ? 'Add GOMOTIVE_API_KEY in Settings → Secrets to monitor PC status.'
                        : search.trim()
                          ? 'No active PC drivers match your filter.'
                          : 'No active non-local drivers currently have Personal Conveyance enabled.'}
                  </td>
                </tr>
              ) : (
                filtered.map((d) => (
                  <tr key={d.driver_id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-semibold text-[#162849]">{d.driver_name}</td>
                    <td className="px-3 py-3 text-[#647184]">{d.driver_company_id || d.driver_id}</td>
                    <td className="px-3 py-3"><StatusPill value={d.profile_status} /></td>
                    <td className="px-3 py-3 text-[#647184]">
                      {d.enabled_since ? new Date(d.enabled_since * 1000).toLocaleString() : '—'}
                    </td>
                    <td className="px-4 py-3 text-right font-semibold text-[#d97706]">
                      {fmtElapsed(d.enabled_since)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
