import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  Minus,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  ShieldOff,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch, downloadFile } from '../lib/api';
import { setLocalSessionToken } from '../lib/firebase';
import type {
  ActiveSessionRecord,
  LoginHistoryEntry,
  PermissionDefinition,
  PermissionKey,
  PortalUser,
  RoleDefinition,
  SecurityAuditLog,
  SecurityMeResponse,
  UserRole,
} from '../types';
import { StatusPill } from './StatusPill';

interface UsersViewProps {
  currentUser: PortalUser;
  onUserUpdated?: (user: PortalUser) => void;
}

type SecurityTab = 'users' | 'roles' | 'audit' | 'logins' | 'me';

function userKey(u: PortalUser): string {
  return (u.username || u.email || '').toLowerCase();
}

function formatTs(ts: number | null | undefined): string {
  if (!ts) return 'Never';
  try {
    return new Date(ts * 1000).toLocaleString(undefined, {
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '—';
  }
}

function shortAgent(ua: string): string {
  if (!ua) return 'Unknown device';
  if (/Edg\//i.test(ua)) return 'Edge';
  if (/Chrome\//i.test(ua)) return 'Chrome';
  if (/Firefox\//i.test(ua)) return 'Firefox';
  if (/Safari\//i.test(ua)) return 'Safari';
  if (/curl/i.test(ua)) return 'API Client';
  return ua.slice(0, 32);
}

const ROLE_LABELS: Record<UserRole, string> = {
  admin: 'Admin',
  auditor: 'Auditor',
  viewer: 'Viewer',
};

const ROLE_BADGE_CLASS: Record<UserRole, string> = {
  admin: 'border-[#c8102e]/30 bg-red-50 text-[#c8102e]',
  auditor: 'border-blue-200 bg-blue-50 text-[#162849]',
  viewer: 'border-slate-200 bg-slate-100 text-slate-700',
};

const ROLE_IDS: UserRole[] = ['admin', 'auditor', 'viewer'];

export const UsersView: React.FC<UsersViewProps> = ({ currentUser, onUserUpdated }) => {
  const isAdmin = currentUser.role === 'admin';
  const [activeTab, setActiveTab] = useState<SecurityTab>(isAdmin ? 'users' : 'me');

  const [users, setUsers] = useState<PortalUser[]>([]);
  const [auditLogs, setAuditLogs] = useState<SecurityAuditLog[]>([]);
  const [loginHistory, setLoginHistory] = useState<LoginHistoryEntry[]>([]);
  const [allSessions, setAllSessions] = useState<ActiveSessionRecord[]>([]);
  const [mySecurity, setMySecurity] = useState<SecurityMeResponse | null>(null);

  // Live Roles & Permissions state
  const [permCatalog, setPermCatalog] = useState<PermissionDefinition[]>([]);
  const [savedRoles, setSavedRoles] = useState<Record<UserRole, RoleDefinition> | null>(null);
  const [draftRoles, setDraftRoles] = useState<Record<UserRole, RoleDefinition> | null>(null);
  const [rolesSaving, setRolesSaving] = useState(false);
  const [rolesDirty, setRolesDirty] = useState(false);
  const [editingRoleCards, setEditingRoleCards] = useState(false);

  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Filters
  const [userQuery, setUserQuery] = useState('');
  const [auditQuery, setAuditQuery] = useState('');
  const [loginOutcome, setLoginOutcome] = useState<'all' | 'success' | 'failed' | 'blocked'>('all');
  const [loginQuery, setLoginQuery] = useState('');

  // Add User Modal
  const [addOpen, setAddOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'google' | 'local'>('google');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<UserRole>('auditor');
  const [linkedDriverId, setLinkedDriverId] = useState('');
  const [linkedDriverName, setLinkedDriverName] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Edit User Modal
  const [editTarget, setEditTarget] = useState<PortalUser | null>(null);
  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editRole, setEditRole] = useState<UserRole>('viewer');
  const [editDriverId, setEditDriverId] = useState('');
  const [editDriverName, setEditDriverName] = useState('');

  // Reset Password Modal
  const [resetTarget, setResetTarget] = useState<PortalUser | null>(null);
  const [resetPassword, setResetPassword] = useState('');

  // Self-service Password Change
  const [curPassword, setCurPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwSaving, setPwSaving] = useState(false);

  // Self-service MFA
  const [mfaSetup, setMfaSetup] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [mfaCode, setMfaCode] = useState('');
  const [mfaDisableOpen, setMfaDisableOpen] = useState(false);
  const [mfaDisablePw, setMfaDisablePw] = useState('');
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [mfaBusy, setMfaBusy] = useState(false);

  const flashNotice = (msg: string) => {
    setError(null);
    setNotice(msg);
  };

  const loadUsers = useCallback(async () => {
    if (!isAdmin) return;
    setLoading(true);
    setError(null);
    try {
      const [uRes, sRes] = await Promise.all([
        apiFetch<{ users: PortalUser[] }>('/api/users'),
        apiFetch<{ sessions: ActiveSessionRecord[] }>('/api/security/sessions'),
      ]);
      setUsers(uRes.users || []);
      setAllSessions(sRes.sessions || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load portal users.');
    } finally {
      setLoading(false);
    }
  }, [isAdmin]);

  const loadAuditLogs = useCallback(async () => {
    if (!isAdmin) return;
    setLoading(true);
    setError(null);
    try {
      const data = await apiFetch<{ logs: SecurityAuditLog[] }>('/api/security/audit-logs');
      setAuditLogs(data.logs || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load audit logs.');
    } finally {
      setLoading(false);
    }
  }, [isAdmin]);

  const loadLoginHistory = useCallback(async () => {
    if (!isAdmin) return;
    setLoading(true);
    setError(null);
    try {
      const data = await apiFetch<{ entries: LoginHistoryEntry[] }>(
        `/api/security/login-history?outcome=${encodeURIComponent(loginOutcome)}`
      );
      setLoginHistory(data.entries || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load login history.');
    } finally {
      setLoading(false);
    }
  }, [isAdmin, loginOutcome]);

  const loadMySecurity = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiFetch<SecurityMeResponse>('/api/security/me');
      setMySecurity(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load account security settings.');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadRoles = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiFetch<{ catalog: PermissionDefinition[]; roles: Record<UserRole, RoleDefinition> }>(
        '/api/security/roles'
      );
      setPermCatalog(data.catalog || []);
      setSavedRoles(data.roles);
      setDraftRoles(JSON.parse(JSON.stringify(data.roles)) as Record<UserRole, RoleDefinition>);
      setRolesDirty(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load roles and permissions.');
    } finally {
      setLoading(false);
    }
  }, []);

  const togglePermission = (roleId: UserRole, permKey: PermissionKey, lockedForAdmin?: boolean) => {
    if (!isAdmin || !draftRoles) return;
    if (roleId === 'admin' && lockedForAdmin) return;
    setDraftRoles((prev) => {
      if (!prev) return prev;
      const cur = prev[roleId];
      const has = cur.permissions.includes(permKey);
      const nextPerms = has
        ? cur.permissions.filter((p) => p !== permKey)
        : [...cur.permissions, permKey];
      return {
        ...prev,
        [roleId]: { ...cur, permissions: nextPerms },
      };
    });
    setRolesDirty(true);
  };

  const updateRoleField = (roleId: UserRole, field: 'label' | 'description', value: string) => {
    if (!isAdmin || !draftRoles) return;
    setDraftRoles((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        [roleId]: { ...prev[roleId], [field]: value },
      };
    });
    setRolesDirty(true);
  };

  const handleSaveRoles = async () => {
    if (!draftRoles) return;
    setRolesSaving(true);
    setError(null);
    try {
      const data = await apiFetch<{ catalog: PermissionDefinition[]; roles: Record<UserRole, RoleDefinition> }>(
        '/api/security/roles',
        {
          method: 'PUT',
          body: JSON.stringify({ roles: draftRoles }),
        }
      );
      setPermCatalog(data.catalog || []);
      setSavedRoles(data.roles);
      setDraftRoles(JSON.parse(JSON.stringify(data.roles)) as Record<UserRole, RoleDefinition>);
      setRolesDirty(false);
      setEditingRoleCards(false);
      if (onUserUpdated && data.roles[currentUser.role]) {
        onUserUpdated({ ...currentUser, permissions: data.roles[currentUser.role].permissions });
      }
      flashNotice('Roles & permissions saved. Changes are now enforced across the portal.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save roles and permissions.');
    } finally {
      setRolesSaving(false);
    }
  };

  const handleDiscardRoles = () => {
    if (!savedRoles) return;
    setDraftRoles(JSON.parse(JSON.stringify(savedRoles)) as Record<UserRole, RoleDefinition>);
    setRolesDirty(false);
    setEditingRoleCards(false);
  };

  const handleResetRoles = async () => {
    setRolesSaving(true);
    setError(null);
    try {
      const data = await apiFetch<{ catalog: PermissionDefinition[]; roles: Record<UserRole, RoleDefinition> }>(
        '/api/security/roles/reset',
        { method: 'POST' }
      );
      setPermCatalog(data.catalog || []);
      setSavedRoles(data.roles);
      setDraftRoles(JSON.parse(JSON.stringify(data.roles)) as Record<UserRole, RoleDefinition>);
      setRolesDirty(false);
      setEditingRoleCards(false);
      if (onUserUpdated && data.roles[currentUser.role]) {
        onUserUpdated({ ...currentUser, permissions: data.roles[currentUser.role].permissions });
      }
      flashNotice('Roles & permissions reset to default policy.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reset roles and permissions.');
    } finally {
      setRolesSaving(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'users') void loadUsers();
    if (activeTab === 'roles') void loadRoles();
    if (activeTab === 'audit') void loadAuditLogs();
    if (activeTab === 'logins') void loadLoginHistory();
    if (activeTab === 'me') void loadMySecurity();
  }, [activeTab, loadUsers, loadRoles, loadAuditLogs, loadLoginHistory, loadMySecurity]);

  const sessionCountByUser = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of allSessions) {
      const k = s.user_key.toLowerCase();
      counts.set(k, (counts.get(k) || 0) + 1);
    }
    return counts;
  }, [allSessions]);

  const filteredUsers = useMemo(() => {
    const q = userQuery.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        u.full_name.toLowerCase().includes(q) ||
        (u.email || '').toLowerCase().includes(q) ||
        (u.username || '').toLowerCase().includes(q) ||
        u.role.toLowerCase().includes(q) ||
        (u.linked_driver_name || '').toLowerCase().includes(q)
    );
  }, [users, userQuery]);

  const filteredLogs = useMemo(() => {
    const q = auditQuery.trim().toLowerCase();
    if (!q) return auditLogs;
    return auditLogs.filter(
      (l) =>
        l.action.toLowerCase().includes(q) ||
        l.actor_name.toLowerCase().includes(q) ||
        l.actor_key.toLowerCase().includes(q) ||
        l.target.toLowerCase().includes(q) ||
        l.details.toLowerCase().includes(q)
    );
  }, [auditLogs, auditQuery]);

  const filteredLogins = useMemo(() => {
    const q = loginQuery.trim().toLowerCase();
    if (!q) return loginHistory;
    return loginHistory.filter(
      (e) =>
        e.identifier.toLowerCase().includes(q) ||
        e.user_name.toLowerCase().includes(q) ||
        e.reason.toLowerCase().includes(q) ||
        e.ip.toLowerCase().includes(q)
    );
  }, [loginHistory, loginQuery]);

  const handleExportBackup = async () => {
    setExporting(true);
    setError(null);
    try {
      const stamp = new Date().toISOString().slice(0, 10);
      await downloadFile('/api/security/export-backup', `transport-systems-security-backup-${stamp}.json`);
      flashNotice('Sanitized database backup downloaded (password hashes and MFA secrets excluded).');
      if (activeTab === 'audit') await loadAuditLogs();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to export backup.');
    } finally {
      setExporting(false);
    }
  };

  const resetAddForm = () => {
    setFullName('');
    setEmail('');
    setUsername('');
    setPassword('');
    setRole('auditor');
    setLinkedDriverId('');
    setLinkedDriverName('');
  };

  const handleAddUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const payload =
        authMode === 'local'
          ? {
              full_name: fullName.trim(),
              username: username.trim(),
              password,
              email: email.trim(),
              role,
              linked_driver_id: linkedDriverId.trim(),
              linked_driver_name: linkedDriverName.trim(),
            }
          : {
              full_name: fullName.trim(),
              email: email.trim(),
              role,
              linked_driver_id: linkedDriverId.trim(),
              linked_driver_name: linkedDriverName.trim(),
            };
      await apiFetch('/api/users', { method: 'POST', body: JSON.stringify(payload) });
      setAddOpen(false);
      resetAddForm();
      flashNotice('User added successfully.');
      setActiveTab('users');
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add user.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleUpdateUser = async (
    u: PortalUser,
    patch: Partial<Pick<PortalUser, 'role' | 'status' | 'full_name' | 'email' | 'linked_driver_id' | 'linked_driver_name'>> & {
      password?: string;
      reset_mfa?: boolean;
    },
    successMsg?: string
  ) => {
    setError(null);
    try {
      await apiFetch(`/api/users/${encodeURIComponent(userKey(u))}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      if (successMsg) flashNotice(successMsg);
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update user.');
    }
  };

  const openEditModal = (u: PortalUser) => {
    setEditTarget(u);
    setEditName(u.full_name);
    setEditEmail(u.email || '');
    setEditRole(u.role);
    setEditDriverId(u.linked_driver_id || '');
    setEditDriverName(u.linked_driver_name || '');
  };

  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    await handleUpdateUser(
      editTarget,
      {
        full_name: editName.trim(),
        email: editEmail.trim(),
        role: editRole,
        linked_driver_id: editDriverId.trim(),
        linked_driver_name: editDriverName.trim(),
      },
      `Updated ${editName.trim()}.`
    );
    setEditTarget(null);
  };

  const handleResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    if (resetPassword.length < 8) {
      setError('New password must be at least 8 characters.');
      return;
    }
    await handleUpdateUser(
      resetTarget,
      { password: resetPassword },
      `Password reset and active sessions revoked for ${resetTarget.full_name}.`
    );
    setResetTarget(null);
    setResetPassword('');
  };

  const handleRevokeUserSessions = async (u: PortalUser) => {
    setError(null);
    try {
      const res = await apiFetch<{ count: number }>(
        `/api/security/users/${encodeURIComponent(userKey(u))}/revoke-sessions`,
        { method: 'POST' }
      );
      flashNotice(`Revoked ${res.count} active session(s) for ${u.full_name}.`);
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to revoke user sessions.');
    }
  };

  const handleDeleteUser = async (u: PortalUser) => {
    setError(null);
    try {
      await apiFetch(`/api/users/${encodeURIComponent(userKey(u))}`, { method: 'DELETE' });
      flashNotice(`Removed account ${u.full_name}.`);
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete user.');
    }
  };

  // Self-service actions
  const handleChangeOwnPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword.length < 8) {
      setError('New password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('New password and confirmation do not match.');
      return;
    }
    setPwSaving(true);
    setError(null);
    try {
      const res = await apiFetch<{ ok: boolean; token?: string }>('/api/security/me/password', {
        method: 'POST',
        body: JSON.stringify({ current_password: curPassword, new_password: newPassword }),
      });
      if (res.token) setLocalSessionToken(res.token);
      setCurPassword('');
      setNewPassword('');
      setConfirmPassword('');
      flashNotice('Your password was updated and all previous sessions were signed out.');
      await loadMySecurity();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to change password.');
    } finally {
      setPwSaving(false);
    }
  };

  const handleStartMfaSetup = async () => {
    setMfaBusy(true);
    setError(null);
    try {
      const res = await apiFetch<{ secret: string; otpauthUri: string }>('/api/security/me/mfa/setup', {
        method: 'POST',
      });
      setMfaSetup(res);
      setMfaCode('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start MFA setup.');
    } finally {
      setMfaBusy(false);
    }
  };

  const handleEnableMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    setMfaBusy(true);
    setError(null);
    try {
      const res = await apiFetch<{ ok: boolean; user: PortalUser }>('/api/security/me/mfa/enable', {
        method: 'POST',
        body: JSON.stringify({ code: mfaCode.trim() }),
      });
      setMfaSetup(null);
      setMfaCode('');
      if (res.user && onUserUpdated) onUserUpdated(res.user);
      flashNotice('Multi-factor authentication is now enabled for your account.');
      await loadMySecurity();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to verify authenticator code.');
    } finally {
      setMfaBusy(false);
    }
  };

  const handleDisableMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    setMfaBusy(true);
    setError(null);
    try {
      const res = await apiFetch<{ ok: boolean; user: PortalUser }>('/api/security/me/mfa/disable', {
        method: 'POST',
        body: JSON.stringify({ current_password: mfaDisablePw }),
      });
      setMfaDisableOpen(false);
      setMfaDisablePw('');
      if (res.user && onUserUpdated) onUserUpdated(res.user);
      flashNotice('Multi-factor authentication has been disabled.');
      await loadMySecurity();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to disable MFA.');
    } finally {
      setMfaBusy(false);
    }
  };

  const handleRevokeOwnSession = async (jti: string) => {
    setError(null);
    try {
      await apiFetch(`/api/security/me/sessions/${encodeURIComponent(jti)}/revoke`, { method: 'POST' });
      flashNotice('Session revoked.');
      await loadMySecurity();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to revoke session.');
    }
  };

  const tabs: Array<{ id: SecurityTab; label: string; adminOnly?: boolean }> = [
    { id: 'users', label: 'Users', adminOnly: true },
    { id: 'roles', label: 'Roles & Permissions' },
    { id: 'audit', label: 'Audit Logs', adminOnly: true },
    { id: 'logins', label: 'Login History', adminOnly: true },
    { id: 'me', label: 'My Security' },
  ];

  const visibleTabs = tabs.filter((t) => !t.adminOnly || isAdmin);
  const selfKey = userKey(currentUser);
  const meUser = mySecurity?.user || currentUser;
  const isLocalMe = meUser.auth_provider === 'local' || Boolean(meUser.username);

  return (
    <div className="space-y-5">
      {/* Page Header matching reference */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-[#162849]">Security &amp; User Management</h2>
          <p className="mt-0.5 text-sm text-[#647184]">
            RBAC roles, user accounts, MFA, active sessions, and immutable audit trail
          </p>
        </div>

        {isAdmin && (
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={exporting}
              onClick={handleExportBackup}
              className="inline-flex items-center gap-2 rounded-lg border border-[#dfe5ef] bg-white px-4 py-2 text-sm font-semibold text-[#172b4d] shadow-xs transition hover:border-[#162849]/30 hover:bg-slate-50 disabled:opacity-60"
            >
              {exporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
              <span>Export DB Backup</span>
            </button>
            <button
              type="button"
              onClick={() => {
                resetAddForm();
                setAddOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#c8102e] px-4 py-2 text-sm font-semibold text-white shadow-xs transition hover:bg-[#a60d26]"
            >
              <Plus className="h-4 w-4" />
              <span>Add User</span>
            </button>
          </div>
        )}
      </div>

      {/* Segmented Tab Bar */}
      <div className="inline-flex max-w-full flex-wrap items-center gap-1 rounded-xl border border-[#dfe5ef] bg-white p-1 shadow-xs">
        {visibleTabs.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setError(null);
                setNotice(null);
                setActiveTab(tab.id);
              }}
              className={`rounded-lg px-3.5 py-2 text-sm font-semibold transition ${
                active ? 'bg-[#c8102e] text-white shadow-xs' : 'text-[#647184] hover:bg-slate-50 hover:text-[#162849]'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {notice && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="text-emerald-700 hover:text-emerald-900">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
      {error && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} className="text-red-700 hover:text-red-900">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* ---------- TAB 1: USERS ---------- */}
      {activeTab === 'users' && isAdmin && (
        <div className="overflow-hidden rounded-xl border border-[#dfe5ef] bg-white shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#dfe5ef] px-4 py-3">
            <div className="relative w-full max-w-xs">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#647184]" />
              <input
                type="text"
                value={userQuery}
                onChange={(e) => setUserQuery(e.target.value)}
                placeholder="Search name, email, role, or driver..."
                className="w-full rounded-lg border border-[#dfe5ef] bg-slate-50 py-1.5 pr-3 pl-9 text-xs text-[#162849] focus:border-[#162849] focus:bg-white focus:outline-none"
              />
            </div>
            <div className="flex items-center gap-3 text-xs text-[#647184]">
              <span>
                <strong className="text-[#162849]">{filteredUsers.length}</strong> user(s) ·{' '}
                <strong className="text-[#162849]">{allSessions.length}</strong> active session(s)
              </span>
              <button
                type="button"
                onClick={loadUsers}
                className="inline-flex items-center gap-1 rounded-lg border border-[#dfe5ef] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#162849] hover:bg-slate-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] text-left text-xs">
              <thead className="border-b border-[#dfe5ef] bg-slate-50 text-[11px] font-semibold text-[#647184]">
                <tr>
                  <th className="px-4 py-3">Name</th>
                  <th className="px-3 py-3">Email</th>
                  <th className="px-3 py-3">Roles</th>
                  <th className="px-3 py-3">Linked Driver</th>
                  <th className="px-3 py-3">MFA</th>
                  <th className="px-3 py-3">Last Login</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredUsers.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-10 text-center text-[#647184]">
                      {loading ? 'Loading users...' : 'No matching users found.'}
                    </td>
                  </tr>
                ) : (
                  filteredUsers.map((u) => {
                    const key = userKey(u);
                    const isSelf = key === selfKey;
                    const activeSessionCount = sessionCountByUser.get(key) || 0;
                    const isLocal = u.auth_provider === 'local' || Boolean(u.username);
                    return (
                      <tr key={key} className="transition hover:bg-slate-50">
                        <td className="px-4 py-3">
                          <div className="font-semibold text-[#162849]">
                            {u.full_name} {isSelf && <span className="text-[10px] font-normal text-[#647184]">(you)</span>}
                          </div>
                          <div className="text-[11px] text-[#647184]">
                            {u.username ? `@${u.username}` : 'Google Sign-In'}
                          </div>
                        </td>
                        <td className="px-3 py-3 text-[#172b4d]">
                          {u.email || <span className="text-[#647184]">—</span>}
                        </td>
                        <td className="px-3 py-3">
                          <select
                            value={u.role}
                            onChange={(e) =>
                              handleUpdateUser(u, { role: e.target.value as UserRole }, `Updated role for ${u.full_name}.`)
                            }
                            aria-label={`Role for ${u.full_name}`}
                            className={`rounded-md border px-2 py-1 text-[11px] font-semibold focus:outline-none ${ROLE_BADGE_CLASS[u.role]}`}
                          >
                            <option value="viewer">Viewer</option>
                            <option value="auditor">Auditor</option>
                            <option value="admin">Admin</option>
                          </select>
                        </td>
                        <td className="px-3 py-3 text-[#172b4d]">
                          {u.linked_driver_name || u.linked_driver_id ? (
                            <div>
                              <div className="font-medium">{u.linked_driver_name || u.linked_driver_id}</div>
                              {u.linked_driver_name && u.linked_driver_id && (
                                <div className="text-[10px] text-[#647184]">ID: {u.linked_driver_id}</div>
                              )}
                            </div>
                          ) : (
                            <span className="text-[#647184]">Unlinked</span>
                          )}
                        </td>
                        <td className="px-3 py-3">
                          {isLocal ? (
                            <span
                              className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-semibold ${
                                u.mfa_enabled
                                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                  : 'border-slate-200 bg-slate-50 text-slate-600'
                              }`}
                            >
                              {u.mfa_enabled ? 'Enabled' : 'Off'}
                            </span>
                          ) : (
                            <span className="inline-flex rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 text-[10px] font-semibold text-blue-700">
                              Google 2FA
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-3 text-[11px] text-[#647184] whitespace-nowrap">
                          {formatTs(u.last_login_at)}
                        </td>
                        <td className="px-3 py-3">
                          <StatusPill value={u.status} />
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditModal(u)}
                              title="Edit user & linked driver"
                              className="rounded border border-[#dfe5ef] bg-white p-1.5 text-[#162849] hover:bg-slate-100"
                              aria-label={`Edit ${u.full_name}`}
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setResetTarget(u);
                                setResetPassword('');
                              }}
                              title="Reset password"
                              className="rounded border border-[#dfe5ef] bg-white p-1.5 text-[#162849] hover:bg-slate-100"
                              aria-label={`Reset password for ${u.full_name}`}
                            >
                              <KeyRound className="h-3.5 w-3.5" />
                            </button>
                            {u.mfa_enabled && (
                              <button
                                type="button"
                                onClick={() =>
                                  handleUpdateUser(u, { reset_mfa: true }, `MFA reset for ${u.full_name}.`)
                                }
                                title="Reset MFA"
                                className="rounded border border-amber-200 bg-amber-50 p-1.5 text-amber-800 hover:bg-amber-100"
                                aria-label={`Reset MFA for ${u.full_name}`}
                              >
                                <ShieldOff className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {activeSessionCount > 0 && (
                              <button
                                type="button"
                                onClick={() => handleRevokeUserSessions(u)}
                                title={`Revoke ${activeSessionCount} active session(s)`}
                                className="inline-flex items-center gap-1 rounded border border-[#dfe5ef] bg-white px-2 py-1 text-[10px] font-semibold text-[#162849] hover:bg-slate-100"
                              >
                                <LogOut className="h-3 w-3" />
                                {activeSessionCount}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                handleUpdateUser(
                                  u,
                                  { status: u.status === 'Active' ? 'deactivated' : 'Active' },
                                  `${u.full_name} ${u.status === 'Active' ? 'deactivated' : 'reactivated'}.`
                                )
                              }
                              className="rounded border border-[#dfe5ef] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#172b4d] hover:bg-slate-100"
                            >
                              {u.status === 'Active' ? 'Deactivate' : 'Activate'}
                            </button>
                            {!isSelf && (
                              <button
                                type="button"
                                onClick={() => handleDeleteUser(u)}
                                title="Delete account"
                                className="rounded border border-red-200 bg-white p-1.5 text-red-600 hover:bg-red-50"
                                aria-label={`Delete ${u.full_name}`}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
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
      )}

      {/* ---------- TAB 2: ROLES & PERMISSIONS ---------- */}
      {activeTab === 'roles' && (
        <div className="space-y-4">
          {isAdmin && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#dfe5ef] bg-white px-4 py-3 shadow-xs">
              <div className="text-xs text-[#647184]">
                {rolesDirty ? (
                  <span className="font-semibold text-[#c8102e]">
                    You have unsaved changes to Roles &amp; Permissions. Click Save Changes to enforce them.
                  </span>
                ) : (
                  <span>
                    Click any permission toggle to grant or revoke access. Changes take effect immediately on server API routes and are recorded in the audit log.
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEditingRoleCards((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#dfe5ef] bg-white px-3 py-1.5 text-xs font-semibold text-[#162849] hover:bg-slate-50"
                >
                  <Pencil className="h-3.5 w-3.5" />
                  {editingRoleCards ? 'Done Editing Text' : 'Edit Labels & Descriptions'}
                </button>
                <button
                  type="button"
                  disabled={rolesSaving}
                  onClick={handleResetRoles}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#dfe5ef] bg-white px-3 py-1.5 text-xs font-semibold text-[#647184] hover:bg-slate-50 hover:text-[#162849] disabled:opacity-50"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Reset Defaults
                </button>
                {rolesDirty && (
                  <>
                    <button
                      type="button"
                      disabled={rolesSaving}
                      onClick={handleDiscardRoles}
                      className="rounded-lg border border-[#dfe5ef] bg-white px-3 py-1.5 text-xs font-semibold text-[#647184] hover:bg-slate-50"
                    >
                      Discard
                    </button>
                    <button
                      type="button"
                      disabled={rolesSaving}
                      onClick={handleSaveRoles}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#c8102e] px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-[#a60d26] disabled:opacity-60"
                    >
                      {rolesSaving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                      Save Changes
                    </button>
                  </>
                )}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            {ROLE_IDS.map((r) => {
              const def = draftRoles?.[r];
              const count = def?.permissions.length ?? 0;
              return (
                <div key={r} className="rounded-xl border border-[#dfe5ef] bg-white p-4 shadow-xs">
                  <div className="flex items-center justify-between gap-2">
                    {isAdmin && editingRoleCards && def ? (
                      <input
                        type="text"
                        maxLength={40}
                        value={def.label}
                        onChange={(e) => updateRoleField(r, 'label', e.target.value)}
                        aria-label={`${r} display label`}
                        className="w-36 rounded-md border border-[#dfe5ef] px-2 py-0.5 text-xs font-bold text-[#162849] focus:border-[#162849] focus:outline-none"
                      />
                    ) : (
                      <span className={`inline-flex rounded-md border px-2 py-0.5 text-xs font-bold ${ROLE_BADGE_CLASS[r]}`}>
                        {def?.label || ROLE_LABELS[r]}
                      </span>
                    )}
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] font-semibold text-[#647184]">
                        {count} / {permCatalog.length || 15}
                      </span>
                      {r === currentUser.role && (
                        <span className="text-[10px] font-semibold text-[#128653] uppercase">Your Role</span>
                      )}
                    </div>
                  </div>
                  {isAdmin && editingRoleCards && def ? (
                    <textarea
                      rows={2}
                      maxLength={300}
                      value={def.description}
                      onChange={(e) => updateRoleField(r, 'description', e.target.value)}
                      aria-label={`${r} description`}
                      className="mt-2 w-full rounded-md border border-[#dfe5ef] px-2.5 py-1.5 text-xs text-[#172b4d] focus:border-[#162849] focus:outline-none"
                    />
                  ) : (
                    <p className="mt-2 text-xs text-[#647184]">{def?.description || 'Loading role details...'}</p>
                  )}
                </div>
              );
            })}
          </div>

          <div className="overflow-hidden rounded-xl border border-[#dfe5ef] bg-white shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[680px] text-left text-xs">
                <thead className="border-b border-[#dfe5ef] bg-slate-50 text-[11px] font-semibold text-[#647184] uppercase">
                  <tr>
                    <th className="px-4 py-3">Module</th>
                    <th className="px-3 py-3">Capability</th>
                    {ROLE_IDS.map((r) => (
                      <th key={r} className="px-3 py-3 text-center">
                        {draftRoles?.[r]?.label || ROLE_LABELS[r]}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {permCatalog.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-10 text-center text-[#647184]">
                        {loading ? 'Loading roles and permissions...' : 'No permissions configured.'}
                      </td>
                    </tr>
                  ) : (
                    permCatalog.map((row) => (
                      <tr key={row.key} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5 font-semibold text-[#162849]">{row.area}</td>
                        <td className="px-3 py-2.5 text-[#172b4d]">{row.capability}</td>
                        {ROLE_IDS.map((r) => {
                          const allowed = Boolean(draftRoles?.[r]?.permissions.includes(row.key));
                          const locked = r === 'admin' && Boolean(row.lockedForAdmin);
                          if (!isAdmin) {
                            return (
                              <td key={r} className="px-3 py-2.5 text-center">
                                {allowed ? (
                                  <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-emerald-50 text-emerald-700">
                                    <Check className="h-3.5 w-3.5" />
                                  </span>
                                ) : (
                                  <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-slate-100 text-slate-400">
                                    <Minus className="h-3.5 w-3.5" />
                                  </span>
                                )}
                              </td>
                            );
                          }
                          return (
                            <td key={r} className="px-3 py-2.5 text-center">
                              <button
                                type="button"
                                disabled={locked}
                                onClick={() => togglePermission(r, row.key, row.lockedForAdmin)}
                                title={
                                  locked
                                    ? 'Required for Admin to prevent lockout'
                                    : `${allowed ? 'Revoke' : 'Grant'} "${row.capability}" for ${draftRoles?.[r]?.label || r}`
                                }
                                aria-label={`${row.capability} for ${draftRoles?.[r]?.label || r}`}
                                aria-pressed={allowed}
                                className={`inline-flex h-7 w-7 items-center justify-center rounded-lg border transition ${
                                  locked
                                    ? 'cursor-not-allowed border-emerald-200 bg-emerald-50/70 text-emerald-700 opacity-80'
                                    : allowed
                                      ? 'border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                                      : 'border-[#dfe5ef] bg-white text-slate-400 hover:border-[#162849]/40 hover:text-[#162849]'
                                }`}
                              >
                                {locked ? (
                                  <Lock className="h-3.5 w-3.5" />
                                ) : allowed ? (
                                  <Check className="h-4 w-4" />
                                ) : (
                                  <Minus className="h-4 w-4" />
                                )}
                              </button>
                            </td>
                          );
                        })}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ---------- TAB 3: AUDIT LOGS ---------- */}
      {activeTab === 'audit' && isAdmin && (
        <div className="overflow-hidden rounded-xl border border-[#dfe5ef] bg-white shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#dfe5ef] px-4 py-3">
            <div className="relative w-full max-w-sm">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#647184]" />
              <input
                type="text"
                value={auditQuery}
                onChange={(e) => setAuditQuery(e.target.value)}
                placeholder="Search actor, action, target, or details..."
                className="w-full rounded-lg border border-[#dfe5ef] bg-slate-50 py-1.5 pr-3 pl-9 text-xs text-[#162849] focus:border-[#162849] focus:bg-white focus:outline-none"
              />
            </div>
            <div className="flex items-center gap-3">
              <span className="text-[11px] font-medium text-[#647184]">Append-only immutable trail</span>
              <button
                type="button"
                onClick={loadAuditLogs}
                className="inline-flex items-center gap-1 rounded-lg border border-[#dfe5ef] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#162849] hover:bg-slate-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-left text-xs">
              <thead className="border-b border-[#dfe5ef] bg-slate-50 text-[11px] font-semibold text-[#647184] uppercase">
                <tr>
                  <th className="px-4 py-3">Time</th>
                  <th className="px-3 py-3">Actor</th>
                  <th className="px-3 py-3">Action</th>
                  <th className="px-3 py-3">Target</th>
                  <th className="px-3 py-3">Details</th>
                  <th className="px-4 py-3">IP</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredLogs.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-[#647184]">
                      {loading ? 'Loading audit logs...' : 'No security events recorded yet.'}
                    </td>
                  </tr>
                ) : (
                  filteredLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 text-[11px] text-[#647184] whitespace-nowrap">{formatTs(log.timestamp)}</td>
                      <td className="px-3 py-2.5">
                        <div className="font-semibold text-[#162849]">{log.actor_name}</div>
                        <div className="text-[10px] text-[#647184]">{log.actor_key}</div>
                      </td>
                      <td className="px-3 py-2.5">
                        <span className="inline-flex rounded border border-[#dfe5ef] bg-slate-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#162849]">
                          {log.action}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11px] text-[#172b4d]">{log.target}</td>
                      <td className="px-3 py-2.5 text-[#172b4d]">{log.details}</td>
                      <td className="px-4 py-2.5 font-mono text-[11px] text-[#647184]">{log.ip || '—'}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ---------- TAB 4: LOGIN HISTORY ---------- */}
      {activeTab === 'logins' && isAdmin && (
        <div className="overflow-hidden rounded-xl border border-[#dfe5ef] bg-white shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#dfe5ef] px-4 py-3">
            <div className="flex flex-wrap items-center gap-2">
              {(['all', 'success', 'failed', 'blocked'] as const).map((o) => (
                <button
                  key={o}
                  type="button"
                  onClick={() => setLoginOutcome(o)}
                  className={`rounded-lg border px-2.5 py-1 text-xs font-semibold capitalize transition ${
                    loginOutcome === o
                      ? 'border-[#162849] bg-[#162849] text-white'
                      : 'border-[#dfe5ef] bg-white text-[#647184] hover:bg-slate-50'
                  }`}
                >
                  {o}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#647184]" />
                <input
                  type="text"
                  value={loginQuery}
                  onChange={(e) => setLoginQuery(e.target.value)}
                  placeholder="Filter account or IP..."
                  className="w-48 rounded-lg border border-[#dfe5ef] bg-slate-50 py-1.5 pr-3 pl-8 text-xs text-[#162849] focus:border-[#162849] focus:bg-white focus:outline-none"
                />
              </div>
              <button
                type="button"
                onClick={loadLoginHistory}
                className="inline-flex items-center gap-1 rounded-lg border border-[#dfe5ef] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#162849] hover:bg-slate-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-left text-xs">
              <thead className="border-b border-[#dfe5ef] bg-slate-50 text-[11px] font-semibold text-[#647184] uppercase">
                <tr>
                  <th className="px-4 py-3">Time</th>
                  <th className="px-3 py-3">Account</th>
                  <th className="px-3 py-3">Method</th>
                  <th className="px-3 py-3">Outcome</th>
                  <th className="px-3 py-3">Reason</th>
                  <th className="px-4 py-3">IP / Browser</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredLogins.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-[#647184]">
                      {loading ? 'Loading login history...' : 'No sign-in attempts match this filter.'}
                    </td>
                  </tr>
                ) : (
                  filteredLogins.map((e) => (
                    <tr key={e.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 text-[11px] text-[#647184] whitespace-nowrap">{formatTs(e.timestamp)}</td>
                      <td className="px-3 py-2.5">
                        <div className="font-semibold text-[#162849]">{e.user_name || e.identifier}</div>
                        <div className="text-[10px] text-[#647184]">{e.identifier}</div>
                      </td>
                      <td className="px-3 py-2.5 text-[11px] capitalize text-[#172b4d]">{e.provider}</td>
                      <td className="px-3 py-2.5">
                        <span
                          className={`inline-flex rounded-md border px-2 py-0.5 text-[10px] font-semibold capitalize ${
                            e.outcome === 'success'
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                              : e.outcome === 'blocked'
                                ? 'border-amber-200 bg-amber-50 text-amber-800'
                                : 'border-red-200 bg-red-50 text-red-700'
                          }`}
                        >
                          {e.outcome}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-[#172b4d]">{e.reason}</td>
                      <td className="px-4 py-2.5 text-[11px] text-[#647184]">
                        <div className="font-mono">{e.ip || '—'}</div>
                        <div className="text-[10px]">{shortAgent(e.user_agent)}</div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ---------- TAB 5: MY SECURITY ---------- */}
      {activeTab === 'me' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* MFA Card */}
            <div className="rounded-xl border border-[#dfe5ef] bg-white p-5 shadow-xs space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="flex items-center gap-2 text-sm font-bold text-[#162849]">
                    <ShieldCheck className="h-4.5 w-4.5 text-[#c8102e]" />
                    Multi-Factor Authentication (MFA)
                  </h3>
                  <p className="mt-1 text-xs text-[#647184]">
                    Protect your account with a 6-digit time-based authenticator app code (Google Authenticator, Authy, 1Password).
                  </p>
                </div>
                <span
                  className={`shrink-0 rounded-md border px-2 py-0.5 text-[10px] font-bold uppercase ${
                    !isLocalMe
                      ? 'border-blue-200 bg-blue-50 text-blue-700'
                      : meUser.mfa_enabled
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                        : 'border-slate-200 bg-slate-100 text-slate-600'
                  }`}
                >
                  {!isLocalMe ? 'Google 2FA' : meUser.mfa_enabled ? 'Enabled' : 'Disabled'}
                </span>
              </div>

              {!isLocalMe ? (
                <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-xs text-blue-900">
                  Your account signs in with Google. Two-step verification is managed directly in your Google Account security settings.
                </div>
              ) : meUser.mfa_enabled ? (
                mfaDisableOpen ? (
                  <form onSubmit={handleDisableMfa} className="space-y-3 rounded-lg border border-[#dfe5ef] bg-slate-50 p-3">
                    <div className="text-xs font-semibold text-[#162849]">Confirm your password to disable MFA</div>
                    <input
                      type="password"
                      required
                      value={mfaDisablePw}
                      onChange={(e) => setMfaDisablePw(e.target.value)}
                      placeholder="Current password"
                      className="w-full rounded-lg border border-[#dfe5ef] bg-white px-3 py-2 text-xs"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setMfaDisableOpen(false);
                          setMfaDisablePw('');
                        }}
                        className="rounded-lg border border-[#dfe5ef] bg-white px-3 py-1.5 text-xs font-semibold text-[#647184]"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={mfaBusy}
                        className="rounded-lg bg-[#c8102e] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#a60d26] disabled:opacity-60"
                      >
                        {mfaBusy ? 'Disabling...' : 'Disable MFA'}
                      </button>
                    </div>
                  </form>
                ) : (
                  <button
                    type="button"
                    onClick={() => setMfaDisableOpen(true)}
                    className="rounded-lg border border-red-200 bg-white px-3.5 py-2 text-xs font-semibold text-red-700 hover:bg-red-50"
                  >
                    Disable MFA
                  </button>
                )
              ) : mfaSetup ? (
                <form onSubmit={handleEnableMfa} className="space-y-3 rounded-lg border border-[#dfe5ef] bg-slate-50 p-3.5">
                  <div className="text-xs font-semibold text-[#162849]">
                    1. Add this setup key to your authenticator app
                  </div>
                  <div className="flex items-center gap-2">
                    <code className="flex-1 truncate rounded border border-[#dfe5ef] bg-white px-2.5 py-1.5 font-mono text-xs font-bold tracking-wider text-[#162849]">
                      {mfaSetup.secret}
                    </code>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText(mfaSetup.secret);
                        setCopiedSecret(true);
                        setTimeout(() => setCopiedSecret(false), 1800);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#dfe5ef] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#162849] hover:bg-slate-100"
                    >
                      {copiedSecret ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                      {copiedSecret ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                  <div className="text-xs font-semibold text-[#162849]">
                    2. Enter the 6-digit code shown in your app
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      inputMode="numeric"
                      pattern="\d{6}"
                      maxLength={6}
                      required
                      value={mfaCode}
                      onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="123456"
                      className="w-36 rounded-lg border border-[#dfe5ef] bg-white px-3 py-2 text-center font-mono text-sm font-bold tracking-widest text-[#162849]"
                    />
                    <button
                      type="submit"
                      disabled={mfaBusy || mfaCode.length !== 6}
                      className="rounded-lg bg-[#162849] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0c1935] disabled:opacity-60"
                    >
                      {mfaBusy ? 'Verifying...' : 'Verify & Enable'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setMfaSetup(null)}
                      className="rounded-lg border border-[#dfe5ef] bg-white px-3 py-2 text-xs font-semibold text-[#647184]"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              ) : (
                <button
                  type="button"
                  disabled={mfaBusy}
                  onClick={handleStartMfaSetup}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#162849] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0c1935] disabled:opacity-60"
                >
                  {mfaBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5" />}
                  Set Up Authenticator App
                </button>
              )}
            </div>

            {/* Password Card */}
            <div className="rounded-xl border border-[#dfe5ef] bg-white p-5 shadow-xs space-y-4">
              <div>
                <h3 className="flex items-center gap-2 text-sm font-bold text-[#162849]">
                  <KeyRound className="h-4.5 w-4.5 text-[#162849]" />
                  Change Password
                </h3>
                <p className="mt-1 text-xs text-[#647184]">
                  Changing your password automatically signs out all other active sessions.
                </p>
              </div>
              {!isLocalMe ? (
                <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-xs text-blue-900">
                  Google Sign-In accounts do not store a portal password. Manage password updates in your Google Account.
                </div>
              ) : (
                <form onSubmit={handleChangeOwnPassword} className="space-y-2.5">
                  <input
                    type="password"
                    required
                    value={curPassword}
                    onChange={(e) => setCurPassword(e.target.value)}
                    placeholder="Current password"
                    className="w-full rounded-lg border border-[#dfe5ef] px-3 py-2 text-xs"
                  />
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="New password (min 8 chars)"
                      className="w-full rounded-lg border border-[#dfe5ef] px-3 py-2 text-xs"
                    />
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Confirm new password"
                      className="w-full rounded-lg border border-[#dfe5ef] px-3 py-2 text-xs"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={pwSaving}
                    className="rounded-lg bg-[#162849] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0c1935] disabled:opacity-60"
                  >
                    {pwSaving ? 'Updating...' : 'Update Password'}
                  </button>
                </form>
              )}
            </div>
          </div>

          {/* Active Sessions */}
          <div className="overflow-hidden rounded-xl border border-[#dfe5ef] bg-white shadow-xs">
            <div className="flex items-center justify-between border-b border-[#dfe5ef] px-4 py-3">
              <h3 className="text-sm font-bold text-[#162849]">Active Sessions</h3>
              <span className="text-[11px] text-[#647184]">
                {mySecurity?.sessions.length || 0} active local session(s)
              </span>
            </div>
            <div className="divide-y divide-slate-100">
              {!mySecurity || mySecurity.sessions.length === 0 ? (
                <div className="px-4 py-6 text-center text-xs text-[#647184]">
                  {loading
                    ? 'Loading sessions...'
                    : isLocalMe
                      ? 'No active local sessions recorded.'
                      : 'Google Sign-In sessions are managed securely by Firebase & Google.'}
                </div>
              ) : (
                mySecurity.sessions.map((s) => (
                  <div key={s.jti} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs">
                    <div>
                      <div className="flex items-center gap-2 font-semibold text-[#162849]">
                        <span>{shortAgent(s.user_agent)}</span>
                        {s.is_current && (
                          <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 uppercase">
                            Current
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[#647184]">
                        IP: <span className="font-mono">{s.ip}</span> · Started {formatTs(s.created_at)} · Last active{' '}
                        {formatTs(s.last_seen_at)}
                      </div>
                    </div>
                    {!s.is_current && (
                      <button
                        type="button"
                        onClick={() => handleRevokeOwnSession(s.jti)}
                        className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-50"
                      >
                        <LogOut className="h-3 w-3" />
                        Revoke
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Personal Login History */}
          <div className="overflow-hidden rounded-xl border border-[#dfe5ef] bg-white shadow-xs">
            <div className="border-b border-[#dfe5ef] px-4 py-3">
              <h3 className="text-sm font-bold text-[#162849]">Recent Personal Sign-Ins</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[600px] text-left text-xs">
                <thead className="border-b border-[#dfe5ef] bg-slate-50 text-[11px] font-semibold text-[#647184] uppercase">
                  <tr>
                    <th className="px-4 py-2.5">Time</th>
                    <th className="px-3 py-2.5">Outcome</th>
                    <th className="px-3 py-2.5">Details</th>
                    <th className="px-4 py-2.5">IP / Browser</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {!mySecurity || mySecurity.login_history.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-4 py-6 text-center text-[#647184]">
                        No sign-in history recorded yet.
                      </td>
                    </tr>
                  ) : (
                    mySecurity.login_history.map((entry) => (
                      <tr key={entry.id}>
                        <td className="px-4 py-2 text-[11px] text-[#647184] whitespace-nowrap">{formatTs(entry.timestamp)}</td>
                        <td className="px-3 py-2 capitalize">
                          <span
                            className={`inline-flex rounded-md border px-2 py-0.5 text-[10px] font-semibold ${
                              entry.outcome === 'success'
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                : 'border-red-200 bg-red-50 text-red-700'
                            }`}
                          >
                            {entry.outcome}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-[#172b4d]">{entry.reason}</td>
                        <td className="px-4 py-2 text-[11px] text-[#647184]">
                          <span className="font-mono">{entry.ip || '—'}</span> · {shortAgent(entry.user_agent)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ---------- ADD USER MODAL ---------- */}
      {addOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4" onClick={() => setAddOpen(false)}>
          <form
            onSubmit={handleAddUser}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md space-y-4 rounded-2xl bg-white p-6 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#162849]">Add User</h3>
              <button type="button" onClick={() => setAddOpen(false)} className="rounded p-1 text-[#647184] hover:bg-slate-100">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex rounded-lg border border-[#dfe5ef] bg-slate-50 p-0.5 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setAuthMode('google')}
                className={`flex-1 rounded-md py-1.5 ${authMode === 'google' ? 'bg-[#162849] text-white' : 'text-[#647184]'}`}
              >
                Google Email
              </button>
              <button
                type="button"
                onClick={() => setAuthMode('local')}
                className={`flex-1 rounded-md py-1.5 ${authMode === 'local' ? 'bg-[#162849] text-white' : 'text-[#647184]'}`}
              >
                Username &amp; Password
              </button>
            </div>

            <div className="space-y-3">
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Full name"
                className="w-full rounded-lg border border-[#dfe5ef] px-3 py-2 text-xs"
              />
              {authMode === 'local' ? (
                <>
                  <input
                    type="text"
                    required
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="Username (letters, numbers, ., -, _)"
                    className="w-full rounded-lg border border-[#dfe5ef] px-3 py-2 text-xs"
                  />
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="Email (optional)"
                    className="w-full rounded-lg border border-[#dfe5ef] px-3 py-2 text-xs"
                  />
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Temporary password (min 8 chars)"
                    className="w-full rounded-lg border border-[#dfe5ef] px-3 py-2 text-xs"
                  />
                </>
              ) : (
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="user@company.com"
                  className="w-full rounded-lg border border-[#dfe5ef] px-3 py-2 text-xs"
                />
              )}
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as UserRole)}
                className="w-full rounded-lg border border-[#dfe5ef] bg-white px-3 py-2 text-xs"
              >
                <option value="viewer">Viewer (read-only)</option>
                <option value="auditor">Auditor (review &amp; actions)</option>
                <option value="admin">Admin (full access)</option>
              </select>
              <div className="grid grid-cols-2 gap-2.5">
                <input
                  type="text"
                  value={linkedDriverName}
                  onChange={(e) => setLinkedDriverName(e.target.value)}
                  placeholder="Linked driver name (optional)"
                  className="w-full rounded-lg border border-[#dfe5ef] px-3 py-2 text-xs"
                />
                <input
                  type="text"
                  value={linkedDriverId}
                  onChange={(e) => setLinkedDriverId(e.target.value)}
                  placeholder="Driver ID (optional)"
                  className="w-full rounded-lg border border-[#dfe5ef] px-3 py-2 text-xs"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setAddOpen(false)}
                className="rounded-lg border border-[#dfe5ef] px-4 py-2 text-xs font-semibold text-[#647184]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="rounded-lg bg-[#c8102e] px-4 py-2 text-xs font-semibold text-white hover:bg-[#a60d26] disabled:opacity-60"
              >
                {submitting ? 'Adding...' : 'Create User'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ---------- EDIT USER MODAL ---------- */}
      {editTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4" onClick={() => setEditTarget(null)}>
          <form
            onSubmit={handleEditSubmit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md space-y-4 rounded-2xl bg-white p-6 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#162849]">Edit User — {editTarget.full_name}</h3>
              <button type="button" onClick={() => setEditTarget(null)} className="rounded p-1 text-[#647184] hover:bg-slate-100">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3">
              <label className="block space-y-1 text-xs">
                <span className="font-semibold text-[#647184]">Full Name</span>
                <input
                  type="text"
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full rounded-lg border border-[#dfe5ef] px-3 py-2 text-xs"
                />
              </label>
              <label className="block space-y-1 text-xs">
                <span className="font-semibold text-[#647184]">Email</span>
                <input
                  type="email"
                  value={editEmail}
                  onChange={(e) => setEditEmail(e.target.value)}
                  placeholder="Optional for local accounts"
                  className="w-full rounded-lg border border-[#dfe5ef] px-3 py-2 text-xs"
                />
              </label>
              <label className="block space-y-1 text-xs">
                <span className="font-semibold text-[#647184]">Role</span>
                <select
                  value={editRole}
                  onChange={(e) => setEditRole(e.target.value as UserRole)}
                  className="w-full rounded-lg border border-[#dfe5ef] bg-white px-3 py-2 text-xs"
                >
                  <option value="viewer">Viewer</option>
                  <option value="auditor">Auditor</option>
                  <option value="admin">Admin</option>
                </select>
              </label>
              <div className="grid grid-cols-2 gap-2.5">
                <label className="block space-y-1 text-xs">
                  <span className="font-semibold text-[#647184]">Linked Driver Name</span>
                  <input
                    type="text"
                    value={editDriverName}
                    onChange={(e) => setEditDriverName(e.target.value)}
                    placeholder="e.g. Local 4408"
                    className="w-full rounded-lg border border-[#dfe5ef] px-3 py-2 text-xs"
                  />
                </label>
                <label className="block space-y-1 text-xs">
                  <span className="font-semibold text-[#647184]">Motive Driver ID</span>
                  <input
                    type="text"
                    value={editDriverId}
                    onChange={(e) => setEditDriverId(e.target.value)}
                    placeholder="Optional ID"
                    className="w-full rounded-lg border border-[#dfe5ef] px-3 py-2 text-xs"
                  />
                </label>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                className="rounded-lg border border-[#dfe5ef] px-4 py-2 text-xs font-semibold text-[#647184]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-[#162849] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0c1935]"
              >
                Save Changes
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ---------- RESET PASSWORD MODAL ---------- */}
      {resetTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4" onClick={() => setResetTarget(null)}>
          <form
            onSubmit={handleResetSubmit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm space-y-4 rounded-2xl bg-white p-5 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-[#162849]">Reset Password — {resetTarget.full_name}</h3>
              <button type="button" onClick={() => setResetTarget(null)} className="rounded p-1 text-[#647184] hover:bg-slate-100">
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-[#647184]">
              Setting a new password will immediately sign out all active sessions for this user.
            </p>
            <input
              type="password"
              required
              minLength={8}
              value={resetPassword}
              onChange={(e) => setResetPassword(e.target.value)}
              placeholder="New password (min 8 characters)"
              className="w-full rounded-lg border border-[#dfe5ef] px-3 py-2 text-xs"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                className="rounded-lg border border-[#dfe5ef] px-3 py-1.5 text-xs font-semibold text-[#647184]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-[#162849] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0c1935]"
              >
                Save Password
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
