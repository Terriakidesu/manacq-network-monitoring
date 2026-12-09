import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  countObservationsBefore,
  createDatabase,
  pruneObservationsBefore,
  runMigrations,
} from "../../../packages/database/src";
import { updateIncident, type ClaimedRun } from "../../worker/src/index";
import { PostgresRepository } from "./repository";
import { createApiApp } from "./app";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
if (testDatabaseUrl) {
  const databaseName = new URL(testDatabaseUrl).pathname.slice(1);
  if (!/(?:^|[_-])test$/i.test(databaseName)) {
    throw new Error(
      "TEST_DATABASE_URL must point to a disposable database whose name ends in _test or -test.",
    );
  }
}

const integration = describe.skipIf(!testDatabaseUrl);
const campusSlug = `integration-${randomUUID().slice(0, 8)}`;
const username = `integration-${randomUUID().slice(0, 8)}`;
const reporterUsername = `integration-reporter-${randomUUID().slice(0, 8)}`;
const otherReporterUsername = `integration-other-${randomUUID().slice(0, 8)}`;
const password = "integration-only-password-2026";
const database = testDatabaseUrl ? createDatabase(testDatabaseUrl) : null;
const repository = database ? new PostgresRepository(database) : null;
const app = repository
  ? createApiApp({
      repository,
      nodeEnv: "test",
      probePolicy: {
        timeoutMs: 1_000,
      },
    })
  : null;

async function loginHeaders(
  target: ReturnType<typeof createApiApp>,
  account: string,
): Promise<Record<string, string>> {
  const csrfResponse = await target.handle(new Request("http://localhost/api/v1/auth/csrf"));
  const csrf = (await csrfResponse.json()) as { csrfToken: string };
  const csrfCookieHeader = csrfResponse.headers
    .getSetCookie()
    .find((value) => value.startsWith("monitor_csrf="));
  if (!csrfCookieHeader) throw new Error("CSRF cookie was not set");
  const initialCsrfCookie = csrfCookieHeader.slice("monitor_csrf=".length).split(";")[0]!;
  const login = await target.handle(
    new Request("http://localhost/api/v1/auth/login", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: `monitor_csrf=${initialCsrfCookie}`,
        "x-csrf-token": csrf.csrfToken,
      },
      body: JSON.stringify({ username: account, password }),
    }),
  );
  if (login.status !== 200) throw new Error(`Could not sign in ${account}`);
  const cookies = login.headers.getSetCookie();
  const sessionCookie = cookies.find((value) => value.startsWith("monitor_session="));
  const csrfAfterLogin = cookies.find((value) => value.startsWith("monitor_csrf="));
  if (!sessionCookie || !csrfAfterLogin) throw new Error("Session cookies were not set");
  const session = sessionCookie.slice("monitor_session=".length).split(";")[0]!;
  const csrfToken = csrfAfterLogin.slice("monitor_csrf=".length).split(";")[0]!;
  return {
    "content-type": "application/json",
    cookie: `monitor_session=${session}; monitor_csrf=${csrfToken}`,
    "x-csrf-token": csrfToken,
  };
}

integration("PostgreSQL-backed inventory and session integration", () => {
  beforeAll(async () => {
    if (!database) throw new Error("TEST_DATABASE_URL is required");
    await runMigrations(database);
    const passwordHash = await Bun.password.hash(password, {
      algorithm: "argon2id",
      memoryCost: 19_456,
      timeCost: 2,
    });
    await database`
      INSERT INTO users (id, username, password_hash, role)
      VALUES (${randomUUID()}, ${username}, ${passwordHash}, 'system_admin')
    `;
    await database`
      INSERT INTO users (id, username, password_hash, role)
      VALUES
        (${randomUUID()}, ${reporterUsername}, ${passwordHash}, 'reporter'),
        (${randomUUID()}, ${otherReporterUsername}, ${passwordHash}, 'reporter')
    `;
  });

  afterAll(async () => {
    if (!database) return;
    try {
      await database`
        DELETE FROM audit_log
        WHERE entity_type = 'problem_report'
          AND entity_id IN (
            SELECT report.id
            FROM problem_reports report
            JOIN users reporter ON reporter.id = report.reporter_id
            WHERE reporter.username IN (${reporterUsername}, ${otherReporterUsername})
          )
      `;
      await database`
        DELETE FROM problem_reports
        WHERE reporter_id IN (
          SELECT id FROM users
          WHERE username IN (${reporterUsername}, ${otherReporterUsername})
        )
      `;
      await database`
        DELETE FROM audit_log
        WHERE entity_type = 'incident'
          AND entity_id IN (
            SELECT i.id
            FROM incidents i
            JOIN checks ch ON ch.id = i.check_id
            JOIN devices d ON d.id = ch.device_id
            JOIN campuses cp ON cp.id = d.campus_id
            WHERE cp.slug = ${campusSlug}
          )
      `;
      await database`
        DELETE FROM incidents
        WHERE check_id IN (
          SELECT ch.id
          FROM checks ch
          JOIN devices d ON d.id = ch.device_id
          JOIN campuses cp ON cp.id = d.campus_id
          WHERE cp.slug = ${campusSlug}
        )
      `;
      await database`
        DELETE FROM devices
        WHERE campus_id IN (SELECT id FROM campuses WHERE slug = ${campusSlug})
      `;
      await database`DELETE FROM campuses WHERE slug = ${campusSlug}`;
      await database`DELETE FROM users WHERE username = ${username}`;
      await database`
        DELETE FROM users WHERE username IN (${reporterUsername}, ${otherReporterUsername})
      `;
    } finally {
      await database.end();
    }
  });

  test("migrations are repeatable and constraints preserve the relational model", async () => {
    expect(await runMigrations(database!)).toEqual([]);
    const result = await database!<{ version: string }[]>`
      SELECT version FROM schema_migrations ORDER BY version
    `;
    expect(result.map(({ version }) => version)).toContain("001_initial.sql");
    expect(result.map(({ version }) => version)).toContain(
      "003_observation_retention_index.sql",
    );
  });

  test("inventory, run protection, and incident lifecycle use PostgreSQL", async () => {
    const csrfResponse = await app!.handle(
      new Request("http://localhost/api/v1/auth/csrf"),
    );
    const csrf = (await csrfResponse.json()) as { csrfToken: string };
    const initialCookie = csrfResponse.headers
      .getSetCookie()
      .find((value) => value.startsWith("monitor_csrf="));
    if (!initialCookie) throw new Error("CSRF cookie was not set");
    const csrfCookie = initialCookie.slice("monitor_csrf=".length).split(";")[0]!;

    const login = await app!.handle(
      new Request("http://localhost/api/v1/auth/login", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: `monitor_csrf=${csrfCookie}`,
          "x-csrf-token": csrf.csrfToken,
        },
        body: JSON.stringify({ username, password }),
      }),
    );
    expect(login.status).toBe(200);
    const cookies = login.headers.getSetCookie();
    const sessionCookie = cookies.find((value) => value.startsWith("monitor_session="));
    const newCsrfCookie = cookies.find((value) => value.startsWith("monitor_csrf="));
    if (!sessionCookie || !newCsrfCookie) throw new Error("Login cookies were not set");
    const session = sessionCookie.slice("monitor_session=".length).split(";")[0]!;
    const csrfAfterLogin = newCsrfCookie.slice("monitor_csrf=".length).split(";")[0]!;
    const headers = {
      "content-type": "application/json",
      cookie: `monitor_session=${session}; monitor_csrf=${csrfAfterLogin}`,
      "x-csrf-token": csrfAfterLogin,
    };

    const campus = await app!.handle(
      new Request("http://localhost/api/v1/campuses", {
        method: "POST",
        headers,
        body: JSON.stringify({ name: "Integration Campus", slug: campusSlug, timezone: "UTC" }),
      }),
    );
    expect(campus.status).toBe(200);
    const createdCampus = (await campus.json()) as { id: string };
    expect(createdCampus.id).toBeString();

    const updatedCampusResponse = await app!.handle(
      new Request(`http://localhost/api/v1/campuses/${createdCampus.id}`, {
        method: "PATCH",
        headers,
        body: JSON.stringify({
          name: "Integration Campus",
          slug: campusSlug,
          timezone: "Europe/London",
        }),
      }),
    );
    expect(updatedCampusResponse.status).toBe(200);
    expect(await updatedCampusResponse.json()).toMatchObject({
      id: createdCampus.id,
      name: "Integration Campus",
      slug: campusSlug,
      timezone: "Europe/London",
    });

    const device = await app!.handle(
      new Request("http://localhost/api/v1/devices", {
        method: "POST",
        headers,
        body: JSON.stringify({
          campusId: createdCampus.id,
          name: "Fixture router",
          hostname: "127.0.0.1",
          location: "Integration fixture",
          fixture: true,
        }),
      }),
    );
    expect(device.status).toBe(200);
    const createdDevice = (await device.json()) as { id: string; health: string };
    expect(createdDevice.health).toBe("unknown");

    const check = await app!.handle(
      new Request(`http://localhost/api/v1/devices/${createdDevice.id}/checks`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          kind: "tcp",
          target: { host: "127.0.0.1", port: 18_080 },
          intervalSeconds: 60,
          timeoutMs: 1_000,
        }),
      }),
    );
    expect(check.status).toBe(200);
    const createdCheck = (await check.json()) as {
      id: string;
      target: { host: string; port: number; kind: string };
    };
    expect(createdCheck.target).toEqual({
      host: "127.0.0.1",
      port: 18_080,
      kind: "tcp",
    });

    const queued = await app!.handle(
      new Request(`http://localhost/api/v1/checks/${createdCheck.id}/runs`, {
        method: "POST",
        headers,
      }),
    );
    expect(queued.status).toBe(202);
    const run = (await queued.json()) as { id: string; status: string };
    expect(run.status).toBe("queued");

    const duplicate = await app!.handle(
      new Request(`http://localhost/api/v1/checks/${createdCheck.id}/runs`, {
        method: "POST",
        headers,
      }),
    );
    expect(duplicate.status).toBe(409);

    const workerRun: ClaimedRun = {
      id: run.id,
      check_id: createdCheck.id,
      kind: "tcp",
      target: { host: "127.0.0.1", port: 18_080 },
      timeout_ms: 1_000,
      failure_threshold: 3,
      recovery_threshold: 1,
      auto_resolve_seconds: 300,
      source: "scheduled",
    };
    const workerObservationRunIds: string[] = [];
    const observationBase = Date.now() - 60_000;
    const recordWorkerObservation = async (
      result: "success" | "failure",
      sequence: number,
    ) => {
      const observedAt = new Date(observationBase + sequence * 1_000);
      const observationRunId = randomUUID();
      workerObservationRunIds.push(observationRunId);
      await database!`
        INSERT INTO check_runs (
          id, check_id, source, status, queued_at, started_at, completed_at
        )
        VALUES (
          ${observationRunId}, ${createdCheck.id}, 'scheduled', 'completed',
          ${observedAt}, ${observedAt}, ${observedAt}
        )
      `;
      await database!`
        INSERT INTO observations (check_id, run_id, observed_at, result, source)
        VALUES (${createdCheck.id}, ${observationRunId}, ${observedAt}, ${result}, 'scheduled')
      `;
      await updateIncident(database!, workerRun, result, observedAt.toISOString());
    };

    await recordWorkerObservation("failure", 1);
    await recordWorkerObservation("failure", 2);
    await recordWorkerObservation("failure", 3);
    const createdIncidents = await database!<{ id: string }[]>`
      SELECT id FROM incidents WHERE check_id = ${createdCheck.id}
    `;
    expect(createdIncidents).toHaveLength(1);
    const incidentId = createdIncidents[0]!.id;
    await recordWorkerObservation("failure", 4);
    const initialFailureEvents = await database!<{ count: number }[]>`
      SELECT count(*)::integer AS count
      FROM incident_events
      WHERE incident_id = ${incidentId} AND event_type = 'failure_confirmed'
    `;
    expect(initialFailureEvents[0]?.count).toBe(1);

    const incidentList = await app!.handle(
      new Request(
        `http://localhost/api/v1/incidents?status=open&campusId=${createdCampus.id}`,
        { headers },
      ),
    );
    expect(incidentList.status).toBe(200);
    expect(await incidentList.json()).toMatchObject({
      incidents: [{ id: incidentId, deviceName: "Fixture router", status: "open" }],
    });

    const incidentEvents = await app!.handle(
      new Request(`http://localhost/api/v1/incidents/${incidentId}/events`, { headers }),
    );
    expect(await incidentEvents.json()).toMatchObject({
      events: [{ eventType: "failure_confirmed", detail: "Consecutive check failure threshold reached" }],
    });

    const acknowledged = await app!.handle(
      new Request(`http://localhost/api/v1/incidents/${incidentId}/acknowledge`, {
        method: "POST",
        headers,
      }),
    );
    expect(acknowledged.status).toBe(200);
    expect(await acknowledged.json()).toMatchObject({
      incident: { id: incidentId, status: "acknowledged", acknowledgedBy: username },
    });

    const repeatedAcknowledge = await app!.handle(
      new Request(`http://localhost/api/v1/incidents/${incidentId}/acknowledge`, {
        method: "POST",
        headers,
      }),
    );
    expect(repeatedAcknowledge.status).toBe(409);

    await recordWorkerObservation("failure", 5);
    const acknowledgedIncident = await database!<{ status: string }[]>`
      SELECT status FROM incidents WHERE id = ${incidentId}
    `;
    expect(acknowledgedIncident[0]?.status).toBe("acknowledged");
    await recordWorkerObservation("success", 6);
    await recordWorkerObservation("success", 7);
    const recoveryEvents = await database!<{ event_type: string }[]>`
      SELECT event_type
      FROM incident_events
      WHERE incident_id = ${incidentId}
      ORDER BY created_at, id
    `;
    expect(recoveryEvents.map((event) => event.event_type)).toEqual([
      "failure_confirmed",
      "acknowledged",
      "recovered",
    ]);

    const resolved = await app!.handle(
      new Request(`http://localhost/api/v1/incidents/${incidentId}/resolve`, {
        method: "POST",
        headers,
        body: JSON.stringify({ detail: "Interface restored and verified" }),
      }),
    );
    expect(resolved.status).toBe(200);
    expect(await resolved.json()).toMatchObject({
      incident: { id: incidentId, status: "resolved" },
    });

    const recordedEvents = await database!`
      SELECT event_type, detail, actor_id
      FROM incident_events
      WHERE incident_id = ${incidentId}
      ORDER BY created_at, id
    `;
    expect(recordedEvents.map((event) => event.event_type)).toEqual([
      "failure_confirmed",
      "acknowledged",
      "recovered",
      "resolved",
    ]);
    expect(recordedEvents[0]?.actor_id).toBeNull();
    expect(recordedEvents[1]?.actor_id).toBeString();
    expect(recordedEvents[2]?.actor_id).toBeNull();
    expect(recordedEvents[3]?.actor_id).toBeString();
    for (const observationRunId of workerObservationRunIds) {
      await database!`DELETE FROM check_runs WHERE id = ${observationRunId}`;
    }
    const auditEntries = await database!`
      SELECT count(*)::integer AS count FROM audit_log
      WHERE entity_type = 'incident' AND entity_id = ${incidentId}
    `;
    expect(auditEntries[0]?.count).toBe(2);

    const resolvedList = await app!.handle(
      new Request(
        `http://localhost/api/v1/incidents?status=resolved&campusId=${createdCampus.id}`,
        { headers },
      ),
    );
    expect(await resolvedList.json()).toMatchObject({
      incidents: [{ id: incidentId, status: "resolved" }],
    });

    const reporterHeaders = await loginHeaders(app!, reporterUsername);
    const optionsResponse = await app!.handle(
      new Request("http://localhost/api/v1/problem-reports/options", {
        headers: reporterHeaders,
      }),
    );
    expect(optionsResponse.status).toBe(200);
    expect(await optionsResponse.json()).toMatchObject({ staff: [] });

    const reportResponse = await app!.handle(
      new Request("http://localhost/api/v1/problem-reports", {
        method: "POST",
        headers: reporterHeaders,
        body: JSON.stringify({
          subject: "Library Wi-Fi disconnects",
          description: "The connection drops several times during class.",
          categoryKey: "connectivity",
          campusId: createdCampus.id,
          deviceId: createdDevice.id,
        }),
      }),
    );
    await database!`SELECT setval('problem_report_reference_seq', 9999, true)`;
    const overflowingReferenceResponse = await app!.handle(
      new Request("http://localhost/api/v1/problem-reports", {
        method: "POST",
        headers: reporterHeaders,
        body: JSON.stringify({
          subject: "Second Wi-Fi report for sequence coverage",
          description: "A second report verifies long reference sequence values.",
          categoryKey: "other",
          campusId: createdCampus.id,
        }),
      }),
    );
    expect(overflowingReferenceResponse.status).toBe(201);
    const overflowingReference = (await overflowingReferenceResponse.json()) as {
      report: { id: string; reference: string };
    };
    expect(overflowingReference.report.reference).toMatch(/^PR-\d{6}-10000$/);
    expect(reportResponse.status).toBe(201);
    const createdReport = (await reportResponse.json()) as {
      report: { id: string; reference: string; state: string; priorityKey: string };
    };
    expect(createdReport.report).toMatchObject({
      state: "open",
      priorityKey: "high",
    });
    expect(createdReport.report.reference).toMatch(/^PR-\d{6}-\d{4,}$/);
    const reportId = createdReport.report.id;
    const defaultSla = await database!`
      SELECT
        extract(epoch FROM (response_due_at - created_at))::integer AS response_seconds,
        extract(epoch FROM (resolution_due_at - created_at))::integer AS resolution_seconds
      FROM problem_reports WHERE id = ${reportId}
    `;
    expect(defaultSla[0]).toMatchObject({
      response_seconds: 3_600,
      resolution_seconds: 28_800,
    });

    const otherReporterHeaders = await loginHeaders(app!, otherReporterUsername);
    const privateReport = await app!.handle(
      new Request(`http://localhost/api/v1/problem-reports/${reportId}`, {
        headers: otherReporterHeaders,
      }),
    );
    expect(privateReport.status).toBe(404);

    const hiddenInternalNote = await app!.handle(
      new Request(`http://localhost/api/v1/problem-reports/${reportId}/messages`, {
        method: "POST",
        headers,
        body: JSON.stringify({ body: "Check recent access-point failures.", internal: true }),
      }),
    );
    expect(hiddenInternalNote.status).toBe(201);
    const reporterTimeline = await app!.handle(
      new Request(`http://localhost/api/v1/problem-reports/${reportId}/messages`, {
        headers: reporterHeaders,
      }),
    );
    expect(await reporterTimeline.json()).toMatchObject({ messages: [] });

    const staffReply = await app!.handle(
      new Request(`http://localhost/api/v1/problem-reports/${reportId}/messages`, {
        method: "POST",
        headers,
        body: JSON.stringify({ body: "We are investigating the access point." }),
      }),
    );
    expect(staffReply.status).toBe(201);
    const visibleTimeline = await app!.handle(
      new Request(`http://localhost/api/v1/problem-reports/${reportId}/messages`, {
        headers: reporterHeaders,
      }),
    );
    expect(await visibleTimeline.json()).toMatchObject({
      messages: [{ body: "We are investigating the access point.", internal: false }],
    });
    const staffTimeline = await app!.handle(
      new Request(`http://localhost/api/v1/problem-reports/${reportId}/messages`, { headers }),
    );
    expect(await staffTimeline.json()).toMatchObject({
      messages: [
        { body: "Check recent access-point failures.", internal: true },
        { body: "We are investigating the access point.", internal: false },
      ],
    });

    const urgent = await app!.handle(
      new Request(`http://localhost/api/v1/problem-reports/${reportId}/priority`, {
        method: "PATCH",
        headers,
        body: JSON.stringify({ priorityKey: "urgent" }),
      }),
    );
    expect(urgent.status).toBe(200);
    expect(await urgent.json()).toMatchObject({ report: { priorityKey: "urgent" } });
    const urgentSla = await database!`
      SELECT
        extract(epoch FROM (response_due_at - created_at))::integer AS response_seconds,
        extract(epoch FROM (resolution_due_at - created_at))::integer AS resolution_seconds
      FROM problem_reports WHERE id = ${reportId}
    `;
    expect(urgentSla[0]).toMatchObject({
      response_seconds: 1_800,
      resolution_seconds: 14_400,
    });

    const adminUser = await database!<{ id: string }[]>`
      SELECT id FROM users WHERE username = ${username}
    `;
    const assigned = await app!.handle(
      new Request(`http://localhost/api/v1/problem-reports/${reportId}/assignment`, {
        method: "PUT",
        headers,
        body: JSON.stringify({ assigneeId: adminUser[0]!.id }),
      }),
    );
    expect(assigned.status).toBe(200);
    expect(await assigned.json()).toMatchObject({
      report: { state: "assigned", assignedToUsername: username },
    });

    const linked = await app!.handle(
      new Request(`http://localhost/api/v1/problem-reports/${reportId}/incidents`, {
        method: "POST",
        headers,
        body: JSON.stringify({ incidentId }),
      }),
    );
    expect(linked.status).toBe(200);
    const staffReport = await app!.handle(
      new Request(`http://localhost/api/v1/problem-reports/${reportId}`, { headers }),
    );
    expect(await staffReport.json()).toMatchObject({
      incidents: [{ id: incidentId, status: "resolved", deviceName: "Fixture router" }],
    });

    const inProgress = await app!.handle(
      new Request(`http://localhost/api/v1/problem-reports/${reportId}/state`, {
        method: "PATCH",
        headers,
        body: JSON.stringify({ state: "in_progress" }),
      }),
    );
    expect(inProgress.status).toBe(200);
    const resolvedReport = await app!.handle(
      new Request(`http://localhost/api/v1/problem-reports/${reportId}/state`, {
        method: "PATCH",
        headers,
        body: JSON.stringify({ state: "resolved" }),
      }),
    );
    expect(resolvedReport.status).toBe(200);
    const blockedReply = await app!.handle(
      new Request(`http://localhost/api/v1/problem-reports/${reportId}/messages`, {
        method: "POST",
        headers: reporterHeaders,
        body: JSON.stringify({ body: "The problem is still happening." }),
      }),
    );
    expect(blockedReply.status).toBe(409);

    const observations = await database!`
      SELECT count(*)::integer AS count
      FROM observations
      WHERE check_id = ${createdCheck.id}
    `;
    expect(observations[0]?.count).toBe(0);

    const now = new Date();
    const todayUtc = new Date(Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate(),
    ));
    const firstDay = new Date(todayUtc.getTime() - 2 * 24 * 60 * 60 * 1_000);
    const successAt = new Date(firstDay.getTime() + 12 * 60 * 60 * 1_000);
    const unknownAt = new Date(firstDay.getTime() + 13 * 60 * 60 * 1_000);
    const failureAt = new Date(firstDay.getTime() + 36 * 60 * 60 * 1_000);
    const manualAt = new Date(firstDay.getTime() + 37 * 60 * 60 * 1_000);
    const insertObservation = async (
      source: "scheduled" | "manual",
      observedAt: Date,
      result: "success" | "failure" | "unknown",
      latencyMs: number | null,
      detail: string | null = null,
      value: string | null = null,
      unit: string | null = null,
    ) => {
      const runs = await database!<{ id: string }[]>`
        INSERT INTO check_runs (check_id, source, status, queued_at, completed_at)
        VALUES (${createdCheck.id}, ${source}, 'completed', ${observedAt}, ${observedAt})
        RETURNING id
      `;
      await database!`
        INSERT INTO observations (
          check_id, run_id, observed_at, result, latency_ms, source, detail, value_text, unit
        )
        VALUES (
          ${createdCheck.id}, ${runs[0]!.id}, ${observedAt},
          ${result}, ${latencyMs}, ${source}, ${detail}, ${value}, ${unit}
        )
      `;
    };
    await insertObservation("scheduled", firstDay, "unknown", null);
    await insertObservation(
      "scheduled",
      new Date(firstDay.getTime() - 1),
      "success",
      50,
    );
    await insertObservation(
      "scheduled",
      new Date(todayUtc.getTime() + 24 * 60 * 60 * 1_000),
      "failure",
      100,
    );
    await insertObservation("scheduled", successAt, "success", 20);
    await insertObservation("scheduled", unknownAt, "unknown", null);
    await insertObservation("scheduled", failureAt, "failure", 80, "HTTP status 503", "503", "HTTP status");
    await insertObservation("manual", manualAt, "success", 5);

    const outageOpenedAt = new Date(firstDay.getTime() + 40 * 60 * 60 * 1_000);
    const outageRecoveredAt = new Date(outageOpenedAt.getTime() + 60 * 60 * 1_000);
    await database!`
      UPDATE incidents
      SET opened_at = ${outageOpenedAt},
          recovered_at = ${outageRecoveredAt},
          resolved_at = ${new Date(outageRecoveredAt.getTime() + 30 * 60 * 1_000)}
      WHERE id = ${incidentId}
    `;

    const historyFrom = new Date(firstDay.getTime() - 60 * 60_000);
    const historyThrough = new Date(outageRecoveredAt.getTime() + 60 * 60_000);
    const historyResponse = await app!.handle(
      new Request(
        `http://localhost/api/v1/monitoring/history?deviceId=${createdDevice.id}&checkId=${createdCheck.id}&from=${encodeURIComponent(historyFrom.toISOString())}&through=${encodeURIComponent(historyThrough.toISOString())}`,
        { headers },
      ),
    );
    expect(historyResponse.status).toBe(200);
    const history = await historyResponse.json() as {
      kind: string;
      bucketSeconds: number;
      buckets: {
        sampleCount: number;
        successSamples: number;
        failureSamples: number;
        unknownSamples: number;
        scheduledSamples: number;
        manualSamples: number;
        averageLatencyMs: number | null;
        p95LatencyMs: number | null;
      }[];
      samples: {
        checkKind: string;
        result: string;
        value: string | null;
        unit: string | null;
        detail: string | null;
      }[];
      samplesTruncated: boolean;
      incidents: { id: string; status: string; recoveredAt: string | null }[];
      incidentsTruncated: boolean;
    };
    expect(history.kind).toBe("history");
    expect(history.bucketSeconds).toBe(1_800);
    expect(history.buckets.reduce((sum, bucket) => sum + bucket.sampleCount, 0)).toBe(5);
    expect(history.buckets.reduce((sum, bucket) => sum + bucket.successSamples, 0)).toBe(2);
    expect(history.buckets.reduce((sum, bucket) => sum + bucket.failureSamples, 0)).toBe(1);
    expect(history.buckets.reduce((sum, bucket) => sum + bucket.unknownSamples, 0)).toBe(2);
    expect(history.buckets.reduce((sum, bucket) => sum + bucket.scheduledSamples, 0)).toBe(5);
    expect(history.buckets.reduce((sum, bucket) => sum + bucket.manualSamples, 0)).toBe(1);
    expect(history.buckets.some((bucket) => bucket.sampleCount === 0)).toBe(true);
    expect(history.buckets.some((bucket) => bucket.p95LatencyMs !== null)).toBe(true);
    expect(history.samplesTruncated).toBe(false);
    expect(history.samples).toContainEqual({
      checkKind: "http",
      result: "failure",
      value: "503",
      unit: "HTTP status",
      detail: "HTTP status 503",
    });
    expect(history.incidentsTruncated).toBe(false);
    expect(history.incidents).toMatchObject([{
      id: incidentId,
      status: "recovered",
      recoveredAt: outageRecoveredAt.toISOString(),
    }]);

    const allCheckHistoryResponse = await app!.handle(
      new Request(
        `http://localhost/api/v1/monitoring/history?deviceId=${createdDevice.id}&from=${encodeURIComponent(historyFrom.toISOString())}&through=${encodeURIComponent(historyThrough.toISOString())}`,
        { headers },
      ),
    );
    const allCheckHistory = await allCheckHistoryResponse.json() as {
      buckets: { averageLatencyMs: number | null; p95LatencyMs: number | null }[];
    };
    expect(allCheckHistoryResponse.status).toBe(200);
    expect(allCheckHistory.buckets.every((bucket) =>
      bucket.averageLatencyMs === null && bucket.p95LatencyMs === null,
    )).toBe(true);

    const fromDate = firstDay.toISOString().slice(0, 10);
    const throughDate = todayUtc.toISOString().slice(0, 10);
    const analyticsResponse = await app!.handle(
      new Request(
        `http://localhost/api/v1/analytics/availability?from=${fromDate}&through=${throughDate}&campusId=${createdCampus.id}&deviceId=${createdDevice.id}&checkId=${createdCheck.id}`,
        { headers },
      ),
    );
    expect(analyticsResponse.status).toBe(200);
    const analytics = await analyticsResponse.json() as {
      totals: {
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
      };
      devices: {
        deviceId: string;
        scheduledSamples: number;
        latencySamples: number;
        averageLatencyMs: number | null;
        p95LatencyMs: number | null;
        reportsSubmitted: number;
      }[];
      daily: {
        date: string;
        scheduledSamples: number;
        sampleSuccessRate: number | null;
      }[];
    };
    expect(analytics.totals).toMatchObject({
      devices: 1,
      scheduledSamples: 4,
      successSamples: 1,
      failureSamples: 1,
      unknownSamples: 2,
      sampleSuccessRate: 0.5,
      incidentsOpened: 1,
      outageMinutes: 60,
      reportsSubmitted: 2,
      reportsResolved: 1,
    });
    expect(analytics.devices).toMatchObject([{
      deviceId: createdDevice.id,
      scheduledSamples: 4,
      latencySamples: 2,
      averageLatencyMs: 50,
      p95LatencyMs: 77,
      reportsSubmitted: 1,
    }]);
    expect(analytics.daily).toMatchObject([
      {
        date: fromDate,
        scheduledSamples: 3,
        successSamples: 1,
        failureSamples: 0,
        unknownSamples: 2,
        sampleSuccessRate: 1,
      },
      { date: new Date(firstDay.getTime() + 24 * 60 * 60 * 1_000).toISOString().slice(0, 10), scheduledSamples: 1, sampleSuccessRate: 0 },
      { date: throughDate, scheduledSamples: 0, sampleSuccessRate: null },
    ]);

    const csvResponse = await app!.handle(
      new Request(
        `http://localhost/api/v1/exports/availability.csv?from=${fromDate}&through=${throughDate}&campusId=${createdCampus.id}&deviceId=${createdDevice.id}&checkId=${createdCheck.id}`,
        { headers },
      ),
    );
    expect(csvResponse.status).toBe(200);
    expect(await csvResponse.text()).toContain('"scheduled_samples"');

    const correlationReportStart = outageOpenedAt;
    const correlationReportEnd = outageRecoveredAt;
    const correlationReportResponse = await app!.handle(
      new Request("http://localhost/api/v1/problem-reports", {
        method: "POST",
        headers: reporterHeaders,
        body: JSON.stringify({
          subject: "Library Wi-Fi outage during class",
          description: "The connection was unavailable during the recorded outage.",
          categoryKey: "connectivity",
          campusId: createdCampus.id,
          deviceId: createdDevice.id,
          startedAt: correlationReportStart.toISOString(),
          endedAt: correlationReportEnd.toISOString(),
        }),
      }),
    );
    expect(correlationReportResponse.status).toBe(201);
    const correlationReport = (await correlationReportResponse.json()) as {
      report: { id: string; startedAt: string; endedAt: string };
    };
    expect(correlationReport.report).toMatchObject({
      startedAt: correlationReportStart.toISOString(),
      endedAt: correlationReportEnd.toISOString(),
    });

    const evidenceResponse = await app!.handle(
      new Request(
        `http://localhost/api/v1/problem-reports/${correlationReport.report.id}/evidence`,
        { headers },
      ),
    );
    expect(evidenceResponse.status).toBe(200);
    expect(await evidenceResponse.json()).toMatchObject({
      incidents: [{
        incident: { id: incidentId },
        linked: false,
        suggestion: {
          scope: "device",
          overlapMinutes: 60,
          reason: "Same device; incident overlapped the reported period by 60 min.",
        },
      }],
      window: { note: "Shaded period is the time reported by the user." },
    });

    const correlationFrom = correlationReportStart.toISOString().slice(0, 10);
    const correlationThrough = correlationReportEnd.toISOString().slice(0, 10);
    const reviewQueue = await app!.handle(
      new Request(
        `http://localhost/api/v1/evidence/correlation?from=${correlationFrom}&through=${correlationThrough}&view=review&campusId=${createdCampus.id}&deviceId=${createdDevice.id}`,
        { headers },
      ),
    );
    expect(reviewQueue.status).toBe(200);
    expect(await reviewQueue.json()).toMatchObject({
      reports: [{
        id: correlationReport.report.id,
        suggestions: [{
          incident: { id: incidentId },
          overlapMinutes: 60,
        }],
      }],
    });

    const correlationLink = await app!.handle(
      new Request(`http://localhost/api/v1/problem-reports/${correlationReport.report.id}/incidents`, {
        method: "POST",
        headers,
        body: JSON.stringify({ incidentId }),
      }),
    );
    expect(correlationLink.status).toBe(200);
    const linkedQueue = await app!.handle(
      new Request(
        `http://localhost/api/v1/evidence/correlation?from=${correlationFrom}&through=${correlationThrough}&view=linked&campusId=${createdCampus.id}&deviceId=${createdDevice.id}`,
        { headers },
      ),
    );
    expect(await linkedQueue.json()).toMatchObject({
      reports: [{
        id: correlationReport.report.id,
        linkedIncidents: [{ id: incidentId }],
        suggestions: [],
      }],
    });

    const oldOccurrenceStart = new Date(outageOpenedAt.getTime() - 30 * 24 * 60 * 60_000);
    const oldOccurrenceReportResponse = await app!.handle(
      new Request("http://localhost/api/v1/problem-reports", {
        method: "POST",
        headers: reporterHeaders,
        body: JSON.stringify({
          subject: "Earlier user report linked for context",
          description: "This report was submitted earlier and manually associated for review.",
          categoryKey: "connectivity",
          campusId: createdCampus.id,
          deviceId: createdDevice.id,
          startedAt: oldOccurrenceStart.toISOString(),
          endedAt: new Date(oldOccurrenceStart.getTime() + 20 * 60_000).toISOString(),
        }),
      }),
    );
    expect(oldOccurrenceReportResponse.status).toBe(201);
    const oldOccurrenceReport = await oldOccurrenceReportResponse.json() as {
      report: { id: string };
    };
    const oldOccurrenceLink = await app!.handle(
      new Request(
        `http://localhost/api/v1/problem-reports/${oldOccurrenceReport.report.id}/incidents`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({ incidentId }),
        },
      ),
    );
    expect(oldOccurrenceLink.status).toBe(200);
    const relatedReportsFromIncident = await app!.handle(
      new Request(
        `http://localhost/api/v1/evidence/correlation?from=${correlationFrom}&through=${correlationThrough}&view=linked&campusId=${createdCampus.id}&deviceId=${createdDevice.id}&incidentId=${incidentId}`,
        { headers },
      ),
    );
    expect(await relatedReportsFromIncident.json()).toMatchObject({
      reports: expect.arrayContaining([
        expect.objectContaining({ id: oldOccurrenceReport.report.id }),
      ]),
    });

    const correlationUnlink = await app!.handle(
      new Request(
        `http://localhost/api/v1/problem-reports/${correlationReport.report.id}/incidents/${incidentId}`,
        { method: "DELETE", headers },
      ),
    );
    expect(correlationUnlink.status).toBe(200);
    const dismiss = await app!.handle(
      new Request(
        `http://localhost/api/v1/problem-reports/${correlationReport.report.id}/incidents/${incidentId}/dismiss`,
        { method: "POST", headers },
      ),
    );
    expect(dismiss.status).toBe(200);
    const afterDismissal = await app!.handle(
      new Request(
        `http://localhost/api/v1/evidence/correlation?from=${correlationFrom}&through=${correlationThrough}&view=review&campusId=${createdCampus.id}&deviceId=${createdDevice.id}`,
        { headers },
      ),
    );
    expect(await afterDismissal.json()).toMatchObject({
      reports: [{
        id: correlationReport.report.id,
        linkedIncidents: [],
        suggestions: [],
      }],
    });
    const dismissalAudit = await database!`
      SELECT dismissed_by, dismissed_at
      FROM problem_report_incident_dismissals
      WHERE report_id = ${correlationReport.report.id}
        AND incident_id = ${incidentId}
    `;
    expect(dismissalAudit).toHaveLength(1);
    expect(dismissalAudit[0]?.dismissed_by).toBeString();
    const correlationAudit = await database!`
      SELECT action FROM audit_log
      WHERE entity_type = 'problem_report'
        AND entity_id = ${correlationReport.report.id}
      ORDER BY created_at
    `;
    expect(correlationAudit.map((entry) => entry.action)).toContain("problem_report.link_incident");
    expect(correlationAudit.map((entry) => entry.action)).toContain("problem_report.unlink_incident");
    expect(correlationAudit.map((entry) => entry.action)).toContain("problem_report.dismiss_incident_suggestion");

    expect(await repository!.ready()).toBe(true);

    const retentionCutoff = successAt;
    expect(await countObservationsBefore(database!, retentionCutoff)).toBe(2n);
    const runsBeforeRetention = await database!`
      SELECT count(*)::integer AS count
      FROM check_runs
      WHERE check_id = ${createdCheck.id}
    `;
    const incidentsBeforeRetention = await database!`
      SELECT count(*)::integer AS count
      FROM incidents
      WHERE check_id = ${createdCheck.id}
    `;
    const reportsBeforeRetention = await database!`
      SELECT count(*)::integer AS count
      FROM problem_reports
      WHERE campus_id = ${createdCampus.id}
    `;

    const pruned = await pruneObservationsBefore(database!, retentionCutoff, 1);
    expect(pruned).toEqual({ deleted: 2n, batches: 2 });
    expect(await countObservationsBefore(database!, retentionCutoff)).toBe(0n);
    const retainedObservations = await database!`
      SELECT count(*)::integer AS count
      FROM observations
      WHERE check_id = ${createdCheck.id}
        AND observed_at >= ${retentionCutoff}
    `;
    const runsAfterRetention = await database!`
      SELECT count(*)::integer AS count
      FROM check_runs
      WHERE check_id = ${createdCheck.id}
    `;
    const incidentsAfterRetention = await database!`
      SELECT count(*)::integer AS count
      FROM incidents
      WHERE check_id = ${createdCheck.id}
    `;
    const reportsAfterRetention = await database!`
      SELECT count(*)::integer AS count
      FROM problem_reports
      WHERE campus_id = ${createdCampus.id}
    `;
    expect(retainedObservations[0]?.count).toBe(5);
    expect(runsAfterRetention[0]?.count).toBe(runsBeforeRetention[0]?.count);
    expect(incidentsAfterRetention[0]?.count).toBe(incidentsBeforeRetention[0]?.count);
    expect(reportsAfterRetention[0]?.count).toBe(reportsBeforeRetention[0]?.count);

    await database!`
      UPDATE users SET disabled_at = now() WHERE username = ${username}
    `;
    const disabledSessionResponse = await app!.handle(
      new Request(
        "http://localhost/api/v1/analytics/availability?from=2026-11-01&through=2026-11-20",
        { headers },
      ),
    );
    expect(disabledSessionResponse.status).toBe(401);
  });
});
