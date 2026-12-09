import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { Elysia, t } from "elysia";
import { createDatabase } from "../../../packages/database/src";
import {
  assertValidProbeTarget,
  type ProbeKind,
  type ProbePolicy,
} from "../../../packages/probes/src";
import type {
  AppRepository,
  CorrelationQueueFilters,
  IncidentFilters,
  IncidentStatus,
  MonitoringAnalytics,
  MonitoringAnalyticsFilters,
  NewCheck,
  NewDevice,
  ObservationHistoryFilters,
  ProblemReportFilters,
  ProblemReportState,
  SafeUser,
  UserRole,
} from "./repository";
import { PostgresRepository } from "./repository";

const SESSION_COOKIE = "monitor_session";
const CSRF_COOKIE = "monitor_csrf";
const SESSION_DEFAULT_TTL_HOURS = 12;
const LOGIN_FAILURE_WINDOW_MS = 60_000;
const LOGIN_FAILURE_LIMIT = 8;
const LOGIN_FAILURE_BUCKET_LIMIT = 5_000;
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

function parseUtcDate(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value
    ? null
    : date;
}

function isValidTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

function isUniqueConstraintViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "23505"
  );
}

function analyticsFilters(
  fromValue: string,
  throughValue: string,
  campusId?: string,
  deviceId?: string,
  checkId?: string,
): MonitoringAnalyticsFilters | null {
  const from = parseUtcDate(fromValue);
  const through = parseUtcDate(throughValue);
  if (!from || !through || from > through || (checkId && !deviceId)) return null;

  const dayMs = 24 * 60 * 60 * 1_000;
  const dayCount = Math.floor((through.getTime() - from.getTime()) / dayMs) + 1;
  const now = new Date();
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  if (dayCount > 366 || through.getTime() > todayUtc) return null;

  const endOfSelectedDay = through.getTime() + dayMs;
  const to = new Date(Math.min(endOfSelectedDay, now.getTime()));
  return {
    from,
    to,
    fromDate: fromValue,
    throughDate: throughValue,
    ...(campusId ? { campusId } : {}),
    ...(deviceId ? { deviceId } : {}),
    ...(checkId ? { checkId } : {}),
  };
}

function observationHistoryFilters(
  fromValue: string,
  throughValue: string,
  deviceId?: string,
  campusId?: string,
  checkId?: string,
): ObservationHistoryFilters | null {
  const from = new Date(fromValue);
  const through = new Date(throughValue);
  const duration = through.getTime() - from.getTime();
  if (
    !Number.isFinite(from.getTime()) ||
    !Number.isFinite(through.getTime()) ||
    duration <= 0 ||
    duration > 7 * 24 * 60 * 60_000 ||
    through.getTime() > Date.now() ||
    (!deviceId && !campusId) ||
    (checkId && !deviceId)
  ) {
    return null;
  }
  const bucketSeconds = duration <= 60 * 60_000
    ? 60
    : duration <= 24 * 60 * 60_000
      ? 300
      : 1_800;
  return {
    from,
    through,
    bucketSeconds,
    ...(deviceId ? { deviceId } : {}),
    ...(campusId ? { campusId } : {}),
    ...(checkId ? { checkId } : {}),
  };
}

function correlationQueueFilters(
  fromValue: string,
  throughValue: string,
  view: CorrelationQueueFilters["view"],
  campusId?: string,
  deviceId?: string,
  reportState?: ProblemReportState,
  incidentStatus?: IncidentStatus,
  incidentId?: string,
): CorrelationQueueFilters | null {
  const analytics = analyticsFilters(fromValue, throughValue, campusId, deviceId);
  if (!analytics) return null;
  return {
    from: analytics.from,
    through: analytics.to,
    fromDate: analytics.fromDate,
    throughDate: analytics.throughDate,
    view,
    ...(analytics.campusId ? { campusId: analytics.campusId } : {}),
    ...(analytics.deviceId ? { deviceId: analytics.deviceId } : {}),
    ...(reportState ? { reportState } : {}),
    ...(incidentStatus ? { incidentStatus } : {}),
    ...(incidentId ? { incidentId } : {}),
  };
}

function csvCell(value: string | number | null): string {
  const text = value === null ? "" : String(value);
  const safe = typeof value === "string" && /^[\t\r\n ]*[=+\-@]/.test(value)
    ? `'${value}`
    : text;
  return `"${safe.replaceAll('"', '""')}"`;
}

function csvPercent(value: number | null): number | null {
  return value === null ? null : Number((value * 100).toFixed(2));
}

function availabilityCsv(analytics: MonitoringAnalytics): string {
  const rows: (string | number | null)[][] = [
    [
      "row_type",
      "from_utc",
      "through_utc",
      "campus_id",
      "campus_name",
      "device_id",
      "device_name",
      "scheduled_samples",
      "success_samples",
      "failure_samples",
      "unknown_samples",
      "sample_success_rate_percent",
      "latency_samples",
      "average_latency_ms",
      "p95_latency_ms",
      "incidents_opened",
      "outage_minutes",
      "problem_reports_submitted",
      "problem_reports_resolved",
      "average_first_response_minutes",
      "average_resolution_minutes",
    ],
    [
      "total",
      analytics.fromDate,
      analytics.throughDate,
      null,
      "All selected campuses",
      null,
      "All selected devices",
      analytics.totals.scheduledSamples,
      analytics.totals.successSamples,
      analytics.totals.failureSamples,
      analytics.totals.unknownSamples,
      csvPercent(analytics.totals.sampleSuccessRate),
      null,
      null,
      null,
      analytics.totals.incidentsOpened,
      Number(analytics.totals.outageMinutes.toFixed(2)),
      analytics.totals.reportsSubmitted,
      analytics.totals.reportsResolved,
      analytics.totals.averageFirstResponseMinutes === null
        ? null
        : Number(analytics.totals.averageFirstResponseMinutes.toFixed(2)),
      analytics.totals.averageResolutionMinutes === null
        ? null
        : Number(analytics.totals.averageResolutionMinutes.toFixed(2)),
    ],
    ...analytics.devices.map((device) => [
      "device",
      analytics.fromDate,
      analytics.throughDate,
      device.campusId,
      device.campusName,
      device.deviceId,
      device.deviceName,
      device.scheduledSamples,
      device.successSamples,
      device.failureSamples,
      device.unknownSamples,
      csvPercent(device.sampleSuccessRate),
      device.latencySamples,
      device.averageLatencyMs === null ? null : Number(device.averageLatencyMs.toFixed(2)),
      device.p95LatencyMs === null ? null : Number(device.p95LatencyMs.toFixed(2)),
      device.incidentsOpened,
      Number(device.outageMinutes.toFixed(2)),
      device.reportsSubmitted,
      device.reportsResolved,
      device.averageFirstResponseMinutes === null
        ? null
        : Number(device.averageFirstResponseMinutes.toFixed(2)),
      device.averageResolutionMinutes === null
        ? null
        : Number(device.averageResolutionMinutes.toFixed(2)),
    ]),
  ];
  return `${rows.map((row) => row.map(csvCell).join(",")).join("\r\n")}\r\n`;
}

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
  return {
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

const availabilityQuery = t.Object({
  from: t.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" }),
  through: t.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" }),
  campusId: t.Optional(t.String({ format: "uuid" })),
  deviceId: t.Optional(t.String({ format: "uuid" })),
  checkId: t.Optional(t.String({ format: "uuid" })),
});

const observationHistoryQuery = t.Object({
  from: t.String({ format: "date-time" }),
  through: t.String({ format: "date-time" }),
  deviceId: t.Optional(t.String({ format: "uuid" })),
  campusId: t.Optional(t.String({ format: "uuid" })),
  checkId: t.Optional(t.String({ format: "uuid" })),
});

const evidenceQueueQuery = t.Object({
  from: t.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" }),
  through: t.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" }),
  view: t.Optional(t.Union([
    t.Literal("review"),
    t.Literal("linked"),
    t.Literal("incidents"),
  ])),
  campusId: t.Optional(t.String({ format: "uuid" })),
  deviceId: t.Optional(t.String({ format: "uuid" })),
  reportState: t.Optional(t.Union([
    t.Literal("open"),
    t.Literal("assigned"),
    t.Literal("in_progress"),
    t.Literal("waiting_reporter"),
    t.Literal("awaiting_verification"),
    t.Literal("resolved"),
  ])),
  incidentStatus: t.Optional(t.Union([
    t.Literal("open"),
    t.Literal("acknowledged"),
    t.Literal("recovered"),
    t.Literal("resolved"),
  ])),
  incidentId: t.Optional(t.String({ format: "uuid" })),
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
      name: "Network Monitoring API",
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
        const failures = (loginFailures.get(key) ?? []).filter(
          (at) => now - at < LOGIN_FAILURE_WINDOW_MS,
        );
        if (failures.length >= LOGIN_FAILURE_LIMIT) {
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
          if (
            !loginFailures.has(key) &&
            loginFailures.size >= LOGIN_FAILURE_BUCKET_LIMIT
          ) {
            for (const [attemptKey, timestamps] of loginFailures) {
              if (timestamps.every((at) => now - at >= LOGIN_FAILURE_WINDOW_MS)) {
                loginFailures.delete(attemptKey);
              }
            }
            if (loginFailures.size >= LOGIN_FAILURE_BUCKET_LIMIT) {
              const oldestKey = loginFailures.keys().next().value;
              if (oldestKey !== undefined) loginFailures.delete(oldestKey);
            }
          }
          loginFailures.set(key, failures);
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
        const name = body.name.trim();
        const slug = body.slug.trim().toLowerCase();
        const timezone = body.timezone.trim();
        if (!name) {
          set.status = 422;
          return { error: { code: "INVALID_NAME", message: "Enter a campus name" } };
        }
        if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
          set.status = 422;
          return { error: { code: "INVALID_SLUG", message: "Use lowercase letters, numbers and hyphens" } };
        }
        if (!isValidTimeZone(timezone)) {
          set.status = 422;
          return { error: { code: "INVALID_TIMEZONE", message: "Enter a valid IANA time zone, such as UTC or Europe/London" } };
        }
        try {
          return await repository.createCampus(name, slug, timezone);
        } catch (error) {
          if (!isUniqueConstraintViolation(error)) throw error;
          set.status = 409;
          return { error: { code: "CAMPUS_SLUG_CONFLICT", message: "That campus URL slug is already in use" } };
        }
      },
      {
        body: t.Object({
          name: t.String({ minLength: 1, maxLength: 120 }),
          slug: t.String({ minLength: 1, maxLength: 80 }),
          timezone: t.String({ minLength: 1, maxLength: 80 }),
        }),
      },
    )
    .patch(
      "/api/v1/campuses/:id",
      async ({ body, params, request, set }) => {
        if (!repository) return unavailable;
        const { user } = await authState(request);
        if (!user || !isProtectedRole(user.role)) {
          set.status = 403;
          return { error: { code: "FORBIDDEN", message: "Administrator permission required" } };
        }
        const name = body.name.trim();
        const slug = body.slug.trim().toLowerCase();
        const timezone = body.timezone.trim();
        if (!name) {
          set.status = 422;
          return { error: { code: "INVALID_NAME", message: "Enter a campus name" } };
        }
        if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
          set.status = 422;
          return { error: { code: "INVALID_SLUG", message: "Use lowercase letters, numbers and hyphens" } };
        }
        if (!isValidTimeZone(timezone)) {
          set.status = 422;
          return { error: { code: "INVALID_TIMEZONE", message: "Enter a valid IANA time zone, such as UTC or Europe/London" } };
        }
        try {
          const campus = await repository.updateCampus(params.id, name, slug, timezone);
          if (!campus) {
            set.status = 404;
            return { error: { code: "CAMPUS_NOT_FOUND", message: "Campus not found" } };
          }
          return campus;
        } catch (error) {
          if (!isUniqueConstraintViolation(error)) throw error;
          set.status = 409;
          return { error: { code: "CAMPUS_SLUG_CONFLICT", message: "That campus URL slug is already in use" } };
        }
      },
      {
        params: t.Object({ id: t.String({ format: "uuid" }) }),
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
    .patch(
      "/api/v1/devices/:id",
      async ({ body, params, request, set }) => {
        if (!repository) return unavailable;
        const { user } = await authState(request);
        if (!user || !isProtectedRole(user.role)) {
          set.status = 403;
          return { error: { code: "FORBIDDEN", message: "Administrator permission required" } };
        }
        const input: NewDevice = {
          ...body,
          name: body.name.trim(),
          hostname: body.hostname.trim(),
          location: body.location?.trim() ?? "",
          model: body.model?.trim() ?? "",
        };
        if (!input.name || !input.hostname) {
          set.status = 422;
          return { error: { code: "INVALID_DEVICE_DETAILS", message: "Enter a device name and hostname" } };
        }
        if (!(await repository.listCampuses()).some(({ id }) => id === input.campusId)) {
          set.status = 422;
          return { error: { code: "INVALID_CAMPUS", message: "Choose an existing campus" } };
        }
        const device = await repository.updateDevice(params.id, input);
        if (!device) {
          set.status = 404;
          return { error: { code: "DEVICE_NOT_FOUND", message: "Device not found" } };
        }
        return device;
      },
      {
        params: t.Object({ id: t.String({ format: "uuid" }) }),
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
          assertValidProbeTarget(
            { ...target, kind: body.kind } as Parameters<typeof assertValidProbeTarget>[0],
            probePolicy,
          );
        } catch (error) {
          set.status = 422;
          return {
            error: {
              code: "PROBE_TARGET_INVALID",
              message: error instanceof Error ? error.message : "Probe target is invalid",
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
    )
    .get(
      "/api/v1/analytics/availability",
      async ({ query, request, set }) => {
        if (!repository) return unavailable;
        const { user } = await authState(request);
        if (!user || !isStaffRole(user.role)) {
          set.status = 403;
          return { error: { code: "FORBIDDEN", message: "Staff permission required" } };
        }
        const filters = analyticsFilters(
          query.from,
          query.through,
          query.campusId,
          query.deviceId,
          query.checkId,
        );
        if (!filters) {
          set.status = 422;
          return {
            error: {
              code: "INVALID_ANALYTICS_RANGE",
              message: "Choose a valid UTC date range of at most 366 days ending today or earlier",
            },
          };
        }
        if (query.checkId && !(await repository.listChecks(query.deviceId!))
          .some(({ id }) => id === query.checkId)) {
          set.status = 422;
          return { error: { code: "CHECK_DEVICE_MISMATCH", message: "Choose a check on the selected device" } };
        }
        return await repository.monitoringAnalytics(filters);
      },
      { query: availabilityQuery },
    )
    .get(
      "/api/v1/monitoring/history",
      async ({ query, request, set }) => {
        if (!repository) return unavailable;
        const { user } = await authState(request);
        if (!user || !isStaffRole(user.role)) {
          set.status = 403;
          return { error: { code: "FORBIDDEN", message: "Staff permission required" } };
        }
        const filters = observationHistoryFilters(
          query.from,
          query.through,
          query.deviceId,
          query.campusId,
          query.checkId,
        );
        if (!filters) {
          set.status = 422;
          return {
            error: {
              code: "INVALID_HISTORY_RANGE",
              message: "Choose a valid UTC time range of up to seven days ending now or earlier",
            },
          };
        }
        const result = await repository.observationHistory(filters);
        if (result.kind === "not_found") {
          set.status = 404;
          return { error: { code: "HISTORY_SCOPE_NOT_FOUND", message: "Device or campus not found" } };
        }
        if (result.kind === "check_mismatch") {
          set.status = 422;
          return { error: { code: "CHECK_DEVICE_MISMATCH", message: "Choose a check on the selected device" } };
        }
        return result;
      },
      { query: observationHistoryQuery },
    )
    .get(
      "/api/v1/evidence/correlation",
      async ({ query, request, set }) => {
        if (!repository) return unavailable;
        const { user } = await authState(request);
        if (!user || !isStaffRole(user.role)) {
          set.status = 403;
          return { error: { code: "FORBIDDEN", message: "Staff permission required" } };
        }
        const filters = correlationQueueFilters(
          query.from,
          query.through,
          query.view ?? "review",
          query.campusId,
          query.deviceId,
          query.reportState,
          query.incidentStatus,
          query.incidentId,
        );
        if (!filters) {
          set.status = 422;
          return {
            error: {
              code: "INVALID_EVIDENCE_RANGE",
              message: "Choose a valid UTC date range of at most 366 days ending today or earlier",
            },
          };
        }
        return await repository.correlationQueue(filters);
      },
      { query: evidenceQueueQuery },
    )
    .get(
      "/api/v1/exports/availability.csv",
      async ({ query, request, set }) => {
        if (!repository) return unavailable;
        const { user } = await authState(request);
        if (!user || !isStaffRole(user.role)) {
          set.status = 403;
          return { error: { code: "FORBIDDEN", message: "Staff permission required" } };
        }
        const filters = analyticsFilters(
          query.from,
          query.through,
          query.campusId,
          query.deviceId,
          query.checkId,
        );
        if (!filters) {
          set.status = 422;
          return {
            error: {
              code: "INVALID_ANALYTICS_RANGE",
              message: "Choose a valid UTC date range of at most 366 days ending today or earlier",
            },
          };
        }
        if (query.checkId && !(await repository.listChecks(query.deviceId!))
          .some(({ id }) => id === query.checkId)) {
          set.status = 422;
          return { error: { code: "CHECK_DEVICE_MISMATCH", message: "Choose a check on the selected device" } };
        }
        const analytics = await repository.monitoringAnalytics(filters);
        return new Response(availabilityCsv(analytics), {
          headers: {
            "content-type": "text/csv; charset=utf-8",
            "content-disposition": `attachment; filename="availability-${filters.fromDate}-${filters.throughDate}.csv"`,
          },
        });
      },
      { query: availabilityQuery },
    )
    .get("/api/v1/problem-reports/options", async ({ request, set }) => {
      if (!repository) return unavailable;
      const { user } = await authState(request);
      if (!user) {
        set.status = 401;
        return { error: { code: "UNAUTHENTICATED", message: "Sign in to continue" } };
      }
      return await repository.problemReportOptions(Boolean(user && isStaffRole(user.role)));
    })
    .get(
      "/api/v1/problem-reports",
      async ({ query, request, set }) => {
        if (!repository) return unavailable;
        const { user } = await authState(request);
        if (!user) {
          set.status = 401;
          return { error: { code: "UNAUTHENTICATED", message: "Sign in to continue" } };
        }
        const staff = isStaffRole(user.role);
        const filters: ProblemReportFilters = {
          ...(query.state ? { state: query.state } : {}),
          ...(query.q ? { query: query.q } : {}),
          ...(query.priorityKey ? { priorityKey: query.priorityKey } : {}),
          ...(staff && query.assignment ? { assignment: query.assignment } : {}),
          ...(staff && query.assignment === "mine" ? { assigneeId: user.id } : {}),
        };
        return {
          reports: await repository.listProblemReports(staff ? null : user.id, filters),
        };
      },
      {
        query: t.Object({
          state: t.Optional(t.Union([
            t.Literal("open"),
            t.Literal("assigned"),
            t.Literal("in_progress"),
            t.Literal("waiting_reporter"),
            t.Literal("awaiting_verification"),
            t.Literal("resolved"),
            t.Literal("active"),
            t.Literal("overdue"),
          ])),
          q: t.Optional(t.String({ maxLength: 120 })),
          priorityKey: t.Optional(t.String({ maxLength: 32 })),
          assignment: t.Optional(t.Union([t.Literal("mine"), t.Literal("unassigned")])),
        }),
      },
    )
    .post(
      "/api/v1/problem-reports",
      async ({ body, request, set }) => {
        if (!repository) return unavailable;
        const { user } = await authState(request);
        if (!user) {
          set.status = 401;
          return { error: { code: "UNAUTHENTICATED", message: "Sign in to continue" } };
        }
        const startedAt = body.startedAt ? new Date(body.startedAt) : null;
        const endedAt = body.endedAt ? new Date(body.endedAt) : null;
        if (startedAt && startedAt.getTime() > Date.now() + 5 * 60_000) {
          set.status = 422;
          return {
            error: {
              code: "REPORT_START_TIME_IN_FUTURE",
              message: "The reported problem start time cannot be in the future",
            },
          };
        }
        if (
          endedAt &&
          (!startedAt ||
            endedAt.getTime() <= startedAt.getTime() ||
            endedAt.getTime() > Date.now() + 5 * 60_000)
        ) {
          set.status = 422;
          return {
            error: {
              code: "INVALID_REPORT_OCCURRENCE_RANGE",
              message: "Record an end time after the start time, no later than now",
            },
          };
        }
        const subject = body.subject.trim();
        const description = body.description.trim();
        if (!subject || !description) {
          set.status = 422;
          return {
            error: {
              code: "INVALID_REPORT_CONTENT",
              message: "Enter a subject and describe the problem",
            },
          };
        }
        const result = await repository.createProblemReport({
          reporterId: user.id,
          subject,
          description,
          categoryKey: body.categoryKey,
          campusId: body.campusId,
          deviceId: body.deviceId ?? null,
          startedAt,
          endedAt,
        });
        if (result.kind !== "created") {
          set.status = 422;
          const errors = {
            invalid_category: ["INVALID_REPORT_CATEGORY", "Select a valid report category"],
            invalid_campus: ["INVALID_REPORT_CAMPUS", "Select a valid campus"],
            invalid_device: ["INVALID_REPORT_DEVICE", "The selected device does not belong to that campus"],
          } as const;
          const [code, message] = errors[result.kind];
          return { error: { code, message } };
        }
        set.status = 201;
        return { report: result.report };
      },
      {
        body: t.Object({
          subject: t.String({ minLength: 1, maxLength: 160 }),
          description: t.String({ minLength: 1, maxLength: 4_000 }),
          categoryKey: t.String({ minLength: 1, maxLength: 64 }),
          campusId: t.String({ format: "uuid" }),
          deviceId: t.Optional(t.Union([t.String({ format: "uuid" }), t.Null()])),
          startedAt: t.Optional(t.String({ format: "date-time" })),
          endedAt: t.Optional(t.String({ format: "date-time" })),
        }),
      },
    )
    .get(
      "/api/v1/problem-reports/:id",
      async ({ params, request, set }) => {
        if (!repository) return unavailable;
        const { user } = await authState(request);
        if (!user) {
          set.status = 401;
          return { error: { code: "UNAUTHENTICATED", message: "Sign in to continue" } };
        }
        const staff = isStaffRole(user.role);
        const report = await repository.getProblemReport(params.id, staff ? null : user.id);
        if (!report) {
          set.status = 404;
          return { error: { code: "PROBLEM_REPORT_NOT_FOUND", message: "Problem report not found" } };
        }
        return {
          report,
          ...(staff ? { incidents: await repository.problemReportIncidents(params.id) } : {}),
        };
      },
      { params: t.Object({ id: t.String({ format: "uuid" }) }) },
    )
    .get(
      "/api/v1/problem-reports/:id/evidence",
      async ({ params, request, set }) => {
        if (!repository) return unavailable;
        const { user } = await authState(request);
        if (!user || !isStaffRole(user.role)) {
          set.status = 403;
          return { error: { code: "FORBIDDEN", message: "Staff permission required" } };
        }
        const evidence = await repository.problemReportEvidence(params.id);
        if (!evidence) {
          set.status = 404;
          return { error: { code: "PROBLEM_REPORT_NOT_FOUND", message: "Problem report not found" } };
        }
        return evidence;
      },
      { params: t.Object({ id: t.String({ format: "uuid" }) }) },
    )
    .get(
      "/api/v1/problem-reports/:id/messages",
      async ({ params, request, set }) => {
        if (!repository) return unavailable;
        const { user } = await authState(request);
        if (!user) {
          set.status = 401;
          return { error: { code: "UNAUTHENTICATED", message: "Sign in to continue" } };
        }
        const staff = isStaffRole(user.role);
        const report = await repository.getProblemReport(params.id, staff ? null : user.id);
        if (!report) {
          set.status = 404;
          return { error: { code: "PROBLEM_REPORT_NOT_FOUND", message: "Problem report not found" } };
        }
        return {
          messages: await repository.problemReportMessages(params.id, staff),
        };
      },
      { params: t.Object({ id: t.String({ format: "uuid" }) }) },
    )
    .post(
      "/api/v1/problem-reports/:id/messages",
      async ({ params, body, request, set }) => {
        if (!repository) return unavailable;
        const { user } = await authState(request);
        if (!user) {
          set.status = 401;
          return { error: { code: "UNAUTHENTICATED", message: "Sign in to continue" } };
        }
        const message = body.body.trim();
        if (!message) {
          set.status = 422;
          return {
            error: { code: "EMPTY_REPORT_MESSAGE", message: "Write a reply before sending" },
          };
        }
        const staff = isStaffRole(user.role);
        const result = await repository.addProblemReportMessage(
          params.id,
          user.id,
          staff ? null : user.id,
          message,
          staff && (body.internal ?? false),
        );
        if (result.kind === "not_found" || result.kind === "forbidden") {
          set.status = 404;
          return { error: { code: "PROBLEM_REPORT_NOT_FOUND", message: "Problem report not found" } };
        }
        if (result.kind === "resolved") {
          set.status = 409;
          return { error: { code: "PROBLEM_REPORT_RESOLVED", message: "Reopen this report before replying" } };
        }
        set.status = 201;
        return { status: "message_added" };
      },
      {
        params: t.Object({ id: t.String({ format: "uuid" }) }),
        body: t.Object({
          body: t.String({ minLength: 1, maxLength: 4_000 }),
          internal: t.Optional(t.Boolean()),
        }),
      },
    )
    .patch(
      "/api/v1/problem-reports/:id/state",
      async ({ params, body, request, set }) => {
        if (!repository) return unavailable;
        const { user } = await authState(request);
        if (!user || !isStaffRole(user.role)) {
          set.status = 403;
          return { error: { code: "FORBIDDEN", message: "Staff permission required" } };
        }
        const result = await repository.updateProblemReportState(
          params.id,
          user.id,
          body.state,
        );
        if (result.kind === "not_found") {
          set.status = 404;
          return { error: { code: "PROBLEM_REPORT_NOT_FOUND", message: "Problem report not found" } };
        }
        if (result.kind === "conflict") {
          set.status = 409;
          return {
            error: {
              code: "PROBLEM_REPORT_STATE_CONFLICT",
              message: result.reason === "missing_assignee"
                ? "Assign a staff member before setting this report to assigned"
                : "That report status transition is not allowed",
            },
          };
        }
        if (result.kind !== "updated") {
          set.status = 500;
          return { error: { code: "PROBLEM_REPORT_UPDATE_FAILED", message: "Could not update the report" } };
        }
        return { report: result.report };
      },
      {
        params: t.Object({ id: t.String({ format: "uuid" }) }),
        body: t.Object({
          state: t.Union([
            t.Literal("open"),
            t.Literal("assigned"),
            t.Literal("in_progress"),
            t.Literal("waiting_reporter"),
            t.Literal("awaiting_verification"),
            t.Literal("resolved"),
          ]),
        }),
      },
    )
    .patch(
      "/api/v1/problem-reports/:id/priority",
      async ({ params, body, request, set }) => {
        if (!repository) return unavailable;
        const { user } = await authState(request);
        if (!user || !isStaffRole(user.role)) {
          set.status = 403;
          return { error: { code: "FORBIDDEN", message: "Staff permission required" } };
        }
        const result = await repository.updateProblemReportPriority(
          params.id,
          user.id,
          body.priorityKey,
        );
        if (result.kind === "not_found") {
          set.status = 404;
          return { error: { code: "PROBLEM_REPORT_NOT_FOUND", message: "Problem report not found" } };
        }
        if (result.kind === "invalid_priority") {
          set.status = 422;
          return { error: { code: "INVALID_REPORT_PRIORITY", message: "Select a valid priority" } };
        }
        if (result.kind !== "updated") {
          set.status = 500;
          return { error: { code: "PROBLEM_REPORT_UPDATE_FAILED", message: "Could not update the report" } };
        }
        return { report: result.report };
      },
      {
        params: t.Object({ id: t.String({ format: "uuid" }) }),
        body: t.Object({ priorityKey: t.String({ minLength: 1, maxLength: 32 }) }),
      },
    )
    .put(
      "/api/v1/problem-reports/:id/assignment",
      async ({ params, body, request, set }) => {
        if (!repository) return unavailable;
        const { user } = await authState(request);
        if (!user || !isStaffRole(user.role)) {
          set.status = 403;
          return { error: { code: "FORBIDDEN", message: "Staff permission required" } };
        }
        const result = await repository.assignProblemReport(
          params.id,
          user.id,
          body.assigneeId === "unassigned" ? null : body.assigneeId,
        );
        if (result.kind === "not_found") {
          set.status = 404;
          return { error: { code: "PROBLEM_REPORT_NOT_FOUND", message: "Problem report not found" } };
        }
        if (result.kind === "invalid_assignee") {
          set.status = 422;
          return { error: { code: "INVALID_REPORT_ASSIGNEE", message: "Select an active staff member" } };
        }
        if (result.kind !== "updated") {
          set.status = 500;
          return { error: { code: "PROBLEM_REPORT_UPDATE_FAILED", message: "Could not update the report" } };
        }
        return { report: result.report };
      },
      {
        params: t.Object({ id: t.String({ format: "uuid" }) }),
        body: t.Object({
          assigneeId: t.Union([t.String({ format: "uuid" }), t.Literal("unassigned")]),
        }),
      },
    )
    .post(
      "/api/v1/problem-reports/:id/incidents",
      async ({ params, body, request, set }) => {
        if (!repository) return unavailable;
        const { user } = await authState(request);
        if (!user || !isStaffRole(user.role)) {
          set.status = 403;
          return { error: { code: "FORBIDDEN", message: "Staff permission required" } };
        }
        const result = await repository.linkProblemReportIncident(
          params.id,
          user.id,
          body.incidentId,
        );
        if (result.kind === "not_found") {
          set.status = 404;
          return { error: { code: "PROBLEM_REPORT_NOT_FOUND", message: "Problem report not found" } };
        }
        if (result.kind === "incident_mismatch") {
          set.status = 422;
          return {
            error: {
              code: "INCIDENT_SCOPE_MISMATCH",
              message: "Link an incident from this report's device, or from its campus when no device was selected",
            },
          };
        }
        if (result.kind === "conflict") {
          set.status = 409;
          return { error: { code: "INCIDENT_ALREADY_LINKED", message: "This incident is already linked" } };
        }
        if (result.kind !== "updated") {
          set.status = 500;
          return { error: { code: "PROBLEM_REPORT_UPDATE_FAILED", message: "Could not update the report" } };
        }
        return { report: result.report };
      },
      {
        params: t.Object({ id: t.String({ format: "uuid" }) }),
        body: t.Object({ incidentId: t.String({ format: "uuid" }) }),
      },
    )
    .delete(
      "/api/v1/problem-reports/:id/incidents/:incidentId",
      async ({ params, request, set }) => {
        if (!repository) return unavailable;
        const { user } = await authState(request);
        if (!user || !isStaffRole(user.role)) {
          set.status = 403;
          return { error: { code: "FORBIDDEN", message: "Staff permission required" } };
        }
        const result = await repository.unlinkProblemReportIncident(
          params.id,
          user.id,
          params.incidentId,
        );
        if (result.kind === "not_found") {
          set.status = 404;
          return { error: { code: "PROBLEM_REPORT_NOT_FOUND", message: "Problem report not found" } };
        }
        if (result.kind === "conflict") {
          set.status = 409;
          return { error: { code: "INCIDENT_NOT_LINKED", message: "This incident is not linked to the report" } };
        }
        if (result.kind !== "updated") {
          set.status = 500;
          return { error: { code: "PROBLEM_REPORT_UPDATE_FAILED", message: "Could not remove the link" } };
        }
        return { report: result.report };
      },
      {
        params: t.Object({
          id: t.String({ format: "uuid" }),
          incidentId: t.String({ format: "uuid" }),
        }),
      },
    )
    .post(
      "/api/v1/problem-reports/:id/incidents/:incidentId/dismiss",
      async ({ params, request, set }) => {
        if (!repository) return unavailable;
        const { user } = await authState(request);
        if (!user || !isStaffRole(user.role)) {
          set.status = 403;
          return { error: { code: "FORBIDDEN", message: "Staff permission required" } };
        }
        const result = await repository.dismissProblemReportIncident(
          params.id,
          user.id,
          params.incidentId,
        );
        if (result.kind === "not_found") {
          set.status = 404;
          return { error: { code: "PROBLEM_REPORT_NOT_FOUND", message: "Problem report not found" } };
        }
        if (result.kind === "incident_mismatch") {
          set.status = 422;
          return {
            error: {
              code: "INCIDENT_NOT_A_SUGGESTION",
              message: "Only an overlapping same-device or same-campus suggestion can be dismissed",
            },
          };
        }
        if (result.kind === "conflict") {
          set.status = 409;
          return {
            error: {
              code: result.reason === "already_linked"
                ? "INCIDENT_ALREADY_LINKED"
                : "SUGGESTION_ALREADY_DISMISSED",
              message: result.reason === "already_linked"
                ? "Remove the report link instead of dismissing this incident"
                : "This suggestion was already dismissed",
            },
          };
        }
        if (result.kind !== "updated") {
          set.status = 500;
          return { error: { code: "PROBLEM_REPORT_UPDATE_FAILED", message: "Could not dismiss the suggestion" } };
        }
        return { report: result.report };
      },
      {
        params: t.Object({
          id: t.String({ format: "uuid" }),
          incidentId: t.String({ format: "uuid" }),
        }),
      },
    );

  if (database) {
    app.onStop(async () => await database.end());
  }
  return app;
}
