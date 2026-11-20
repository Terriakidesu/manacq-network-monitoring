import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { createApiApp } from "./app";
import type {
  AppRepository,
  Campus,
  CheckSummary,
  DeviceSummary,
  IncidentEvent,
  IncidentFilters,
  IncidentMutationResult,
  IncidentSummary,
  NewCheck,
  NewDevice,
  Overview,
  RunSummary,
  SafeUser,
  StoredSession,
} from "./repository";

const administrator: SafeUser = {
  id: "45c8a4d0-19dd-468a-b8da-e86517523240",
  username: "admin",
  role: "system_admin",
};
const reporter: SafeUser = {
  id: "7fdfef2b-54a1-4ea0-bc66-38d5f4abfbe0",
  username: "student",
  role: "reporter",
};
let passwordHash = "";

class FakeRepository implements AppRepository {
  users = new Map<string, SafeUser & { passwordHash: string }>();
  sessions = new Map<string, StoredSession>();
  campuses: Campus[] = [];
  devices: DeviceSummary[] = [];
  incidents: IncidentSummary[] = [];
  events: IncidentEvent[] = [];

  async ready() {
    return true;
  }

  async userByUsername(username: string) {
    return this.users.get(username) ?? null;
  }

  async createSession(tokenHash: string, csrfHash: string, userId: string) {
    const user = [...this.users.values()].find((candidate) => candidate.id === userId);
    if (!user) throw new Error("missing user");
    this.sessions.set(tokenHash, {
      csrfHash,
      user: { id: user.id, username: user.username, role: user.role },
    });
  }

  async session(tokenHash: string) {
    return this.sessions.get(tokenHash) ?? null;
  }

  async rotateSessionCsrf(tokenHash: string, csrfHash: string) {
    const current = this.sessions.get(tokenHash);
    if (current) this.sessions.set(tokenHash, { ...current, csrfHash });
  }

  async deleteSession(tokenHash: string) {
    this.sessions.delete(tokenHash);
  }

  async listCampuses() {
    return this.campuses;
  }

  async createCampus(name: string, slug: string, timezone: string) {
    const campus = { id: crypto.randomUUID(), name, slug, timezone };
    this.campuses.push(campus);
    return campus;
  }

  async listDevices() {
    return this.devices;
  }

  async createDevice(input: NewDevice) {
    const campus = this.campuses.find(({ id }) => id === input.campusId);
    if (!campus) throw new Error("campus not found");
    const device: DeviceSummary = {
      id: crypto.randomUUID(),
      campusId: input.campusId,
      campusName: campus.name,
      name: input.name,
      hostname: input.hostname,
      location: input.location ?? "",
      model: input.model ?? "",
      fixture: input.fixture ?? false,
      health: "unknown",
      checkCount: 0,
      lastObservedAt: null,
    };
    this.devices.push(device);
    return device;
  }

  async listChecks(_deviceId: string): Promise<CheckSummary[]> {
    return [];
  }

  async createCheck(
    deviceId: string,
    input: NewCheck,
  ): Promise<CheckSummary> {
    return {
      id: crypto.randomUUID(),
      deviceId,
      ...input,
      enabled: true,
      lastResult: null,
      lastObservedAt: null,
      latencyMs: null,
      value: null,
      unit: null,
      detail: null,
    };
  }

  async enqueueManualRun(checkId: string, _userId: string): Promise<RunSummary> {
    return {
      id: crypto.randomUUID(),
      checkId,
      status: "queued",
      source: "manual",
      queuedAt: new Date().toISOString(),
      completedAt: null,
      result: null,
      latencyMs: null,
      value: null,
      unit: null,
      detail: null,
    };
  }

  async getRun(_runId: string): Promise<RunSummary | null> {
    return null;
  }

  async overview(): Promise<Overview> {
    return {
      totals: { healthy: 0, degraded: 0, failing: 0, unknown: 0 },
      activeIncidents: 0,
      devices: this.devices,
      worker: {
        status: "unknown",
        heartbeatAt: null,
        lastSuccessfulCycleAt: null,
      },
      generatedAt: new Date().toISOString(),
    };
  }

  async listIncidents(filters: IncidentFilters) {
    return this.incidents.filter((incident) =>
      (!filters.status || incident.status === filters.status) &&
      (!filters.campusId || incident.campusId === filters.campusId) &&
      (!filters.deviceId || incident.deviceId === filters.deviceId),
    );
  }

  async getIncident(incidentId: string) {
    return this.incidents.find((incident) => incident.id === incidentId) ?? null;
  }

  async incidentEvents(incidentId: string) {
    return this.events.filter((event) => event.incidentId === incidentId);
  }

  async acknowledgeIncident(
    incidentId: string,
    actorId: string,
  ): Promise<IncidentMutationResult> {
    const incident = await this.getIncident(incidentId);
    if (!incident) return { kind: "not_found" };
    if (incident.status !== "open") {
      return { kind: "conflict", currentStatus: incident.status };
    }
    const actor = [...this.users.values()].find((user) => user.id === actorId)?.username ?? actorId;
    incident.status = "acknowledged";
    incident.acknowledgedAt = new Date().toISOString();
    incident.acknowledgedBy = actor;
    this.events.push({
      id: crypto.randomUUID(),
      incidentId,
      eventType: "acknowledged",
      detail: "Incident acknowledged",
      actor,
      createdAt: new Date().toISOString(),
    });
    return { kind: "updated", incident };
  }

  async resolveIncident(
    incidentId: string,
    actorId: string,
    detail: string | null,
  ): Promise<IncidentMutationResult> {
    const incident = await this.getIncident(incidentId);
    if (!incident) return { kind: "not_found" };
    if (incident.status === "resolved") {
      return { kind: "conflict", currentStatus: incident.status };
    }
    const actor = [...this.users.values()].find((user) => user.id === actorId)?.username ?? actorId;
    incident.status = "resolved";
    incident.resolvedAt = new Date().toISOString();
    this.events.push({
      id: crypto.randomUUID(),
      incidentId,
      eventType: "resolved",
      detail: detail?.trim() || "Incident manually resolved",
      actor,
      createdAt: new Date().toISOString(),
    });
    return { kind: "updated", incident };
  }
}

let repository: FakeRepository;
let app: ReturnType<typeof createApiApp>;
const responses: Response[] = [];

beforeAll(async () => {
  passwordHash = await Bun.password.hash("correct horse battery staple", {
    algorithm: "argon2id",
    memoryCost: 19_456,
    timeCost: 2,
  });
});

afterEach(() => {
  responses.length = 0;
});

function startApp() {
  repository = new FakeRepository();
  repository.users.set("admin", { ...administrator, passwordHash });
  repository.users.set("student", { ...reporter, passwordHash });
  app = createApiApp({
    repository,
    nodeEnv: "test",
    probePolicy: {
      allowedHosts: ["localhost", "127.0.0.1"],
      allowedPorts: [80, 443, 161, 8080],
      timeoutMs: 500,
    },
  });
}

async function request(path: string, init: RequestInit = {}) {
  const response = await app.handle(
    new Request(`http://localhost${path}`, {
      ...init,
      headers: {
        ...(init.headers ?? {}),
        ...(init.body && !new Headers(init.headers).has("content-type")
          ? { "content-type": "application/json" }
          : {}),
      },
    }),
  );
  responses.push(response);
  return response;
}

function cookieValue(response: Response, name: string): string {
  const cookies = response.headers.getSetCookie();
  const cookie = cookies.find((value) => value.startsWith(`${name}=`));
  if (!cookie) throw new Error(`Missing ${name} cookie`);
  return cookie.slice(name.length + 1).split(";")[0]!;
}

async function signIn(username = "admin", password = "correct horse battery staple") {
  const csrfResponse = await request("/api/v1/auth/csrf");
  const csrfBody = (await csrfResponse.json()) as { csrfToken: string };
  const csrfCookie = cookieValue(csrfResponse, "monitor_csrf");
  const loginResponse = await request("/api/v1/auth/login", {
    method: "POST",
    headers: {
      cookie: `monitor_csrf=${csrfCookie}`,
      "x-csrf-token": csrfBody.csrfToken,
    },
    body: JSON.stringify({ username, password }),
  });
  return {
    response: loginResponse,
    sessionCookie:
      loginResponse.status === 200
        ? cookieValue(loginResponse, "monitor_session")
        : "",
    csrfCookie:
      loginResponse.status === 200
        ? cookieValue(loginResponse, "monitor_csrf")
        : "",
  };
}

describe("versioned API security and health", () => {
  test("liveness does not depend on PostgreSQL; readiness does", async () => {
    startApp();
    expect((await request("/healthz")).status).toBe(200);
    expect((await request("/readyz")).status).toBe(200);
  });

  test("unauthenticated inventory access is denied", async () => {
    startApp();
    const response = await request("/api/v1/devices");
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({
      error: { code: "UNAUTHENTICATED" },
    });
  });

  test("Argon2id login rotates into an HttpOnly session and logout revokes it", async () => {
    startApp();
    const signedIn = await signIn();
    expect(signedIn.response.status).toBe(200);
    expect(
      responses[1]?.headers.getSetCookie().find((value) => value.startsWith("monitor_session=")),
    ).toContain("HttpOnly");

    const sessionResponse = await request("/api/v1/auth/session", {
      headers: { cookie: `monitor_session=${signedIn.sessionCookie}` },
    });
    expect(await sessionResponse.json()).toMatchObject({
      user: { username: "admin", role: "system_admin" },
    });

    const logout = await request("/api/v1/auth/logout", {
      method: "POST",
      headers: {
        cookie: `monitor_session=${signedIn.sessionCookie}; monitor_csrf=${signedIn.csrfCookie}`,
        "x-csrf-token": signedIn.csrfCookie,
      },
    });
    expect(logout.status).toBe(200);
    expect(repository.sessions.size).toBe(0);
  });

  test("state changes require CSRF and administrator permissions", async () => {
    startApp();
    const signedIn = await signIn("student");
    const headers = {
      cookie: `monitor_session=${signedIn.sessionCookie}; monitor_csrf=${signedIn.csrfCookie}`,
      "x-csrf-token": signedIn.csrfCookie,
    };
    const denied = await request("/api/v1/campuses", {
      method: "POST",
      headers,
      body: JSON.stringify({ name: "North", slug: "north", timezone: "UTC" }),
    });
    expect(denied.status).toBe(403);

    const missingCsrf = await request("/api/v1/campuses", {
      method: "POST",
      headers: { cookie: `monitor_session=${signedIn.sessionCookie}` },
      body: JSON.stringify({ name: "North", slug: "north", timezone: "UTC" }),
    });
    expect(missingCsrf.status).toBe(403);

    const admin = await signIn();
    const created = await request("/api/v1/campuses", {
      method: "POST",
      headers: {
        cookie: `monitor_session=${admin.sessionCookie}; monitor_csrf=${admin.csrfCookie}`,
        "x-csrf-token": admin.csrfCookie,
      },
      body: JSON.stringify({ name: "North", slug: "north", timezone: "UTC" }),
    });
    expect(created.status).toBe(200);
    expect(repository.campuses).toHaveLength(1);
  });

  test("login errors do not distinguish unknown usernames from bad passwords", async () => {
    startApp();
    const unknown = await signIn("missing");
    const incorrect = await signIn("admin", "incorrect password");
    expect(unknown.response.status).toBe(401);
    expect(incorrect.response.status).toBe(401);
    expect(await unknown.response.json()).toEqual(await incorrect.response.json());
  });

  test("staff can acknowledge and resolve incidents while reporters cannot", async () => {
    startApp();
    const incidentId = "85b96267-53a3-4c4b-bbec-c32be94d7abc";
    repository.incidents.push({
      id: incidentId,
      checkId: crypto.randomUUID(),
      checkKind: "tcp",
      deviceId: crypto.randomUUID(),
      deviceName: "Core switch",
      deviceHostname: "switch.example.test",
      campusId: crypto.randomUUID(),
      campusName: "North Campus",
      status: "open",
      openedAt: new Date().toISOString(),
      acknowledgedAt: null,
      acknowledgedBy: null,
      recoveredAt: null,
      resolvedAt: null,
      lastFailureAt: new Date().toISOString(),
    });

    const staff = await signIn();
    const staffHeaders = {
      cookie: `monitor_session=${staff.sessionCookie}; monitor_csrf=${staff.csrfCookie}`,
      "x-csrf-token": staff.csrfCookie,
    };
    const incidents = await request("/api/v1/incidents?status=open", {
      headers: staffHeaders,
    });
    expect(incidents.status).toBe(200);
    expect(await incidents.json()).toMatchObject({
      incidents: [{ id: incidentId, status: "open", deviceName: "Core switch" }],
    });

    const acknowledged = await request(`/api/v1/incidents/${incidentId}/acknowledge`, {
      method: "POST",
      headers: staffHeaders,
    });
    expect(acknowledged.status).toBe(200);
    expect(await acknowledged.json()).toMatchObject({
      incident: { id: incidentId, status: "acknowledged", acknowledgedBy: "admin" },
    });

    const resolved = await request(`/api/v1/incidents/${incidentId}/resolve`, {
      method: "POST",
      headers: staffHeaders,
      body: JSON.stringify({ detail: "Link restored and verified" }),
    });
    expect(resolved.status).toBe(200);
    expect(await resolved.json()).toMatchObject({
      incident: { id: incidentId, status: "resolved" },
    });
    expect(repository.events.map(({ eventType, detail }) => ({ eventType, detail }))).toEqual([
      { eventType: "acknowledged", detail: "Incident acknowledged" },
      { eventType: "resolved", detail: "Link restored and verified" },
    ]);

    const repeatedResolve = await request(`/api/v1/incidents/${incidentId}/resolve`, {
      method: "POST",
      headers: staffHeaders,
      body: JSON.stringify({}),
    });
    expect(repeatedResolve.status).toBe(409);

    const reporter = await signIn("student");
    const reporterHeaders = {
      cookie: `monitor_session=${reporter.sessionCookie}; monitor_csrf=${reporter.csrfCookie}`,
      "x-csrf-token": reporter.csrfCookie,
    };
    expect((await request("/api/v1/incidents", { headers: reporterHeaders })).status).toBe(403);
    const reporterAction = await request(`/api/v1/incidents/${incidentId}/acknowledge`, {
      method: "POST",
      headers: reporterHeaders,
    });
    expect(reporterAction.status).toBe(403);
  });
});
