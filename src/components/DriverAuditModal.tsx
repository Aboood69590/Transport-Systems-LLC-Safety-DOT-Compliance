import React, { useEffect, useState } from 'react';
import { hasUserPermission } from '../lib/permissions';
import { Clock3, RefreshCw, X } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { AuditActionRecord, DriverAuditRow, LiveHosResponse, PortalUser } from '../types';
import { StatusPill } from './StatusPill';

interface DriverAuditModalProps {
  row: DriverAuditRow;
  user: PortalUser;
  motiveConfigured: boolean;
  onClose: () => void;
}

type ModalTab = 'summary' | 'form' | 'events' | 'hos' | 'dvir' | 'pc' | 'actions';

function formatSecs(secs: number | null): string {
  if (secs === null || secs === undefined || !Number.isFinite(secs)) return '—';
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

export const DriverAuditModal: React.FC<DriverAuditModalProps> = ({
  row,
  user,
  motiveConfigured,
  onClose,
}) => {
  const [tab, setTab] = useState<ModalTab>('summary');
  const [liveHos, setLiveHos] = useState<LiveHosResponse | null>(null);
  const [liveHosErr, setLiveHosErr] = useState<string | null>(null);
  const [liveHosLoading, setLiveHosLoading] = useState(false);

  const [actions, setActions] = useState<AuditActionRecord[]>([]);
  const [actionText, setActionText] = useState('');
  const [actionStatus, setActionStatus] = useState<AuditActionRecord['status']>('Open');
  const [actionNote, setActionNote] = useState('');
  const [savingAction, setSavingAction] = useState(false);

  const canEdit = hasUserPermission(user, 'daily_audit.manage', user.role === 'admin' || user.role === 'auditor');
  const rep = row.report;

  const loadLiveHos = async () => {
    if (!motiveConfigured) return;
    setLiveHosLoading(true);
    setLiveHosErr(null);
    try {
      const data = await apiFetch<LiveHosResponse>(`/api/hos/live?driver_id=${encodeURIComponent(row.driver_id)}`);
      setLiveHos(data);
    } catch (err) {
      setLiveHosErr(err instanceof Error ? err.message : 'Unable to fetch live HOS.');
    } finally {
      setLiveHosLoading(false);
    }
  };

  const loadActions = async () => {
    try {
      const data = await apiFetch<{ actions: AuditActionRecord[] }>(
        `/api/audit/actions?date=${encodeURIComponent(row.date)}&driver_id=${encodeURIComponent(row.driver_id)}`
      );
      setActions(data.actions || []);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadActions();
    if (motiveConfigured && /^\d+$/.test(row.driver_id)) {
      loadLiveHos();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [row.driver_id, row.date]);

  const submitAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actionText.trim()) return;
    setSavingAction(true);
    try {
      await apiFetch('/api/audit/actions', {
        method: 'POST',
        body: JSON.stringify({
          audit_date: row.date,
          driver_id: row.driver_id,
          action: actionText.trim(),
          status: actionStatus,
          note: actionNote.trim(),
        }),
      });
      setActionText('');
      setActionNote('');
      await loadActions();
    } finally {
      setSavingAction(false);
    }
  };

  const tabs: Array<{ id: ModalTab; label: string }> = [
    { id: 'summary', label: 'Summary' },
    { id: 'form', label: 'Log Form (13)' },
    { id: 'events', label: `Events & GPS (${rep?.events?.length ?? 0})` },
    { id: 'hos', label: 'HOS Compliance' },
    { id: 'dvir', label: `DVIR (${rep?.dvirs?.length ?? 0})` },
    { id: 'pc', label: 'PC / Yard Move' },
    { id: 'actions', label: `Actions (${actions.length})` },
  ];

  return (
    <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 sm:p-5">
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-[#dfe5ef] bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 bg-[#162849] px-5 py-4 text-white">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="truncate text-lg font-bold">{row.driver_name}</h3>
              <StatusPill value={row.overall} />
            </div>
            <p className="mt-0.5 text-xs text-slate-300">
              {row.driver_code} • {row.date} • Unit {row.vehicle_number} • Co-Driver: {row.co_driver}
            </p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 hover:bg-white/15" aria-label="Close modal">
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex gap-1 overflow-x-auto border-b border-[#dfe5ef] bg-slate-50 px-4 pt-2">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`whitespace-nowrap rounded-t-lg border border-b-0 px-3 py-2 text-xs font-semibold transition ${
                tab === t.id
                  ? 'border-[#dfe5ef] bg-white text-[#162849]'
                  : 'border-transparent text-[#647184] hover:text-[#172b4d]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 text-xs">
          {tab === 'summary' && (
            <div className="space-y-5">
              {/* Live HOS Card */}
              <div className="rounded-xl border border-[#dfe5ef] bg-[#f2f5fa] p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-bold text-[#162849]">
                    <Clock3 className="h-4 w-4 text-[#c8102e]" />
                    <span>Live HOS Available Time</span>
                    {liveHos?.duty_status && <StatusPill value={liveHos.duty_status.replace(/_/g, ' ')} />}
                  </div>
                  <button
                    type="button"
                    onClick={loadLiveHos}
                    disabled={liveHosLoading || !motiveConfigured}
                    className="flex items-center gap-1 rounded-md border border-[#dfe5ef] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#172b4d] hover:bg-slate-50 disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3 w-3 ${liveHosLoading ? 'animate-spin' : ''}`} /> Refresh
                  </button>
                </div>
                {liveHosErr ? (
                  <p className="text-xs text-[#647184]">{liveHosErr}</p>
                ) : liveHos ? (
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <div className="rounded-lg bg-white p-3 border border-[#dfe5ef]">
                      <div className="text-[11px] text-[#647184]">Break</div>
                      <div className="mt-0.5 text-base font-bold text-[#162849]">{formatSecs(liveHos.available_time.break)}</div>
                    </div>
                    <div className="rounded-lg bg-white p-3 border border-[#dfe5ef]">
                      <div className="text-[11px] text-[#647184]">Drive</div>
                      <div className="mt-0.5 text-base font-bold text-[#162849]">{formatSecs(liveHos.available_time.drive)}</div>
                    </div>
                    <div className="rounded-lg bg-white p-3 border border-[#dfe5ef]">
                      <div className="text-[11px] text-[#647184]">Shift</div>
                      <div className="mt-0.5 text-base font-bold text-[#162849]">{formatSecs(liveHos.available_time.shift)}</div>
                    </div>
                    <div className="rounded-lg bg-white p-3 border border-[#dfe5ef]">
                      <div className="text-[11px] text-[#647184]">Cycle</div>
                      <div className="mt-0.5 text-base font-bold text-[#162849]">{formatSecs(liveHos.available_time.cycle)}</div>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-[#647184]">
                    {liveHosLoading ? 'Querying Motive /v1/available_time...' : 'Live HOS data not available.'}
                  </p>
                )}
              </div>

              {/* Scorecard */}
              <div>
                <h4 className="mb-2 text-xs font-bold tracking-wide text-[#647184] uppercase">Audit Scorecard</h4>
                <div className="overflow-hidden rounded-xl border border-[#dfe5ef]">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-[11px] font-semibold text-[#647184] uppercase">
                      <tr>
                        <th className="px-3 py-2.5">Category</th>
                        <th className="px-3 py-2.5">Result</th>
                        <th className="px-3 py-2.5">Summary</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(rep?.scorecard || []).map((sc, i) => (
                        <tr key={i} className={sc.category === 'OVERALL AUDIT' ? 'bg-slate-50 font-semibold' : ''}>
                          <td className="px-3 py-2.5 font-semibold text-[#172b4d]">{sc.category}</td>
                          <td className="px-3 py-2.5"><StatusPill value={sc.result} /></td>
                          <td className="px-3 py-2.5 text-[#647184]">{sc.summary}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {tab === 'form' && (
            <div className="space-y-4">
              <div className="overflow-x-auto rounded-xl border border-[#dfe5ef]">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-[11px] font-semibold text-[#647184] uppercase">
                    <tr>
                      <th className="px-3 py-2">#</th>
                      <th className="px-3 py-2">Field</th>
                      <th className="px-3 py-2">Value</th>
                      <th className="px-3 py-2">Status</th>
                      <th className="px-3 py-2">Finding</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(rep?.form_13 || []).map((f) => (
                      <tr key={f.num}>
                        <td className="px-3 py-2 text-[#647184]">{f.num}</td>
                        <td className="px-3 py-2 font-semibold text-[#172b4d]">{f.field}</td>
                        <td className="px-3 py-2 text-[#172b4d]">{f.value}</td>
                        <td className="px-3 py-2"><StatusPill value={f.status} /></td>
                        <td className="px-3 py-2 text-[#647184]">{f.finding}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {rep?.form_raw?.length ? (
                <details className="rounded-xl border border-[#dfe5ef] bg-slate-50 p-3">
                  <summary className="cursor-pointer font-semibold text-[#162849]">
                    Raw Motive Log Fields ({rep.form_raw.length})
                  </summary>
                  <div className="mt-2 max-h-60 overflow-y-auto rounded bg-white p-2 font-mono text-[11px]">
                    {rep.form_raw.map(([k, v], i) => (
                      <div key={i} className="border-b border-slate-100 py-1">
                        <span className="font-semibold text-[#162849]">{k}:</span> {v}
                      </div>
                    ))}
                  </div>
                </details>
              ) : null}
            </div>
          )}

          {tab === 'events' && (
            <div className="overflow-x-auto rounded-xl border border-[#dfe5ef]">
              <table className="w-full min-w-[820px] text-left text-xs">
                <thead className="bg-slate-50 text-[11px] font-semibold text-[#647184] uppercase">
                  <tr>
                    <th className="px-3 py-2">Time</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2">Duration</th>
                    <th className="px-3 py-2">Recorded Location</th>
                    <th className="px-3 py-2">Matched GPS</th>
                    <th className="px-3 py-2">Δ</th>
                    <th className="px-3 py-2">Audit Check</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(rep?.events || []).length === 0 ? (
                    <tr><td colSpan={7} className="px-3 py-6 text-center text-[#647184]">No ELD events returned for this date.</td></tr>
                  ) : (
                    (rep?.events || []).map((ev, i) => (
                      <tr key={i}>
                        <td className="px-3 py-2 whitespace-nowrap font-mono text-[11px]">{ev.time}</td>
                        <td className="px-3 py-2 font-semibold text-[#172b4d]">{ev.status}</td>
                        <td className="px-3 py-2 whitespace-nowrap">{ev.duration}</td>
                        <td className="px-3 py-2 text-[#172b4d]">{ev.recorded_location}</td>
                        <td className="px-3 py-2 text-[#647184]">{ev.matched_gps}</td>
                        <td className="px-3 py-2 whitespace-nowrap">{ev.delta}</td>
                        <td className="px-3 py-2">
                          <div className="flex items-start gap-1.5">
                            <StatusPill value={ev.check_level} />
                            <span className="text-[#172b4d]">{ev.audit_check}</span>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

          {tab === 'hos' && (
            <div className="space-y-4">
              {rep?.hos_summary && (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                  <div className="rounded-lg border border-[#dfe5ef] p-3">
                    <div className="text-[11px] text-[#647184]">Driving</div>
                    <div className="mt-0.5 font-bold text-[#162849]">{rep.hos_summary.driving}</div>
                  </div>
                  <div className="rounded-lg border border-[#dfe5ef] p-3">
                    <div className="text-[11px] text-[#647184]">On Duty</div>
                    <div className="mt-0.5 font-bold text-[#162849]">{rep.hos_summary.on_duty}</div>
                  </div>
                  <div className="rounded-lg border border-[#dfe5ef] p-3">
                    <div className="text-[11px] text-[#647184]">Off / Sleeper</div>
                    <div className="mt-0.5 font-bold text-[#162849]">{rep.hos_summary.off_duty}</div>
                  </div>
                  <div className="rounded-lg border border-[#dfe5ef] p-3">
                    <div className="text-[11px] text-[#647184]">Longest Drive</div>
                    <div className="mt-0.5 font-bold text-[#162849]">{rep.hos_summary.longest_drive_without_break}</div>
                  </div>
                  <div className="rounded-lg border border-[#dfe5ef] p-3">
                    <div className="text-[11px] text-[#647184]">Cycle</div>
                    <div className="mt-0.5 font-bold text-[#162849]">{rep.hos_summary.cycle}</div>
                  </div>
                </div>
              )}
              <div className="overflow-x-auto rounded-xl border border-[#dfe5ef]">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-[11px] font-semibold text-[#647184] uppercase">
                    <tr>
                      <th className="px-3 py-2">Rule</th>
                      <th className="px-3 py-2">Timestamp</th>
                      <th className="px-3 py-2">Details</th>
                      <th className="px-3 py-2">Source</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(rep?.hos_violations || []).length === 0 ? (
                      <tr><td colSpan={4} className="px-3 py-6 text-center text-emerald-700">No HOS violations detected on this date.</td></tr>
                    ) : (
                      (rep?.hos_violations || []).map((v, i) => (
                        <tr key={i}>
                          <td className="px-3 py-2 font-semibold text-[#c8102e]">{v.type}</td>
                          <td className="px-3 py-2 whitespace-nowrap font-mono text-[11px]">{v.timestamp}</td>
                          <td className="px-3 py-2 text-[#172b4d]">{v.details}</td>
                          <td className="px-3 py-2"><StatusPill value={v.source} /></td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {tab === 'dvir' && (
            <div className="space-y-4">
              {rep?.dvir_summary && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="rounded-lg border border-[#dfe5ef] p-3">
                    <div className="text-[11px] text-[#647184]">Pre-Trip / Post-Trip</div>
                    <div className="mt-0.5 font-semibold text-[#172b4d]">Pre: {rep.dvir_summary.pre_trip} • Post: {rep.dvir_summary.post_trip}</div>
                  </div>
                  <div className="rounded-lg border border-[#dfe5ef] p-3">
                    <div className="text-[11px] text-[#647184]">Notes</div>
                    <div className="mt-0.5 text-[#647184]">{rep.dvir_summary.other_driver_note || rep.dvir_summary.maintenance}</div>
                  </div>
                </div>
              )}
              <div className="overflow-x-auto rounded-xl border border-[#dfe5ef]">
                <table className="w-full min-w-[720px] text-left text-xs">
                  <thead className="bg-slate-50 text-[11px] font-semibold text-[#647184] uppercase">
                    <tr>
                      <th className="px-3 py-2">Type</th>
                      <th className="px-3 py-2">Time</th>
                      <th className="px-3 py-2">Vehicle</th>
                      <th className="px-3 py-2">Odometer</th>
                      <th className="px-3 py-2">Status</th>
                      <th className="px-3 py-2">Mechanic Signed</th>
                      <th className="px-3 py-2">Notes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(rep?.dvirs || []).length === 0 ? (
                      <tr><td colSpan={7} className="px-3 py-6 text-center text-[#647184]">No DVIR inspection reports filed on this date.</td></tr>
                    ) : (
                      (rep?.dvirs || []).map((d, i) => (
                        <tr key={i}>
                          <td className="px-3 py-2 font-semibold text-[#172b4d]">{d.type}</td>
                          <td className="px-3 py-2 whitespace-nowrap font-mono text-[11px]">{d.datetime}</td>
                          <td className="px-3 py-2">{d.vehicle}</td>
                          <td className="px-3 py-2">{d.odometer}</td>
                          <td className="px-3 py-2"><StatusPill value={d.is_defect ? 'Fail' : 'Pass'} /></td>
                          <td className="px-3 py-2">{d.mechanic_signed}</td>
                          <td className="px-3 py-2 text-[#647184]">{d.notes}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {tab === 'pc' && rep?.pc_ym && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-lg border border-[#dfe5ef] p-3">
                  <div className="text-[11px] text-[#647184]">PC Profile Setting</div>
                  <div className="mt-1 font-bold text-[#162849]">{rep.pc_ym.setting}</div>
                </div>
                <div className="rounded-lg border border-[#dfe5ef] p-3">
                  <div className="text-[11px] text-[#647184]">PC Events / Moves / Miles</div>
                  <div className="mt-1 font-bold text-[#162849]">{rep.pc_ym.events} / {rep.pc_ym.moves} / {rep.pc_ym.miles}</div>
                </div>
                <div className="rounded-lg border border-[#dfe5ef] p-3">
                  <div className="text-[11px] text-[#647184]">Yard Move Events</div>
                  <div className="mt-1 font-bold text-[#162849]">{rep.pc_ym.yard_move?.events ?? 0}</div>
                </div>
              </div>
              <p className="rounded-lg bg-slate-50 px-3 py-2.5 text-[#172b4d]">{rep.pc_ym.note}</p>
              {rep.pc_ym.items?.length > 0 && (
                <div className="overflow-x-auto rounded-xl border border-[#dfe5ef]">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-[11px] font-semibold text-[#647184] uppercase">
                      <tr>
                        <th className="px-3 py-2">Start</th>
                        <th className="px-3 py-2">Duration</th>
                        <th className="px-3 py-2">From</th>
                        <th className="px-3 py-2">To</th>
                        <th className="px-3 py-2">Miles</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {rep.pc_ym.items.map((it, i) => (
                        <tr key={i}>
                          <td className="px-3 py-2 font-mono text-[11px]">{it.start_time}</td>
                          <td className="px-3 py-2">{it.duration}</td>
                          <td className="px-3 py-2">{it.from}</td>
                          <td className="px-3 py-2">{it.to}</td>
                          <td className="px-3 py-2">{it.miles}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {tab === 'actions' && (
            <div className="space-y-4">
              {canEdit && (
                <form onSubmit={submitAction} className="space-y-3 rounded-xl border border-[#dfe5ef] bg-slate-50 p-4">
                  <div className="font-bold text-[#162849]">Add Auditor Follow-up</div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <input
                      type="text"
                      required
                      value={actionText}
                      onChange={(e) => setActionText(e.target.value)}
                      placeholder="Action (e.g. Request BOL & re-certify log)"
                      className="rounded-lg border border-[#dfe5ef] bg-white px-3 py-2 text-xs sm:col-span-2"
                    />
                    <select
                      value={actionStatus}
                      onChange={(e) => setActionStatus(e.target.value as AuditActionRecord['status'])}
                      className="rounded-lg border border-[#dfe5ef] bg-white px-3 py-2 text-xs"
                    >
                      <option value="Open">Open</option>
                      <option value="In Progress">In Progress</option>
                      <option value="Resolved">Resolved</option>
                      <option value="Dismissed">Dismissed</option>
                    </select>
                  </div>
                  <textarea
                    rows={2}
                    value={actionNote}
                    onChange={(e) => setActionNote(e.target.value)}
                    placeholder="Optional notes..."
                    className="w-full rounded-lg border border-[#dfe5ef] bg-white px-3 py-2 text-xs"
                  />
                  <button
                    type="submit"
                    disabled={savingAction || !actionText.trim()}
                    className="rounded-lg bg-[#162849] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0c1935] disabled:opacity-50"
                  >
                    {savingAction ? 'Saving...' : 'Save Action'}
                  </button>
                </form>
              )}
              <div className="space-y-2">
                {actions.length === 0 ? (
                  <p className="py-6 text-center text-[#647184]">No follow-up actions recorded for this driver/date.</p>
                ) : (
                  actions.map((a) => (
                    <div key={a.id} className="rounded-xl border border-[#dfe5ef] bg-white p-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-[#172b4d]">{a.action}</span>
                        <StatusPill value={a.status} />
                      </div>
                      {a.note && <p className="mt-1 text-[#647184]">{a.note}</p>}
                      <div className="mt-1.5 text-[11px] text-[#647184]">
                        {a.created_by} • {new Date(a.created_at * 1000).toLocaleString()}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
