import React, { useMemo, useState } from 'react';
import { MapPin, RefreshCw, Search } from 'lucide-react';
import type { LocalDriverProfile } from '../types';
import { StatusPill } from './StatusPill';

interface LocalProfilesViewProps {
  drivers: LocalDriverProfile[];
  loading: boolean;
  motiveConfigured: boolean;
  onRefresh: () => void;
}

function fmtStopDuration(secs: number): string {
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

export const LocalProfilesView: React.FC<LocalProfilesViewProps> = ({
  drivers,
  loading,
  motiveConfigured,
  onRefresh,
}) => {
  const [search, setSearch] = useState('');

  const activeDrivers = useMemo(
    () => drivers.filter((d) => d.status.toLowerCase() === 'active'),
    [drivers]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return activeDrivers.filter((d) => {
      if (!q) return true;
      const vehicles = [
        ...(d.stationary?.vehicles || []),
        d.current_vehicle_id ? String(d.current_vehicle_id) : '',
      ]
        .join(' ')
        .toLowerCase();
      return (
        d.name.toLowerCase().includes(q) ||
        d.username.toLowerCase().includes(q) ||
        String(d.driver_company_id || '').toLowerCase().includes(q) ||
        String(d.id || '').toLowerCase().includes(q) ||
        vehicles.includes(q)
      );
    });
  }, [activeDrivers, search]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-[#162849]">Local Profiles</h2>
          <p className="text-xs text-[#647184]">
            Active drivers whose profile name begins with &ldquo;Local&rdquo;, including stationary stops longer than 90 minutes.
          </p>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          disabled={!motiveConfigured || loading}
          className="flex items-center gap-1.5 rounded-lg border border-[#dfe5ef] bg-white px-3 py-2 text-xs font-semibold text-[#172b4d] hover:bg-slate-50 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-[#dfe5ef] bg-white p-4 shadow-xs">
          <div className="text-[11px] font-semibold text-[#647184]">Active Drivers</div>
          <div className="mt-1 text-2xl font-bold text-[#128653]">{activeDrivers.length}</div>
        </div>
      </div>

      <div className="rounded-xl border border-[#dfe5ef] bg-white p-3 shadow-xs">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#647184]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search Driver Name, ID, or Vehicle #..."
            className="w-full rounded-lg border border-[#dfe5ef] bg-white py-2 pr-3 pl-9 text-xs"
          />
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-[#dfe5ef] bg-white shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-xs">
            <thead className="border-b border-[#dfe5ef] bg-slate-50 text-[11px] font-semibold text-[#647184] uppercase">
              <tr>
                <th className="px-4 py-3">Driver</th>
                <th className="px-3 py-3">Company ID</th>
                <th className="px-3 py-3">Status</th>
                <th className="px-3 py-3">PC Setting</th>
                <th className="px-3 py-3">Tracked Vehicles</th>
                <th className="px-4 py-3">Stationary Stops (&gt; 90m)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-[#647184]">
                    {loading
                      ? 'Loading Local profiles from Motive...'
                      : !motiveConfigured
                        ? 'Add GOMOTIVE_API_KEY in Settings → Secrets to load Local driver profiles.'
                        : 'No Local driver profiles match your filter.'}
                  </td>
                </tr>
              ) : (
                filtered.map((d) => {
                  const stops = d.stationary?.stops || [];
                  return (
                    <tr key={String(d.id)} className="align-top hover:bg-slate-50">
                      <td className="px-4 py-3">
                        <div className="font-semibold text-[#162849]">{d.name}</div>
                        <div className="text-[11px] text-[#647184]">{d.username || `ID ${d.id}`}</div>
                      </td>
                      <td className="px-3 py-3 text-[#172b4d]">{d.driver_company_id || '—'}</td>
                      <td className="px-3 py-3"><StatusPill value={d.status} /></td>
                      <td className="px-3 py-3 text-[#172b4d]">{d.pc_setting}</td>
                      <td className="px-3 py-3 text-[#647184]">
                        {d.stationary?.vehicles?.length ? d.stationary.vehicles.join(', ') : d.current_vehicle_id ? `ID ${d.current_vehicle_id}` : '—'}
                      </td>
                      <td className="px-4 py-3">
                        {stops.length === 0 ? (
                          <span className="text-[#647184]">None detected</span>
                        ) : (
                          <ul className="space-y-1.5">
                            {stops.map((st, idx) => (
                              <li key={idx} className="flex items-start gap-1.5 rounded bg-amber-50/70 px-2 py-1 text-[11px] text-amber-900">
                                <MapPin className="mt-0.5 h-3 w-3 shrink-0 text-amber-700" />
                                <span>
                                  <strong>Unit {st.vehicle_number}</strong> • {fmtStopDuration(st.duration_seconds)} at {st.location}
                                </span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
