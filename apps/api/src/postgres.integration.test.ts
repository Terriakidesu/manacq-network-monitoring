import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { createDatabase, runMigrations } from "../../../packages/database/src";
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
const password = "integration-only-password-2026";
const database = testDatabaseUrl ? createDatabase(testDatabaseUrl) : null;
const repository = database ? new PostgresRepository(database) : null;
const app = repository
  ? createApiApp({
      repository,
      nodeEnv: "test",
      probePolicy: {
        allowedHosts: ["127.0.0.1", "localhost"],
        allowedPorts: [80, 443, 161, 18_080],
        timeoutMs: 1_000,
      },
    })
  : null;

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
  });

  afterAll(async () => {
    if (!database) return;
    try {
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

    const insertedIncidents = await database!<{ id: string }[]>`
      INSERT INTO incidents (check_id, status, last_failure_at)
      VALUES (${createdCheck.id}, 'open', now())
      RETURNING id
    `;
    const incidentId = insertedIncidents[0]!.id;
    await database!`
      INSERT INTO incident_events (incident_id, event_type, detail)
      VALUES (${incidentId}, 'failure_confirmed', 'Consecutive check failure threshold reached')
    `;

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
      "resolved",
    ]);
    expect(recordedEvents.slice(1).every((event) => event.actor_id !== null)).toBe(true);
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

    const observations = await database!`
      SELECT count(*)::integer AS count
      FROM observations
      WHERE check_id = ${createdCheck.id}
    `;
    expect(observations[0]?.count).toBe(0);
    expect(await repository!.ready()).toBe(true);
  });
});
