import React from 'react';

interface StatusPillProps {
  value: string | null | undefined;
  className?: string;
}

const STYLE_MAP: Record<string, string> = {
  pass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  compliant: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  verified: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  active: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  resolved: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  updated: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  complete: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  connected: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  approved: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  review: 'bg-amber-50 text-amber-800 border-amber-200',
  'needs review': 'bg-amber-50 text-amber-800 border-amber-200',
  'requires investigation': 'bg-amber-50 text-amber-800 border-amber-200',
  'expiring soon': 'bg-amber-50 text-amber-800 border-amber-200',
  'on hold': 'bg-amber-50 text-amber-800 border-amber-200',
  medium: 'bg-amber-50 text-amber-800 border-amber-200',
  'in progress': 'bg-blue-50 text-blue-700 border-blue-200',
  running: 'bg-blue-50 text-blue-700 border-blue-200',
  open: 'bg-blue-50 text-blue-700 border-blue-200',
  unresolved: 'bg-red-50 text-red-700 border-red-200',
  fail: 'bg-red-50 text-red-700 border-red-200',
  failed: 'bg-red-50 text-red-700 border-red-200',
  critical: 'bg-red-50 text-red-700 border-red-200',
  'potential violation': 'bg-red-50 text-red-700 border-red-200',
  expired: 'bg-red-50 text-red-700 border-red-200',
  high: 'bg-red-50 text-red-700 border-red-200',
  'missing information': 'bg-orange-50 text-orange-800 border-orange-200',
  'still inside yard': 'bg-red-50 text-red-700 border-red-200',
  'unknown gps status': 'bg-amber-50 text-amber-800 border-amber-200',
  deactivated: 'bg-slate-100 text-slate-600 border-slate-200',
  dismissed: 'bg-slate-100 text-slate-600 border-slate-200',
  draft: 'bg-slate-100 text-slate-700 border-slate-200',
  informational: 'bg-slate-100 text-slate-600 border-slate-200',
  'n/a': 'bg-slate-100 text-slate-600 border-slate-200',
};

export const StatusPill: React.FC<StatusPillProps> = ({ value, className = '' }) => {
  const label = String(value || '—').trim() || '—';
  const key = label.toLowerCase();
  const colors = STYLE_MAP[key] || 'bg-slate-100 text-slate-700 border-slate-200';
  return (
    <span
      className={`inline-flex items-center whitespace-nowrap rounded border px-2 py-0.5 text-[11px] font-semibold tracking-tight ${colors} ${className}`}
    >
      {label}
    </span>
  );
};
