export type UserRole = 'admin' | 'auditor' | 'viewer';

export type PermissionKey =
  | 'dashboard.view'
  | 'daily_audit.view'
  | 'daily_audit.manage'
  | 'dot_audit.view'
  | 'dot_audit.manage'
  | 'dot_audit.delete'
  | 'driver_docs.view'
  | 'driver_docs.manage'
  | 'disconnects.view'
  | 'disconnects.import'
  | 'hos_review.manage'
  | 'yard_alerts.close'
  | 'my_security.manage'
  | 'security_users.manage'
  | 'audit_backups.view';

export interface PermissionDefinition {
  key: PermissionKey;
  area: string;
  capability: string;
  lockedForAdmin?: boolean;
}

export interface RoleDefinition {
  id: UserRole;
  label: string;
  description: string;
  permissions: PermissionKey[];
}

export type NavView =
  | 'dashboard'
  | 'work-overview'
  | 'work-archive'
  | 'work-timeline'
  | 'work-backups'
  | 'daily-audit'
  | 'dot-audit'
  | 'local-profiles'
  | 'driver-docs'
  | 'pc-status'
  | 'disconnects'
  | 'hos-review'
  | 'users';

export interface PortalUser {
  email: string;
  username?: string;
  auth_provider?: 'google' | 'local';
  full_name: string;
  role: UserRole;
  status: 'Active' | 'deactivated';
  linked_driver_id?: string;
  linked_driver_name?: string;
  mfa_enabled?: boolean;
  last_login_at?: number | null;
  permissions?: PermissionKey[];
  created_at: number;
  updated_at: number;
}

export interface SecurityAuditLog {
  id: number;
  timestamp: number;
  actor_key: string;
  actor_name: string;
  action: string;
  target: string;
  details: string;
  ip: string;
}

export interface LoginHistoryEntry {
  id: number;
  timestamp: number;
  identifier: string;
  user_name: string;
  provider: 'google' | 'local';
  outcome: 'success' | 'failed' | 'blocked';
  reason: string;
  ip: string;
  user_agent: string;
}

export interface ActiveSessionRecord {
  jti: string;
  user_key: string;
  user_name: string;
  role: UserRole;
  provider: 'local' | 'google';
  ip: string;
  user_agent: string;
  created_at: number;
  last_seen_at: number;
  expires_at: number;
  revoked_at: number | null;
  revoked_by: string | null;
  is_current?: boolean;
}

export interface SecurityMeResponse {
  user: PortalUser;
  current_session_jti: string | null;
  sessions: ActiveSessionRecord[];
  login_history: LoginHistoryEntry[];
}

export interface MeResponse {
  user: PortalUser;
  permissions?: PermissionKey[];
  motiveConfigured: boolean;
  motiveBaseUrl: string;
  motiveBaseUrlWasInvalid: boolean;
  motiveTimezone: string;
  today: string;
  gmailTokenPresent: boolean;
}

export interface ReviewerConfig {
  name: string;
  drivers: string[];
  listed?: number;
}

export interface AuditSummary {
  total_active_drivers: number;
  total_logs_audited: number;
  logs_passed: number;
  logs_failed: number;
  logs_review: number;
  missing_log_info: number;
  location_discrepancies: number;
  hos_violations: number;
  missing_dvirs: number;
  unresolved_defects: number;
}

export interface ScorecardItem {
  category: string;
  result: string;
  summary: string;
}

export interface Form13Item {
  num: number;
  field: string;
  value: string;
  status: string;
  finding: string;
}

export interface AuditedEvent {
  time: string;
  status: string;
  classification: string;
  duration: string;
  gap: string;
  recorded_location: string;
  matched_gps: string;
  delta: string;
  moved: string;
  origin: string;
  audit_check: string;
  check_level: 'pass' | 'review' | 'fail';
  manual?: boolean;
  eld_issue?: boolean;
}

export interface HosViolationEntry {
  key?: string;
  type: string;
  timestamp: string;
  details: string;
  source: string;
}

export interface DvirEntry {
  type: string;
  datetime: string;
  vehicle: string;
  odometer: string;
  status: string;
  is_defect: boolean;
  mechanic_signed: string;
  notes: string;
  resolution: string;
  audit_check: string;
  check_level: 'pass' | 'review' | 'fail';
}

export interface PcInfo {
  setting: string;
  field: string | null;
  status: string;
  note: string;
  used: boolean;
  events: number;
  moves: number;
  duration: string;
  miles: string;
  method: string;
  start: string;
  end: string;
  combined_status?: string;
  yard_move?: {
    events: number;
    status: string;
    note: string;
  };
  items: Array<{
    start_time: string;
    end_time: string;
    duration: string;
    from: string;
    to: string;
    miles: string;
    method: string;
    moved: boolean;
  }>;
}

export interface DriverAuditRow {
  driver_id: string;
  driver_code: string;
  driver_name: string;
  date: string;
  vehicle_number: string;
  vehicles: string[];
  assets: string[];
  assets_detail: Array<{ name: string; has_dvir: boolean | null }>;
  vehicle_on_form: boolean;
  co_driver: string;
  driver_info: string;
  log_form: string;
  events: string;
  gps_location: string;
  hos: string;
  dvir: string;
  overall: 'Compliant' | 'Needs Review' | 'Critical' | string;
  has_log: boolean;
  missing_log_info: boolean;
  has_location_discrepancy: boolean;
  hos_violations_count: number;
  missing_dvir: boolean;
  missing_dvir_count: number;
  unresolved_defects_count: number;
  reviewers: string[];
  reviewer_entries: Array<{ reviewer: string; driver: string }>;
  pc?: PcInfo;
  report?: {
    scorecard: ScorecardItem[];
    form_13: Form13Item[];
    events: AuditedEvent[];
    hos_violations: HosViolationEntry[];
    dvirs: DvirEntry[];
    dvir_summary: {
      pre_trip: string;
      post_trip: string;
      other_driver_note: string;
      maintenance: string;
    };
    hos_summary: {
      driving: string;
      on_duty: string;
      off_duty: string;
      longest_drive_without_break: string;
      cycle: string;
      adverse_driving_applied?: boolean;
      split_sleeper_applied?: boolean;
      history_logs?: number;
      history_days?: number;
      cycle_history_complete?: boolean;
      cycle_hours_limit?: number;
    } | null;
    pc_ym: PcInfo;
    form_raw: Array<[string, string]>;
  };
}

export interface AuditReport {
  date: string;
  summary: AuditSummary;
  rows: DriverAuditRow[];
  warnings: string[];
  reviewers: ReviewerConfig[];
  excluded_count: number;
  elapsed?: number;
  cached?: boolean;
  saved_at?: number | null;
  sources?: Record<string, { ok: boolean; count: number }>;
  local_stationary_by_driver?: Record<string, StationarySummary>;
}

export interface StationaryStop {
  vehicle_number: string;
  start_time: number;
  end_time: number;
  duration_seconds: number;
  location: string;
}

export interface StationarySummary {
  vehicles: string[];
  gps_vehicles: string[];
  stops: StationaryStop[];
}

export interface AuditActionRecord {
  id: number;
  audit_date: string;
  driver_id: string;
  action: string;
  status: 'Open' | 'In Progress' | 'Resolved' | 'Dismissed';
  note: string;
  created_by: string;
  created_at: number;
}

export interface LiveHosResponse {
  driver_id: number;
  duty_status: string | null;
  available_time: {
    break: number | null;
    drive: number | null;
    shift: number | null;
    cycle: number | null;
  };
  seconds_available: number | null;
  seconds_tomorrow: number | null;
  fetched_at: string;
}

export interface LocalDriverProfile {
  id: number | string;
  driver_company_id: string;
  first_name: string;
  last_name: string;
  name: string;
  username: string;
  email: string;
  status: string;
  current_vehicle_id: number | string | null;
  pc_setting: string;
  stationary: StationarySummary | null;
}

export interface PcStatusDriver {
  driver_id: string;
  driver_company_id: string | null;
  driver_name: string;
  profile_status: string;
  enabled_since: number | null;
}

export interface YardOverstayAlert {
  alert_id: number;
  vehicle_id: string;
  vehicle_number: string;
  driver_name: string;
  current_location: string;
  last_known_location: string;
  entered_at: string;
  entered_at_iso: string;
  time_inside_seconds: number;
  time_inside: string;
  overstay_seconds: number;
  overstay: string;
  last_gps_update: string;
  status: string;
  gps_status: string;
}

export interface YardOverstayPayload {
  geofence: { latitude: number; longitude: number; radiusMiles: number; alertAfterMinutes: number };
  gps_stale_after_minutes: number;
  timezone: string;
  alerts: YardOverstayAlert[];
  alert_count: number;
  unknown_vehicles: Array<{ vehicle_id: string; vehicle_number: string; last_gps_at: number | null }>;
  unknown_count: number;
  monitored_profile_count: number;
  gps_fetch_failures: string[];
  gps_data_status: string;
  updated_at: string;
}

export interface DriverDocReminder {
  reminder_number: number;
  sent_at: number;
  sender: string;
  note: string;
}

export interface DriverDocRow {
  driver_name: string;
  document: string;
  expires_on: string;
  days_left: number;
  status: 'Expired' | 'Expiring soon';
  is_new_driver: boolean;
  reminder_history: DriverDocReminder[];
  reminder_count: number;
  renewal_status: '' | 'UPDATED' | 'ON HOLD';
  renewal_note: string;
}

export interface DriverDocsPayload {
  today: string;
  window_days: number;
  drivers_scanned: number;
  documents: DriverDocRow[];
  expired: DriverDocRow[];
  expiring: DriverDocRow[];
  source: string;
  new_driver_names: string[];
  email_sync: {
    configured: boolean;
    status: string;
    imported_messages: number;
    rows: number;
    error?: string;
    last_sync?: number;
  };
  gmail_status: {
    code: 'connected' | 'authentication_required' | 'sync_failed';
    label: string;
    last_successful_sync: number | null;
  };
}

export interface BolFileMeta {
  filename: string;
  uploaded_at: string;
  uploaded_by: string;
  row_count: number;
  date_min: string | null;
  date_max: string | null;
}

export interface FuelFileMeta {
  filename: string;
  uploaded_at: string;
  uploaded_by: string;
  row_count: number;
  no_records_found: boolean;
  date_range: string;
  summary_note: string;
}

export interface DotAuditSession {
  id: number;
  name: string;
  start_date: string;
  end_date: string;
  driver_ids: string[];
  vehicle_number: string;
  co_driver: string;
  state: string;
  created_by: string;
  created_at: string;
  last_run_at: string | null;
  source: string;
  bol_file?: BolFileMeta | null;
  fuel_file?: FuelFileMeta | null;
  ready_to_run?: boolean;
  findings: number;
  high_critical: number;
  requires_investigation: number;
  open_corrective_actions: number;
  progress?: {
    state: 'running' | 'completed' | 'failed';
    completed_days: number;
    total_days: number;
    current_date: string;
    error: string;
    started_at: number;
  } | null;
}

export interface DotAuditFinding {
  id: number;
  session_id: number;
  category: string;
  severity: string;
  requires_investigation: number;
  status: string;
  summary: string;
  driver_id: string;
  driver_name: string;
  vehicle_number: string;
  audit_date: string;
  regulatory_reference: string;
  classification: string;
  description: string;
  evidence_json: string[];
  auditor_comments: string;
  resolution_status: string;
  resolution_date: string | null;
}

export interface TeamChatMessage {
  id: number;
  author: string;
  body: string;
  created_at: number;
}
