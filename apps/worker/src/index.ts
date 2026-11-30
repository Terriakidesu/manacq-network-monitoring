import type { Sql } from "postgres";
import { createDatabase } from "../../../packages/database/src";
import {
  parseProbeTarget,
  runProbe,
  type ProbePolicy,
  type ProbeTarget,
} from "../../../packages/probes/src";

export interface ClaimedRun {
  id: string;
  check_id: string;
  kind: ProbeTarget["kind"];
  target: unknown;
  timeout_ms: number;
  failure_threshold: number;
  recovery_threshold: number;
  auto_resolve_seconds: number;
  source: "scheduled" | "manual";
}

const workerId = process.env.WORKER_ID?.trim() || `worker-${crypto.randomUUID()}`;
const configuredConcurrency = Number(process.env.WORKER_CONCURRENCY ?? 4);
const concurrency = Math.min(Math.max(Math.floor(configuredConcurrency) || 1, 1), 32);
const production = process.env.NODE_ENV === "production";
const probePolicy: ProbePolicy = {
  allowedHosts: (process.env.PROBE_ALLOWED_HOSTS ?? (production ? "" : "localhost,127.0.0.1"))
    .split(",")
    .map((host) => host.trim())
    .filter(Boolean),
  allowedPorts: (process.env.PROBE_ALLOWED_PORTS ?? "80,443,53,161")
    .split(",")
    .map((port) => Number(port.trim()))
    .filter((port) => Number.isInteger(port) && port >= 1 && port <= 65_535),
  timeoutMs: 5_000,
};

if (import.meta.main) {
  const sql = createDatabase();
  if (!sql) {
    console.error("DATABASE_URL is required to start the monitoring worker.");
    process.exitCode = 1;
  } else {
    await runWorker(sql);
  }
}

async function recoverExpiredLeases(database: Sql): Promise<void> {
  await database`
    UPDATE check_runs
    SET status = CASE WHEN attempts < 3 THEN 'queued' ELSE 'failed' END,
        lease_expires_at = NULL,
        error_code = CASE WHEN attempts < 3 THEN NULL ELSE 'WORKER_LEASE_EXPIRED' END
    WHERE status = 'running' AND lease_expires_at < now()
  `;
}

async function scheduleDueChecks(database: Sql): Promise<void> {
  await database`
    WITH due AS (
      SELECT c.id, c.interval_seconds
      FROM checks c
      WHERE c.enabled
        AND c.next_due_at <= now()
        AND NOT EXISTS (
          SELECT 1 FROM check_runs active
          WHERE active.check_id = c.id AND active.status IN ('queued', 'running')
        )
      ORDER BY c.next_due_at
      FOR UPDATE SKIP LOCKED
      LIMIT 100
    ),
    queued AS (
      INSERT INTO check_runs (check_id, source, status)
      SELECT id, 'scheduled', 'queued' FROM due
      ON CONFLICT (check_id) WHERE status IN ('queued', 'running') DO NOTHING
      RETURNING check_id
    )
    UPDATE checks c
    SET next_due_at = now() + make_interval(secs => due.interval_seconds)
    FROM due
    JOIN queued ON queued.check_id = due.id
    WHERE c.id = due.id
  `;
}

async function claimRuns(database: Sql, limit: number): Promise<ClaimedRun[]> {
  return await database.begin(async (transaction) => {
    const rows = await transaction<ClaimedRun[]>`
      WITH candidates AS (
        SELECT r.id
        FROM check_runs r
        JOIN checks c ON c.id = r.check_id
        WHERE r.status = 'queued' AND c.enabled
        ORDER BY r.queued_at
        FOR UPDATE OF r SKIP LOCKED
        LIMIT ${limit}
      )
      UPDATE check_runs r
      SET status = 'running',
          attempts = attempts + 1,
          started_at = now(),
          lease_expires_at = now() + interval '45 seconds'
      FROM candidates, checks c
      WHERE r.id = candidates.id AND c.id = r.check_id
      RETURNING
        r.id, r.check_id, c.kind, c.target, c.timeout_ms,
        c.failure_threshold, c.recovery_threshold, c.auto_resolve_seconds,
        r.source
    `;
    return rows;
  });
}

export async function updateIncident(
  database: Sql,
  run: ClaimedRun,
  result: "success" | "failure" | "unknown",
  observedAt: string,
): Promise<void> {
  if (result === "unknown") return;
  await database.begin(async (transaction) => {
    const threshold =
      result === "failure" ? run.failure_threshold : run.recovery_threshold;
    const latest = await transaction<{ all_match: boolean }[]>`
      SELECT count(*) = ${threshold}
        AND bool_and(result = ${result}) AS all_match
      FROM (
        SELECT result FROM observations
        WHERE check_id = ${run.check_id}
        ORDER BY observed_at DESC
        LIMIT ${threshold}
      ) recent
    `;
    if (!latest[0]?.all_match) return;

    if (result === "failure") {
      const activeIncidents = await transaction<{ id: string }[]>`
        UPDATE incidents
        SET last_failure_at = ${observedAt}
        WHERE check_id = ${run.check_id}
          AND status IN ('open', 'acknowledged')
        RETURNING id
      `;
      if (activeIncidents.length > 0) return;

      const incidents = await transaction<{ id: string }[]>`
        INSERT INTO incidents (check_id, status, last_failure_at)
        VALUES (${run.check_id}, 'open', ${observedAt})
        ON CONFLICT (check_id) WHERE status IN ('open', 'acknowledged', 'recovered')
        DO UPDATE SET
          status = 'open',
          recovered_at = NULL,
          acknowledged_at = NULL,
          acknowledged_by = NULL,
          last_failure_at = EXCLUDED.last_failure_at
        WHERE incidents.status = 'recovered'
        RETURNING id
      `;
      const incident = incidents[0];
      if (incident) {
        await transaction`
          INSERT INTO incident_events (incident_id, event_type, detail)
          VALUES (${incident.id}, 'failure_confirmed', 'Consecutive check failure threshold reached')
        `;
      }
      return;
    }

    const recovered = await transaction<{ id: string; status: string }[]>`
      UPDATE incidents
      SET status = CASE
            WHEN recovered_at IS NOT NULL
              AND recovered_at <= now() - make_interval(secs => ${run.auto_resolve_seconds})
            THEN 'resolved'
            ELSE 'recovered'
          END,
          recovered_at = COALESCE(recovered_at, ${observedAt}),
          resolved_at = CASE
            WHEN recovered_at IS NOT NULL
              AND recovered_at <= now() - make_interval(secs => ${run.auto_resolve_seconds})
            THEN now()
            ELSE NULL
          END
      WHERE check_id = ${run.check_id}
        AND status IN ('open', 'acknowledged', 'recovered')
        AND (
          status <> 'recovered'
          OR recovered_at <= now() - make_interval(secs => ${run.auto_resolve_seconds})
        )
      RETURNING id, status
    `;
    const incident = recovered[0];
    if (incident) {
      await transaction`
        INSERT INTO incident_events (incident_id, event_type, detail)
        VALUES (
          ${incident.id},
          ${incident.status === "resolved" ? "auto_resolved" : "recovered"},
          'Consecutive successful check threshold reached'
        )
      `;
    }
  });
}

async function executeRun(database: Sql, run: ClaimedRun): Promise<void> {
  const policy = { ...probePolicy, timeoutMs: run.timeout_ms };
  let observation;
  let collectorFailed = false;

  try {
    observation = await runProbe(
      parseProbeTarget(run.target, run.kind),
      policy,
      run.kind === "snmp" ? process.env.SNMP_COMMUNITY ?? "" : "",
    );
  } catch (error) {
    collectorFailed = true;
    observation = {
      observedAt: new Date().toISOString(),
      result: "unknown" as const,
      latencyMs: null,
      value: null,
      unit: null,
      detail: error instanceof Error ? error.message.slice(0, 240) : "Probe collector failed",
    };
  }

  await database.begin(async (transaction) => {
    await transaction`
      INSERT INTO observations (
        check_id, run_id, observed_at, result, latency_ms,
        value_text, unit, detail, source
      )
      VALUES (
        ${run.check_id}, ${run.id}, ${observation.observedAt}, ${observation.result},
        ${observation.latencyMs}, ${observation.value}, ${observation.unit},
        ${observation.detail}, ${run.source}
      )
    `;
    await transaction`
      UPDATE check_runs
      SET status = ${collectorFailed ? "failed" : "completed"},
          completed_at = now(),
          lease_expires_at = NULL,
          error_code = ${collectorFailed ? "PROBE_COLLECTOR_FAILURE" : null}
      WHERE id = ${run.id}
    `;
  });

  if (!collectorFailed) {
    await updateIncident(database, run, observation.result, observation.observedAt);
  }
}

async function runWorker(database: Sql): Promise<void> {
  let stopping = false;
  const startedAt = new Date();
  const shutdown = () => {
    stopping = true;
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  console.info(JSON.stringify({ event: "worker.started", workerId, concurrency }));

  try {
    await database`
      INSERT INTO worker_heartbeat (worker_id, started_at, heartbeat_at)
      VALUES (${workerId}, ${startedAt}, now())
      ON CONFLICT (worker_id)
      DO UPDATE SET started_at = EXCLUDED.started_at, heartbeat_at = now()
    `;

    while (!stopping) {
      try {
        await recoverExpiredLeases(database);
        await scheduleDueChecks(database);
        const runs = await claimRuns(database, concurrency);
        await database`
          UPDATE worker_heartbeat
          SET heartbeat_at = now(), last_successful_cycle_at = now()
          WHERE worker_id = ${workerId}
        `;

        if (runs.length > 0) {
          await Promise.all(runs.map((run) => executeRun(database, run)));
        } else {
          await Bun.sleep(1_000);
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : "Unknown worker error";
        console.error(JSON.stringify({ event: "worker.cycle_failed", workerId, message }));
        await Bun.sleep(2_000);
      }
    }
  } finally {
    await database.end();
    console.info(JSON.stringify({ event: "worker.stopped", workerId }));
  }
}
