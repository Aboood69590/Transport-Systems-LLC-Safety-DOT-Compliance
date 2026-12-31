import React from 'react';
import { hasUserPermission } from '../lib/permissions';
import {
  AlertTriangle,
  ArrowRight,
  Car,
  CheckCircle2,
  ClipboardCheck,
  Clock3,
  FileWarning,
  MapPin,
  RefreshCw,
  ShieldAlert,
  Truck,
  Unplug,
  X,
} from 'lucide-react';
import type {
  AuditReport,
  DriverDocsPayload,
  LocalDriverProfile,
  NavView,
  PcStatusDriver,
  PortalUser,
  YardOverstayPayload,
} from '../types';
import { StatusPill } from './StatusPill';

interface DashboardViewProps {
  user: PortalUser;
  motiveConfigured: boolean;
  auditDate: string;
  auditReport: AuditReport | null;
  auditLoading: boolean;
  yardData: YardOverstayPayload | null;
  yardLoading: boolean;
  onRefreshYard: () => void;
  onCloseYardAlert: (alertId: number) => void;
  pcDrivers: PcStatusDriver[];
  docsData: DriverDocsPayload | null;
  localDrivers: LocalDriverProfile[];
  disconnectsCount: number | null;
  onNavigate: (view: NavView) => void;
  onRunAudit: () => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  user,
  motiveConfigured,
  auditDate,
  auditReport,
  auditLoading,
  yardData,
  yardLoading,
  onRefreshYard,
  onCloseYardAlert,
  pcDrivers,
  docsData,
  localDrivers,
  disconnectsCount,
  onNavigate,
  onRunAudit,
}) => {
  const s = auditReport?.summary;
  const expiredCount = docsData?.expired?.length ?? 0;
  const expiringCount = docsData?.expiring?.length ?? 0;
  const canEdit = hasUserPermission(user, 'yard_alerts.close', user.role === 'admin' || user.role === 'auditor');

  const sourceList = auditReport?.sources
    ? Object.entries(auditReport.sources)
    : [];

  return (
    <div className="space-y-6">
      {/* Hero Banner */}
      <div className="relative overflow-hidden rounded-2xl border border-[#dfe5ef] bg-[#0c1935] text-white shadow-sm">
        <img
          src="/assets/aistudio/thumb-1920-1390014_31f8ee24.jpg"
          alt="Transport Systems fleet"
          className="absolute inset-0 h-full w-full object-cover opacity-35"
        />
        <div className="absolute inset-0 bg-gradient-to-r from-[#0c1935]/95 via-[#162849]/80 to-[#0c1935]/50" />
        <div className="relative z-10 flex flex-col gap-5 p-6 sm:flex-row sm:items-center sm:justify-between sm:p-7">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="rounded bg-[#c8102e] px-2.5 py-0.5 text-[11px] font-bold tracking-wider text-white uppercase">
                Safety &amp; DOT Compliance
              </span>
              <span className="text-xs font-medium text-slate-200">
                Audit Date: {auditDate}
              </span>
            </div>
            <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">
              Welcome back, {user.full_name}
            </h2>
            <p className="max-w-2xl text-sm text-slate-200">
              Monitor live GoMotive HOS violations, ELD disconnects, DVIR defects, yard overstay geofence alerts, and driver document expirations in one workspace.
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={onRunAudit}
              disabled={!motiveConfigured || auditLoading}
              className="flex items-center gap-2 rounded-lg bg-[#c8102e] px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-[#a90d26] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <RefreshCw className={`h-4 w-4 ${auditLoading ? 'animate-spin' : ''}`} />
              <span>{auditLoading ? 'Auditing...' : 'Run Daily Audit'}</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('daily-audit')}
              className="flex items-center gap-2 rounded-lg border border-white/25 bg-white/10 px-4 py-2.5 text-sm font-semibold text-white backdrop-blur-xs transition hover:bg-white/20"
            >
              <ClipboardCheck className="h-4 w-4" />
              <span>Open Audit Table</span>
            </button>
          </div>
        </div>
        {sourceList.length > 0 && (
          <div className="relative z-10 flex flex-wrap items-center gap-2 border-t border-white/10 bg-black/25 px-6 py-2.5 text-[11px] text-slate-200">
            <span className="font-semibold text-white">Motive sources:</span>
            {sourceList.map(([name, info]) => (
              <span
                key={name}
                className={`rounded border px-2 py-0.5 font-medium ${
                  info.ok
                    ? 'border-emerald-400/40 bg-emerald-500/20 text-emerald-100'
                    : 'border-amber-400/40 bg-amber-500/20 text-amber-100'
                }`}
              >
                {name.replace(/_/g, ' ')}: {info.count}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Yard Overstay Alerts Panel */}
      <section className="rounded-xl border border-[#dfe5ef] bg-white p-5 shadow-xs">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-red-50 text-[#c8102e]">
              <Truck className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-[#172b4d]">Yard Overstay Alerts</h3>
              <p className="text-xs text-[#647184]">
                Local units inside the yard geofence longer than {yardData?.geofence?.alertAfterMinutes ?? 45} min
                {yardData ? ` • ${yardData.monitored_profile_count} local profiles monitored` : ''}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {yardData && (
              <span className={`rounded border px-2 py-0.5 text-[11px] font-semibold ${yardData.alert_count > 0 ? 'border-red-200 bg-red-50 text-red-700' : 'border-emerald-200 bg-emerald-50 text-emerald-700'}`}>
                {yardData.alert_count} Active
              </span>
            )}
            <button
              type="button"
              onClick={onRefreshYard}
              disabled={!motiveConfigured || yardLoading}
              className="flex items-center gap-1.5 rounded-lg border border-[#dfe5ef] px-2.5 py-1.5 text-xs font-semibold text-[#172b4d] hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${yardLoading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {!motiveConfigured ? (
          <p className="rounded-lg bg-slate-50 px-3.5 py-3 text-xs text-[#647184]">
            Live yard geofence tracking will activate once <code className="font-mono font-semibold text-[#162849]">GOMOTIVE_API_KEY</code> is added in Settings → Secrets.
          </p>
        ) : !yardData || yardData.alerts.length === 0 ? (
          <div className="flex items-center gap-2 rounded-lg bg-emerald-50/70 px-3.5 py-3 text-xs font-medium text-emerald-800">
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            <span>
              {yardLoading ? 'Checking live vehicle GPS positions...' : 'No active yard overstay alerts right now.'}
            </span>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-xs">
              <thead>
                <tr className="border-b border-[#dfe5ef] text-[11px] font-semibold tracking-wide text-[#647184] uppercase">
                  <th className="py-2 pr-3">Unit</th>
                  <th className="py-2 pr-3">Driver</th>
                  <th className="py-2 pr-3">Entered</th>
                  <th className="py-2 pr-3">Time Inside</th>
                  <th className="py-2 pr-3">Overstay</th>
                  <th className="py-2 pr-3">Status</th>
                  {canEdit && <th className="py-2 text-right">Action</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {yardData.alerts.map((a) => (
                  <tr key={a.alert_id} className="hover:bg-slate-50">
                    <td className="py-2.5 pr-3 font-semibold text-[#162849]">{a.vehicle_number}</td>
                    <td className="py-2.5 pr-3 text-[#172b4d]">{a.driver_name}</td>
                    <td className="py-2.5 pr-3 text-[#647184]">{a.entered_at}</td>
                    <td className="py-2.5 pr-3 font-medium text-[#172b4d]">{a.time_inside}</td>
                    <td className="py-2.5 pr-3 font-semibold text-[#c8102e]">{a.overstay}</td>
                    <td className="py-2.5 pr-3"><StatusPill value={a.status} /></td>
                    {canEdit && (
                      <td className="py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => onCloseYardAlert(a.alert_id)}
                          className="inline-flex items-center gap-1 rounded border border-[#dfe5ef] px-2 py-1 text-[11px] font-semibold text-[#647184] hover:border-red-200 hover:bg-red-50 hover:text-red-700"
                        >
                          <X className="h-3 w-3" /> Close
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Fleet Overview KPIs */}
      <section>
        <h3 className="mb-3 text-xs font-bold tracking-wider text-[#647184] uppercase">Fleet Overview</h3>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-xl border border-[#dfe5ef] bg-white p-4 shadow-xs">
            <div className="text-xs font-semibold text-[#647184]">Audited Drivers</div>
            <div className="mt-1.5 text-2xl font-bold text-[#162849]">{s ? s.total_active_drivers : '—'}</div>
            <div className="mt-1 text-xs text-[#647184]">{s ? `${s.total_logs_audited} logs returned` : 'Run daily audit for live count'}</div>
          </div>
          <div className="rounded-xl border border-[#dfe5ef] bg-white p-4 shadow-xs">
            <div className="text-xs font-semibold text-[#647184]">Compliant Logs</div>
            <div className="mt-1.5 text-2xl font-bold text-[#128653]">{s ? s.logs_passed : '—'}</div>
            <div className="mt-1 text-xs text-[#647184]">Passed all 7 categories</div>
          </div>
          <div className="rounded-xl border border-[#dfe5ef] bg-white p-4 shadow-xs">
            <div className="text-xs font-semibold text-[#647184]">Needs Review</div>
            <div className="mt-1.5 text-2xl font-bold text-[#d97706]">{s ? s.logs_review : '—'}</div>
            <div className="mt-1 text-xs text-[#647184]">Auditor verification queued</div>
          </div>
          <div className="rounded-xl border border-[#dfe5ef] bg-white p-4 shadow-xs">
            <div className="text-xs font-semibold text-[#647184]">Critical Findings</div>
            <div className="mt-1.5 text-2xl font-bold text-[#c8102e]">{s ? s.logs_failed : '—'}</div>
            <div className="mt-1 text-xs text-[#647184]">One or more failed categories</div>
          </div>
        </div>
      </section>

      {/* Priority Signals */}
      <section>
        <h3 className="mb-3 text-xs font-bold tracking-wider text-[#647184] uppercase">Priority Signals</h3>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <div className="flex items-start justify-between rounded-xl border border-red-200 bg-white p-4 shadow-xs">
            <div>
              <div className="text-xs font-semibold text-red-700">HOS Violations</div>
              <div className="mt-1 text-2xl font-bold text-[#172b4d]">{s ? s.hos_violations : '—'}</div>
              <div className="mt-1 text-xs text-[#647184]">Motive + calculated 11/14/30m/cycle</div>
            </div>
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-red-50 text-[#c8102e]">
              <ShieldAlert className="h-5 w-5" />
            </div>
          </div>
          <div className="flex items-start justify-between rounded-xl border border-amber-200 bg-white p-4 shadow-xs">
            <div>
              <div className="text-xs font-semibold text-amber-800">GPS Discrepancies</div>
              <div className="mt-1 text-2xl font-bold text-[#172b4d]">{s ? s.location_discrepancies : '—'}</div>
              <div className="mt-1 text-xs text-[#647184]">Event vs vehicle GPS variance</div>
            </div>
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-amber-50 text-[#d97706]">
              <MapPin className="h-5 w-5" />
            </div>
          </div>
          <div className="flex items-start justify-between rounded-xl border border-[#dfe5ef] bg-white p-4 shadow-xs">
            <div>
              <div className="text-xs font-semibold text-[#162849]">Unresolved DVIR Defects</div>
              <div className="mt-1 text-2xl font-bold text-[#172b4d]">{s ? s.unresolved_defects : '—'}</div>
              <div className="mt-1 text-xs text-[#647184]">{s ? `${s.missing_dvirs} missing pre-trip DVIR(s)` : 'Awaiting audit data'}</div>
            </div>
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-100 text-[#162849]">
              <AlertTriangle className="h-5 w-5" />
            </div>
          </div>
        </div>
      </section>

      {/* Compliance Overview */}
      <section>
        <h3 className="mb-3 text-xs font-bold tracking-wider text-[#647184] uppercase">Compliance Overview</h3>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <div className="rounded-xl border border-[#dfe5ef] bg-white p-4 shadow-xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#647184]">Expired Documents</span>
              <FileWarning className="h-4 w-4 text-[#c8102e]" />
            </div>
            <div className="mt-1.5 text-2xl font-bold text-[#c8102e]">{docsData ? expiredCount : '—'}</div>
            <div className="mt-1 text-xs text-[#647184]">{docsData ? docsData.source : 'Connect Gmail or refresh'}</div>
          </div>
          <div className="rounded-xl border border-[#dfe5ef] bg-white p-4 shadow-xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#647184]">Expiring in 30 Days</span>
              <Clock3 className="h-4 w-4 text-[#d97706]" />
            </div>
            <div className="mt-1.5 text-2xl font-bold text-[#d97706]">{docsData ? expiringCount : '—'}</div>
            <div className="mt-1 text-xs text-[#647184]">Follow up with 1–3 reminders</div>
          </div>
          <div className="rounded-xl border border-[#dfe5ef] bg-white p-4 shadow-xs">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#647184]">Missing Log Info</span>
              <ClipboardCheck className="h-4 w-4 text-[#162849]" />
            </div>
            <div className="mt-1.5 text-2xl font-bold text-[#162849]">{s ? s.missing_log_info : '—'}</div>
            <div className="mt-1 text-xs text-[#647184]">Incomplete 13 FMCSA form fields</div>
          </div>
        </div>
      </section>

      {/* 4 Overview Shortcut Panels */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-[#dfe5ef] bg-white p-5 shadow-xs">
          <div className="mb-3 flex items-center justify-between">
            <h4 className="flex items-center gap-2 text-sm font-bold text-[#172b4d]">
              <FileWarning className="h-4 w-4 text-[#c8102e]" /> Audit Alerts &amp; Document Reminders
            </h4>
            <button type="button" onClick={() => onNavigate('driver-docs')} className="flex items-center gap-1 text-xs font-semibold text-[#162849] hover:underline">
              View all <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
          {!docsData || docsData.documents.length === 0 ? (
            <p className="text-xs text-[#647184]">
              {docsData?.gmail_status?.code === 'authentication_required'
                ? 'Connect Gmail on the Driver Docs Expiry page to sync automated document expiry emails.'
                : 'No expired or expiring documents in the 30-day window.'}
            </p>
          ) : (
            <ul className="divide-y divide-slate-100 text-xs">
              {docsData.documents.slice(0, 5).map((d, idx) => (
                <li key={`${d.driver_name}-${d.document}-${idx}`} className="flex items-center justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <div className="truncate font-semibold text-[#172b4d]">{d.driver_name}</div>
                    <div className="truncate text-[#647184]">{d.document} • expires {d.expires_on}</div>
                  </div>
                  <StatusPill value={d.status} />
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-xl border border-[#dfe5ef] bg-white p-5 shadow-xs">
          <div className="mb-3 flex items-center justify-between">
            <h4 className="flex items-center gap-2 text-sm font-bold text-[#172b4d]">
              <Car className="h-4 w-4 text-[#162849]" /> Latest PC Status
            </h4>
            <button type="button" onClick={() => onNavigate('pc-status')} className="flex items-center gap-1 text-xs font-semibold text-[#162849] hover:underline">
              View all <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
          {pcDrivers.length === 0 ? (
            <p className="text-xs text-[#647184]">
              {motiveConfigured ? 'No active non-local drivers currently have Personal Conveyance enabled.' : 'Connect Motive API key to inspect live PC status.'}
            </p>
          ) : (
            <ul className="divide-y divide-slate-100 text-xs">
              {pcDrivers.slice(0, 5).map((d) => (
                <li key={d.driver_id} className="flex items-center justify-between gap-2 py-2">
                  <div>
                    <div className="font-semibold text-[#172b4d]">{d.driver_name}</div>
                    <div className="text-[#647184]">ID {d.driver_company_id || d.driver_id}</div>
                  </div>
                  <StatusPill value="Review" />
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-xl border border-[#dfe5ef] bg-white p-5 shadow-xs">
          <div className="mb-3 flex items-center justify-between">
            <h4 className="flex items-center gap-2 text-sm font-bold text-[#172b4d]">
              <Unplug className="h-4 w-4 text-[#d97706]" /> ELD Disconnects
            </h4>
            <button type="button" onClick={() => onNavigate('disconnects')} className="flex items-center gap-1 text-xs font-semibold text-[#162849] hover:underline">
              Open <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-bold text-[#172b4d]">{disconnectsCount ?? '—'}</span>
            <span className="text-xs text-[#647184]">disconnect event(s) for {auditDate}</span>
          </div>
          <p className="mt-1.5 text-xs text-[#647184]">
            Review unassigned disconnect intervals with previous and next driver attribution.
          </p>
        </div>

        <div className="rounded-xl border border-[#dfe5ef] bg-white p-5 shadow-xs">
          <div className="mb-3 flex items-center justify-between">
            <h4 className="flex items-center gap-2 text-sm font-bold text-[#172b4d]">
              <MapPin className="h-4 w-4 text-[#162849]" /> Local Profiles
            </h4>
            <button type="button" onClick={() => onNavigate('local-profiles')} className="flex items-center gap-1 text-xs font-semibold text-[#162849] hover:underline">
              Manage <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-bold text-[#172b4d]">{localDrivers.length}</span>
            <span className="text-xs text-[#647184]">
              local driver profile(s) ({localDrivers.filter((d) => d.status.toLowerCase() === 'active').length} active)
            </span>
          </div>
          <p className="mt-1.5 text-xs text-[#647184]">
            Excluded from daily OTR audit rows and monitored for stationary stops over 90 minutes.
          </p>
        </div>
      </div>
    </div>
  );
};
