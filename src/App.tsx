import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Calendar, Loader2, Menu, RefreshCw, Search } from 'lucide-react';
import { DashboardView } from './components/DashboardView';
import { LoginScreen } from './components/LoginScreen';
import { Sidebar } from './components/Sidebar';
import { apiFetch } from './lib/api';

const DailyAuditView = lazy(() => import('./components/DailyAuditView').then((m) => ({ default: m.DailyAuditView })));
const DisconnectsView = lazy(() => import('./components/DisconnectsView').then((m) => ({ default: m.DisconnectsView })));
const DotLogbookAuditView = lazy(() =>
  import('./components/DotLogbookAuditView').then((m) => ({ default: m.DotLogbookAuditView }))
);
const DriverDocsExpiryView = lazy(() =>
  import('./components/DriverDocsExpiryView').then((m) => ({ default: m.DriverDocsExpiryView }))
);
const HosReviewView = lazy(() => import('./components/HosReviewView').then((m) => ({ default: m.HosReviewView })));
const LocalProfilesView = lazy(() =>
  import('./components/LocalProfilesView').then((m) => ({ default: m.LocalProfilesView }))
);
const PcStatusView = lazy(() => import('./components/PcStatusView').then((m) => ({ default: m.PcStatusView })));
const TeamChatWidget = lazy(() => import('./components/TeamChatWidget').then((m) => ({ default: m.TeamChatWidget })));
const UsersView = lazy(() => import('./components/UsersView').then((m) => ({ default: m.UsersView })));
const GlobalSearchModal = lazy(() =>
  import('./components/work/GlobalSearchModal').then((m) => ({ default: m.GlobalSearchModal }))
);
const WorkArchiveView = lazy(() =>
  import('./components/work/WorkArchiveView').then((m) => ({ default: m.WorkArchiveView }))
);
const WorkBackupsView = lazy(() =>
  import('./components/work/WorkBackupsView').then((m) => ({ default: m.WorkBackupsView }))
);
const WorkItemDrawer = lazy(() =>
  import('./components/work/WorkItemDrawer').then((m) => ({ default: m.WorkItemDrawer }))
);
const WorkItemModal = lazy(() => import('./components/work/WorkItemModal').then((m) => ({ default: m.WorkItemModal })));
const WorkOverviewView = lazy(() =>
  import('./components/work/WorkOverviewView').then((m) => ({ default: m.WorkOverviewView }))
);
const WorkTimelineView = lazy(() =>
  import('./components/work/WorkTimelineView').then((m) => ({ default: m.WorkTimelineView }))
);
import {
  auth,
  clearLocalSessionToken,
  getLocalSessionToken,
  onAuthStateChanged,
  setLocalSessionToken,
  signOutUser,
  type User,
} from './lib/firebase';
import {
  attachFileToWorkItem,
  createWorkItem,
  loadAiSummaries,
  loadWorkBackups,
  loadWorkItems,
  loadWorkTimeline,
  recordBackupSnapshot,
  updateWorkItem,
} from './lib/workArchive';
import type {
  WorkAiSummary,
  WorkBackupLog,
  WorkItem,
  WorkItemDraft,
  WorkItemType,
  WorkTimelineEvent,
} from './types/workDatabase';
import { todayIsoDate } from './types/workDatabase';
import type {
  AuditReport,
  DriverDocsPayload,
  LocalDriverProfile,
  MeResponse,
  NavView,
  PcStatusDriver,
  ReviewerConfig,
  YardOverstayPayload,
} from './types';

function localTodayIso(): string {
  return new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

const VIEW_TITLES: Record<NavView, string> = {
  dashboard: 'Dashboard',
  'work-overview': 'Work Overview',
  'work-archive': 'Work Archive',
  'work-timeline': 'Work Timeline',
  'work-backups': 'Backups & Recovery',
  'daily-audit': 'Daily Audit',
  'dot-audit': 'DOT Logbook Audit',
  'local-profiles': 'Local Profiles',
  'driver-docs': 'Driver Docs Expiry',
  'pc-status': 'PC Status',
  disconnects: 'ELD Disconnects',
  'hos-review': 'HOS & DVIR Review',
  users: 'Security & Users',
};

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [localSessionActive, setLocalSessionActive] = useState(false);
  const [me, setMe] = useState<MeResponse | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  const [activeView, setActiveView] = useState<NavView>('dashboard');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [auditDate, setAuditDate] = useState(localTodayIso());
  const [auditReport, setAuditReport] = useState<AuditReport | null>(null);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);

  const [reviewers, setReviewers] = useState<ReviewerConfig[]>([]);
  const [yardData, setYardData] = useState<YardOverstayPayload | null>(null);
  const [yardLoading, setYardLoading] = useState(false);
  const [pcDrivers, setPcDrivers] = useState<PcStatusDriver[]>([]);
  const [pcLoading, setPcLoading] = useState(false);
  const [localDrivers, setLocalDrivers] = useState<LocalDriverProfile[]>([]);
  const [localLoading, setLocalLoading] = useState(false);
  const [docsData, setDocsData] = useState<DriverDocsPayload | null>(null);
  const [docsLoading, setDocsLoading] = useState(false);
  const [disconnectsCount, setDisconnectsCount] = useState<number | null>(null);

  // Universal Work Database (Cloud Firestore) state
  const [workItems, setWorkItems] = useState<WorkItem[]>([]);
  const [workTimeline, setWorkTimeline] = useState<WorkTimelineEvent[]>([]);
  const [workBackups, setWorkBackups] = useState<WorkBackupLog[]>([]);
  const [workAiSummaries, setWorkAiSummaries] = useState<WorkAiSummary[]>([]);
  const [workLoading, setWorkLoading] = useState(false);
  const [workError, setWorkError] = useState<string | null>(null);
  const [selectedWorkItemId, setSelectedWorkItemId] = useState<string | null>(null);
  const [workModalState, setWorkModalState] = useState<{
    open: boolean;
    existing: WorkItem | null;
    defaultType: WorkItemType;
    defaultProjectId: string;
    defaultParentId: string;
  }>({ open: false, existing: null, defaultType: 'task', defaultProjectId: '', defaultParentId: '' });
  const [globalSearchOpen, setGlobalSearchOpen] = useState(false);
  const autoBackupCheckedRef = useRef(false);

  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const pollVisibilityCleanupRef = useRef<(() => void) | null>(null);

  const stopPolling = () => {
    if (pollTimerRef.current) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    if (pollVisibilityCleanupRef.current) {
      pollVisibilityCleanupRef.current();
      pollVisibilityCleanupRef.current = null;
    }
  };

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (u) => {
      setFirebaseUser(u);
      setAuthError(null);
      if (!u) {
        if (getLocalSessionToken()) {
          setAuthReady(true);
          return;
        }
        setMe(null);
        setLocalSessionActive(false);
        setAuditReport(null);
        stopPolling();
        setAuthReady(true);
        return;
      }
      clearLocalSessionToken();
      setLocalSessionActive(false);
      try {
        const info = await apiFetch<MeResponse>('/api/me');
        setMe(info);
        if (info.today) setAuditDate(info.today);
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : 'Unable to verify account access.');
        await signOutUser();
        setMe(null);
      } finally {
        setAuthReady(true);
      }
    });
    return () => {
      unsub();
      stopPolling();
    };
  }, []);

  const pollAuditStatus = useCallback((targetDate: string) => {
    stopPolling();
    let active = true;

    const tick = async () => {
      if (!active) return;
      if (document.hidden) {
        return;
      }
      try {
        const res = await apiFetch<{ state: string; report?: AuditReport; error?: string }>(
          `/api/audit/status?date=${encodeURIComponent(targetDate)}`
        );
        if (!active) return;
        if (res.state === 'completed' && res.report) {
          setAuditReport(res.report);
          setAuditLoading(false);
          stopPolling();
          return;
        }
        if (res.state === 'failed') {
          setAuditError(res.error || 'Daily audit run failed.');
          setAuditLoading(false);
          stopPolling();
          return;
        }
        pollTimerRef.current = setTimeout(tick, 3000);
      } catch (err) {
        if (!active) return;
        setAuditError(err instanceof Error ? err.message : 'Failed to poll audit status.');
        setAuditLoading(false);
        stopPolling();
      }
    };

    const onVisibility = () => {
      if (!active || document.hidden) return;
      if (pollTimerRef.current) {
        clearTimeout(pollTimerRef.current);
        pollTimerRef.current = null;
      }
      void tick();
    };

    document.addEventListener('visibilitychange', onVisibility);
    pollVisibilityCleanupRef.current = () => {
      active = false;
      document.removeEventListener('visibilitychange', onVisibility);
    };
    pollTimerRef.current = setTimeout(tick, 2000);
  }, []);

  const fetchAudit = useCallback(
    async (targetDate: string, refresh = false, fresh = false) => {
      setAuditError(null);
      setAuditLoading(true);
      try {
        const qs = `date=${encodeURIComponent(targetDate)}&refresh=${refresh ? '1' : '0'}&fresh=${fresh ? '1' : '0'}`;
        const res = await apiFetch<{ state: string; report?: AuditReport }>(`/api/audit?${qs}`);
        if (res.state === 'completed' && res.report) {
          setAuditReport(res.report);
          setAuditLoading(false);
        } else {
          pollAuditStatus(targetDate);
        }
      } catch (err) {
        setAuditError(err instanceof Error ? err.message : 'Unable to fetch daily audit.');
        setAuditLoading(false);
      }
    },
    [pollAuditStatus]
  );

  const loadReviewers = useCallback(async () => {
    try {
      const data = await apiFetch<{ reviewers: ReviewerConfig[] }>('/api/reviewers');
      setReviewers(data.reviewers || []);
    } catch {
      // ignore
    }
  }, []);

  const loadYard = useCallback(async (force = false) => {
    if (!me?.motiveConfigured) return;
    setYardLoading(true);
    try {
      const data = await apiFetch<YardOverstayPayload>(`/api/yard-overstay${force ? '?refresh=1' : ''}`);
      setYardData(data);
    } catch {
      // leave previous state intact
    } finally {
      setYardLoading(false);
    }
  }, [me?.motiveConfigured]);

  const loadPc = useCallback(async (force = false) => {
    if (!me?.motiveConfigured) return;
    setPcLoading(true);
    try {
      const data = await apiFetch<{ drivers: PcStatusDriver[] }>(`/api/pc-status${force ? '?refresh=1' : ''}`);
      setPcDrivers(data.drivers || []);
    } catch {
      // ignore
    } finally {
      setPcLoading(false);
    }
  }, [me?.motiveConfigured]);

  const loadLocal = useCallback(async (force = false) => {
    if (!me?.motiveConfigured) return;
    setLocalLoading(true);
    try {
      const data = await apiFetch<{ drivers: LocalDriverProfile[] }>(`/api/drivers${force ? '?refresh=1' : ''}`);
      setLocalDrivers(data.drivers || []);
    } catch {
      // ignore
    } finally {
      setLocalLoading(false);
    }
  }, [me?.motiveConfigured]);

  const loadDocs = useCallback(async (force = false) => {
    setDocsLoading(true);
    try {
      const data = await apiFetch<DriverDocsPayload>(`/api/driver-docs-expiry${force ? '?refresh=1' : ''}`, {
        includeGmailToken: true,
      });
      setDocsData(data);
    } catch {
      // ignore
    } finally {
      setDocsLoading(false);
    }
  }, []);

  const loadDisconnectsCount = useCallback(
    async (targetDate: string) => {
      if (!me?.motiveConfigured) return;
      try {
        const data = await apiFetch<{ eld_disconnects: unknown[] }>(
          `/api/disconnects?start_date=${encodeURIComponent(targetDate)}&end_date=${encodeURIComponent(targetDate)}&include_metrics=0`
        );
        setDisconnectsCount(Array.isArray(data.eld_disconnects) ? data.eld_disconnects.length : 0);
      } catch {
        setDisconnectsCount(null);
      }
    },
    [me?.motiveConfigured]
  );

  const loadWorkArchive = useCallback(async () => {
    if (!auth.currentUser) return;
    setWorkLoading(true);
    setWorkError(null);
    try {
      const [items, timeline, backups, summaries] = await Promise.all([
        loadWorkItems(),
        loadWorkTimeline(250),
        loadWorkBackups(),
        loadAiSummaries(),
      ]);
      setWorkItems(items);
      setWorkTimeline(timeline);
      setWorkBackups(backups);
      setWorkAiSummaries(summaries);

      // Automatic daily backup once per day when archive has data
      const todayKey = todayIsoDate();
      if (
        !autoBackupCheckedRef.current &&
        items.length > 0 &&
        auth.currentUser.emailVerified &&
        !backups.some((b) => b.triggerType === 'auto_daily' && b.backupDate === todayKey)
      ) {
        autoBackupCheckedRef.current = true;
        try {
          await recordBackupSnapshot(
            items,
            timeline,
            'auto_daily',
            `Automatic Daily Backup — ${todayKey}`,
            'Created automatically on daily workspace sign-in.'
          );
          const refreshedBackups = await loadWorkBackups();
          setWorkBackups(refreshedBackups);
        } catch {
          // Do not interrupt workspace startup if auto-backup fails
        }
      }
    } catch (err) {
      setWorkError(err instanceof Error ? err.message : 'Unable to load Cloud Work Archive.');
    } finally {
      setWorkLoading(false);
    }
  }, []);

  // Global search keyboard shortcut (Cmd/Ctrl + K) — Admin only
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (me?.user.role !== 'admin') return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setGlobalSearchOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [me?.user.role]);

  // Redirect non-admins away from Work Archive views
  useEffect(() => {
    if (me && me.user.role !== 'admin' && activeView.startsWith('work-')) {
      setActiveView('dashboard');
      setGlobalSearchOpen(false);
      setSelectedWorkItemId(null);
    }
  }, [me, activeView]);

  // Initial load after sign-in
  useEffect(() => {
    if (!me) return;
    loadReviewers();
    loadDocs(false);
    if (me.user.role === 'admin') {
      void loadWorkArchive();
    }
    if (me.motiveConfigured) {
      fetchAudit(auditDate, false, false);
      loadYard(false);
      loadPc(false);
      loadLocal(false);
      loadDisconnectsCount(auditDate);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me]);

  const selectedWorkItem = useMemo(
    () => (selectedWorkItemId ? workItems.find((i) => i.id === selectedWorkItemId) || null : null),
    [selectedWorkItemId, workItems]
  );

  const handleSaveWorkItem = async (draft: WorkItemDraft, file?: File | null) => {
    if (workModalState.existing) {
      await updateWorkItem(workModalState.existing, draft);
    } else {
      const newId = await createWorkItem(draft);
      if (file) {
        const refreshed = await loadWorkItems();
        const created = refreshed.find((i) => i.id === newId);
        if (created) {
          await attachFileToWorkItem(created, file);
        }
      }
    }
    await loadWorkArchive();
  };

  const handleDateChange = (nextDate: string) => {
    if (!nextDate) return;
    setAuditDate(nextDate);
    if (me?.motiveConfigured) {
      fetchAudit(nextDate, false, false);
      loadDisconnectsCount(nextDate);
    }
  };

  const handleCloseYardAlert = async (alertId: number) => {
    try {
      await apiFetch(`/api/yard-overstay/alerts/${alertId}/close`, { method: 'POST' });
      await loadYard(true);
    } catch {
      // ignore
    }
  };

  const handleSaveReviewers = async (next: ReviewerConfig[]) => {
    const data = await apiFetch<{ reviewers: ReviewerConfig[] }>('/api/reviewers', {
      method: 'PUT',
      body: JSON.stringify({ reviewers: next }),
    });
    setReviewers(data.reviewers || []);
    if (me?.motiveConfigured) {
      fetchAudit(auditDate, true, false);
    }
  };

  const handleLocalLogin = async (token: string) => {
    setLocalSessionToken(token);
    setAuthError(null);
    try {
      const info = await apiFetch<MeResponse>('/api/me');
      setMe(info);
      setLocalSessionActive(true);
      if (info.today) setAuditDate(info.today);
    } catch (err) {
      clearLocalSessionToken();
      setLocalSessionActive(false);
      setMe(null);
      throw err;
    }
  };

  const handleSignOut = async () => {
    setLocalSessionActive(false);
    setMe(null);
    setAuditReport(null);
    setWorkItems([]);
    setWorkTimeline([]);
    setWorkBackups([]);
    setWorkAiSummaries([]);
    await signOutUser();
  };

  if (!authReady) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f2f5fa] text-[#162849]">
        <Loader2 className="h-7 w-7 animate-spin" />
      </div>
    );
  }

  if ((!firebaseUser && !localSessionActive) || !me) {
    return <LoginScreen externalError={authError} onLocalLogin={handleLocalLogin} />;
  }

  const today = me.today || localTodayIso();
  const isAdmin = me.user.role === 'admin';

  return (
    <div className="flex min-h-screen bg-[#f2f5fa] text-[#172b4d]">
      <Sidebar
        activeView={activeView}
        onSelect={setActiveView}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
        mobileOpen={mobileNavOpen}
        onCloseMobile={() => setMobileNavOpen(false)}
        user={me.user}
        onSignOut={handleSignOut}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar */}
        <header className="no-print sticky top-0 z-30 flex h-16 items-center justify-between gap-3 border-b border-[#dfe5ef] bg-white px-4 shadow-xs sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="rounded-lg border border-[#dfe5ef] p-2 text-[#162849] hover:bg-slate-50 lg:hidden"
              aria-label="Open navigation menu"
            >
              <Menu className="h-4.5 w-4.5" />
            </button>
            <img
              src="/assets/aistudio/Logo_50306402.png"
              alt="Transport Systems LLC"
              className="hidden h-7 w-auto object-contain sm:block"
            />
            <div className="hidden h-5 w-px bg-[#dfe5ef] sm:block" />
            <h1 className="truncate text-base font-bold text-[#162849]">
              {VIEW_TITLES[activeView]}
            </h1>
          </div>

          <div className="flex items-center gap-2.5">
            {isAdmin && (
              <>
                <button
                  type="button"
                  onClick={() => setGlobalSearchOpen(true)}
                  className="hidden items-center gap-2 rounded-lg border border-[#dfe5ef] bg-slate-50 px-3 py-1.5 text-xs text-[#647184] hover:border-[#162849]/40 hover:bg-white md:flex"
                  aria-label="Search work archive"
                >
                  <Search className="h-3.5 w-3.5" />
                  <span>Search archive...</span>
                  <kbd className="rounded border border-[#dfe5ef] bg-white px-1 py-0.5 font-mono text-[10px] text-[#647184]">
                    ⌘K
                  </kbd>
                </button>
                <button
                  type="button"
                  onClick={() => setGlobalSearchOpen(true)}
                  className="rounded-lg border border-[#dfe5ef] bg-slate-50 p-2 text-[#162849] md:hidden"
                  aria-label="Search work archive"
                >
                  <Search className="h-4 w-4" />
                </button>
              </>
            )}
            <label className="hidden items-center gap-1.5 rounded-lg border border-[#dfe5ef] bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-[#172b4d] sm:flex">
              <Calendar className="h-3.5 w-3.5 text-[#647184]" />
              <input
                type="date"
                value={auditDate}
                onChange={(e) => handleDateChange(e.target.value)}
                className="bg-transparent text-xs font-semibold text-[#162849] focus:outline-none"
              />
            </label>
            <button
              type="button"
              disabled={!me.motiveConfigured || auditLoading}
              onClick={() => fetchAudit(auditDate, true, true)}
              className="flex items-center gap-1.5 rounded-lg bg-[#162849] px-3 py-2 text-xs font-semibold text-white hover:bg-[#0c1935] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${auditLoading ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Live Motive Sync</span>
            </button>
          </div>
        </header>

        {/* Motive Secret Setup Banner */}
        {!me.motiveConfigured && (
          <div className="mx-4 mt-4 flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900 sm:mx-6">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            <div>
              <strong>Motive API key not configured yet.</strong> Add{' '}
              <code className="rounded bg-amber-100 px-1 py-0.5 font-mono font-semibold">GOMOTIVE_API_KEY</code> in{' '}
              <strong>Settings → Secrets</strong> to load live GoMotive fleet logs, HOS violations, GPS checks, DVIRs, and yard overstay alerts.
            </div>
          </div>
        )}

        {/* Main Content */}
        <main className="mx-auto w-full max-w-[1440px] flex-1 p-4 sm:p-6">
          {isAdmin && !firebaseUser && activeView.startsWith('work-') && (
            <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
              Sign in with <strong>Google</strong> to access your permanent Cloud Firestore Work Archive. All fleet compliance tabs remain fully available on username/password login.
            </div>
          )}

          {isAdmin && workError && activeView.startsWith('work-') && (
            <div className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-[#c8102e]">
              {workError}
            </div>
          )}

          <Suspense
            fallback={
              <div className="flex min-h-[260px] items-center justify-center text-[#162849]">
                <Loader2 className="h-6 w-6 animate-spin" />
              </div>
            }
          >
            {isAdmin && activeView === 'work-overview' && (
              <WorkOverviewView
                items={workItems}
                timeline={workTimeline}
                aiSummaries={workAiSummaries}
                loading={workLoading}
                onSelectItem={(item) => setSelectedWorkItemId(item.id)}
                onOpenCreate={(defaultType = 'task') =>
                  setWorkModalState({
                    open: true,
                    existing: null,
                    defaultType,
                    defaultProjectId: '',
                    defaultParentId: '',
                  })
                }
                onRefresh={loadWorkArchive}
              />
            )}

            {isAdmin && activeView === 'work-archive' && (
              <WorkArchiveView
                items={workItems}
                loading={workLoading}
                onSelectItem={(item) => setSelectedWorkItemId(item.id)}
                onOpenCreate={(defaultType = 'task') =>
                  setWorkModalState({
                    open: true,
                    existing: null,
                    defaultType,
                    defaultProjectId: '',
                    defaultParentId: '',
                  })
                }
                onRefresh={loadWorkArchive}
              />
            )}

            {isAdmin && activeView === 'work-timeline' && (
              <WorkTimelineView
                items={workItems}
                timeline={workTimeline}
                loading={workLoading}
                onSelectItem={(item) => setSelectedWorkItemId(item.id)}
                onRefresh={loadWorkArchive}
              />
            )}

            {isAdmin && activeView === 'work-backups' && (
              <WorkBackupsView
                items={workItems}
                timeline={workTimeline}
                backups={workBackups}
                loading={workLoading}
                onRefresh={loadWorkArchive}
                onSelectItem={(item) => setSelectedWorkItemId(item.id)}
              />
            )}

            {activeView === 'dashboard' && (
              <DashboardView
                user={me.user}
                motiveConfigured={me.motiveConfigured}
                auditDate={auditDate}
                auditReport={auditReport}
                auditLoading={auditLoading}
                yardData={yardData}
                yardLoading={yardLoading}
                onRefreshYard={() => loadYard(true)}
                onCloseYardAlert={handleCloseYardAlert}
                pcDrivers={pcDrivers}
                docsData={docsData}
                localDrivers={localDrivers}
                disconnectsCount={disconnectsCount}
                onNavigate={setActiveView}
                onRunAudit={() => fetchAudit(auditDate, true, true)}
              />
            )}

            {activeView === 'daily-audit' && (
              <DailyAuditView
                user={me.user}
                motiveConfigured={me.motiveConfigured}
                auditDate={auditDate}
                report={auditReport}
                loading={auditLoading}
                error={auditError}
                reviewers={reviewers}
                onRefreshAudit={(fresh) => fetchAudit(auditDate, true, fresh)}
                onSaveReviewers={handleSaveReviewers}
              />
            )}

            {activeView === 'dot-audit' && (
              <DotLogbookAuditView user={me.user} motiveConfigured={me.motiveConfigured} today={today} />
            )}

            {activeView === 'local-profiles' && (
              <LocalProfilesView
                drivers={localDrivers}
                loading={localLoading}
                motiveConfigured={me.motiveConfigured}
                onRefresh={() => loadLocal(true)}
              />
            )}

            {activeView === 'driver-docs' && (
              <DriverDocsExpiryView
                user={me.user}
                data={docsData}
                loading={docsLoading}
                onRefresh={() => loadDocs(true)}
              />
            )}

            {activeView === 'pc-status' && (
              <PcStatusView
                drivers={pcDrivers}
                loading={pcLoading}
                motiveConfigured={me.motiveConfigured}
                onRefresh={() => loadPc(true)}
              />
            )}

            {activeView === 'disconnects' && (
              <DisconnectsView today={today} motiveConfigured={me.motiveConfigured} />
            )}

            {activeView === 'hos-review' && (
              <HosReviewView user={me.user} today={today} motiveConfigured={me.motiveConfigured} />
            )}

            {activeView === 'users' && (
              <UsersView
                currentUser={me.user}
                onUserUpdated={(updatedUser) => setMe((prev) => (prev ? { ...prev, user: updatedUser } : prev))}
              />
            )}
          </Suspense>
        </main>
      </div>

      <Suspense fallback={null}>
        <TeamChatWidget />

        {isAdmin && selectedWorkItem && (
          <WorkItemDrawer
            item={selectedWorkItem}
            allItems={workItems}
            onClose={() => setSelectedWorkItemId(null)}
            onEdit={(item) =>
              setWorkModalState({
                open: true,
                existing: item,
                defaultType: item.type,
                defaultProjectId: item.projectId,
                defaultParentId: item.parentId,
              })
            }
            onSelectItem={(item) => setSelectedWorkItemId(item.id)}
            onCreateChild={({ type, projectId, parentId }) =>
              setWorkModalState({
                open: true,
                existing: null,
                defaultType: type,
                defaultProjectId: projectId,
                defaultParentId: parentId,
              })
            }
            onRefresh={loadWorkArchive}
          />
        )}

        {isAdmin && workModalState.open && (
          <WorkItemModal
            existing={workModalState.existing}
            allItems={workItems}
            defaultType={workModalState.defaultType}
            defaultProjectId={workModalState.defaultProjectId}
            defaultParentId={workModalState.defaultParentId}
            onClose={() =>
              setWorkModalState({
                open: false,
                existing: null,
                defaultType: 'task',
                defaultProjectId: '',
                defaultParentId: '',
              })
            }
            onSave={handleSaveWorkItem}
          />
        )}

        {isAdmin && globalSearchOpen && (
          <GlobalSearchModal
            items={workItems}
            onClose={() => setGlobalSearchOpen(false)}
            onSelectItem={(item) => {
              setSelectedWorkItemId(item.id);
            }}
          />
        )}
      </Suspense>
    </div>
  );
}
