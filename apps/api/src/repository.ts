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
