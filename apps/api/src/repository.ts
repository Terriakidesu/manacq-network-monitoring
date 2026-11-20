import type { Sql } from "postgres";
import { aggregateDeviceHealth, type CheckHealth, type HealthState } from "../../../packages/domain/src/health";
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
  deviceId: string;
  deviceName: string;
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
      reason: "invalid_transition" | "missing_assignee" | "resolved" | "already_linked";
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
  totals: MonitoringAnalyticsTotals;
  devices: MonitoringAnalyticsDevice[];
  daily: MonitoringAnalyticsDay[];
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
  listDevices(): Promise<DeviceSummary[]>;
  createDevice(input: NewDevice): Promise<DeviceSummary>;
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
    r.assigned_to, assignee.username AS assigned_to_username, r.started_at,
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
          coalesce(observation.latency_samples, 0)::int AS latency_samples,
          observation.average_latency_ms, observation.p95_latency_ms,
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
          GROUP BY 1
        )
        SELECT calendar.date,
          coalesce(observation.scheduled_samples, 0)::int AS scheduled_samples,
          coalesce(observation.success_samples, 0)::int AS success_samples,
          coalesce(observation.failure_samples, 0)::int AS failure_samples,
          coalesce(observation.unknown_samples, 0)::int AS unknown_samples,
          observation.average_latency_ms, observation.p95_latency_ms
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
    const rows = await this.sql<{
      id: string;
      status: IncidentStatus;
      opened_at: Date;
      device_id: string;
      device_name: string;
    }[]>`
      SELECT i.id, i.status, i.opened_at, d.id AS device_id, d.name AS device_name
      FROM problem_report_incidents link
      JOIN incidents i ON i.id = link.incident_id
      JOIN checks ch ON ch.id = i.check_id
      JOIN devices d ON d.id = ch.device_id
      WHERE link.report_id = ${reportId}
      ORDER BY i.opened_at DESC
    `;
    return rows.map((row) => ({
      id: row.id,
      status: row.status,
      openedAt: row.opened_at.toISOString(),
      deviceId: row.device_id,
      deviceName: row.device_name,
    }));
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
          campus_id, device_id, priority_key, started_at,
          response_due_at, resolution_due_at
        )
        SELECT
          'PR-' || to_char(now() AT TIME ZONE 'UTC', 'YYMMDD') || '-'
            || lpad(reference_number.value, GREATEST(4, length(reference_number.value)), '0'),
          ${input.reporterId}, ${input.subject}, ${input.description},
          category.key, ${input.campusId}, ${input.deviceId},
          priority.key, ${input.startedAt},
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

      if (input.deviceId) {
        const activeIncidents = await transaction<{ id: string }[]>`
          SELECT incident.id
          FROM incidents incident
          JOIN checks ch ON ch.id = incident.check_id
          WHERE ch.device_id = ${input.deviceId}
            AND incident.status IN ('open', 'acknowledged', 'recovered')
          ORDER BY incident.opened_at DESC
          LIMIT 2
        `;
        if (activeIncidents.length === 1) {
          await transaction`
            INSERT INTO problem_report_incidents (report_id, incident_id, linked_by)
            VALUES (${reportId}, ${activeIncidents[0]!.id}, ${input.reporterId})
          `;
        }
      }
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
      const reports = await transaction<{ device_id: string | null }[]>`
        SELECT device_id
        FROM problem_reports WHERE id = ${reportId} FOR UPDATE
      `;
      const report = reports[0];
      if (!report) return { kind: "not_found" as const };
      if (!report.device_id) return { kind: "incident_mismatch" as const };
      const incidents = await transaction<{ id: string }[]>`
        SELECT incident.id
        FROM incidents incident
        JOIN checks ch ON ch.id = incident.check_id
        WHERE incident.id = ${incidentId}
          AND ch.device_id = ${report.device_id}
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
        VALUES (${reportId}, ${actorId}, ${`Linked monitoring incident ${incidentId}.`}, true)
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
