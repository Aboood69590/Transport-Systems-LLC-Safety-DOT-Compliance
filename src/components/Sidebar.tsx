import React from 'react';
import {
  LayoutDashboard,
  ClipboardCheck,
  FileSearch,
  MapPin,
  FileWarning,
  Car,
  Unplug,
  Clock3,
  ShieldCheck,
  ChevronLeft,
  ChevronRight,
  LogOut,
  X,
  FolderKanban,
  Archive,
  History,
  DatabaseBackup,
} from 'lucide-react';
import type { NavView, PortalUser } from '../types';

interface SidebarProps {
  activeView: NavView;
  onSelect: (view: NavView) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  user: PortalUser;
  onSignOut: () => void;
}

interface NavItem {
  id: NavView;
  label: string;
  icon: React.FC<{ className?: string }>;
  adminOnly?: boolean;
}

const NAV_GROUPS: Array<{ title: string; items: NavItem[] }> = [
  {
    title: 'Workspace',
    items: [{ id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard }],
  },
  {
    title: 'Work Archive',
    items: [
      { id: 'work-overview', label: 'Work Overview', icon: FolderKanban, adminOnly: true },
      { id: 'work-archive', label: 'Work Archive', icon: Archive, adminOnly: true },
      { id: 'work-timeline', label: 'Work Timeline', icon: History, adminOnly: true },
      { id: 'work-backups', label: 'Backups & Recovery', icon: DatabaseBackup, adminOnly: true },
    ],
  },
  {
    title: 'Operations',
    items: [
      { id: 'daily-audit', label: 'Daily Audit', icon: ClipboardCheck },
      { id: 'dot-audit', label: 'DOT Logbook Audit', icon: FileSearch },
    ],
  },
  {
    title: 'Fleet',
    items: [
      { id: 'local-profiles', label: 'Local Profiles', icon: MapPin },
      { id: 'driver-docs', label: 'Driver Docs Expiry', icon: FileWarning },
      { id: 'pc-status', label: 'PC Status', icon: Car },
      { id: 'disconnects', label: 'ELD Disconnects', icon: Unplug },
      { id: 'hos-review', label: 'HOS & DVIR Review', icon: Clock3 },
    ],
  },
  {
    title: 'Security',
    items: [{ id: 'users', label: 'Security & Users', icon: ShieldCheck }],
  },
];

export const Sidebar: React.FC<SidebarProps> = ({
  activeView,
  onSelect,
  collapsed,
  onToggleCollapse,
  mobileOpen,
  onCloseMobile,
  user,
  onSignOut,
}) => {
  const isAdmin = user.role === 'admin';

  const content = (
    <div className="flex h-full flex-col bg-[#0c1935] text-white">
      <div className="flex h-16 items-center justify-between border-b border-white/10 px-4">
        <div className={`flex items-center gap-2.5 overflow-hidden ${collapsed ? 'justify-center w-full' : ''}`}>
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#c8102e] font-black text-sm tracking-tight text-white">
            TS
          </div>
          {!collapsed && (
            <div className="min-w-0">
              <div className="truncate text-sm font-bold leading-tight tracking-tight">Transport Systems</div>
              <div className="truncate text-[10px] font-medium tracking-wider text-slate-300 uppercase">
                Safety &amp; DOT
              </div>
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          className="rounded p-1 text-slate-300 hover:bg-white/10 lg:hidden"
          aria-label="Close navigation"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-2.5 py-4 space-y-5">
        {NAV_GROUPS.map((group) => {
          const visibleItems = group.items.filter((i) => !i.adminOnly || isAdmin);
          if (!visibleItems.length) return null;
          return (
            <div key={group.title}>
              {!collapsed && (
                <div className="mb-1.5 px-2.5 text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                  {group.title}
                </div>
              )}
              <div className="space-y-0.5">
                {visibleItems.map((item) => {
                  const Icon = item.icon;
                  const active = activeView === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      title={collapsed ? item.label : undefined}
                      onClick={() => {
                        onSelect(item.id);
                        onCloseMobile();
                      }}
                      className={`flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-sm font-medium transition ${
                        active
                          ? 'bg-[#c8102e] text-white shadow-sm'
                          : 'text-slate-200 hover:bg-white/10 hover:text-white'
                      } ${collapsed ? 'justify-center' : ''}`}
                    >
                      <Icon className="h-4.5 w-4.5 shrink-0" />
                      {!collapsed && <span className="truncate">{item.label}</span>}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </nav>

      <div className="border-t border-white/10 p-3">
        {!collapsed && (
          <div className="mb-2.5 rounded-lg bg-white/5 px-2.5 py-2">
            <div className="truncate text-xs font-semibold text-white">{user.full_name}</div>
            <div className="truncate text-[11px] text-slate-300">
              {user.email || (user.username ? `@${user.username}` : '')}
            </div>
            <div className="mt-1 inline-block rounded bg-white/15 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-slate-100 uppercase">
              {user.role}
            </div>
          </div>
        )}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onSignOut}
            title="Sign out"
            className={`flex flex-1 items-center justify-center gap-2 rounded-lg border border-white/15 px-2.5 py-2 text-xs font-semibold text-slate-100 hover:bg-white/10`}
          >
            <LogOut className="h-3.5 w-3.5 shrink-0" />
            {!collapsed && <span>Sign Out</span>}
          </button>
          <button
            type="button"
            onClick={onToggleCollapse}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="hidden rounded-lg border border-white/15 p-2 text-slate-200 hover:bg-white/10 lg:flex"
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {collapsed ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronLeft className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <>
      <aside className={`no-print hidden shrink-0 transition-[width] duration-200 lg:block ${collapsed ? 'w-[68px]' : 'w-60'}`}>
        <div className="sticky top-0 h-screen">{content}</div>
      </aside>
      {mobileOpen && (
        <div className="no-print fixed inset-0 z-50 flex lg:hidden">
          <div className="fixed inset-0 bg-slate-950/60" onClick={onCloseMobile} aria-hidden="true" />
          <aside className="relative z-10 h-full w-64 max-w-[82vw] shadow-2xl">{content}</aside>
        </div>
      )}
    </>
  );
};
