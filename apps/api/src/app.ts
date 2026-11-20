import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { Elysia, t } from "elysia";
import { createDatabase } from "../../../packages/database/src";
import {
  assertApprovedProbeTarget,
  type ProbeKind,
  type ProbePolicy,
} from "../../../packages/probes/src";
import type {
  AppRepository,
  IncidentFilters,
  NewCheck,
  SafeUser,
  UserRole,
} from "./repository";
import { PostgresRepository } from "./repository";

const SESSION_COOKIE = "monitor_session";
const CSRF_COOKIE = "monitor_csrf";
const SESSION_DEFAULT_TTL_HOURS = 12;
const dummyPasswordHash = Bun.password.hash("dummy-login-password", {
  algorithm: "argon2id",
  memoryCost: 19_456,
  timeCost: 2,
});

interface ApiOptions {
  repository?: AppRepository;
  nodeEnv?: string;
  sessionTtlHours?: number;
  probePolicy?: ProbePolicy;
}

interface AuthState {
  user: SafeUser | null;
  tokenHash: string | null;
  csrfHash: string | null;
}

const json = (
  value: unknown,
  status: number,
  cookies: string[] = [],
  extraHeaders: Record<string, string> = {},
): Response => {
  const headers = new Headers({
    "content-type": "application/json; charset=utf-8",
    ...extraHeaders,
  });
  for (const cookie of cookies) headers.append("set-cookie", cookie);
  return new Response(JSON.stringify(value), { status, headers });
};

const digest = (value: string): string =>
  createHash("sha256").update(value).digest("hex");

function safeEqual(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return (
    leftBuffer.length === rightBuffer.length &&
    timingSafeEqual(leftBuffer, rightBuffer)
  );
}

function readCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0 || part.slice(0, separator).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(separator + 1).trim());
    } catch {
      return null;
    }
  }
  return null;
}

function cookie(
  name: string,
  value: string,
  options: { httpOnly: boolean; secure: boolean; maxAge: number },
): string {
  return [
    `${name}=${encodeURIComponent(value)}`,
    "Path=/",
    `Max-Age=${options.maxAge}`,
    "SameSite=Strict",
    ...(options.httpOnly ? ["HttpOnly"] : []),
    ...(options.secure ? ["Secure"] : []),
  ].join("; ");
}

const csrfRequestIsValid = (request: Request): boolean => {
  const csrfCookie = readCookie(request.headers.get("cookie"), CSRF_COOKIE);
  const csrfHeader = request.headers.get("x-csrf-token");
  return Boolean(csrfCookie && csrfHeader && safeEqual(csrfCookie, csrfHeader));
};

function isProtectedRole(role: UserRole): boolean {
  return role === "network_admin" || role === "system_admin";
}

function isStaffRole(role: UserRole): boolean {
  return role !== "reporter";
}

function makeProbePolicy(): ProbePolicy {
  const production = process.env.NODE_ENV === "production";
  return {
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
}

const checkBody = t.Object({
  kind: t.Union([
    t.Literal("tcp"),
    t.Literal("http"),
    t.Literal("dns"),
    t.Literal("snmp"),
  ]),
  target: t.Object({
    host: t.String({ minLength: 1, maxLength: 253 }),
    port: t.Optional(t.Integer({ minimum: 1, maximum: 65_535 })),
    path: t.Optional(t.String({ maxLength: 2_048 })),
    expectedStatus: t.Optional(t.Integer({ minimum: 100, maximum: 599 })),
    oid: t.Optional(t.String({ maxLength: 128 })),
  }),
  intervalSeconds: t.Optional(t.Integer({ minimum: 10, maximum: 86_400 })),
  timeoutMs: t.Optional(t.Integer({ minimum: 100, maximum: 30_000 })),
});

export function createApiApp(options: ApiOptions = {}) {
  const database = options.repository ? null : createDatabase();
  const repository =
    options.repository ?? (database ? new PostgresRepository(database) : null);
  const secureCookies = (options.nodeEnv ?? process.env.NODE_ENV) === "production";
  const configuredTtl = Number(process.env.SESSION_TTL_HOURS);
  const ttlHours =
    options.sessionTtlHours ??
    (Number.isFinite(configuredTtl) && configuredTtl > 0
      ? configuredTtl
      : SESSION_DEFAULT_TTL_HOURS);
  const sessionTtlSeconds = Math.min(Math.max(ttlHours, 1), 168) * 3_600;
  const probePolicy = options.probePolicy ?? makeProbePolicy();
  const loginFailures = new Map<string, number[]>();
  const authCache = new WeakMap<Request, Promise<AuthState>>();

  const unavailable = json(
    { error: { code: "DATABASE_UNAVAILABLE", message: "Database is not configured" } },
    503,
  );

  const authState = (request: Request): Promise<AuthState> => {
    const cached = authCache.get(request);
    if (cached) return cached;
    const state = (async (): Promise<AuthState> => {
      if (!repository) return { user: null, tokenHash: null, csrfHash: null };
      const token = readCookie(request.headers.get("cookie"), SESSION_COOKIE);
      if (!token) return { user: null, tokenHash: null, csrfHash: null };
      const tokenHash = digest(token);
      try {
        const session = await repository.session(tokenHash);
        return session
          ? { user: session.user, tokenHash, csrfHash: session.csrfHash }
          : { user: null, tokenHash: null, csrfHash: null };
      } catch {
        return { user: null, tokenHash: null, csrfHash: null };
      }
    })();
    authCache.set(request, state);
    return state;
  };

  const app = new Elysia()
    .get("/", () => ({
      name: "Manacq Network Monitoring API",
      version: "0.1.0",
    }))
    .get("/healthz", () => ({ status: "ok" }))
    .get("/readyz", async ({ set }) => {
      if (!repository) {
        set.status = 503;
        return { status: "not_ready", database: "not_configured" };
      }
      try {
        await repository.ready();
        return { status: "ready", database: "available" };
      } catch {
        set.status = 503;
        return { status: "not_ready", database: "unavailable" };
      }
    })
    .onBeforeHandle(async ({ path, request, set }) => {
      if (!path.startsWith("/api/v1/")) return;
      if (!repository) return unavailable;
      if (path === "/api/v1/auth/csrf" || path === "/api/v1/auth/session") return;

      const auth = await authState(request);
      const isLogin = path === "/api/v1/auth/login" && request.method === "POST";
      if (request.method !== "GET") {
        if (!csrfRequestIsValid(request)) {
          set.status = 403;
          return {
            error: { code: "CSRF_INVALID", message: "Refresh the page and try again" },
          };
        }
        const csrfCookie = readCookie(request.headers.get("cookie"), CSRF_COOKIE);
        if (!isLogin && (
          !auth.csrfHash ||
          !csrfCookie ||
          !safeEqual(digest(csrfCookie), auth.csrfHash)
        )) {
          set.status = 403;
          return {
            error: { code: "CSRF_INVALID", message: "Refresh the page and try again" },
          };
        }
      }

      if (path === "/api/v1/auth/login" && request.method === "POST") return;
      if (!auth.user) {
        set.status = 401;
        return { error: { code: "UNAUTHENTICATED", message: "Sign in to continue" } };
      }
    })
    .get("/api/v1/auth/csrf", async ({ request }) => {
      const auth = await authState(request);
      const existing = readCookie(request.headers.get("cookie"), CSRF_COOKIE);
      if (existing && (!auth.csrfHash || digest(existing) === auth.csrfHash)) {
        return { csrfToken: existing };
      }

      const token = randomBytes(32).toString("base64url");
      if (repository && auth.tokenHash && auth.csrfHash) {
        await repository.rotateSessionCsrf(auth.tokenHash, digest(token));
      }
      return json(
        { csrfToken: token },
        200,
        [
          cookie(CSRF_COOKIE, token, {
            httpOnly: false,
            secure: secureCookies,
            maxAge: auth.tokenHash ? sessionTtlSeconds : 7_200,
          }),
        ],
      );
    })
    .get("/api/v1/auth/session", async ({ request }) => ({
      user: (await authState(request)).user,
    }))
    .post(
      "/api/v1/auth/login",
      async ({ body }) => {
        if (!repository) return unavailable;
        const username = body.username.trim();
        const now = Date.now();
        const key = username.toLowerCase();
        const failures = (loginFailures.get(key) ?? []).filter((at) => now - at < 60_000);
        if (failures.length >= 8) {
          return json(
            { error: { code: "RATE_LIMITED", message: "Too many login attempts" } },
            429,
            [],
            { "retry-after": "60" },
          );
        }

        const account = await repository.userByUsername(username);
        const candidateHash = account?.passwordHash ?? (await dummyPasswordHash);
        let valid = false;
        try {
          valid =
            candidateHash.startsWith("$argon2id$") &&
            (await Bun.password.verify(body.password, candidateHash));
        } catch {
          valid = false;
        }

        if (!account || !valid) {
          failures.push(now);
          loginFailures.set(key, failures);
          if (loginFailures.size > 5_000) {
            for (const [attemptKey, timestamps] of loginFailures) {
              if (timestamps.every((at) => now - at >= 60_000)) loginFailures.delete(attemptKey);
            }
          }
          return json(
            { error: { code: "INVALID_CREDENTIALS", message: "Username or password is incorrect" } },
            401,
          );
        }

        loginFailures.delete(key);
        const token = randomBytes(32).toString("base64url");
        const csrfToken = randomBytes(32).toString("base64url");
        await repository.createSession(
          digest(token),
          digest(csrfToken),
          account.id,
          new Date(Date.now() + sessionTtlSeconds * 1_000),
        );

        return json(
          {
            user: { id: account.id, username: account.username, role: account.role },
            csrfToken,
          },
          200,
          [
            cookie(SESSION_COOKIE, token, {
              httpOnly: true,
              secure: secureCookies,
              maxAge: sessionTtlSeconds,
            }),
            cookie(CSRF_COOKIE, csrfToken, {
              httpOnly: false,
              secure: secureCookies,
              maxAge: sessionTtlSeconds,
            }),
          ],
        );
      },
      {
        body: t.Object({
          username: t.String({ minLength: 1, maxLength: 128 }),
          password: t.String({ minLength: 1, maxLength: 1_024 }),
        }),
      },
    )
    .post("/api/v1/auth/logout", async ({ request }) => {
      if (!repository) return unavailable;
      const token = readCookie(request.headers.get("cookie"), SESSION_COOKIE);
      if (token) await repository.deleteSession(digest(token));
      return json(
        { status: "signed_out" },
        200,
        [
          cookie(SESSION_COOKIE, "", { httpOnly: true, secure: secureCookies, maxAge: 0 }),
          cookie(CSRF_COOKIE, "", { httpOnly: false, secure: secureCookies, maxAge: 0 }),
        ],
      );
    })
    .get("/api/v1/overview", async ({ request }) => {
      if (!repository) return unavailable;
      const overview = await repository.overview();
      const { user } = await authState(request);
      if (user?.role === "reporter") {
        return {
          ...overview,
          activeIncidents: 0,
          devices: [],
          worker: {
            status: "unknown" as const,
            heartbeatAt: null,
            lastSuccessfulCycleAt: null,
          },
        };
      }
      return overview;
    })
    .get("/api/v1/campuses", async ({ request, set }) => {
      if (!repository) return unavailable;
      const { user } = await authState(request);
      if (!user || !isStaffRole(user.role)) {
        set.status = 403;
        return { error: { code: "FORBIDDEN", message: "Staff permission required" } };
      }
      return { campuses: await repository.listCampuses() };
    })
    .post(
      "/api/v1/campuses",
      async ({ body, request, set }) => {
        if (!repository) return unavailable;
        const { user } = await authState(request);
        if (!user || !isProtectedRole(user.role)) {
          set.status = 403;
          return { error: { code: "FORBIDDEN", message: "Administrator permission required" } };
        }
        const slug = body.slug.trim().toLowerCase();
        if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
          set.status = 422;
          return { error: { code: "INVALID_SLUG", message: "Use lowercase letters, numbers and hyphens" } };
        }
        return await repository.createCampus(body.name.trim(), slug, body.timezone);
      },
      {
        body: t.Object({
          name: t.String({ minLength: 1, maxLength: 120 }),
          slug: t.String({ minLength: 1, maxLength: 80 }),
          timezone: t.String({ minLength: 1, maxLength: 80 }),
        }),
      },
    )
    .get("/api/v1/devices", async ({ request, set }) => {
      if (!repository) return unavailable;
      const { user } = await authState(request);
      if (!user || !isStaffRole(user.role)) {
        set.status = 403;
        return { error: { code: "FORBIDDEN", message: "Staff permission required" } };
      }
      return { devices: await repository.listDevices() };
    })
    .post(
      "/api/v1/devices",
      async ({ body, request, set }) => {
        if (!repository) return unavailable;
        const { user } = await authState(request);
        if (!user || !isProtectedRole(user.role)) {
          set.status = 403;
          return { error: { code: "FORBIDDEN", message: "Administrator permission required" } };
        }
        return await repository.createDevice(body);
      },
      {
        body: t.Object({
          campusId: t.String({ format: "uuid" }),
          name: t.String({ minLength: 1, maxLength: 120 }),
          hostname: t.String({ minLength: 1, maxLength: 253 }),
          location: t.Optional(t.String({ maxLength: 160 })),
          model: t.Optional(t.String({ maxLength: 120 })),
          fixture: t.Optional(t.Boolean()),
        }),
      },
    )
    .get("/api/v1/devices/:id/checks", async ({ params, request, set }) => {
      if (!repository) return unavailable;
      const { user } = await authState(request);
      if (!user || !isStaffRole(user.role)) {
        set.status = 403;
        return { error: { code: "FORBIDDEN", message: "Staff permission required" } };
      }
      const checks = await repository.listChecks(params.id);
      set.status = 200;
      return { checks };
    })
    .post(
      "/api/v1/devices/:id/checks",
      async ({ body, params, request, set }) => {
        if (!repository) return unavailable;
        const { user } = await authState(request);
        if (!user || !isProtectedRole(user.role)) {
          set.status = 403;
          return { error: { code: "FORBIDDEN", message: "Administrator permission required" } };
        }
        const target = body.target as Record<string, unknown>;
        try {
          assertApprovedProbeTarget(
            { ...target, kind: body.kind } as Parameters<typeof assertApprovedProbeTarget>[0],
            probePolicy,
          );
        } catch (error) {
          set.status = 422;
          return {
            error: {
              code: "PROBE_TARGET_NOT_APPROVED",
              message: error instanceof Error ? error.message : "Probe target is not approved",
            },
          };
        }
        const input: NewCheck = {
          kind: body.kind as ProbeKind,
          target,
          intervalSeconds: body.intervalSeconds ?? 60,
          timeoutMs: body.timeoutMs ?? 3_000,
        };
        return await repository.createCheck(params.id, input);
      },
      { body: checkBody },
    )
    .post("/api/v1/checks/:id/runs", async ({ params, request, set }) => {
      if (!repository) return unavailable;
      const { user } = await authState(request);
      if (!user || !isProtectedRole(user.role)) {
        set.status = 403;
        return { error: { code: "FORBIDDEN", message: "Administrator permission required" } };
      }
      const run = await repository.enqueueManualRun(params.id, user.id);
      if (!run) {
        set.status = 409;
        return {
          error: {
            code: "CHECK_RUN_ALREADY_ACTIVE",
            message: "This check already has a queued or running execution",
          },
        };
      }
      set.status = 202;
      return run;
    })
    .get("/api/v1/check-runs/:id", async ({ params, request, set }) => {
      if (!repository) return unavailable;
      const { user } = await authState(request);
      if (!user || !isStaffRole(user.role)) {
        set.status = 403;
        return { error: { code: "FORBIDDEN", message: "Staff permission required" } };
      }
      const run = await repository.getRun(params.id);
      if (!run) {
        set.status = 404;
        return { error: { code: "CHECK_RUN_NOT_FOUND", message: "Check run not found" } };
      }
      return run;
    })
    .get(
      "/api/v1/incidents",
      async ({ query, request, set }) => {
        if (!repository) return unavailable;
        const { user } = await authState(request);
        if (!user || !isStaffRole(user.role)) {
          set.status = 403;
          return { error: { code: "FORBIDDEN", message: "Staff permission required" } };
        }
        const filters: IncidentFilters = {};
        if (query.status) filters.status = query.status;
        if (query.campusId) filters.campusId = query.campusId;
        if (query.deviceId) filters.deviceId = query.deviceId;
        return { incidents: await repository.listIncidents(filters) };
      },
      {
        query: t.Object({
          status: t.Optional(
            t.Union([
              t.Literal("open"),
              t.Literal("acknowledged"),
              t.Literal("recovered"),
              t.Literal("resolved"),
            ]),
          ),
          campusId: t.Optional(t.String({ format: "uuid" })),
          deviceId: t.Optional(t.String({ format: "uuid" })),
        }),
      },
    )
    .get(
      "/api/v1/incidents/:id",
      async ({ params, request, set }) => {
        if (!repository) return unavailable;
        const { user } = await authState(request);
        if (!user || !isStaffRole(user.role)) {
          set.status = 403;
          return { error: { code: "FORBIDDEN", message: "Staff permission required" } };
        }
        const incident = await repository.getIncident(params.id);
        if (!incident) {
          set.status = 404;
          return { error: { code: "INCIDENT_NOT_FOUND", message: "Incident not found" } };
        }
        return { incident };
      },
      { params: t.Object({ id: t.String({ format: "uuid" }) }) },
    )
    .get(
      "/api/v1/incidents/:id/events",
      async ({ params, request, set }) => {
        if (!repository) return unavailable;
        const { user } = await authState(request);
        if (!user || !isStaffRole(user.role)) {
          set.status = 403;
          return { error: { code: "FORBIDDEN", message: "Staff permission required" } };
        }
        if (!(await repository.getIncident(params.id))) {
          set.status = 404;
          return { error: { code: "INCIDENT_NOT_FOUND", message: "Incident not found" } };
        }
        return { events: await repository.incidentEvents(params.id) };
      },
      { params: t.Object({ id: t.String({ format: "uuid" }) }) },
    )
    .post(
      "/api/v1/incidents/:id/acknowledge",
      async ({ params, request, set }) => {
        if (!repository) return unavailable;
        const { user } = await authState(request);
        if (!user || !isStaffRole(user.role)) {
          set.status = 403;
          return { error: { code: "FORBIDDEN", message: "Staff permission required" } };
        }
        const outcome = await repository.acknowledgeIncident(params.id, user.id);
        if (outcome.kind === "not_found") {
          set.status = 404;
          return { error: { code: "INCIDENT_NOT_FOUND", message: "Incident not found" } };
        }
        if (outcome.kind === "conflict") {
          set.status = 409;
          return {
            error: {
              code: "INCIDENT_STATE_CONFLICT",
              message: `Only open incidents can be acknowledged (current state: ${outcome.currentStatus})`,
            },
          };
        }
        return { incident: outcome.incident };
      },
      { params: t.Object({ id: t.String({ format: "uuid" }) }) },
    )
    .post(
      "/api/v1/incidents/:id/resolve",
      async ({ params, body, request, set }) => {
        if (!repository) return unavailable;
        const { user } = await authState(request);
        if (!user || !isStaffRole(user.role)) {
          set.status = 403;
          return { error: { code: "FORBIDDEN", message: "Staff permission required" } };
        }
        const outcome = await repository.resolveIncident(
          params.id,
          user.id,
          body.detail?.trim() || null,
        );
        if (outcome.kind === "not_found") {
          set.status = 404;
          return { error: { code: "INCIDENT_NOT_FOUND", message: "Incident not found" } };
        }
        if (outcome.kind === "conflict") {
          set.status = 409;
          return {
            error: {
              code: "INCIDENT_STATE_CONFLICT",
              message: "This incident has already been resolved",
            },
          };
        }
        return { incident: outcome.incident };
      },
      {
        params: t.Object({ id: t.String({ format: "uuid" }) }),
        body: t.Object({
          detail: t.Optional(t.String({ maxLength: 1_000 })),
        }),
      },
    );

  if (database) {
    app.onStop(async () => await database.end());
  }
  return app;
}
