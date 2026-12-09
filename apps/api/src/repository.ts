import type { Sql } from "postgres";
import { aggregateDeviceHealth, type CheckHealth, type HealthState } from "../../../packages/domain/src/health";
import {
  suggestRelatedIncidents,
  type IncidentSuggestion,
} from "../../../packages/domain/src/correlation";
import { parseProbeTarget } from "../../../packages/probes/src";

export type UserRole = "reporter" | "agent" | "network_admin" | "system_admin";

export interface SafeUser {
  id: string;
  username: string;
  role: UserRole;
}

export interface StoredSession {
  csrfHash: string;
  user: SafeUser;
}

export interface Campus {
  id: string;
  name: string;
  slug: string;
  timezone: string;
}

export interface DeviceSummary {
  id: string;
  campusId: string;
  campusName: string;
  name: string;
  hostname: string;
  location: string;
  model: string;
  fixture: boolean;
  health: HealthState;
  checkCount: number;
  lastObservedAt: string | null;
}

export interface CheckSummary {
  id: string;
  deviceId: string;
  kind: "tcp" | "http" | "dns" | "snmp";
  target: Record<string, unknown>;
  intervalSeconds: number;
  timeoutMs: number;
  enabled: boolean;
  lastResult: "success" | "failure" | "unknown" | null;
  lastObservedAt: string | null;
  latencyMs: number | null;
  value: string | null;
  unit: string | null;
  detail: string | null;
}

export interface RunSummary {
  id: string;
  checkId: string;
  status: "queued" | "running" | "completed" | "failed";
  source: "scheduled" | "manual";
  queuedAt: string;
  completedAt: string | null;
  result: "success" | "failure" | "unknown" | null;
  latencyMs: number | null;
  value: string | null;
  unit: string | null;
  detail: string | null;
}

export interface NewDevice {
  campusId: string;
  name: string;
  hostname: string;
  location?: string;
  model?: string;
  fixture?: boolean;
}

export interface NewCheck {
  kind: "tcp" | "http" | "dns" | "snmp";
  target: Record<string, unknown>;
  intervalSeconds: number;
  timeoutMs: number;
}

export interface Overview {
  totals: Record<HealthState, number>;
  activeIncidents: number;
  devices: DeviceSummary[];
  worker: {
    status: "online" | "offline" | "unknown";
    heartbeatAt: string | null;
    lastSuccessfulCycleAt: string | null;
  };
  generatedAt: string;
}

export type IncidentStatus = "open" | "acknowledged" | "recovered" | "resolved";

export interface IncidentFilters {
  status?: IncidentStatus;
  campusId?: string;
  deviceId?: string;
}

export interface IncidentSummary {
  id: string;
  checkId: string;
  checkKind: CheckSummary["kind"];
  deviceId: string;
  deviceName: string;
  deviceHostname: string;
  campusId: string;
  campusName: string;
  status: IncidentStatus;
  openedAt: string;
  acknowledgedAt: string | null;
  acknowledgedBy: string | null;
  recoveredAt: string | null;
  resolvedAt: string | null;
  lastFailureAt: string;
}

export interface IncidentEvent {
  id: string;
  incidentId: string;
  eventType: string;
  detail: string | null;
  actor: string | null;
  createdAt: string;
}

export type IncidentMutationResult =
  | { kind: "updated"; incident: IncidentSummary }
  | { kind: "not_found" }
  | { kind: "conflict"; currentStatus: IncidentStatus };

export type ProblemReportState =
  | "open"
  | "assigned"
  | "in_progress"
  | "waiting_reporter"
  | "awaiting_verification"
  | "resolved";

export interface ProblemReportCategory {
  key: string;
  label: string;
  defaultPriority: string;
}

export interface ProblemReportPriority {
  key: string;
  label: string;
  responseMinutes: number;
  resolutionHours: number;
}

export interface ProblemReportOptionUser {
  id: string;
  username: string;
  role: UserRole;
}

export interface ProblemReportOptions {
  categories: ProblemReportCategory[];
  priorities: ProblemReportPriority[];
  campuses: Pick<Campus, "id" | "name">[];
  devices: Pick<DeviceSummary, "id" | "campusId" | "campusName" | "name">[];
  staff: ProblemReportOptionUser[];
}

export interface ProblemReportFilters {
  state?: ProblemReportState | "active" | "overdue";
  query?: string;
  priorityKey?: string;
  assignment?: "mine" | "unassigned";
  assigneeId?: string;
}

export interface ProblemReportIncidentLink {
  id: string;
  status: IncidentStatus;
  openedAt: string;
  recoveredAt: string | null;
  resolvedAt: string | null;
  deviceId: string;
  deviceName: string;
  campusId: string;
  campusName: string;
  checkKind: CheckSummary["kind"];
  lastFailureAt: string;
}

export interface ProblemReportSummary {
  id: string;
  reference: string;
  reporterId: string;
  reporterUsername: string;
  subject: string;
  description: string;
  categoryKey: string;
  categoryLabel: string;
  campusId: string;
  campusName: string;
  deviceId: string | null;
  deviceName: string | null;
  state: ProblemReportState;
  priorityKey: string;
  priorityLabel: string;
  assignedTo: string | null;
  assignedToUsername: string | null;
  startedAt: string | null;
  endedAt: string | null;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
  firstResponseAt: string | null;
  responseDueAt: string;
  resolutionDueAt: string;
  responseSla: "met" | "breached" | "overdue" | "due";
  resolutionSla: "met" | "breached" | "overdue" | "due";
  slaState: "met" | "breached" | "overdue" | "on_track";
}

export interface ProblemReportMessage {
  id: string;
  reportId: string;
  authorId: string;
  authorUsername: string;
  body: string;
  internal: boolean;
  createdAt: string;
}

export type ProblemReportMutationResult =
  | { kind: "updated"; report: ProblemReportSummary }
  | { kind: "not_found" }
  | {
      kind: "conflict";
      reason:
        | "invalid_transition"
        | "missing_assignee"
        | "resolved"
        | "already_linked"
        | "already_dismissed"
        | "not_linked";
    }
  | { kind: "invalid_assignee" }
  | { kind: "invalid_priority" }
  | { kind: "incident_mismatch" };

export type CreateProblemReportResult =
  | { kind: "created"; report: ProblemReportSummary }
  | { kind: "invalid_category" | "invalid_campus" | "invalid_device" };

export type AddProblemReportMessageResult =
  | { kind: "created" }
  | { kind: "not_found" | "forbidden" | "resolved" };

export interface MonitoringAnalyticsFilters {
  from: Date;
  to: Date;
  fromDate: string;
  throughDate: string;
  campusId?: string;
  deviceId?: string;
  checkId?: string;
}

export interface MonitoringAnalyticsDevice {
  deviceId: string;
  deviceName: string;
  campusId: string;
  campusName: string;
  scheduledSamples: number;
  successSamples: number;
  failureSamples: number;
  unknownSamples: number;
  sampleSuccessRate: number | null;
  latencySamples: number;
  averageLatencyMs: number | null;
  p95LatencyMs: number | null;
  incidentsOpened: number;
  outageMinutes: number;
  reportsSubmitted: number;
  reportsResolved: number;
  averageFirstResponseMinutes: number | null;
  averageResolutionMinutes: number | null;
}

export interface MonitoringAnalyticsTotals {
  devices: number;
  scheduledSamples: number;
  successSamples: number;
  failureSamples: number;
  unknownSamples: number;
  sampleSuccessRate: number | null;
  incidentsOpened: number;
  outageMinutes: number;
  reportsSubmitted: number;
  reportsResolved: number;
  averageFirstResponseMinutes: number | null;
  averageResolutionMinutes: number | null;
}

export interface MonitoringAnalyticsDay {
  date: string;
  scheduledSamples: number;
  successSamples: number;
  failureSamples: number;
  unknownSamples: number;
  sampleSuccessRate: number | null;
  averageLatencyMs: number | null;
  p95LatencyMs: number | null;
}

export interface MonitoringAnalytics {
  fromDate: string;
  throughDate: string;
  dataThrough: string;
  generatedAt: string;
  totals: MonitoringAnalyticsTotals;
  devices: MonitoringAnalyticsDevice[];
  daily: MonitoringAnalyticsDay[];
}

export interface ObservationHistoryBucket {
  bucketStart: string;
  successSamples: number;
  failureSamples: number;
  unknownSamples: number;
  scheduledSamples: number;
  manualSamples: number;
  sampleCount: number;
  averageLatencyMs: number | null;
  p95LatencyMs: number | null;
}

export interface ObservationHistorySample {
  observedAt: string;
  checkId: string;
  checkKind: CheckSummary["kind"];
  result: "success" | "failure" | "unknown";
  source: "scheduled" | "manual";
  latencyMs: number | null;
  value: string | null;
  unit: string | null;
  detail: string | null;
}

export interface ObservationHistoryFilters {
  deviceId?: string;
  campusId?: string;
  checkId?: string;
  from: Date;
  through: Date;
  bucketSeconds: number;
}

export type ObservationHistoryResult =
  | { kind: "not_found" | "check_mismatch" }
  | {
      kind: "history";
      from: string;
      through: string;
      bucketSeconds: number;
      buckets: ObservationHistoryBucket[];
      samples: ObservationHistorySample[];
      samplesTruncated: boolean;
      incidents: ProblemReportIncidentLink[];
      incidentsTruncated: boolean;
    };

export interface CorrelationQueueFilters {
  from: Date;
  through: Date;
  fromDate: string;
  throughDate: string;
  campusId?: string;
  deviceId?: string;
  reportState?: ProblemReportState;
  incidentStatus?: IncidentStatus;
  incidentId?: string;
  view: "review" | "linked" | "incidents";
}

export interface CorrelationQueueReport {
  id: string;
  reference: string;
  subject: string;
  campusId: string;
  campusName: string;
  deviceId: string | null;
  deviceName: string | null;
  state: ProblemReportState;
  startedAt: string | null;
  endedAt: string | null;
  createdAt: string;
  linkedIncidents: ProblemReportIncidentLink[];
  suggestions: Array<IncidentSuggestion & { incident: ProblemReportIncidentLink }>;
}

export interface CorrelationQueue {
  view: CorrelationQueueFilters["view"];
  fromDate: string;
  throughDate: string;
  reports: CorrelationQueueReport[];
  incidentsWithoutReports: ProblemReportIncidentLink[];
  truncated: boolean;
}

export interface ProblemReportEvidence {
  report: ProblemReportSummary;
  incidents: Array<{
    incident: ProblemReportIncidentLink;
    linked: boolean;
    dismissed: boolean;
    suggestion: IncidentSuggestion | null;
  }>;
  history: ObservationHistoryBucket[];
  bucketSeconds: number | null;
  truncated: boolean;
  window: { from: string; through: string; note: string } | null;
}

export interface AppRepository {
  ready(): Promise<boolean>;
  userByUsername(username: string): Promise<(SafeUser & { passwordHash: string }) | null>;
  createSession(tokenHash: string, csrfHash: string, userId: string, expiresAt: Date): Promise<void>;
  session(tokenHash: string): Promise<StoredSession | null>;
  rotateSessionCsrf(tokenHash: string, csrfHash: string): Promise<void>;
  deleteSession(tokenHash: string): Promise<void>;
  listCampuses(): Promise<Campus[]>;
  createCampus(name: string, slug: string, timezone: string): Promise<Campus>;
  updateCampus(id: string, name: string, slug: string, timezone: string): Promise<Campus | null>;
  listDevices(): Promise<DeviceSummary[]>;
  createDevice(input: NewDevice): Promise<DeviceSummary>;
  updateDevice(id: string, input: NewDevice): Promise<DeviceSummary | null>;
  listChecks(deviceId: string): Promise<CheckSummary[]>;
  createCheck(deviceId: string, input: NewCheck): Promise<CheckSummary>;
  enqueueManualRun(checkId: string, userId: string): Promise<RunSummary | null>;
  getRun(runId: string): Promise<RunSummary | null>;
  overview(): Promise<Overview>;
  listIncidents(filters: IncidentFilters): Promise<IncidentSummary[]>;
  getIncident(incidentId: string): Promise<IncidentSummary | null>;
  incidentEvents(incidentId: string): Promise<IncidentEvent[]>;
  acknowledgeIncident(incidentId: string, actorId: string): Promise<IncidentMutationResult>;
  resolveIncident(
    incidentId: string,
    actorId: string,
    detail: string | null,
  ): Promise<IncidentMutationResult>;
  monitoringAnalytics(filters: MonitoringAnalyticsFilters): Promise<MonitoringAnalytics>;
  observationHistory(filters: ObservationHistoryFilters): Promise<ObservationHistoryResult>;
  correlationQueue(filters: CorrelationQueueFilters): Promise<CorrelationQueue>;
  problemReportEvidence(reportId: string): Promise<ProblemReportEvidence | null>;
  problemReportOptions(isStaff: boolean): Promise<ProblemReportOptions>;
  listProblemReports(
    reporterId: string | null,
    filters: ProblemReportFilters,
  ): Promise<ProblemReportSummary[]>;
  getProblemReport(
    reportId: string,
    reporterId: string | null,
  ): Promise<ProblemReportSummary | null>;
  problemReportIncidents(reportId: string): Promise<ProblemReportIncidentLink[]>;
  problemReportMessages(reportId: string, includeInternal: boolean): Promise<ProblemReportMessage[]>;
  createProblemReport(input: {
    reporterId: string;
    subject: string;
    description: string;
    categoryKey: string;
    campusId: string;
    deviceId: string | null;
    startedAt: Date | null;
    endedAt: Date | null;
  }): Promise<CreateProblemReportResult>;
  addProblemReportMessage(
    reportId: string,
    authorId: string,
    reporterId: string | null,
    body: string,
    internal: boolean,
  ): Promise<AddProblemReportMessageResult>;
  updateProblemReportState(
    reportId: string,
    actorId: string,
    state: ProblemReportState,
  ): Promise<ProblemReportMutationResult>;
  updateProblemReportPriority(
    reportId: string,
    actorId: string,
    priorityKey: string,
  ): Promise<ProblemReportMutationResult>;
  assignProblemReport(
    reportId: string,
    actorId: string,
    assignedTo: string | null,
  ): Promise<ProblemReportMutationResult>;
  linkProblemReportIncident(
    reportId: string,
    actorId: string,
    incidentId: string,
  ): Promise<ProblemReportMutationResult>;
  unlinkProblemReportIncident(
    reportId: string,
    actorId: string,
    incidentId: string,
  ): Promise<ProblemReportMutationResult>;
  dismissProblemReportIncident(
    reportId: string,
    actorId: string,
    incidentId: string,
  ): Promise<ProblemReportMutationResult>;
}

interface DeviceRow {
  id: string;
  campus_id: string;
  campus_name: string;
  name: string;
  hostname: string;
  location: string;
  model: string;
  is_fixture: boolean;
  checks: CheckHealth[] | null;
  last_observed_at: Date | null;
}

interface CheckRow {
  id: string;
  device_id: string;
  kind: CheckSummary["kind"];
  target: unknown;
  interval_seconds: number;
  timeout_ms: number;
  enabled: boolean;
  result: CheckSummary["lastResult"];
  observed_at: Date | null;
  latency_ms: number | null;
  value_text: string | null;
  unit: string | null;
  detail: string | null;
}

interface IncidentRow {
  id: string;
  check_id: string;
  check_kind: CheckSummary["kind"];
  device_id: string;
  device_name: string;
  device_hostname: string;
  campus_id: string;
  campus_name: string;
  status: IncidentStatus;
  opened_at: Date;
  acknowledged_at: Date | null;
  acknowledged_by: string | null;
  recovered_at: Date | null;
  resolved_at: Date | null;
  last_failure_at: Date;
}

interface IncidentEventRow {
  id: string;
  incident_id: string;
  event_type: string;
  detail: string | null;
  actor: string | null;
  created_at: Date;
}

interface ProblemReportRow {
  id: string;
  reference: string;
  reporter_id: string;
  reporter_username: string;
  subject: string;
  description: string;
  category_key: string;
  category_label: string;
  campus_id: string;
  campus_name: string;
  device_id: string | null;
  device_name: string | null;
  state: ProblemReportState;
  priority_key: string;
  priority_label: string;
  assigned_to: string | null;
  assigned_to_username: string | null;
  started_at: Date | null;
  ended_at: Date | null;
  created_at: Date;
  updated_at: Date;
  resolved_at: Date | null;
  first_response_at: Date | null;
  response_due_at: Date;
  resolution_due_at: Date;
  response_sla: ProblemReportSummary["responseSla"];
  resolution_sla: ProblemReportSummary["resolutionSla"];
  sla_state: ProblemReportSummary["slaState"];
}

interface ProblemReportMessageRow {
  id: string;
  report_id: string;
  author_id: string;
  author_username: string;
  body: string;
  internal: boolean;
  created_at: Date;
}

interface MonitoringAnalyticsDeviceRow {
  device_id: string;
  device_name: string;
  campus_id: string;
  campus_name: string;
  scheduled_samples: number;
  success_samples: number;
  failure_samples: number;
  unknown_samples: number;
  latency_samples: number;
  average_latency_ms: number | null;
  p95_latency_ms: number | null;
  incidents_opened: number;
  outage_minutes: number;
  reports_submitted: number;
  reports_resolved: number;
  average_first_response_minutes: number | null;
  average_resolution_minutes: number | null;
}

interface MonitoringAnalyticsDayRow {
  date: string;
  scheduled_samples: number;
  success_samples: number;
  failure_samples: number;
  unknown_samples: number;
  average_latency_ms: number | null;
  p95_latency_ms: number | null;
}

interface MonitoringAnalyticsReportTotalsRow {
  reports_submitted: number;
  reports_resolved: number;
  average_first_response_minutes: number | null;
  average_resolution_minutes: number | null;
}

function mapProblemReport(row: ProblemReportRow): ProblemReportSummary {
  return {
    id: row.id,
    reference: row.reference,
    reporterId: row.reporter_id,
    reporterUsername: row.reporter_username,
    subject: row.subject,
    description: row.description,
    categoryKey: row.category_key,
    categoryLabel: row.category_label,
    campusId: row.campus_id,
    campusName: row.campus_name,
    deviceId: row.device_id,
    deviceName: row.device_name,
    state: row.state,
    priorityKey: row.priority_key,
    priorityLabel: row.priority_label,
    assignedTo: row.assigned_to,
    assignedToUsername: row.assigned_to_username,
    startedAt: row.started_at?.toISOString() ?? null,
    endedAt: row.ended_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    resolvedAt: row.resolved_at?.toISOString() ?? null,
    firstResponseAt: row.first_response_at?.toISOString() ?? null,
    responseDueAt: row.response_due_at.toISOString(),
    resolutionDueAt: row.resolution_due_at.toISOString(),
    responseSla: row.response_sla,
    resolutionSla: row.resolution_sla,
    slaState: row.sla_state,
  };
}

const problemReportTransitions: Record<ProblemReportState, readonly ProblemReportState[]> = {
  open: ["assigned", "in_progress", "waiting_reporter", "awaiting_verification", "resolved"],
  assigned: ["in_progress", "waiting_reporter", "awaiting_verification", "resolved"],
  in_progress: ["waiting_reporter", "awaiting_verification", "resolved"],
  waiting_reporter: ["in_progress", "awaiting_verification", "resolved"],
  awaiting_verification: ["in_progress", "resolved"],
  resolved: ["open"],
};

const problemReportSelect = `
  SELECT r.id, r.reference, r.reporter_id, reporter.username AS reporter_username,
    r.subject, r.description, r.category_key, category.label AS category_label,
    r.campus_id, campus.name AS campus_name, r.device_id, device.name AS device_name,
    r.state, r.priority_key, priority.label AS priority_label,
    r.assigned_to, assignee.username AS assigned_to_username, r.started_at, r.ended_at,
    r.created_at, r.updated_at, r.resolved_at, r.first_response_at,
    r.response_due_at, r.resolution_due_at,
    CASE
      WHEN r.first_response_at IS NOT NULL AND r.first_response_at <= r.response_due_at THEN 'met'
      WHEN r.first_response_at IS NOT NULL THEN 'breached'
      WHEN now() > r.response_due_at THEN 'overdue'
      ELSE 'due'
    END AS response_sla,
    CASE
      WHEN r.resolved_at IS NOT NULL AND r.resolved_at <= r.resolution_due_at THEN 'met'
      WHEN r.resolved_at IS NOT NULL THEN 'breached'
      WHEN now() > r.resolution_due_at THEN 'overdue'
      ELSE 'due'
    END AS resolution_sla,
    CASE
      WHEN (r.first_response_at IS NOT NULL AND r.first_response_at > r.response_due_at)
        OR (r.resolved_at IS NOT NULL AND r.resolved_at > r.resolution_due_at) THEN 'breached'
      WHEN (r.first_response_at IS NULL AND now() > r.response_due_at)
        OR (r.resolved_at IS NULL AND now() > r.resolution_due_at) THEN 'overdue'
      WHEN r.resolved_at IS NOT NULL THEN 'met'
      ELSE 'on_track'
    END AS sla_state
  FROM problem_reports r
  JOIN users reporter ON reporter.id = r.reporter_id
  JOIN problem_report_categories category ON category.key = r.category_key
  JOIN campuses campus ON campus.id = r.campus_id
  LEFT JOIN devices device ON device.id = r.device_id
  JOIN problem_report_priorities priority ON priority.key = r.priority_key
  LEFT JOIN users assignee ON assignee.id = r.assigned_to
`;

function mapIncident(row: IncidentRow): IncidentSummary {
  return {
    id: row.id,
    checkId: row.check_id,
    checkKind: row.check_kind,
    deviceId: row.device_id,
    deviceName: row.device_name,
    deviceHostname: row.device_hostname,
    campusId: row.campus_id,
    campusName: row.campus_name,
    status: row.status,
    openedAt: row.opened_at.toISOString(),
    acknowledgedAt: row.acknowledged_at?.toISOString() ?? null,
    acknowledgedBy: row.acknowledged_by,
    recoveredAt: row.recovered_at?.toISOString() ?? null,
    resolvedAt: row.resolved_at?.toISOString() ?? null,
    lastFailureAt: row.last_failure_at.toISOString(),
  };
}

function sampleSuccessRate(successes: number, failures: number): number | null {
  const knownSamples = successes + failures;
  return knownSamples === 0 ? null : successes / knownSamples;
}

interface ProblemReportIncidentLinkRow {
  id: string;
  status: IncidentStatus;
  opened_at: Date;
  recovered_at: Date | null;
  resolved_at: Date | null;
  device_id: string;
  device_name: string;
  campus_id: string;
  campus_name: string;
  check_kind: CheckSummary["kind"];
  last_failure_at: Date;
}

function mapProblemReportIncidentLink(
  row: ProblemReportIncidentLinkRow,
): ProblemReportIncidentLink {
  return {
    id: row.id,
    status: row.status,
    openedAt: row.opened_at.toISOString(),
    recoveredAt: row.recovered_at?.toISOString() ?? null,
    resolvedAt: row.resolved_at?.toISOString() ?? null,
    deviceId: row.device_id,
    deviceName: row.device_name,
    campusId: row.campus_id,
    campusName: row.campus_name,
    checkKind: row.check_kind,
    lastFailureAt: row.last_failure_at.toISOString(),
  };
}

function mapJsonProblemReportIncident(
  incident: ProblemReportIncidentLink,
): ProblemReportIncidentLink {
  return {
    ...incident,
    openedAt: new Date(incident.openedAt).toISOString(),
    recoveredAt: incident.recoveredAt ? new Date(incident.recoveredAt).toISOString() : null,
    resolvedAt: incident.resolvedAt ? new Date(incident.resolvedAt).toISOString() : null,
    lastFailureAt: new Date(incident.lastFailureAt).toISOString(),
  };
}

function mapDevice(row: DeviceRow, now = new Date()): DeviceSummary {
  const checks = row.checks ?? [];
  return {
    id: row.id,
    campusId: row.campus_id,
    campusName: row.campus_name,
    name: row.name,
    hostname: row.hostname,
    location: row.location,
    model: row.model,
    fixture: row.is_fixture,
    health: aggregateDeviceHealth(
      checks.map((check) => ({
        ...check,
        observedAt: check.observedAt ? new Date(check.observedAt) : null,
      })),
      now,
    ),
    checkCount: checks.length,
    lastObservedAt: row.last_observed_at?.toISOString() ?? null,
  };
}

export class PostgresRepository implements AppRepository {
  constructor(private readonly sql: Sql) {}

  async ready(): Promise<boolean> {
    await this.sql`SELECT 1`;
    return true;
  }

  async userByUsername(username: string) {
    const rows = await this.sql<
      (SafeUser & { password_hash: string })[]
    >`SELECT id, username, role, password_hash FROM users WHERE username = ${username} AND disabled_at IS NULL`;
    const row = rows[0];
    return row
      ? { id: row.id, username: row.username, role: row.role, passwordHash: row.password_hash }
      : null;
  }

  async createSession(tokenHash: string, csrfHash: string, userId: string, expiresAt: Date) {
    await this.sql`
      INSERT INTO sessions (token_hash, csrf_hash, user_id, expires_at)
      VALUES (${tokenHash}, ${csrfHash}, ${userId}, ${expiresAt})
    `;
  }

  async session(tokenHash: string): Promise<StoredSession | null> {
    const rows = await this.sql<
      (SafeUser & { csrf_hash: string })[]
    >`
      SELECT u.id, u.username, u.role, s.csrf_hash
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ${tokenHash}
        AND s.expires_at > now()
        AND u.disabled_at IS NULL
    `;
    const row = rows[0];
    return row
      ? {
          csrfHash: row.csrf_hash,
          user: { id: row.id, username: row.username, role: row.role },
        }
      : null;
  }

  async rotateSessionCsrf(tokenHash: string, csrfHash: string) {
    await this.sql`
      UPDATE sessions SET csrf_hash = ${csrfHash}
      WHERE token_hash = ${tokenHash} AND expires_at > now()
    `;
  }

  async deleteSession(tokenHash: string) {
    await this.sql`DELETE FROM sessions WHERE token_hash = ${tokenHash}`;
  }

  async listCampuses(): Promise<Campus[]> {
    return await this.sql<Campus[]>`
      SELECT id, name, slug, timezone FROM campuses ORDER BY name
    `;
  }

  async createCampus(name: string, slug: string, timezone: string): Promise<Campus> {
    const rows = await this.sql<Campus[]>`
      INSERT INTO campuses (name, slug, timezone)
      VALUES (${name}, ${slug}, ${timezone})
      RETURNING id, name, slug, timezone
    `;
    return rows[0]!;
  }

  async updateCampus(id: string, name: string, slug: string, timezone: string): Promise<Campus | null> {
    const rows = await this.sql<Campus[]>`
      UPDATE campuses
      SET name = ${name}, slug = ${slug}, timezone = ${timezone}
      WHERE id = ${id}
      RETURNING id, name, slug, timezone
    `;
    return rows[0] ?? null;
  }

  private async deviceRows(): Promise<DeviceRow[]> {
    return await this.sql<DeviceRow[]>`
      SELECT
        d.id, d.campus_id, c.name AS campus_name, d.name, d.hostname,
        d.location, d.model, d.is_fixture,
        COALESCE(
          jsonb_agg(
            jsonb_build_object(
              'enabled', checks.enabled,
              'lastResult', latest.result,
              'observedAt', latest.observed_at,
              'intervalSeconds', checks.interval_seconds
            ) ORDER BY checks.created_at
          ) FILTER (WHERE checks.id IS NOT NULL),
          '[]'::jsonb
        ) AS checks,
        max(latest.observed_at) AS last_observed_at
      FROM devices d
      JOIN campuses c ON c.id = d.campus_id
      LEFT JOIN checks ON checks.device_id = d.id
      LEFT JOIN LATERAL (
        SELECT result, observed_at
        FROM observations
        WHERE check_id = checks.id
        ORDER BY observed_at DESC
        LIMIT 1
      ) latest ON true
      GROUP BY d.id, c.name
      ORDER BY d.name
    `;
  }

  async listDevices(): Promise<DeviceSummary[]> {
    const now = new Date();
    return (await this.deviceRows()).map((row) => mapDevice(row, now));
  }

  async createDevice(input: NewDevice): Promise<DeviceSummary> {
    const rows = await this.sql<DeviceRow[]>`
      WITH created AS (
        INSERT INTO devices (campus_id, name, hostname, location, model, is_fixture)
        VALUES (
          ${input.campusId}, ${input.name}, ${input.hostname},
          ${input.location ?? ""}, ${input.model ?? ""}, ${input.fixture ?? false}
        )
        RETURNING *
      )
      SELECT d.id, d.campus_id, c.name AS campus_name, d.name, d.hostname,
        d.location, d.model, d.is_fixture, '[]'::jsonb AS checks,
        NULL::timestamptz AS last_observed_at
      FROM created d JOIN campuses c ON c.id = d.campus_id
    `;
    return mapDevice(rows[0]!);
  }

  async updateDevice(id: string, input: NewDevice): Promise<DeviceSummary | null> {
    const rows = await this.sql<{ id: string }[]>`
      UPDATE devices
      SET campus_id = ${input.campusId},
        name = ${input.name},
        hostname = ${input.hostname},
        location = ${input.location ?? ""},
        model = ${input.model ?? ""},
        is_fixture = ${input.fixture ?? false}
      WHERE id = ${id}
      RETURNING id
    `;
    if (!rows[0]) return null;
    return (await this.listDevices()).find((device) => device.id === id) ?? null;
  }

  async listChecks(deviceId: string): Promise<CheckSummary[]> {
    const rows = await this.sql<CheckRow[]>`
      SELECT c.id, c.device_id, c.kind, c.target, c.interval_seconds,
        c.timeout_ms, c.enabled, o.result, o.observed_at, o.latency_ms,
        o.value_text, o.unit, o.detail
      FROM checks c
      LEFT JOIN LATERAL (
        SELECT result, observed_at, latency_ms, value_text, unit, detail
        FROM observations
        WHERE check_id = c.id
        ORDER BY observed_at DESC
        LIMIT 1
      ) o ON true
      WHERE c.device_id = ${deviceId}
      ORDER BY c.created_at
    `;
    return rows.map((row) => ({
      id: row.id,
      deviceId: row.device_id,
      kind: row.kind,
      target: parseProbeTarget(row.target, row.kind),
      intervalSeconds: row.interval_seconds,
      timeoutMs: row.timeout_ms,
      enabled: row.enabled,
      lastResult: row.result,
      lastObservedAt: row.observed_at?.toISOString() ?? null,
      latencyMs: row.latency_ms,
      value: row.value_text,
      unit: row.unit,
      detail: row.detail,
    }));
  }

  async createCheck(deviceId: string, input: NewCheck): Promise<CheckSummary> {
    const rows = await this.sql<
      {
        id: string;
        device_id: string;
        kind: CheckSummary["kind"];
        target: unknown;
        interval_seconds: number;
        timeout_ms: number;
        enabled: boolean;
      }[]
    >`
      INSERT INTO checks (device_id, kind, target, interval_seconds, timeout_ms)
      VALUES (
        ${deviceId}, ${input.kind}, ${JSON.stringify(input.target)}::jsonb,
        ${input.intervalSeconds}, ${input.timeoutMs}
      )
      RETURNING id, device_id, kind, target, interval_seconds, timeout_ms, enabled
    `;
    const row = rows[0]!;
    return {
      id: row.id,
      deviceId: row.device_id,
      kind: row.kind,
      target: parseProbeTarget(row.target, row.kind),
      intervalSeconds: row.interval_seconds,
      timeoutMs: row.timeout_ms,
      enabled: row.enabled,
      lastResult: null,
      lastObservedAt: null,
      latencyMs: null,
      value: null,
      unit: null,
      detail: null,
    };
  }

  async enqueueManualRun(checkId: string, userId: string): Promise<RunSummary | null> {
    const rows = await this.sql<RunRow[]>`
      INSERT INTO check_runs (check_id, requested_by, source, status)
      SELECT id, ${userId}, 'manual', 'queued'
      FROM checks
      WHERE id = ${checkId} AND enabled
      ON CONFLICT (check_id) WHERE status IN ('queued', 'running') DO NOTHING
      RETURNING id, check_id, status, source, queued_at, completed_at
    `;
    const row = rows[0];
    return row ? mapRun(row) : null;
  }

  async getRun(runId: string): Promise<RunSummary | null> {
    const rows = await this.sql<RunRow[]>`
      SELECT r.id, r.check_id, r.status, r.source, r.queued_at, r.completed_at,
        o.result, o.latency_ms, o.value_text, o.unit, o.detail
      FROM check_runs r
      LEFT JOIN observations o ON o.run_id = r.id
      WHERE r.id = ${runId}
    `;
    return rows[0] ? mapRun(rows[0]) : null;
  }

  async overview(): Promise<Overview> {
    const devices = await this.listDevices();
    const [incidents, heartbeats] = await Promise.all([
      this.sql<{ count: number }[]>`
        SELECT count(*)::integer AS count FROM incidents
        WHERE status IN ('open', 'acknowledged', 'recovered')
      `,
      this.sql<{ heartbeat_at: Date; last_successful_cycle_at: Date | null }[]>`
        SELECT heartbeat_at, last_successful_cycle_at
        FROM worker_heartbeat ORDER BY heartbeat_at DESC LIMIT 1
      `,
    ]);
    const heartbeat = heartbeats[0];
    const workerOnline =
      heartbeat && Date.now() - heartbeat.heartbeat_at.getTime() < 45_000;
    const totals: Record<HealthState, number> = {
      healthy: 0,
      degraded: 0,
      failing: 0,
      unknown: 0,
    };
    for (const device of devices) totals[device.health]++;

    return {
      totals,
      activeIncidents: incidents[0]?.count ?? 0,
      devices,
      worker: {
        status: workerOnline ? "online" : heartbeat ? "offline" : "unknown",
        heartbeatAt: heartbeat?.heartbeat_at.toISOString() ?? null,
        lastSuccessfulCycleAt: heartbeat?.last_successful_cycle_at?.toISOString() ?? null,
      },
      generatedAt: new Date().toISOString(),
    };
  }

  async listIncidents(filters: IncidentFilters): Promise<IncidentSummary[]> {
    const status = filters.status ?? null;
    const campusId = filters.campusId ?? null;
    const deviceId = filters.deviceId ?? null;
    const rows = await this.sql<IncidentRow[]>`
      SELECT i.id, i.check_id, ch.kind AS check_kind,
        d.id AS device_id, d.name AS device_name, d.hostname AS device_hostname,
        cp.id AS campus_id, cp.name AS campus_name, i.status, i.opened_at,
        i.acknowledged_at, acknowledged_user.username AS acknowledged_by,
        i.recovered_at, i.resolved_at, i.last_failure_at
      FROM incidents i
      JOIN checks ch ON ch.id = i.check_id
      JOIN devices d ON d.id = ch.device_id
      JOIN campuses cp ON cp.id = d.campus_id
      LEFT JOIN users acknowledged_user ON acknowledged_user.id = i.acknowledged_by
      WHERE (${status}::text IS NULL OR i.status = ${status})
        AND (${campusId}::uuid IS NULL OR cp.id = ${campusId})
        AND (${deviceId}::uuid IS NULL OR d.id = ${deviceId})
      ORDER BY CASE i.status
        WHEN 'open' THEN 0
        WHEN 'acknowledged' THEN 1
        WHEN 'recovered' THEN 2
        ELSE 3
      END, i.last_failure_at DESC
      LIMIT 200
    `;
    return rows.map(mapIncident);
  }

  async getIncident(incidentId: string): Promise<IncidentSummary | null> {
    const rows = await this.sql<IncidentRow[]>`
      SELECT i.id, i.check_id, ch.kind AS check_kind,
        d.id AS device_id, d.name AS device_name, d.hostname AS device_hostname,
        cp.id AS campus_id, cp.name AS campus_name, i.status, i.opened_at,
        i.acknowledged_at, acknowledged_user.username AS acknowledged_by,
        i.recovered_at, i.resolved_at, i.last_failure_at
      FROM incidents i
      JOIN checks ch ON ch.id = i.check_id
      JOIN devices d ON d.id = ch.device_id
      JOIN campuses cp ON cp.id = d.campus_id
      LEFT JOIN users acknowledged_user ON acknowledged_user.id = i.acknowledged_by
      WHERE i.id = ${incidentId}
    `;
    return rows[0] ? mapIncident(rows[0]) : null;
  }

  async incidentEvents(incidentId: string): Promise<IncidentEvent[]> {
    const rows = await this.sql<IncidentEventRow[]>`
      SELECT e.id, e.incident_id, e.event_type, e.detail,
        u.username AS actor, e.created_at
      FROM incident_events e
      LEFT JOIN users u ON u.id = e.actor_id
      WHERE e.incident_id = ${incidentId}
      ORDER BY e.created_at, e.id
    `;
    return rows.map((row) => ({
      id: row.id,
      incidentId: row.incident_id,
      eventType: row.event_type,
      detail: row.detail,
      actor: row.actor,
      createdAt: row.created_at.toISOString(),
    }));
  }

  acknowledgeIncident(incidentId: string, actorId: string) {
    return this.transitionIncident(
      incidentId,
      actorId,
      "acknowledge",
      "Incident acknowledged",
    );
  }

  resolveIncident(incidentId: string, actorId: string, detail: string | null) {
    return this.transitionIncident(
      incidentId,
      actorId,
      "resolve",
      detail?.trim() || "Incident manually resolved",
    );
  }

  private async transitionIncident(
    incidentId: string,
    actorId: string,
    action: "acknowledge" | "resolve",
    detail: string,
  ): Promise<IncidentMutationResult> {
    const outcome = await this.sql.begin(async (transaction) => {
      const rows = await transaction<{ status: IncidentStatus }[]>`
        SELECT status FROM incidents WHERE id = ${incidentId} FOR UPDATE
      `;
      const current = rows[0];
      if (!current) return { kind: "not_found" as const };

      if (
        (action === "acknowledge" && current.status !== "open") ||
        (action === "resolve" && current.status === "resolved")
      ) {
        return { kind: "conflict" as const, currentStatus: current.status };
      }

      if (action === "acknowledge") {
        await transaction`
          UPDATE incidents
          SET status = 'acknowledged', acknowledged_at = now(), acknowledged_by = ${actorId}
          WHERE id = ${incidentId}
        `;
      } else {
        await transaction`
          UPDATE incidents SET status = 'resolved', resolved_at = now()
          WHERE id = ${incidentId}
        `;
      }

      const eventType = action === "acknowledge" ? "acknowledged" : "resolved";
      await transaction`
        INSERT INTO incident_events (incident_id, actor_id, event_type, detail)
        VALUES (${incidentId}, ${actorId}, ${eventType}, ${detail})
      `;
      await transaction`
        INSERT INTO audit_log (actor_id, action, entity_type, entity_id)
        VALUES (${actorId}, ${`incident.${action}`}, 'incident', ${incidentId})
      `;
      return { kind: "updated" as const };
    });

    if (outcome.kind !== "updated") return outcome;
    const incident = await this.getIncident(incidentId);
    return incident ? { kind: "updated", incident } : { kind: "not_found" };
  }

  async monitoringAnalytics(
    filters: MonitoringAnalyticsFilters,
  ): Promise<MonitoringAnalytics> {
    const campusId = filters.campusId ?? null;
    const deviceId = filters.deviceId ?? null;
    const checkId = filters.checkId ?? null;
    const [deviceRows, reportTotalsRows, dailyRows] = await Promise.all([
      this.sql<MonitoringAnalyticsDeviceRow[]>`
        WITH filtered_devices AS (
          SELECT d.id, d.name, d.campus_id, c.name AS campus_name
          FROM devices d
          JOIN campuses c ON c.id = d.campus_id
          WHERE (${campusId}::uuid IS NULL OR d.campus_id = ${campusId}::uuid)
            AND (${deviceId}::uuid IS NULL OR d.id = ${deviceId}::uuid)
        ),
        observation_stats AS (
          SELECT ch.device_id,
            count(*)::int AS scheduled_samples,
            count(*) FILTER (WHERE o.result = 'success')::int AS success_samples,
            count(*) FILTER (WHERE o.result = 'failure')::int AS failure_samples,
            count(*) FILTER (WHERE o.result = 'unknown')::int AS unknown_samples,
            count(o.latency_ms)::int AS latency_samples,
            avg(o.latency_ms)::float8 AS average_latency_ms,
            percentile_cont(0.95) WITHIN GROUP (ORDER BY o.latency_ms)
              FILTER (WHERE o.latency_ms IS NOT NULL) AS p95_latency_ms
          FROM observations o
          JOIN checks ch ON ch.id = o.check_id
          JOIN filtered_devices fd ON fd.id = ch.device_id
          WHERE o.source = 'scheduled'
            AND o.observed_at >= ${filters.from}
            AND o.observed_at < ${filters.to}
            AND (${checkId}::uuid IS NULL OR ch.id = ${checkId}::uuid)
          GROUP BY ch.device_id
        ),
        incident_stats AS (
          SELECT ch.device_id,
            count(*) FILTER (
              WHERE incident.opened_at >= ${filters.from}
                AND incident.opened_at < ${filters.to}
            )::int AS incidents_opened,
            coalesce(sum(greatest(
              0.0,
              extract(epoch FROM (
                least(
                  coalesce(incident.recovered_at, incident.resolved_at, ${filters.to}),
                  ${filters.to}
                ) - greatest(incident.opened_at, ${filters.from})
              )) / 60.0
            )), 0)::float8 AS outage_minutes
          FROM incidents incident
          JOIN checks ch ON ch.id = incident.check_id
          JOIN filtered_devices fd ON fd.id = ch.device_id
          WHERE incident.opened_at < ${filters.to}
            AND coalesce(incident.recovered_at, incident.resolved_at, ${filters.to}) > ${filters.from}
            AND (${checkId}::uuid IS NULL OR incident.check_id = ${checkId}::uuid)
          GROUP BY ch.device_id
        ),
        report_stats AS (
          SELECT report.device_id,
            count(*)::int AS reports_submitted,
            count(*) FILTER (
              WHERE report.resolved_at IS NOT NULL
                AND report.resolved_at < ${filters.to}
            )::int AS reports_resolved,
            (avg(extract(epoch FROM (report.first_response_at - report.created_at)) / 60.0)
              FILTER (
                WHERE report.first_response_at IS NOT NULL
                  AND report.first_response_at < ${filters.to}
              ))::float8 AS average_first_response_minutes,
            (avg(extract(epoch FROM (report.resolved_at - report.created_at)) / 60.0)
              FILTER (
                WHERE report.resolved_at IS NOT NULL
                  AND report.resolved_at < ${filters.to}
              ))::float8 AS average_resolution_minutes
          FROM problem_reports report
          JOIN filtered_devices fd ON fd.id = report.device_id
          WHERE report.created_at >= ${filters.from}
            AND report.created_at < ${filters.to}
          GROUP BY report.device_id
        )
        SELECT fd.id AS device_id, fd.name AS device_name,
          fd.campus_id, fd.campus_name,
          coalesce(observation.scheduled_samples, 0)::int AS scheduled_samples,
          coalesce(observation.success_samples, 0)::int AS success_samples,
          coalesce(observation.failure_samples, 0)::int AS failure_samples,
          coalesce(observation.unknown_samples, 0)::int AS unknown_samples,
           CASE WHEN ${checkId}::uuid IS NULL THEN 0
             ELSE coalesce(observation.latency_samples, 0)::int END AS latency_samples,
           CASE WHEN ${checkId}::uuid IS NULL THEN NULL
             ELSE observation.average_latency_ms END AS average_latency_ms,
           CASE WHEN ${checkId}::uuid IS NULL THEN NULL
             ELSE observation.p95_latency_ms END AS p95_latency_ms,
          coalesce(incident.incidents_opened, 0)::int AS incidents_opened,
          coalesce(incident.outage_minutes, 0)::float8 AS outage_minutes,
          coalesce(report.reports_submitted, 0)::int AS reports_submitted,
          coalesce(report.reports_resolved, 0)::int AS reports_resolved,
          report.average_first_response_minutes,
          report.average_resolution_minutes
        FROM filtered_devices fd
        LEFT JOIN observation_stats observation ON observation.device_id = fd.id
        LEFT JOIN incident_stats incident ON incident.device_id = fd.id
        LEFT JOIN report_stats report ON report.device_id = fd.id
        ORDER BY fd.campus_name, fd.name
      `,
      this.sql<MonitoringAnalyticsReportTotalsRow[]>`
        SELECT count(*)::int AS reports_submitted,
          count(*) FILTER (
            WHERE report.resolved_at IS NOT NULL
              AND report.resolved_at < ${filters.to}
          )::int AS reports_resolved,
          (avg(extract(epoch FROM (report.first_response_at - report.created_at)) / 60.0)
            FILTER (
              WHERE report.first_response_at IS NOT NULL
                AND report.first_response_at < ${filters.to}
            ))::float8 AS average_first_response_minutes,
          (avg(extract(epoch FROM (report.resolved_at - report.created_at)) / 60.0)
            FILTER (
              WHERE report.resolved_at IS NOT NULL
                AND report.resolved_at < ${filters.to}
            ))::float8 AS average_resolution_minutes
        FROM problem_reports report
        WHERE report.created_at >= ${filters.from}
          AND report.created_at < ${filters.to}
          AND (${campusId}::uuid IS NULL OR report.campus_id = ${campusId}::uuid)
          AND (${deviceId}::uuid IS NULL OR report.device_id = ${deviceId}::uuid)
      `,
      this.sql<MonitoringAnalyticsDayRow[]>`
        WITH calendar_days AS (
          SELECT to_char(days.day, 'YYYY-MM-DD') AS date
          FROM generate_series(
            ${filters.fromDate}::date,
            ${filters.throughDate}::date,
            interval '1 day'
          ) AS days(day)
        ),
        daily_observations AS (
          SELECT to_char(o.observed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS date,
            count(*)::int AS scheduled_samples,
            count(*) FILTER (WHERE o.result = 'success')::int AS success_samples,
            count(*) FILTER (WHERE o.result = 'failure')::int AS failure_samples,
            count(*) FILTER (WHERE o.result = 'unknown')::int AS unknown_samples,
            avg(o.latency_ms)::float8 AS average_latency_ms,
            percentile_cont(0.95) WITHIN GROUP (ORDER BY o.latency_ms)
              FILTER (WHERE o.latency_ms IS NOT NULL) AS p95_latency_ms
          FROM observations o
          JOIN checks ch ON ch.id = o.check_id
          JOIN devices d ON d.id = ch.device_id
          WHERE o.source = 'scheduled'
            AND o.observed_at >= ${filters.from}
            AND o.observed_at < ${filters.to}
            AND (${campusId}::uuid IS NULL OR d.campus_id = ${campusId}::uuid)
            AND (${deviceId}::uuid IS NULL OR d.id = ${deviceId}::uuid)
            AND (${checkId}::uuid IS NULL OR ch.id = ${checkId}::uuid)
          GROUP BY 1
        )
        SELECT calendar.date,
          coalesce(observation.scheduled_samples, 0)::int AS scheduled_samples,
          coalesce(observation.success_samples, 0)::int AS success_samples,
          coalesce(observation.failure_samples, 0)::int AS failure_samples,
          coalesce(observation.unknown_samples, 0)::int AS unknown_samples,
          CASE WHEN ${checkId}::uuid IS NULL THEN NULL
            ELSE observation.average_latency_ms END AS average_latency_ms,
          CASE WHEN ${checkId}::uuid IS NULL THEN NULL
            ELSE observation.p95_latency_ms END AS p95_latency_ms
        FROM calendar_days calendar
        LEFT JOIN daily_observations observation USING (date)
        ORDER BY calendar.date
      `,
    ]);

    const devices = deviceRows.map((row): MonitoringAnalyticsDevice => ({
      deviceId: row.device_id,
      deviceName: row.device_name,
      campusId: row.campus_id,
      campusName: row.campus_name,
      scheduledSamples: row.scheduled_samples,
      successSamples: row.success_samples,
      failureSamples: row.failure_samples,
      unknownSamples: row.unknown_samples,
      sampleSuccessRate: sampleSuccessRate(row.success_samples, row.failure_samples),
      latencySamples: row.latency_samples,
      averageLatencyMs: row.average_latency_ms,
      p95LatencyMs: row.p95_latency_ms,
      incidentsOpened: row.incidents_opened,
      outageMinutes: row.outage_minutes,
      reportsSubmitted: row.reports_submitted,
      reportsResolved: row.reports_resolved,
      averageFirstResponseMinutes: row.average_first_response_minutes,
      averageResolutionMinutes: row.average_resolution_minutes,
    }));
    const reportTotals = reportTotalsRows[0]!;
    const successSamples = devices.reduce((total, device) => total + device.successSamples, 0);
    const failureSamples = devices.reduce((total, device) => total + device.failureSamples, 0);
    const daily = dailyRows.map((row): MonitoringAnalyticsDay => ({
      date: row.date,
      scheduledSamples: row.scheduled_samples,
      successSamples: row.success_samples,
      failureSamples: row.failure_samples,
      unknownSamples: row.unknown_samples,
      sampleSuccessRate: sampleSuccessRate(row.success_samples, row.failure_samples),
      averageLatencyMs: row.average_latency_ms,
      p95LatencyMs: row.p95_latency_ms,
    }));

    return {
      fromDate: filters.fromDate,
      throughDate: filters.throughDate,
      dataThrough: filters.to.toISOString(),
      generatedAt: new Date().toISOString(),
      totals: {
        devices: devices.length,
        scheduledSamples: devices.reduce((total, device) => total + device.scheduledSamples, 0),
        successSamples,
        failureSamples,
        unknownSamples: devices.reduce((total, device) => total + device.unknownSamples, 0),
        sampleSuccessRate: sampleSuccessRate(successSamples, failureSamples),
        incidentsOpened: devices.reduce((total, device) => total + device.incidentsOpened, 0),
        outageMinutes: devices.reduce((total, device) => total + device.outageMinutes, 0),
        reportsSubmitted: reportTotals.reports_submitted,
        reportsResolved: reportTotals.reports_resolved,
        averageFirstResponseMinutes: reportTotals.average_first_response_minutes,
        averageResolutionMinutes: reportTotals.average_resolution_minutes,
      },
      devices,
      daily,
    };
  }

  async observationHistory(
    filters: ObservationHistoryFilters,
  ): Promise<ObservationHistoryResult> {
    if (!filters.deviceId && !filters.campusId) return { kind: "not_found" };
    if (filters.deviceId) {
      const devices = await this.sql<{ id: string }[]>`
        SELECT id FROM devices WHERE id = ${filters.deviceId}
          AND (${filters.campusId ?? null}::uuid IS NULL OR campus_id = ${filters.campusId ?? null}::uuid)
      `;
      if (!devices[0]) return { kind: "not_found" };
    } else {
      const campuses = await this.sql<{ id: string }[]>`
        SELECT id FROM campuses WHERE id = ${filters.campusId!}
      `;
      if (!campuses[0]) return { kind: "not_found" };
    }
    if (filters.checkId) {
      const checks = await this.sql<{ id: string }[]>`
        SELECT id FROM checks
        WHERE id = ${filters.checkId}
          AND device_id = ${filters.deviceId ?? null}::uuid
      `;
      if (!checks[0]) return { kind: "check_mismatch" };
    }

    const rows = await this.sql<{
      bucket_start: Date;
      success_samples: number;
      failure_samples: number;
      unknown_samples: number;
      scheduled_samples: number;
      manual_samples: number;
      sample_count: number;
      average_latency_ms: number | null;
      p95_latency_ms: number | null;
    }[]>`
      WITH observed AS (
        SELECT
          to_timestamp(
            floor(extract(epoch FROM o.observed_at) / ${filters.bucketSeconds})
              * ${filters.bucketSeconds}
          ) AS bucket_start,
          count(*) FILTER (WHERE o.result = 'success')::int AS success_samples,
          count(*) FILTER (WHERE o.result = 'failure')::int AS failure_samples,
          count(*) FILTER (WHERE o.result = 'unknown')::int AS unknown_samples,
          count(*) FILTER (WHERE o.source = 'scheduled')::int AS scheduled_samples,
          count(*) FILTER (WHERE o.source = 'manual')::int AS manual_samples,
          count(*)::int AS sample_count,
          avg(o.latency_ms)::float8 AS average_latency_ms,
          percentile_cont(0.95) WITHIN GROUP (ORDER BY o.latency_ms)
            FILTER (WHERE o.latency_ms IS NOT NULL)::float8 AS p95_latency_ms
        FROM observations o
        JOIN checks ch ON ch.id = o.check_id
        JOIN devices d ON d.id = ch.device_id
        WHERE (${filters.deviceId ?? null}::uuid IS NULL OR d.id = ${filters.deviceId ?? null}::uuid)
          AND (${filters.campusId ?? null}::uuid IS NULL OR d.campus_id = ${filters.campusId ?? null}::uuid)
          AND (${filters.checkId ?? null}::uuid IS NULL OR ch.id = ${filters.checkId ?? null}::uuid)
          AND o.observed_at >= ${filters.from}
          AND o.observed_at < ${filters.through}
        GROUP BY 1
      ),
      bucket_series AS (
        SELECT generate_series(
          to_timestamp(
            floor(extract(epoch FROM ${filters.from}) / ${filters.bucketSeconds})
              * ${filters.bucketSeconds}
          ),
          to_timestamp(
            floor((extract(epoch FROM ${filters.through}) - 0.001) / ${filters.bucketSeconds})
              * ${filters.bucketSeconds}
          ),
          make_interval(secs => ${filters.bucketSeconds})
        ) AS bucket_start
      )
      SELECT series.bucket_start,
        coalesce(observed.success_samples, 0)::int AS success_samples,
        coalesce(observed.failure_samples, 0)::int AS failure_samples,
        coalesce(observed.unknown_samples, 0)::int AS unknown_samples,
        coalesce(observed.scheduled_samples, 0)::int AS scheduled_samples,
        coalesce(observed.manual_samples, 0)::int AS manual_samples,
        coalesce(observed.sample_count, 0)::int AS sample_count,
        CASE WHEN ${Boolean(filters.checkId)} THEN observed.average_latency_ms ELSE NULL END
          AS average_latency_ms,
        CASE WHEN ${Boolean(filters.checkId)} THEN observed.p95_latency_ms ELSE NULL END
          AS p95_latency_ms
      FROM bucket_series series
      LEFT JOIN observed USING (bucket_start)
      ORDER BY series.bucket_start
    `;
    const sampleRows = await this.sql<{
      observed_at: Date;
      check_id: string;
      check_kind: CheckSummary["kind"];
      result: "success" | "failure" | "unknown";
      source: "scheduled" | "manual";
      latency_ms: number | null;
      value_text: string | null;
      unit: string | null;
      detail: string | null;
    }[]>`
      SELECT o.observed_at, o.check_id, ch.kind AS check_kind, o.result,
        o.source, o.latency_ms, o.value_text, o.unit, o.detail
      FROM observations o
      JOIN checks ch ON ch.id = o.check_id
      JOIN devices d ON d.id = ch.device_id
      WHERE (${filters.deviceId ?? null}::uuid IS NULL OR d.id = ${filters.deviceId ?? null}::uuid)
        AND (${filters.campusId ?? null}::uuid IS NULL OR d.campus_id = ${filters.campusId ?? null}::uuid)
        AND (${filters.checkId ?? null}::uuid IS NULL OR ch.id = ${filters.checkId ?? null}::uuid)
        AND o.observed_at >= ${filters.from}
        AND o.observed_at < ${filters.through}
      ORDER BY o.observed_at DESC, o.id DESC
      LIMIT 1001
    `;
    const samplesTruncated = sampleRows.length > 1000;
    const samples = sampleRows.slice(0, 1000).reverse().map((row) => ({
      observedAt: row.observed_at.toISOString(),
      checkId: row.check_id,
      checkKind: row.check_kind,
      result: row.result,
      source: row.source,
      latencyMs: row.latency_ms,
      value: row.value_text,
      unit: row.unit,
      detail: row.detail,
    }));
    const incidentRows = await this.sql<ProblemReportIncidentLinkRow[]>`
      SELECT incident.id, incident.status, incident.opened_at,
        incident.recovered_at, incident.resolved_at,
        device.id AS device_id, device.name AS device_name,
        campus.id AS campus_id, campus.name AS campus_name,
        ch.kind AS check_kind, incident.last_failure_at
      FROM incidents incident
      JOIN checks ch ON ch.id = incident.check_id
      JOIN devices device ON device.id = ch.device_id
      JOIN campuses campus ON campus.id = device.campus_id
      WHERE incident.opened_at < ${filters.through}
        AND coalesce(incident.recovered_at, incident.resolved_at, now()) > ${filters.from}
        AND (${filters.deviceId ?? null}::uuid IS NULL OR device.id = ${filters.deviceId ?? null}::uuid)
        AND (${filters.campusId ?? null}::uuid IS NULL OR campus.id = ${filters.campusId ?? null}::uuid)
        AND (${filters.checkId ?? null}::uuid IS NULL OR ch.id = ${filters.checkId ?? null}::uuid)
      ORDER BY incident.opened_at DESC, incident.id
      LIMIT 201
    `;
    const incidentsTruncated = incidentRows.length > 200;
    return {
      kind: "history",
      from: filters.from.toISOString(),
      through: filters.through.toISOString(),
      bucketSeconds: filters.bucketSeconds,
      buckets: rows.map((row) => ({
        bucketStart: row.bucket_start.toISOString(),
        successSamples: row.success_samples,
        failureSamples: row.failure_samples,
        unknownSamples: row.unknown_samples,
        scheduledSamples: row.scheduled_samples,
        manualSamples: row.manual_samples,
        sampleCount: row.sample_count,
        averageLatencyMs: row.average_latency_ms,
        p95LatencyMs: row.p95_latency_ms,
      })),
      samples,
      samplesTruncated,
      incidents: incidentRows.slice(0, 200).map(mapProblemReportIncidentLink),
      incidentsTruncated,
    };
  }

  async correlationQueue(filters: CorrelationQueueFilters): Promise<CorrelationQueue> {
    const campusId = filters.campusId ?? null;
    const deviceId = filters.deviceId ?? null;
    const reportState = filters.reportState ?? null;
    const incidentStatus = filters.incidentStatus ?? null;
    const incidentId = filters.incidentId ?? null;
    const limit = 200;
    let reports: CorrelationQueueReport[] = [];
    let truncated = false;

    if (filters.view !== "incidents") {
      const reportRows = await this.sql<{
        id: string;
        reference: string;
        subject: string;
        campus_id: string;
        campus_name: string;
        device_id: string | null;
        device_name: string | null;
        state: ProblemReportState;
        started_at: Date | null;
        ended_at: Date | null;
        created_at: Date;
        linked_incidents: ProblemReportIncidentLink[] | null;
        dismissed_incident_ids: string[] | null;
        total_count: number;
      }[]>`
        SELECT report.id, report.reference, report.subject,
          report.campus_id, campus.name AS campus_name,
          report.device_id, device.name AS device_name, report.state,
          report.started_at, report.ended_at, report.created_at,
          coalesce(
            jsonb_agg(DISTINCT jsonb_build_object(
              'id', incident.id,
              'status', incident.status,
              'openedAt', incident.opened_at,
              'recoveredAt', incident.recovered_at,
              'resolvedAt', incident.resolved_at,
              'deviceId', linked_device.id,
              'deviceName', linked_device.name,
              'campusId', linked_campus.id,
              'campusName', linked_campus.name,
              'checkKind', linked_check.kind,
              'lastFailureAt', incident.last_failure_at
            )) FILTER (WHERE incident.id IS NOT NULL),
            '[]'::jsonb
          ) AS linked_incidents,
          coalesce(
            array_agg(DISTINCT dismissal.incident_id::text)
              FILTER (WHERE dismissal.incident_id IS NOT NULL),
            ARRAY[]::text[]
          ) AS dismissed_incident_ids,
          count(*) OVER ()::int AS total_count
        FROM problem_reports report
        JOIN campuses campus ON campus.id = report.campus_id
        LEFT JOIN devices device ON device.id = report.device_id
        LEFT JOIN problem_report_incidents linked ON linked.report_id = report.id
        LEFT JOIN incidents incident ON incident.id = linked.incident_id
        LEFT JOIN checks linked_check ON linked_check.id = incident.check_id
        LEFT JOIN devices linked_device ON linked_device.id = linked_check.device_id
        LEFT JOIN campuses linked_campus ON linked_campus.id = linked_device.campus_id
        LEFT JOIN problem_report_incident_dismissals dismissal
          ON dismissal.report_id = report.id
        WHERE (
            (${filters.view} = 'linked' AND ${incidentId}::uuid IS NOT NULL)
            OR (report.started_at IS NOT NULL
              AND coalesce(report.ended_at, report.started_at + interval '30 minutes') > ${filters.from}
              AND report.started_at < ${filters.through})
            OR (report.started_at IS NULL
              AND report.created_at >= ${filters.from}
              AND report.created_at < ${filters.through})
          )
          AND (${campusId}::uuid IS NULL OR report.campus_id = ${campusId}::uuid)
          AND (${deviceId}::uuid IS NULL OR report.device_id = ${deviceId}::uuid)
          AND (${reportState}::text IS NULL OR report.state = ${reportState})
          AND (
            ${incidentStatus}::text IS NULL
            OR ${filters.view} = 'review'
            OR EXISTS (
              SELECT 1
              FROM problem_report_incidents status_link
              JOIN incidents status_incident ON status_incident.id = status_link.incident_id
              WHERE status_link.report_id = report.id
                AND status_incident.status = ${incidentStatus}
                AND (${incidentId}::uuid IS NULL OR status_incident.id = ${incidentId}::uuid)
            )
          )
          AND (
            ${filters.view} <> 'linked'
            OR ${incidentId}::uuid IS NULL
            OR EXISTS (
              SELECT 1 FROM problem_report_incidents selected_link
              WHERE selected_link.report_id = report.id
                AND selected_link.incident_id = ${incidentId}::uuid
            )
          )
          AND (
            ${filters.view} <> 'review'
            OR ${incidentId}::uuid IS NULL
            OR (
              report.started_at IS NOT NULL
              AND EXISTS (
                SELECT 1
                FROM incidents selected_incident
                JOIN checks selected_check ON selected_check.id = selected_incident.check_id
                JOIN devices selected_device ON selected_device.id = selected_check.device_id
                WHERE selected_incident.id = ${incidentId}::uuid
                  AND selected_incident.opened_at
                    < coalesce(report.ended_at, report.started_at + interval '30 minutes')
                  AND coalesce(selected_incident.recovered_at, selected_incident.resolved_at, now())
                    > report.started_at
                  AND (
                    report.device_id = selected_device.id
                    OR (report.device_id IS NULL AND report.campus_id = selected_device.campus_id)
                  )
              )
            )
          )
          AND (
            ${filters.view} = 'review' AND linked.report_id IS NULL
            OR ${filters.view} = 'linked' AND linked.report_id IS NOT NULL
          )
        GROUP BY report.id, campus.name, device.name
        ORDER BY coalesce(report.started_at, report.created_at) DESC, report.id
        LIMIT ${limit + 1}
      `;
      truncated = reportRows.length > limit;

      const candidateRows = await this.sql<(ProblemReportIncidentLinkRow & {
        total_count: number;
      })[]>`
        SELECT incident.id, incident.status, incident.opened_at,
          incident.recovered_at, incident.resolved_at,
          device.id AS device_id, device.name AS device_name,
          campus.id AS campus_id, campus.name AS campus_name,
          ch.kind AS check_kind, incident.last_failure_at,
          count(*) OVER ()::int AS total_count
        FROM incidents incident
        JOIN checks ch ON ch.id = incident.check_id
        JOIN devices device ON device.id = ch.device_id
        JOIN campuses campus ON campus.id = device.campus_id
          WHERE incident.opened_at < ${filters.through}
            AND coalesce(incident.recovered_at, incident.resolved_at, now()) > ${filters.from}
            AND (${campusId}::uuid IS NULL OR campus.id = ${campusId}::uuid)
            AND (${deviceId}::uuid IS NULL OR device.id = ${deviceId}::uuid)
            AND (${incidentStatus}::text IS NULL OR incident.status = ${incidentStatus})
            AND (${incidentId}::uuid IS NULL OR incident.id = ${incidentId}::uuid)
          ORDER BY incident.opened_at DESC, incident.id
        LIMIT 501
      `;
      if (candidateRows.length > 500) truncated = true;
      const candidates = candidateRows.slice(0, 500).map(mapProblemReportIncidentLink);

      reports = reportRows.slice(0, limit).map((row) => {
        const linkedIncidents = (row.linked_incidents ?? [])
          .map(mapJsonProblemReportIncident)
          .filter((incident) =>
            (!incidentStatus || incident.status === incidentStatus) &&
            (!incidentId || filters.view !== "linked" || incident.id === incidentId),
          );
        const linkedIds = new Set(linkedIncidents.map(({ id }) => id));
        const dismissed = new Set(row.dismissed_incident_ids ?? []);
        const suggestions = suggestRelatedIncidents({
          id: row.id,
          campusId: row.campus_id,
          deviceId: row.device_id,
          startedAt: row.started_at?.toISOString() ?? null,
          endedAt: row.ended_at?.toISOString() ?? null,
        }, candidates, dismissed)
          .filter(({ incidentId }) => !linkedIds.has(incidentId))
          .filter(({ incidentId: candidateIncidentId }) =>
            !incidentId || filters.view !== "review" || candidateIncidentId === incidentId,
          )
          .map((suggestion) => ({
            ...suggestion,
            incident: candidates.find(({ id }) => id === suggestion.incidentId)!,
          }));
        return {
          id: row.id,
          reference: row.reference,
          subject: row.subject,
          campusId: row.campus_id,
          campusName: row.campus_name,
          deviceId: row.device_id,
          deviceName: row.device_name,
          state: row.state,
          startedAt: row.started_at?.toISOString() ?? null,
          endedAt: row.ended_at?.toISOString() ?? null,
          createdAt: row.created_at.toISOString(),
          linkedIncidents,
          suggestions,
        };
      });
    }

    let incidentsWithoutReports: ProblemReportIncidentLink[] = [];
    if (filters.view === "incidents") {
      const incidentRows = await this.sql<(ProblemReportIncidentLinkRow & {
        total_count: number;
      })[]>`
        SELECT incident.id, incident.status, incident.opened_at,
          incident.recovered_at, incident.resolved_at,
          device.id AS device_id, device.name AS device_name,
          campus.id AS campus_id, campus.name AS campus_name,
          ch.kind AS check_kind, incident.last_failure_at,
          count(*) OVER ()::int AS total_count
        FROM incidents incident
        JOIN checks ch ON ch.id = incident.check_id
        JOIN devices device ON device.id = ch.device_id
        JOIN campuses campus ON campus.id = device.campus_id
        WHERE incident.opened_at < ${filters.through}
          AND coalesce(incident.recovered_at, incident.resolved_at, now()) > ${filters.from}
          AND (${campusId}::uuid IS NULL OR campus.id = ${campusId}::uuid)
          AND (${deviceId}::uuid IS NULL OR device.id = ${deviceId}::uuid)
          AND (${incidentStatus}::text IS NULL OR incident.status = ${incidentStatus})
          AND (${incidentId}::uuid IS NULL OR incident.id = ${incidentId}::uuid)
          AND NOT EXISTS (
            SELECT 1 FROM problem_report_incidents linked
            WHERE linked.incident_id = incident.id
          )
        ORDER BY incident.opened_at DESC, incident.id
        LIMIT ${limit + 1}
      `;
      truncated = incidentRows.length > limit;
      incidentsWithoutReports = incidentRows.slice(0, limit).map(mapProblemReportIncidentLink);
    }

    return {
      view: filters.view,
      fromDate: filters.fromDate,
      throughDate: filters.throughDate,
      reports,
      incidentsWithoutReports,
      truncated,
    };
  }

  async problemReportEvidence(reportId: string): Promise<ProblemReportEvidence | null> {
    const report = await this.getProblemReport(reportId, null);
    if (!report) return null;
    const linkedIncidents = await this.problemReportIncidents(reportId);
    const dismissedRows = await this.sql<{ incident_id: string }[]>`
      SELECT incident_id FROM problem_report_incident_dismissals
      WHERE report_id = ${reportId}
    `;
    const dismissed = new Set(dismissedRows.map(({ incident_id }) => incident_id));
    const startValue = report.startedAt ? Date.parse(report.startedAt) : Number.NaN;
    if (!Number.isFinite(startValue)) {
      return {
        report,
        incidents: linkedIncidents.map((incident) => ({
          incident,
          linked: true,
          dismissed: false,
          suggestion: null,
        })),
        history: [],
        bucketSeconds: null,
        truncated: false,
        window: null,
      };
    }

    const problemEndValue = report.endedAt
      ? Date.parse(report.endedAt)
      : startValue + 30 * 60_000;
    const from = new Date(startValue - 2 * 60 * 60_000);
    const through = new Date(Math.min(
      problemEndValue + 2 * 60 * 60_000,
      Date.now(),
    ));
    let timelineClipped = false;
    if (through.getTime() - from.getTime() > 7 * 24 * 60 * 60_000) {
      through.setTime(from.getTime() + 7 * 24 * 60 * 60_000);
      timelineClipped = true;
    }
    const windowFrom = new Date(startValue);
    const windowThrough = new Date(problemEndValue);
    const incidentRows = await this.sql<ProblemReportIncidentLinkRow[]>`
      SELECT incident.id, incident.status, incident.opened_at,
        incident.recovered_at, incident.resolved_at,
        device.id AS device_id, device.name AS device_name,
        campus.id AS campus_id, campus.name AS campus_name,
        ch.kind AS check_kind, incident.last_failure_at
      FROM incidents incident
      JOIN checks ch ON ch.id = incident.check_id
      JOIN devices device ON device.id = ch.device_id
      JOIN campuses campus ON campus.id = device.campus_id
      WHERE incident.opened_at < ${windowThrough}
        AND coalesce(incident.recovered_at, incident.resolved_at, now()) > ${windowFrom}
        AND (${report.deviceId}::uuid IS NULL OR device.id = ${report.deviceId}::uuid)
        AND (${report.deviceId ? null : report.campusId}::uuid IS NULL
          OR campus.id = ${report.deviceId ? null : report.campusId}::uuid)
      ORDER BY incident.opened_at DESC
      LIMIT 201
    `;
    const candidatesTruncated = incidentRows.length > 200;
    const candidates = incidentRows.slice(0, 200).map(mapProblemReportIncidentLink);
    const linkedIds = new Set(linkedIncidents.map(({ id }) => id));
    const suggestions = suggestRelatedIncidents({
      id: report.id,
      campusId: report.campusId,
      deviceId: report.deviceId,
      startedAt: report.startedAt,
      endedAt: report.endedAt,
    }, candidates)
      .filter(({ incidentId }) => !linkedIds.has(incidentId));
    const incidents = [
      ...linkedIncidents.map((incident) => ({
        incident,
        linked: true,
        dismissed: false,
        suggestion: null,
      })),
      ...suggestions.map((suggestion) => ({
        incident: candidates.find(({ id }) => id === suggestion.incidentId)!,
        linked: false,
        dismissed: dismissed.has(suggestion.incidentId),
        suggestion,
      })),
    ];
    const historyBucketSeconds =
      through.getTime() - from.getTime() <= 24 * 60 * 60_000 ? 300 : 1_800;
    const historyResult = await this.observationHistory({
      ...(report.deviceId ? { deviceId: report.deviceId } : { campusId: report.campusId }),
      from,
      through,
      bucketSeconds: historyBucketSeconds,
    });

    return {
      report,
      incidents,
      history: historyResult.kind === "history" ? historyResult.buckets : [],
      bucketSeconds: historyResult.kind === "history" ? historyResult.bucketSeconds : null,
      truncated: candidatesTruncated,
      window: {
        from: from.toISOString(),
        through: through.toISOString(),
        note: `${report.endedAt
          ? "Shaded period is the time reported by the user."
          : "Shaded period is the 30-minute review window after the reported start; the actual end time was not recorded."}${timelineClipped ? " The timeline is clipped to seven days." : ""}`,
      },
    };
  }

  async problemReportOptions(isStaff: boolean): Promise<ProblemReportOptions> {
    const [categories, priorities, campuses, devices] = await Promise.all([
      this.sql<{ key: string; label: string; default_priority: string }[]>`
        SELECT key, label, default_priority
        FROM problem_report_categories ORDER BY sort_order, label
      `,
      this.sql<{
        key: string;
        label: string;
        response_minutes: number;
        resolution_hours: number;
      }[]>`
        SELECT key, label, response_minutes, resolution_hours
        FROM problem_report_priorities ORDER BY sort_order, label
      `,
      this.sql<{ id: string; name: string }[]>`
        SELECT id, name FROM campuses ORDER BY name
      `,
      this.sql<{
        id: string;
        campus_id: string;
        campus_name: string;
        name: string;
      }[]>`
        SELECT d.id, d.campus_id, c.name AS campus_name, d.name
        FROM devices d
        JOIN campuses c ON c.id = d.campus_id
        ORDER BY c.name, d.name
      `,
    ]);
    const staff = isStaff
      ? await this.sql<ProblemReportOptionUser[]>`
          SELECT id, username, role FROM users
          WHERE disabled_at IS NULL
            AND role IN ('agent', 'network_admin', 'system_admin')
          ORDER BY username
        `
      : [];
    return {
      categories: categories.map((row) => ({
        key: row.key,
        label: row.label,
        defaultPriority: row.default_priority,
      })),
      priorities: priorities.map((row) => ({
        key: row.key,
        label: row.label,
        responseMinutes: row.response_minutes,
        resolutionHours: row.resolution_hours,
      })),
      campuses: campuses.map(({ id, name }) => ({ id, name })),
      devices: devices.map((row) => ({
        id: row.id,
        campusId: row.campus_id,
        campusName: row.campus_name,
        name: row.name,
      })),
      staff,
    };
  }

  async listProblemReports(
    reporterId: string | null,
    filters: ProblemReportFilters,
  ): Promise<ProblemReportSummary[]> {
    const state = filters.state ?? "";
    const query = filters.query?.trim() ?? "";
    const priorityKey = filters.priorityKey ?? "";
    const assignment = filters.assignment ?? "";
    const assigneeId = filters.assigneeId ?? null;
    const rows = await this.sql.unsafe<ProblemReportRow[]>(
      `${problemReportSelect}
       WHERE ($1::uuid IS NULL OR r.reporter_id = $1::uuid)
         AND (
           $2 = ''
           OR ($2 = 'active' AND r.resolved_at IS NULL)
           OR ($2 = 'resolved' AND r.resolved_at IS NOT NULL)
           OR ($2 = 'overdue' AND r.resolved_at IS NULL AND (
             (r.first_response_at IS NULL AND now() > r.response_due_at)
             OR (r.first_response_at IS NOT NULL AND r.first_response_at > r.response_due_at)
             OR now() > r.resolution_due_at
           ))
           OR r.state = $2
         )
         AND ($3 = '' OR r.reference ILIKE '%' || $3 || '%'
           OR r.subject ILIKE '%' || $3 || '%'
           OR reporter.username ILIKE '%' || $3 || '%'
           OR campus.name ILIKE '%' || $3 || '%'
           OR device.name ILIKE '%' || $3 || '%')
         AND ($4 = '' OR r.priority_key = $4)
         AND ($5 = ''
           OR ($5 = 'mine' AND r.assigned_to = $6::uuid)
           OR ($5 = 'unassigned' AND r.assigned_to IS NULL))
       ORDER BY (r.resolved_at IS NULL) DESC, r.updated_at DESC
       LIMIT 300`,
      [reporterId, state, query, priorityKey, assignment, assigneeId],
    );
    return rows.map(mapProblemReport);
  }

  async getProblemReport(
    reportId: string,
    reporterId: string | null,
  ): Promise<ProblemReportSummary | null> {
    const rows = await this.sql.unsafe<ProblemReportRow[]>(
      `${problemReportSelect}
       WHERE r.id = $1::uuid
         AND ($2::uuid IS NULL OR r.reporter_id = $2::uuid)`,
      [reportId, reporterId],
    );
    return rows[0] ? mapProblemReport(rows[0]) : null;
  }

  async problemReportIncidents(reportId: string): Promise<ProblemReportIncidentLink[]> {
    const rows = await this.sql<ProblemReportIncidentLinkRow[]>`
      SELECT i.id, i.status, i.opened_at, i.recovered_at, i.resolved_at,
        d.id AS device_id, d.name AS device_name, campus.id AS campus_id,
        campus.name AS campus_name, ch.kind AS check_kind,
        i.last_failure_at
      FROM problem_report_incidents link
      JOIN incidents i ON i.id = link.incident_id
      JOIN checks ch ON ch.id = i.check_id
      JOIN devices d ON d.id = ch.device_id
      JOIN campuses campus ON campus.id = d.campus_id
      WHERE link.report_id = ${reportId}
      ORDER BY i.opened_at DESC
    `;
    return rows.map(mapProblemReportIncidentLink);
  }

  async problemReportMessages(
    reportId: string,
    includeInternal: boolean,
  ): Promise<ProblemReportMessage[]> {
    const rows = await this.sql<ProblemReportMessageRow[]>`
      SELECT message.id, message.report_id, message.author_id,
        author.username AS author_username, message.body, message.internal,
        message.created_at
      FROM problem_report_messages message
      JOIN users author ON author.id = message.author_id
      WHERE message.report_id = ${reportId}
        AND (${includeInternal} OR NOT message.internal)
      ORDER BY message.created_at, message.id
    `;
    return rows.map((row) => ({
      id: row.id,
      reportId: row.report_id,
      authorId: row.author_id,
      authorUsername: row.author_username,
      body: row.body,
      internal: row.internal,
      createdAt: row.created_at.toISOString(),
    }));
  }

  async createProblemReport(input: {
    reporterId: string;
    subject: string;
    description: string;
    categoryKey: string;
    campusId: string;
    deviceId: string | null;
    startedAt: Date | null;
    endedAt: Date | null;
  }): Promise<CreateProblemReportResult> {
    const outcome = await this.sql.begin(async (transaction) => {
      const campuses = await transaction<{ id: string }[]>`
        SELECT id FROM campuses WHERE id = ${input.campusId}
      `;
      if (!campuses[0]) return { kind: "invalid_campus" as const };

      if (input.deviceId) {
        const devices = await transaction<{ id: string }[]>`
          SELECT id FROM devices
          WHERE id = ${input.deviceId} AND campus_id = ${input.campusId}
        `;
        if (!devices[0]) return { kind: "invalid_device" as const };
      }

      const inserted = await transaction<{ id: string }[]>`
        INSERT INTO problem_reports (
          reference, reporter_id, subject, description, category_key,
          campus_id, device_id, priority_key, started_at, ended_at,
          response_due_at, resolution_due_at
        )
        SELECT
          'PR-' || to_char(now() AT TIME ZONE 'UTC', 'YYMMDD') || '-'
            || lpad(reference_number.value, GREATEST(4, length(reference_number.value)), '0'),
          ${input.reporterId}, ${input.subject}, ${input.description},
          category.key, ${input.campusId}, ${input.deviceId},
          priority.key, ${input.startedAt}, ${input.endedAt},
          now() + priority.response_minutes * interval '1 minute',
          now() + priority.resolution_hours * interval '1 hour'
        FROM problem_report_categories category
        JOIN problem_report_priorities priority
          ON priority.key = category.default_priority
        CROSS JOIN LATERAL (
          SELECT nextval('problem_report_reference_seq')::text AS value
        ) reference_number
        WHERE category.key = ${input.categoryKey}
        RETURNING id
      `;
      const reportId = inserted[0]?.id;
      if (!reportId) return { kind: "invalid_category" as const };

      await transaction`
        INSERT INTO audit_log (actor_id, action, entity_type, entity_id)
        VALUES (${input.reporterId}, 'problem_report.create', 'problem_report', ${reportId})
      `;
      return { kind: "created" as const, reportId };
    });
    if (outcome.kind !== "created") return outcome;
    const report = await this.getProblemReport(outcome.reportId, null);
    return report ? { kind: "created", report } : { kind: "invalid_category" };
  }

  async addProblemReportMessage(
    reportId: string,
    authorId: string,
    reporterId: string | null,
    body: string,
    internal: boolean,
  ): Promise<AddProblemReportMessageResult> {
    return this.sql.begin(async (transaction) => {
      const reports = await transaction<{
        reporter_id: string;
        resolved_at: Date | null;
      }[]>`
        SELECT reporter_id, resolved_at
        FROM problem_reports WHERE id = ${reportId} FOR UPDATE
      `;
      const report = reports[0];
      if (!report) return { kind: "not_found" as const };
      if (reporterId && report.reporter_id !== reporterId) {
        return { kind: "forbidden" as const };
      }
      if (report.resolved_at) return { kind: "resolved" as const };

      const isInternal = reporterId === null && internal;
      await transaction`
        INSERT INTO problem_report_messages (report_id, author_id, body, internal)
        VALUES (${reportId}, ${authorId}, ${body}, ${isInternal})
      `;
      await transaction`
        UPDATE problem_reports
        SET updated_at = now(),
            first_response_at = CASE
              WHEN ${reporterId === null && !isInternal}
                THEN COALESCE(first_response_at, now())
              ELSE first_response_at
            END
        WHERE id = ${reportId}
      `;
      await transaction`
        INSERT INTO audit_log (actor_id, action, entity_type, entity_id)
        VALUES (${authorId}, 'problem_report.message', 'problem_report', ${reportId})
      `;
      return { kind: "created" as const };
    });
  }

  async updateProblemReportState(
    reportId: string,
    actorId: string,
    state: ProblemReportState,
  ): Promise<ProblemReportMutationResult> {
    const outcome = await this.sql.begin(async (transaction) => {
      const rows = await transaction<{
        state: ProblemReportState;
        assigned_to: string | null;
      }[]>`
        SELECT state, assigned_to
        FROM problem_reports WHERE id = ${reportId} FOR UPDATE
      `;
      const current = rows[0];
      if (!current) return { kind: "not_found" as const };
      if (current.state === state) return { kind: "updated" as const };
      if (state === "assigned" && !current.assigned_to) {
        return { kind: "conflict" as const, reason: "missing_assignee" as const };
      }
      if (!problemReportTransitions[current.state].includes(state)) {
        return { kind: "conflict" as const, reason: "invalid_transition" as const };
      }
      await transaction`
        UPDATE problem_reports
        SET state = ${state},
            resolved_at = CASE WHEN ${state} = 'resolved' THEN now() ELSE NULL END,
            updated_at = now()
        WHERE id = ${reportId}
      `;
      await transaction`
        INSERT INTO problem_report_messages (report_id, author_id, body, internal)
        VALUES (
          ${reportId}, ${actorId},
          ${`State changed from ${current.state} to ${state}.`}, true
        )
      `;
      await transaction`
        INSERT INTO audit_log (actor_id, action, entity_type, entity_id)
        VALUES (${actorId}, 'problem_report.state', 'problem_report', ${reportId})
      `;
      return { kind: "updated" as const };
    });
    if (outcome.kind !== "updated") return outcome;
    const report = await this.getProblemReport(reportId, null);
    return report ? { kind: "updated", report } : { kind: "not_found" };
  }

  async updateProblemReportPriority(
    reportId: string,
    actorId: string,
    priorityKey: string,
  ): Promise<ProblemReportMutationResult> {
    const outcome = await this.sql.begin(async (transaction) => {
      const priorities = await transaction<{
        response_minutes: number;
        resolution_hours: number;
      }[]>`
        SELECT response_minutes, resolution_hours
        FROM problem_report_priorities WHERE key = ${priorityKey}
      `;
      const priority = priorities[0];
      if (!priority) return { kind: "invalid_priority" as const };
      const reports = await transaction<{
        priority_key: string;
        created_at: Date;
      }[]>`
        SELECT priority_key, created_at
        FROM problem_reports WHERE id = ${reportId} FOR UPDATE
      `;
      const current = reports[0];
      if (!current) return { kind: "not_found" as const };
      if (current.priority_key === priorityKey) return { kind: "updated" as const };
      await transaction`
        UPDATE problem_reports
        SET priority_key = ${priorityKey},
            response_due_at = created_at + ${priority.response_minutes} * interval '1 minute',
            resolution_due_at = created_at + ${priority.resolution_hours} * interval '1 hour',
            updated_at = now()
        WHERE id = ${reportId}
      `;
      await transaction`
        INSERT INTO problem_report_messages (report_id, author_id, body, internal)
        VALUES (
          ${reportId}, ${actorId},
          ${`Priority changed from ${current.priority_key} to ${priorityKey}.`}, true
        )
      `;
      await transaction`
        INSERT INTO audit_log (actor_id, action, entity_type, entity_id)
        VALUES (${actorId}, 'problem_report.priority', 'problem_report', ${reportId})
      `;
      return { kind: "updated" as const };
    });
    if (outcome.kind !== "updated") return outcome;
    const report = await this.getProblemReport(reportId, null);
    return report ? { kind: "updated", report } : { kind: "not_found" };
  }

  async assignProblemReport(
    reportId: string,
    actorId: string,
    assignedTo: string | null,
  ): Promise<ProblemReportMutationResult> {
    const outcome = await this.sql.begin(async (transaction) => {
      let username: string | null = null;
      if (assignedTo) {
        const users = await transaction<{ username: string }[]>`
          SELECT username FROM users
          WHERE id = ${assignedTo}
            AND disabled_at IS NULL
            AND role IN ('agent', 'network_admin', 'system_admin')
        `;
        username = users[0]?.username ?? null;
        if (!username) return { kind: "invalid_assignee" as const };
      }
      const reports = await transaction<{
        assigned_to: string | null;
        state: ProblemReportState;
      }[]>`
        SELECT assigned_to, state
        FROM problem_reports WHERE id = ${reportId} FOR UPDATE
      `;
      const current = reports[0];
      if (!current) return { kind: "not_found" as const };
      if (current.assigned_to === assignedTo) return { kind: "updated" as const };
      const state = assignedTo && current.state === "open"
        ? "assigned"
        : !assignedTo && current.state === "assigned"
          ? "open"
          : current.state;
      await transaction`
        UPDATE problem_reports
        SET assigned_to = ${assignedTo},
            state = ${state},
            updated_at = now()
        WHERE id = ${reportId}
      `;
      await transaction`
        INSERT INTO problem_report_messages (report_id, author_id, body, internal)
        VALUES (
          ${reportId}, ${actorId},
          ${assignedTo ? `Assigned to ${username}.` : "Assignment cleared."}, true
        )
      `;
      await transaction`
        INSERT INTO audit_log (actor_id, action, entity_type, entity_id)
        VALUES (${actorId}, 'problem_report.assignment', 'problem_report', ${reportId})
      `;
      return { kind: "updated" as const };
    });
    if (outcome.kind !== "updated") return outcome;
    const report = await this.getProblemReport(reportId, null);
    return report ? { kind: "updated", report } : { kind: "not_found" };
  }

  async linkProblemReportIncident(
    reportId: string,
    actorId: string,
    incidentId: string,
  ): Promise<ProblemReportMutationResult> {
    const outcome = await this.sql.begin(async (transaction) => {
      const reports = await transaction<{ device_id: string | null; campus_id: string }[]>`
        SELECT device_id, campus_id
        FROM problem_reports WHERE id = ${reportId} FOR UPDATE
      `;
      const report = reports[0];
      if (!report) return { kind: "not_found" as const };
      const incidents = await transaction<{ id: string }[]>`
        SELECT incident.id
        FROM incidents incident
        JOIN checks ch ON ch.id = incident.check_id
        JOIN devices device ON device.id = ch.device_id
        WHERE incident.id = ${incidentId}
          AND device.campus_id = ${report.campus_id}
          AND (${report.device_id}::uuid IS NULL OR ch.device_id = ${report.device_id}::uuid)
      `;
      if (!incidents[0]) return { kind: "incident_mismatch" as const };
      const linked = await transaction<{ incident_id: string }[]>`
        INSERT INTO problem_report_incidents (report_id, incident_id, linked_by)
        VALUES (${reportId}, ${incidentId}, ${actorId})
        ON CONFLICT (report_id, incident_id) DO NOTHING
        RETURNING incident_id
      `;
      if (!linked[0]) {
        return { kind: "conflict" as const, reason: "already_linked" as const };
      }
      await transaction`
        INSERT INTO problem_report_messages (report_id, author_id, body, internal)
        VALUES (
          ${reportId}, ${actorId},
          ${`Staff linked monitoring incident ${incidentId} for evidence review.`}, true
        )
      `;
      await transaction`
        UPDATE problem_reports SET updated_at = now() WHERE id = ${reportId}
      `;
      await transaction`
        INSERT INTO audit_log (actor_id, action, entity_type, entity_id)
        VALUES (${actorId}, 'problem_report.link_incident', 'problem_report', ${reportId})
      `;
      return { kind: "updated" as const };
    });
    if (outcome.kind !== "updated") return outcome;
    const report = await this.getProblemReport(reportId, null);
    return report ? { kind: "updated", report } : { kind: "not_found" };
  }

  async unlinkProblemReportIncident(
    reportId: string,
    actorId: string,
    incidentId: string,
  ): Promise<ProblemReportMutationResult> {
    const outcome = await this.sql.begin(async (transaction) => {
      const reportRows = await transaction<{ id: string }[]>`
        SELECT id FROM problem_reports WHERE id = ${reportId} FOR UPDATE
      `;
      if (!reportRows[0]) return { kind: "not_found" as const };
      const removed = await transaction<{ incident_id: string }[]>`
        DELETE FROM problem_report_incidents
        WHERE report_id = ${reportId} AND incident_id = ${incidentId}
        RETURNING incident_id
      `;
      if (!removed[0]) {
        return { kind: "conflict" as const, reason: "not_linked" as const };
      }
      await transaction`
        INSERT INTO problem_report_messages (report_id, author_id, body, internal)
        VALUES (
          ${reportId}, ${actorId},
          ${`Staff removed the link to monitoring incident ${incidentId}.`}, true
        )
      `;
      await transaction`
        UPDATE problem_reports SET updated_at = now() WHERE id = ${reportId}
      `;
      await transaction`
        INSERT INTO audit_log (actor_id, action, entity_type, entity_id)
        VALUES (${actorId}, 'problem_report.unlink_incident', 'problem_report', ${reportId})
      `;
      return { kind: "updated" as const };
    });
    if (outcome.kind !== "updated") return outcome;
    const report = await this.getProblemReport(reportId, null);
    return report ? { kind: "updated", report } : { kind: "not_found" };
  }

  async dismissProblemReportIncident(
    reportId: string,
    actorId: string,
    incidentId: string,
  ): Promise<ProblemReportMutationResult> {
    const outcome = await this.sql.begin(async (transaction) => {
      const reports = await transaction<{
        campus_id: string;
        device_id: string | null;
        started_at: Date | null;
        ended_at: Date | null;
      }[]>`
        SELECT campus_id, device_id, started_at, ended_at
        FROM problem_reports WHERE id = ${reportId} FOR UPDATE
      `;
      const report = reports[0];
      if (!report) return { kind: "not_found" as const };
      if (!report.started_at) return { kind: "incident_mismatch" as const };
      const eligible = await transaction<{ id: string }[]>`
        SELECT incident.id
        FROM incidents incident
        JOIN checks ch ON ch.id = incident.check_id
        JOIN devices device ON device.id = ch.device_id
        WHERE incident.id = ${incidentId}
          AND device.campus_id = ${report.campus_id}
          AND (${report.device_id}::uuid IS NULL OR device.id = ${report.device_id}::uuid)
          AND incident.opened_at < coalesce(
            ${report.ended_at},
            ${report.started_at} + interval '30 minutes'
          )
          AND coalesce(incident.recovered_at, incident.resolved_at, now()) > ${report.started_at}
      `;
      if (!eligible[0]) return { kind: "incident_mismatch" as const };
      const linked = await transaction<{ incident_id: string }[]>`
        SELECT incident_id FROM problem_report_incidents
        WHERE report_id = ${reportId} AND incident_id = ${incidentId}
      `;
      if (linked[0]) {
        return { kind: "conflict" as const, reason: "already_linked" as const };
      }
      const dismissed = await transaction<{ incident_id: string }[]>`
        INSERT INTO problem_report_incident_dismissals
          (report_id, incident_id, dismissed_by)
        VALUES (${reportId}, ${incidentId}, ${actorId})
        ON CONFLICT (report_id, incident_id) DO NOTHING
        RETURNING incident_id
      `;
      if (!dismissed[0]) {
        return { kind: "conflict" as const, reason: "already_dismissed" as const };
      }
      await transaction`
        INSERT INTO problem_report_messages (report_id, author_id, body, internal)
        VALUES (
          ${reportId}, ${actorId},
          ${`Staff dismissed monitoring incident ${incidentId} as a suggested match.`}, true
        )
      `;
      await transaction`
        INSERT INTO audit_log (actor_id, action, entity_type, entity_id)
        VALUES (${actorId}, 'problem_report.dismiss_incident_suggestion', 'problem_report', ${reportId})
      `;
      return { kind: "updated" as const };
    });
    if (outcome.kind !== "updated") return outcome;
    const report = await this.getProblemReport(reportId, null);
    return report ? { kind: "updated", report } : { kind: "not_found" };
  }
}

interface RunRow {
  id: string;
  check_id: string;
  status: RunSummary["status"];
  source: RunSummary["source"];
  queued_at: Date;
  completed_at: Date | null;
  result?: RunSummary["result"];
  latency_ms?: number | null;
  value_text?: string | null;
  unit?: string | null;
  detail?: string | null;
}

function mapRun(row: RunRow): RunSummary {
  return {
    id: row.id,
    checkId: row.check_id,
    status: row.status,
    source: row.source,
    queuedAt: row.queued_at.toISOString(),
    completedAt: row.completed_at?.toISOString() ?? null,
    result: row.result ?? null,
    latencyMs: row.latency_ms ?? null,
    value: row.value_text ?? null,
    unit: row.unit ?? null,
    detail: row.detail ?? null,
  };
}
