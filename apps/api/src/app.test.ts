import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { createApiApp } from "./app";
import { suggestRelatedIncidents } from "../../../packages/domain/src/correlation";
import type {
  AppRepository,
  Campus,
  CheckSummary,
  CorrelationQueue,
  CorrelationQueueFilters,
  DeviceSummary,
  IncidentEvent,
  IncidentFilters,
  IncidentMutationResult,
  IncidentSummary,
  MonitoringAnalytics,
  MonitoringAnalyticsFilters,
  NewCheck,
  NewDevice,
  ObservationHistoryFilters,
  ObservationHistoryResult,
  Overview,
  AddProblemReportMessageResult,
  ProblemReportFilters,
  ProblemReportIncidentLink,
  ProblemReportEvidence,
  ProblemReportMessage,
  ProblemReportMutationResult,
  ProblemReportOptions,
  ProblemReportState,
  ProblemReportSummary,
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
const agent: SafeUser = {
  id: "cc35be98-6ac1-4f94-9967-0b1b80c896dd",
  username: "agent",
  role: "agent",
};
let passwordHash = "";

class FakeRepository implements AppRepository {
  users = new Map<string, SafeUser & { passwordHash: string }>();
  sessions = new Map<string, StoredSession>();
  campuses: Campus[] = [];
  devices: DeviceSummary[] = [];
  checks: CheckSummary[] = [];
  incidents: IncidentSummary[] = [];
  events: IncidentEvent[] = [];
  analytics: MonitoringAnalytics | null = null;
  analyticsFilters: MonitoringAnalyticsFilters | null = null;
  reports: ProblemReportSummary[] = [];
  reportMessages: ProblemReportMessage[] = [];
  reportIncidentLinks: Array<{ reportId: string; incidentId: string }> = [];
  dismissedSuggestions = new Set<string>();
  correlationFilters: CorrelationQueueFilters | null = null;
  historyResult: ObservationHistoryResult = {
    kind: "history",
    from: "2026-11-22T10:00:00.000Z",
    through: "2026-11-22T11:00:00.000Z",
    bucketSeconds: 300,
    buckets: [],
    samples: [],
    samplesTruncated: false,
    incidents: [],
    incidentsTruncated: false,
  };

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
    if (this.campuses.some((campus) => campus.slug === slug)) {
      throw Object.assign(new Error("duplicate slug"), { code: "23505" });
    }
    const campus = { id: crypto.randomUUID(), name, slug, timezone };
    this.campuses.push(campus);
    return campus;
  }

  async updateCampus(id: string, name: string, slug: string, timezone: string) {
    if (this.campuses.some((campus) => campus.id !== id && campus.slug === slug)) {
      throw Object.assign(new Error("duplicate slug"), { code: "23505" });
    }
    const campus = this.campuses.find((candidate) => candidate.id === id);
    if (!campus) return null;
    Object.assign(campus, { name, slug, timezone });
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

  async updateDevice(id: string, input: NewDevice) {
    const device = this.devices.find((candidate) => candidate.id === id);
    const campus = this.campuses.find(({ id: campusId }) => campusId === input.campusId);
    if (!device || !campus) return null;
    Object.assign(device, {
      ...input,
      location: input.location ?? "",
      model: input.model ?? "",
      fixture: input.fixture ?? false,
      campusName: campus.name,
    });
    return device;
  }

  async listChecks(deviceId: string): Promise<CheckSummary[]> {
    return this.checks.filter((check) => check.deviceId === deviceId);
  }

  async createCheck(
    deviceId: string,
    input: NewCheck,
  ): Promise<CheckSummary> {
    const check: CheckSummary = {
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
    this.checks.push(check);
    return check;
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

  async monitoringAnalytics(
    filters: MonitoringAnalyticsFilters,
  ): Promise<MonitoringAnalytics> {
    this.analyticsFilters = filters;
    return this.analytics ?? {
      fromDate: filters.fromDate,
      throughDate: filters.throughDate,
      dataThrough: filters.to.toISOString(),
      generatedAt: new Date().toISOString(),
      totals: {
        devices: 0,
        scheduledSamples: 0,
        successSamples: 0,
        failureSamples: 0,
        unknownSamples: 0,
        sampleSuccessRate: null,
        incidentsOpened: 0,
        outageMinutes: 0,
        reportsSubmitted: 0,
        reportsResolved: 0,
        averageFirstResponseMinutes: null,
        averageResolutionMinutes: null,
      },
      devices: [],
      daily: [],
    };
  }

  async observationHistory(_filters: ObservationHistoryFilters) {
    return this.historyResult;
  }

  async correlationQueue(filters: CorrelationQueueFilters): Promise<CorrelationQueue> {
    this.correlationFilters = filters;
    return {
      view: filters.view,
      fromDate: filters.fromDate,
      throughDate: filters.throughDate,
      reports: [],
      incidentsWithoutReports: [],
      truncated: false,
    };
  }

  async problemReportEvidence(reportId: string): Promise<ProblemReportEvidence | null> {
    const report = await this.getProblemReport(reportId, null);
    if (!report) return null;
    const linkedIncidents = await this.problemReportIncidents(reportId);
    const linkedIds = new Set(linkedIncidents.map(({ id }) => id));
    const dismissed = new Set(
      [...this.dismissedSuggestions]
        .filter((key) => key.startsWith(`${reportId}:`))
        .map((key) => key.slice(reportId.length + 1)),
    );
    const suggestions = suggestRelatedIncidents(report, this.incidents)
      .filter(({ incidentId }) => !linkedIds.has(incidentId));
    const candidates = this.incidents.filter((incident) =>
      incident.campusId === report.campusId &&
      (!report.deviceId || incident.deviceId === report.deviceId),
    );
    const start = report.startedAt ? Date.parse(report.startedAt) : Number.NaN;
    const end = report.endedAt
      ? Date.parse(report.endedAt)
      : start + 30 * 60_000;
    return {
      report,
      incidents: [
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
      ],
      history: [],
      bucketSeconds: null,
      truncated: false,
      window: Number.isFinite(start) ? {
        from: new Date(start - 2 * 60 * 60_000).toISOString(),
        through: new Date(end + 2 * 60 * 60_000).toISOString(),
        note: report.endedAt
          ? "Shaded period is the time reported by the user."
          : "Shaded period is the 30-minute review window after the reported start; the actual end time was not recorded.",
      } : null,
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

  async problemReportOptions(isStaff: boolean): Promise<ProblemReportOptions> {
    const categories = [
      { key: "connectivity", label: "Connectivity", defaultPriority: "high" },
      { key: "coverage", label: "Coverage", defaultPriority: "normal" },
      { key: "speed", label: "Speed", defaultPriority: "normal" },
      { key: "access", label: "Access and login", defaultPriority: "high" },
      { key: "device", label: "Device", defaultPriority: "low" },
      { key: "other", label: "Other", defaultPriority: "normal" },
    ];
    return {
      categories,
      priorities: [
        { key: "urgent", label: "Urgent", responseMinutes: 30, resolutionHours: 4 },
        { key: "high", label: "High", responseMinutes: 60, resolutionHours: 8 },
        { key: "normal", label: "Normal", responseMinutes: 240, resolutionHours: 24 },
        { key: "low", label: "Low", responseMinutes: 480, resolutionHours: 48 },
      ],
      campuses: this.campuses.map(({ id, name }) => ({ id, name })),
      devices: this.devices.map(({ id, campusId, campusName, name }) => ({
        id,
        campusId,
        campusName,
        name,
      })),
      staff: isStaff
        ? [...this.users.values()]
            .filter((user) => user.role !== "reporter")
            .map(({ id, username, role }) => ({ id, username, role }))
        : [],
    };
  }

  async listProblemReports(
    reporterId: string | null,
    filters: ProblemReportFilters,
  ): Promise<ProblemReportSummary[]> {
    return this.reports.filter((report) => {
      if (reporterId && report.reporterId !== reporterId) return false;
      if (filters.state === "active" && report.state === "resolved") return false;
      if (filters.state === "resolved" && report.state !== "resolved") return false;
      if (filters.state === "overdue" && report.slaState !== "overdue") return false;
      if (
        filters.state &&
        filters.state !== "active" &&
        filters.state !== "overdue" &&
        filters.state !== "resolved" &&
        report.state !== filters.state
      ) return false;
      if (filters.priorityKey && report.priorityKey !== filters.priorityKey) return false;
      if (filters.assignment === "unassigned" && report.assignedTo) return false;
      if (filters.assignment === "mine" && report.assignedTo !== filters.assigneeId) return false;
      return !filters.query ||
        `${report.reference} ${report.subject} ${report.reporterUsername} ${report.campusName} ${report.deviceName ?? ""}`
          .toLowerCase()
          .includes(filters.query.toLowerCase());
    });
  }

  async getProblemReport(reportId: string, reporterId: string | null) {
    return this.reports.find((report) =>
      report.id === reportId && (!reporterId || report.reporterId === reporterId),
    ) ?? null;
  }

  async problemReportIncidents(_reportId: string): Promise<ProblemReportIncidentLink[]> {
    return this.reportIncidentLinks
      .filter(({ reportId }) => reportId === _reportId)
      .flatMap(({ incidentId }) => {
        const incident = this.incidents.find(({ id }) => id === incidentId);
        if (!incident) return [];
        return [{
          id: incident.id,
          status: incident.status,
          openedAt: incident.openedAt,
          recoveredAt: incident.recoveredAt,
          resolvedAt: incident.resolvedAt,
          deviceId: incident.deviceId,
          deviceName: incident.deviceName,
          campusId: incident.campusId,
          campusName: incident.campusName,
          checkKind: incident.checkKind,
          lastFailureAt: incident.lastFailureAt,
        }];
      });
  }

  async problemReportMessages(reportId: string, includeInternal: boolean) {
    return this.reportMessages.filter((message) =>
      message.reportId === reportId && (includeInternal || !message.internal),
    );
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
  }) {
    const campus = this.campuses.find(({ id }) => id === input.campusId);
    if (!campus) return { kind: "invalid_campus" as const };
    const device = input.deviceId
      ? this.devices.find(({ id, campusId }) => id === input.deviceId && campusId === input.campusId)
      : null;
    if (input.deviceId && !device) return { kind: "invalid_device" as const };
    const categories = await this.problemReportOptions(false);
    const category = categories.categories.find(({ key }) => key === input.categoryKey);
    if (!category) return { kind: "invalid_category" as const };
    const priority = categories.priorities.find(({ key }) => key === category.defaultPriority)!;
    const now = new Date();
    const username = [...this.users.values()].find(({ id }) => id === input.reporterId)?.username ?? input.reporterId;
    const report: ProblemReportSummary = {
      id: crypto.randomUUID(),
      reference: `PR-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      reporterId: input.reporterId,
      reporterUsername: username,
      subject: input.subject,
      description: input.description,
      categoryKey: category.key,
      categoryLabel: category.label,
      campusId: campus.id,
      campusName: campus.name,
      deviceId: device?.id ?? null,
      deviceName: device?.name ?? null,
      state: "open",
      priorityKey: priority.key,
      priorityLabel: priority.label,
      assignedTo: null,
      assignedToUsername: null,
      startedAt: input.startedAt?.toISOString() ?? null,
      endedAt: input.endedAt?.toISOString() ?? null,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      resolvedAt: null,
      firstResponseAt: null,
      responseDueAt: new Date(now.getTime() + priority.responseMinutes * 60_000).toISOString(),
      resolutionDueAt: new Date(now.getTime() + priority.resolutionHours * 3_600_000).toISOString(),
      responseSla: "due",
      resolutionSla: "due",
      slaState: "on_track",
    };
    this.reports.push(report);
    return { kind: "created" as const, report };
  }

  async addProblemReportMessage(
    reportId: string,
    authorId: string,
    reporterId: string | null,
    body: string,
    internal: boolean,
  ): Promise<AddProblemReportMessageResult> {
    const report = await this.getProblemReport(reportId, null);
    if (!report) return { kind: "not_found" };
    if (reporterId && report.reporterId !== reporterId) return { kind: "forbidden" };
    if (report.state === "resolved") return { kind: "resolved" };
    const author = [...this.users.values()].find(({ id }) => id === authorId);
    this.reportMessages.push({
      id: crypto.randomUUID(),
      reportId,
      authorId,
      authorUsername: author?.username ?? authorId,
      body,
      internal: reporterId === null && internal,
      createdAt: new Date().toISOString(),
    });
    report.updatedAt = new Date().toISOString();
    if (reporterId === null && !internal) {
      report.firstResponseAt ??= report.updatedAt;
      report.responseSla = "met";
      report.slaState = "on_track";
    }
    return { kind: "created" };
  }

  async updateProblemReportState(
    reportId: string,
    _actorId: string,
    state: ProblemReportState,
  ): Promise<ProblemReportMutationResult> {
    const report = await this.getProblemReport(reportId, null);
    if (!report) return { kind: "not_found" };
    const transitions: Record<ProblemReportState, ProblemReportState[]> = {
      open: ["assigned", "in_progress", "waiting_reporter", "awaiting_verification", "resolved"],
      assigned: ["in_progress", "waiting_reporter", "awaiting_verification", "resolved"],
      in_progress: ["waiting_reporter", "awaiting_verification", "resolved"],
      waiting_reporter: ["in_progress", "awaiting_verification", "resolved"],
      awaiting_verification: ["in_progress", "resolved"],
      resolved: ["open"],
    };
    if (state === "assigned" && !report.assignedTo) {
      return { kind: "conflict", reason: "missing_assignee" };
    }
    if (report.state !== state && !transitions[report.state].includes(state)) {
      return { kind: "conflict", reason: "invalid_transition" };
    }
    report.state = state;
    report.resolvedAt = state === "resolved" ? new Date().toISOString() : null;
    report.updatedAt = new Date().toISOString();
    return { kind: "updated", report };
  }

  async updateProblemReportPriority(
    reportId: string,
    _actorId: string,
    priorityKey: string,
  ): Promise<ProblemReportMutationResult> {
    const report = await this.getProblemReport(reportId, null);
    if (!report) return { kind: "not_found" };
    const options = await this.problemReportOptions(true);
    const priority = options.priorities.find(({ key }) => key === priorityKey);
    if (!priority) return { kind: "invalid_priority" };
    report.priorityKey = priority.key;
    report.priorityLabel = priority.label;
    report.responseDueAt = new Date(
      Date.parse(report.createdAt) + priority.responseMinutes * 60_000,
    ).toISOString();
    report.resolutionDueAt = new Date(
      Date.parse(report.createdAt) + priority.resolutionHours * 3_600_000,
    ).toISOString();
    return { kind: "updated", report };
  }

  async assignProblemReport(
    reportId: string,
    _actorId: string,
    assignedTo: string | null,
  ): Promise<ProblemReportMutationResult> {
    const report = await this.getProblemReport(reportId, null);
    if (!report) return { kind: "not_found" };
    const assignee = assignedTo
      ? [...this.users.values()].find(({ id, role }) =>
          id === assignedTo && role !== "reporter",
        )
      : null;
    if (assignedTo && !assignee) return { kind: "invalid_assignee" };
    report.assignedTo = assignedTo;
    report.assignedToUsername = assignee?.username ?? null;
    if (assignedTo && report.state === "open") report.state = "assigned";
    else if (!assignedTo && report.state === "assigned") report.state = "open";
    return { kind: "updated", report };
  }

  async linkProblemReportIncident(
    reportId: string,
    _actorId: string,
    incidentId: string,
  ): Promise<ProblemReportMutationResult> {
    const report = await this.getProblemReport(reportId, null);
    if (!report) return { kind: "not_found" };
    const incident = this.incidents.find(({ id }) => id === incidentId);
    if (!incident ||
      incident.campusId !== report.campusId ||
      (report.deviceId ? incident.deviceId !== report.deviceId : false)) {
      return { kind: "incident_mismatch" };
    }
    if (this.reportIncidentLinks.some((link) => link.reportId === reportId && link.incidentId === incidentId)) {
      return { kind: "conflict", reason: "already_linked" };
    }
    this.reportIncidentLinks.push({ reportId, incidentId });
    return { kind: "updated", report };
  }

  async unlinkProblemReportIncident(
    reportId: string,
    _actorId: string,
    incidentId: string,
  ): Promise<ProblemReportMutationResult> {
    const report = await this.getProblemReport(reportId, null);
    if (!report) return { kind: "not_found" };
    const index = this.reportIncidentLinks.findIndex((link) =>
      link.reportId === reportId && link.incidentId === incidentId,
    );
    if (index < 0) return { kind: "conflict", reason: "not_linked" };
    this.reportIncidentLinks.splice(index, 1);
    return { kind: "updated", report };
  }

  async dismissProblemReportIncident(
    reportId: string,
    _actorId: string,
    incidentId: string,
  ): Promise<ProblemReportMutationResult> {
    const report = await this.getProblemReport(reportId, null);
    if (!report) return { kind: "not_found" };
    const incident = this.incidents.find(({ id }) => id === incidentId);
    if (!incident || !report.startedAt ||
      incident.campusId !== report.campusId ||
      (report.deviceId ? incident.deviceId !== report.deviceId : false)) {
      return { kind: "incident_mismatch" };
    }
    const reportStart = Date.parse(report.startedAt);
    const reportEnd = report.endedAt
      ? Date.parse(report.endedAt)
      : reportStart + 30 * 60_000;
    const incidentStart = Date.parse(incident.openedAt);
    const incidentEnd = Date.parse(incident.recoveredAt ?? incident.resolvedAt ?? new Date().toISOString());
    if (Math.min(reportEnd, incidentEnd) <= Math.max(reportStart, incidentStart)) {
      return { kind: "incident_mismatch" };
    }
    if (this.reportIncidentLinks.some((link) => link.reportId === reportId && link.incidentId === incidentId)) {
      return { kind: "conflict", reason: "already_linked" };
    }
    const key = `${reportId}:${incidentId}`;
    if (this.dismissedSuggestions.has(key)) return { kind: "conflict", reason: "already_dismissed" };
    this.dismissedSuggestions.add(key);
    return { kind: "updated", report };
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
  repository.users.set("agent", { ...agent, passwordHash });
  app = createApiApp({
    repository,
    nodeEnv: "test",
    probePolicy: {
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
  test("service metadata uses the system name rather than the subject name", async () => {
    startApp();
    const response = await request("/");

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      name: "Network Monitoring API",
      version: "0.1.0",
    });
  });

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

  test("agents can view inventory but management actions are administrator-only", async () => {
    startApp();
    const signedIn = await signIn("agent");
    const headers = {
      cookie: `monitor_session=${signedIn.sessionCookie}; monitor_csrf=${signedIn.csrfCookie}`,
      "x-csrf-token": signedIn.csrfCookie,
    };
    expect((await request("/api/v1/devices", { headers })).status).toBe(200);

    const campus = await request("/api/v1/campuses", {
      method: "POST",
      headers,
      body: JSON.stringify({ name: "North", slug: "north", timezone: "UTC" }),
    });
    expect(campus.status).toBe(403);

    const device = await request("/api/v1/devices", {
      method: "POST",
      headers,
      body: JSON.stringify({
        campusId: "45c8a4d0-19dd-468a-b8da-e86517523240",
        name: "Switch",
        hostname: "switch.local",
      }),
    });
    expect(device.status).toBe(403);

    const check = await request("/api/v1/devices/45c8a4d0-19dd-468a-b8da-e86517523240/checks", {
      method: "POST",
      headers,
      body: JSON.stringify({
        kind: "tcp",
        target: { host: "127.0.0.1", port: 443 },
      }),
    });
    expect(check.status).toBe(403);

    const run = await request("/api/v1/checks/45c8a4d0-19dd-468a-b8da-e86517523240/runs", {
      method: "POST",
      headers,
    });
    expect(run.status).toBe(403);
  });

  test("administrators can edit device details while agents cannot", async () => {
    startApp();
    const campus = await repository.createCampus("North", "north", "UTC");
    const device = await repository.createDevice({
      campusId: campus.id,
      name: "Router",
      hostname: "router.old.local",
    });
    const admin = await signIn();
    const adminHeaders = {
      cookie: `monitor_session=${admin.sessionCookie}; monitor_csrf=${admin.csrfCookie}`,
      "x-csrf-token": admin.csrfCookie,
    };
    const payload = {
      campusId: campus.id,
      name: "Router 1",
      hostname: "router-1.local",
      location: "Building A",
      model: "Infinix",
      fixture: false,
    };
    const updated = await request(`/api/v1/devices/${device.id}`, {
      method: "PATCH",
      headers: adminHeaders,
      body: JSON.stringify(payload),
    });
    expect(updated.status).toBe(200);
    expect(await updated.json()).toMatchObject(payload);

    const agentSession = await signIn("agent");
    const agentHeaders = {
      cookie: `monitor_session=${agentSession.sessionCookie}; monitor_csrf=${agentSession.csrfCookie}`,
      "x-csrf-token": agentSession.csrfCookie,
    };
    expect((await request(`/api/v1/devices/${device.id}`, {
      method: "PATCH",
      headers: agentHeaders,
      body: JSON.stringify(payload),
    })).status).toBe(403);
  });

  test("administrators can save checks for targets without an environment allowlist", async () => {
    startApp();
    const signedIn = await signIn();
    const headers = {
      cookie: `monitor_session=${signedIn.sessionCookie}; monitor_csrf=${signedIn.csrfCookie}`,
      "x-csrf-token": signedIn.csrfCookie,
    };
    const response = await request(
      "/api/v1/devices/45c8a4d0-19dd-468a-b8da-e86517523240/checks",
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          kind: "snmp",
          target: {
            host: "10.214.217.233",
            port: 1161,
            oid: "1.3.6.1.2.1.1.3.0",
          },
        }),
      },
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      kind: "snmp",
      target: {
        host: "10.214.217.233",
        port: 1161,
        oid: "1.3.6.1.2.1.1.3.0",
      },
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

  test("campus settings validate input and allow administrators to update campuses", async () => {
    startApp();
    const admin = await signIn();
    const adminHeaders = {
      cookie: `monitor_session=${admin.sessionCookie}; monitor_csrf=${admin.csrfCookie}`,
      "x-csrf-token": admin.csrfCookie,
    };
    const created = await request("/api/v1/campuses", {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({ name: "North", slug: "north", timezone: "UTC" }),
    });
    const firstCampus = (await created.json()) as Campus;
    const duplicateCreate = await request("/api/v1/campuses", {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({ name: "Another North", slug: "north", timezone: "UTC" }),
    });
    expect(duplicateCreate.status).toBe(409);
    expect(await duplicateCreate.json()).toMatchObject({
      error: { code: "CAMPUS_SLUG_CONFLICT" },
    });

    const second = await request("/api/v1/campuses", {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({ name: "South", slug: "south", timezone: "UTC" }),
    });
    const secondCampus = (await second.json()) as Campus;

    const invalidTimezone = await request(`/api/v1/campuses/${firstCampus.id}`, {
      method: "PATCH",
      headers: adminHeaders,
      body: JSON.stringify({ name: "North", slug: "north", timezone: "Narnia/Nowhere" }),
    });
    expect(invalidTimezone.status).toBe(422);
    expect(await invalidTimezone.json()).toMatchObject({
      error: { code: "INVALID_TIMEZONE" },
    });

    const missingCsrf = await request(`/api/v1/campuses/${firstCampus.id}`, {
      method: "PATCH",
      headers: { cookie: `monitor_session=${admin.sessionCookie}` },
      body: JSON.stringify({ name: "North", slug: "north", timezone: "UTC" }),
    });
    expect(missingCsrf.status).toBe(403);

    const conflictingSlug = await request(`/api/v1/campuses/${secondCampus.id}`, {
      method: "PATCH",
      headers: adminHeaders,
      body: JSON.stringify({ name: "South", slug: "north", timezone: "UTC" }),
    });
    expect(conflictingSlug.status).toBe(409);
    expect(await conflictingSlug.json()).toMatchObject({
      error: { code: "CAMPUS_SLUG_CONFLICT" },
    });

    const updated = await request(`/api/v1/campuses/${firstCampus.id}`, {
      method: "PATCH",
      headers: adminHeaders,
      body: JSON.stringify({ name: "North Campus", slug: "north-campus", timezone: "Europe/London" }),
    });
    expect(updated.status).toBe(200);
    expect(await updated.json()).toMatchObject({
      id: firstCampus.id,
      name: "North Campus",
      slug: "north-campus",
      timezone: "Europe/London",
    });

    const missing = await request(`/api/v1/campuses/${crypto.randomUUID()}`, {
      method: "PATCH",
      headers: adminHeaders,
      body: JSON.stringify({ name: "Missing", slug: "missing", timezone: "UTC" }),
    });
    expect(missing.status).toBe(404);

    const reporter = await signIn("student");
    const forbidden = await request(`/api/v1/campuses/${firstCampus.id}`, {
      method: "PATCH",
      headers: {
        cookie: `monitor_session=${reporter.sessionCookie}; monitor_csrf=${reporter.csrfCookie}`,
        "x-csrf-token": reporter.csrfCookie,
      },
      body: JSON.stringify({ name: "Not allowed", slug: "north-campus", timezone: "UTC" }),
    });
    expect(forbidden.status).toBe(403);
  });

  test("login errors do not distinguish unknown usernames from bad passwords", async () => {
    startApp();
    const unknown = await signIn("missing");
    const incorrect = await signIn("admin", "incorrect password");
    expect(unknown.response.status).toBe(401);
    expect(incorrect.response.status).toBe(401);
    expect(await unknown.response.json()).toEqual(await incorrect.response.json());
  });

  test("login attempts are rate limited after repeated failures", async () => {
    startApp();
    for (let attempt = 0; attempt < 8; attempt += 1) {
      expect((await signIn("student", "incorrect password")).response.status).toBe(401);
    }
    const limited = await signIn("student", "incorrect password");
    expect(limited.response.status).toBe(429);
    expect(limited.response.headers.get("retry-after")).toBe("60");
    expect(await limited.response.json()).toMatchObject({
      error: { code: "RATE_LIMITED" },
    });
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

  test("availability analytics validates UTC ranges, authorizes staff, and exports safe CSV", async () => {
    startApp();
    const campusId = crypto.randomUUID();
    const deviceId = crypto.randomUUID();
    repository.analytics = {
      fromDate: "2026-11-01",
      throughDate: "2026-11-19",
      dataThrough: "2026-11-20T00:00:00.000Z",
      generatedAt: "2026-11-20T00:00:05.000Z",
      totals: {
        devices: 1,
        scheduledSamples: 3,
        successSamples: 1,
        failureSamples: 1,
        unknownSamples: 1,
        sampleSuccessRate: 0.5,
        incidentsOpened: 1,
        outageMinutes: 18,
        reportsSubmitted: 2,
        reportsResolved: 1,
        averageFirstResponseMinutes: 30,
        averageResolutionMinutes: 150,
      },
      devices: [{
        deviceId,
        deviceName: "@SUM(1,1)",
        campusId,
        campusName: "=2+2",
        scheduledSamples: 3,
        successSamples: 1,
        failureSamples: 1,
        unknownSamples: 1,
        sampleSuccessRate: 0.5,
        latencySamples: 2,
        averageLatencyMs: 60,
        p95LatencyMs: 96,
        incidentsOpened: 1,
        outageMinutes: 18,
        reportsSubmitted: 2,
        reportsResolved: 1,
        averageFirstResponseMinutes: 30,
        averageResolutionMinutes: 150,
      }],
      daily: [{
        date: "2026-11-01",
        scheduledSamples: 3,
        successSamples: 1,
        failureSamples: 1,
        unknownSamples: 1,
        sampleSuccessRate: 0.5,
        averageLatencyMs: 60,
        p95LatencyMs: 96,
      }],
    };

    const staff = await signIn();
    const staffHeaders = { cookie: `monitor_session=${staff.sessionCookie}` };
    const summary = await request(
      `/api/v1/analytics/availability?from=2026-11-01&through=2026-11-19&campusId=${campusId}&deviceId=${deviceId}`,
      { headers: staffHeaders },
    );
    expect(summary.status).toBe(200);
    expect(await summary.json()).toMatchObject({
      totals: {
        scheduledSamples: 3,
        sampleSuccessRate: 0.5,
        unknownSamples: 1,
        reportsSubmitted: 2,
      },
      devices: [{ deviceId, p95LatencyMs: 96 }],
      daily: [{ date: "2026-11-01", scheduledSamples: 3 }],
    });
    const check = await repository.createCheck(deviceId, {
      kind: "http",
      target: { host: "status.example.test", path: "/" },
      intervalSeconds: 60,
      timeoutMs: 1_000,
    });
    const checkSummary = await request(
      `/api/v1/analytics/availability?from=2026-11-01&through=2026-11-19&deviceId=${deviceId}&checkId=${check.id}`,
      { headers: staffHeaders },
    );
    expect(checkSummary.status).toBe(200);
    expect(repository.analyticsFilters).toMatchObject({ deviceId, checkId: check.id });
    const checkWithoutDevice = await request(
      `/api/v1/analytics/availability?from=2026-11-01&through=2026-11-19&checkId=${check.id}`,
      { headers: staffHeaders },
    );
    expect(checkWithoutDevice.status).toBe(422);
    const mismatchedCheck = await request(
      `/api/v1/analytics/availability?from=2026-11-01&through=2026-11-19&deviceId=${deviceId}&checkId=${crypto.randomUUID()}`,
      { headers: staffHeaders },
    );
    expect(mismatchedCheck.status).toBe(422);

    const invalidDate = await request(
      "/api/v1/analytics/availability?from=2026-02-30&through=2026-03-01",
      { headers: staffHeaders },
    );
    expect(invalidDate.status).toBe(422);
    const invalidRange = await request(
      "/api/v1/analytics/availability?from=2025-01-01&through=2026-11-19",
      { headers: staffHeaders },
    );
    expect(invalidRange.status).toBe(422);
    const futureRange = await request(
      "/api/v1/analytics/availability?from=2999-01-01&through=2999-01-01",
      { headers: staffHeaders },
    );
    expect(futureRange.status).toBe(422);

    const reporter = await signIn("student");
    const reporterAccess = await request(
      "/api/v1/analytics/availability?from=2026-11-01&through=2026-11-19",
      { headers: { cookie: `monitor_session=${reporter.sessionCookie}` } },
    );
    expect(reporterAccess.status).toBe(403);
    const reporterExport = await request(
      "/api/v1/exports/availability.csv?from=2026-11-01&through=2026-11-19",
      { headers: { cookie: `monitor_session=${reporter.sessionCookie}` } },
    );
    expect(reporterExport.status).toBe(403);

    const csv = await request(
      `/api/v1/exports/availability.csv?from=2026-11-01&through=2026-11-19`,
      { headers: staffHeaders },
    );
    expect(csv.status).toBe(200);
    expect(csv.headers.get("content-type")).toContain("text/csv");
    expect(csv.headers.get("content-disposition")).toContain("availability-2026-11-01-2026-11-19.csv");
    const csvText = await csv.text();
    expect(csvText).toContain('"sample_success_rate_percent"');
    expect(csvText).toContain("\"'=2+2\"");
    expect(csvText).toContain("\"'@SUM(1,1)\"");
  });

  test("history and correlation queries are bounded and staff-only", async () => {
    startApp();
    const now = new Date();
    const from = new Date(now.getTime() - 60 * 60_000).toISOString();
    const through = new Date(now.getTime() - 1_000).toISOString();
    const deviceId = crypto.randomUUID();
    const checkId = crypto.randomUUID();
    repository.historyResult = {
      kind: "history",
      from,
      through,
      bucketSeconds: 60,
      buckets: [{
        bucketStart: from,
        successSamples: 1,
        failureSamples: 1,
        unknownSamples: 0,
        scheduledSamples: 2,
        manualSamples: 0,
        sampleCount: 2,
        averageLatencyMs: 22,
        p95LatencyMs: 35,
      }],
      samples: [{
        observedAt: from,
        checkId,
        checkKind: "http",
        result: "failure",
        source: "scheduled",
        latencyMs: 22,
        value: "503",
        unit: "HTTP status",
        detail: "HTTP status 503",
      }],
      samplesTruncated: false,
      incidents: [],
      incidentsTruncated: false,
    };
    const staff = await signIn();
    const staffHeaders = { cookie: `monitor_session=${staff.sessionCookie}` };
    const history = await request(
      `/api/v1/monitoring/history?deviceId=${deviceId}&checkId=${checkId}&from=${encodeURIComponent(from)}&through=${encodeURIComponent(through)}`,
      { headers: staffHeaders },
    );
    expect(history.status).toBe(200);
    expect(await history.json()).toMatchObject({
      kind: "history",
      bucketSeconds: 60,
      buckets: [{ successSamples: 1, failureSamples: 1, averageLatencyMs: 22 }],
      samples: [{ checkKind: "http", value: "503", unit: "HTTP status", detail: "HTTP status 503" }],
    });

    const reversed = await request(
      `/api/v1/monitoring/history?deviceId=${deviceId}&from=${encodeURIComponent(through)}&through=${encodeURIComponent(from)}`,
      { headers: staffHeaders },
    );
    expect(reversed.status).toBe(422);
    const tooLong = await request(
      `/api/v1/monitoring/history?deviceId=${deviceId}&from=${encodeURIComponent(new Date(now.getTime() - 8 * 24 * 60 * 60_000).toISOString())}&through=${encodeURIComponent(through)}`,
      { headers: staffHeaders },
    );
    expect(tooLong.status).toBe(422);
    const missingScope = await request(
      `/api/v1/monitoring/history?from=${encodeURIComponent(from)}&through=${encodeURIComponent(through)}`,
      { headers: staffHeaders },
    );
    expect(missingScope.status).toBe(422);

    const today = new Date().toISOString().slice(0, 10);
    const queue = await request(
      `/api/v1/evidence/correlation?from=${today}&through=${today}&view=review`,
      { headers: staffHeaders },
    );
    expect(queue.status).toBe(200);
    expect(await queue.json()).toMatchObject({ view: "review", reports: [], truncated: false });
    const linkedQueue = await request(
      `/api/v1/evidence/correlation?from=${today}&through=${today}&view=linked&reportState=in_progress&incidentStatus=recovered&incidentId=${crypto.randomUUID()}`,
      { headers: staffHeaders },
    );
    expect(linkedQueue.status).toBe(200);
    expect(repository.correlationFilters).toMatchObject({
      view: "linked",
      reportState: "in_progress",
      incidentStatus: "recovered",
    });
    expect(repository.correlationFilters?.incidentId).toBeTruthy();

    const student = await signIn("student");
    const studentHeaders = { cookie: `monitor_session=${student.sessionCookie}` };
    expect((await request(
      `/api/v1/monitoring/history?deviceId=${deviceId}&from=${encodeURIComponent(from)}&through=${encodeURIComponent(through)}`,
      { headers: studentHeaders },
    )).status).toBe(403);
    expect((await request(
      `/api/v1/evidence/correlation?from=${today}&through=${today}`,
      { headers: studentHeaders },
    )).status).toBe(403);
  });

  test("staff can confirm, remove, and dismiss report evidence links", async () => {
    startApp();
    const campus = {
      id: crypto.randomUUID(),
      name: "North Campus",
      slug: "north",
      timezone: "UTC",
    };
    repository.campuses.push(campus);
    const device = await repository.createDevice({
      campusId: campus.id,
      name: "Library access point",
      hostname: "ap.example.test",
    });
    const now = Date.now();
    const startedAt = new Date(now - 25 * 60_000);
    const endedAt = new Date(now - 5 * 60_000);
    const reporter = await signIn("student");
    const reporterHeaders = {
      cookie: `monitor_session=${reporter.sessionCookie}; monitor_csrf=${reporter.csrfCookie}`,
      "x-csrf-token": reporter.csrfCookie,
    };
    const created = await request("/api/v1/problem-reports", {
      method: "POST",
      headers: reporterHeaders,
      body: JSON.stringify({
        subject: "Wi-Fi drops in the library",
        description: "Connection drops during class.",
        categoryKey: "connectivity",
        campusId: campus.id,
        deviceId: device.id,
        startedAt: startedAt.toISOString(),
        endedAt: endedAt.toISOString(),
      }),
    });
    expect(created.status).toBe(201);
    const { report } = await created.json() as { report: ProblemReportSummary };
    expect(report).toMatchObject({
      deviceId: device.id,
      startedAt: startedAt.toISOString(),
      endedAt: endedAt.toISOString(),
    });
    const equalOccurrenceRange = await request("/api/v1/problem-reports", {
      method: "POST",
      headers: reporterHeaders,
      body: JSON.stringify({
        subject: "Invalid zero-length report",
        description: "The end time must be after its start.",
        categoryKey: "connectivity",
        campusId: campus.id,
        deviceId: device.id,
        startedAt: startedAt.toISOString(),
        endedAt: startedAt.toISOString(),
      }),
    });
    expect(equalOccurrenceRange.status).toBe(422);
    const unknownOccurrenceReportResponse = await request("/api/v1/problem-reports", {
      method: "POST",
      headers: reporterHeaders,
      body: JSON.stringify({
        subject: "Intermittent connection issue",
        description: "I do not know when it started.",
        categoryKey: "connectivity",
        campusId: campus.id,
        deviceId: device.id,
      }),
    });
    expect(unknownOccurrenceReportResponse.status).toBe(201);
    const unknownOccurrenceReport = await unknownOccurrenceReportResponse.json() as {
      report: ProblemReportSummary;
    };

    const incidentId = crypto.randomUUID();
    repository.incidents.push({
      id: incidentId,
      checkId: crypto.randomUUID(),
      checkKind: "http",
      deviceId: device.id,
      deviceName: device.name,
      deviceHostname: device.hostname,
      campusId: campus.id,
      campusName: campus.name,
      status: "recovered",
      openedAt: new Date(now - 20 * 60_000).toISOString(),
      acknowledgedAt: null,
      acknowledgedBy: null,
      recoveredAt: new Date(now - 10 * 60_000).toISOString(),
      resolvedAt: null,
      lastFailureAt: new Date(now - 11 * 60_000).toISOString(),
    });
    const staff = await signIn();
    const staffHeaders = {
      cookie: `monitor_session=${staff.sessionCookie}; monitor_csrf=${staff.csrfCookie}`,
      "x-csrf-token": staff.csrfCookie,
    };
    const unknownOccurrenceEvidence = await request(
      `/api/v1/problem-reports/${unknownOccurrenceReport.report.id}/evidence`,
      { headers: staffHeaders },
    );
    expect(await unknownOccurrenceEvidence.json()).toMatchObject({
      incidents: [],
      history: [],
      bucketSeconds: null,
      window: null,
    });
    const evidence = await request(`/api/v1/problem-reports/${report.id}/evidence`, {
      headers: staffHeaders,
    });
    expect(evidence.status).toBe(200);
    expect(await evidence.json()).toMatchObject({
      incidents: [{
        incident: { id: incidentId },
        linked: false,
        suggestion: { scope: "device", overlapMinutes: 10 },
      }],
      window: { note: "Shaded period is the time reported by the user." },
    });

    const link = await request(`/api/v1/problem-reports/${report.id}/incidents`, {
      method: "POST",
      headers: staffHeaders,
      body: JSON.stringify({ incidentId }),
    });
    expect(link.status).toBe(200);
    expect(repository.reportIncidentLinks).toEqual([{ reportId: report.id, incidentId }]);
    const duplicate = await request(`/api/v1/problem-reports/${report.id}/incidents`, {
      method: "POST",
      headers: staffHeaders,
      body: JSON.stringify({ incidentId }),
    });
    expect(duplicate.status).toBe(409);

    const unlink = await request(`/api/v1/problem-reports/${report.id}/incidents/${incidentId}`, {
      method: "DELETE",
      headers: staffHeaders,
    });
    expect(unlink.status).toBe(200);
    expect(repository.reportIncidentLinks).toHaveLength(0);

    const missingCsrf = await request(
      `/api/v1/problem-reports/${report.id}/incidents/${incidentId}/dismiss`,
      { method: "POST", headers: { cookie: `monitor_session=${staff.sessionCookie}` } },
    );
    expect(missingCsrf.status).toBe(403);
    const dismiss = await request(
      `/api/v1/problem-reports/${report.id}/incidents/${incidentId}/dismiss`,
      { method: "POST", headers: staffHeaders },
    );
    expect(dismiss.status).toBe(200);
    expect(repository.dismissedSuggestions.has(`${report.id}:${incidentId}`)).toBe(true);
    const repeatDismiss = await request(
      `/api/v1/problem-reports/${report.id}/incidents/${incidentId}/dismiss`,
      { method: "POST", headers: staffHeaders },
    );
    expect(repeatDismiss.status).toBe(409);
    const dismissedEvidence = await request(`/api/v1/problem-reports/${report.id}/evidence`, {
      headers: staffHeaders,
    });
    expect(await dismissedEvidence.json()).toMatchObject({
      incidents: [{
        incident: { id: incidentId },
        linked: false,
        dismissed: true,
        suggestion: { scope: "device" },
      }],
    });

    const reporterEvidence = await request(`/api/v1/problem-reports/${report.id}/evidence`, {
      headers: { cookie: `monitor_session=${reporter.sessionCookie}` },
    });
    expect(reporterEvidence.status).toBe(403);
  });

  test("problem reports are scoped to their reporter and hide internal staff notes", async () => {
    startApp();
    const anonymousOptions = await request("/api/v1/problem-reports/options");
    expect(anonymousOptions.status).toBe(401);
    const campus = {
      id: crypto.randomUUID(),
      name: "North Campus",
      slug: "north",
      timezone: "UTC",
    };
    repository.campuses.push(campus);
    repository.users.set("other-student", {
      id: crypto.randomUUID(),
      username: "other-student",
      role: "reporter",
      passwordHash,
    });

    const reporter = await signIn("student");
    const reporterHeaders = {
      cookie: `monitor_session=${reporter.sessionCookie}; monitor_csrf=${reporter.csrfCookie}`,
      "x-csrf-token": reporter.csrfCookie,
    };
    const options = await request("/api/v1/problem-reports/options", {
      headers: reporterHeaders,
    });
    expect(options.status).toBe(200);
    expect(await options.json()).toMatchObject({ staff: [] });

    const created = await request("/api/v1/problem-reports", {
      method: "POST",
      headers: reporterHeaders,
      body: JSON.stringify({
        subject: "Wi-Fi connection drops",
        description: "My connection disconnects repeatedly in the library.",
        categoryKey: "connectivity",
        campusId: campus.id,
      }),
    });
    expect(created.status).toBe(201);
    const { report } = await created.json() as { report: ProblemReportSummary };
    expect(report).toMatchObject({
      reporterId: repository.users.get("student")!.id,
      subject: "Wi-Fi connection drops",
      categoryKey: "connectivity",
      priorityKey: "high",
      state: "open",
    });
    expect(Date.parse(report.responseDueAt) - Date.parse(report.createdAt)).toBe(60 * 60_000);

    const other = await signIn("other-student");
    const otherHeaders = {
      cookie: `monitor_session=${other.sessionCookie}; monitor_csrf=${other.csrfCookie}`,
      "x-csrf-token": other.csrfCookie,
    };
    const otherList = await request("/api/v1/problem-reports", { headers: otherHeaders });
    expect(otherList.status).toBe(200);
    expect(await otherList.json()).toMatchObject({ reports: [] });
    expect((await request(`/api/v1/problem-reports/${report.id}`, { headers: otherHeaders })).status)
      .toBe(404);

    const studentMessage = await request(`/api/v1/problem-reports/${report.id}/messages`, {
      method: "POST",
      headers: reporterHeaders,
      body: JSON.stringify({ body: "It happens most often after class.", internal: true }),
    });
    expect(studentMessage.status).toBe(201);

    const staff = await signIn();
    const staffHeaders = {
      cookie: `monitor_session=${staff.sessionCookie}; monitor_csrf=${staff.csrfCookie}`,
      "x-csrf-token": staff.csrfCookie,
    };
    const internal = await request(`/api/v1/problem-reports/${report.id}/messages`, {
      method: "POST",
      headers: staffHeaders,
      body: JSON.stringify({ body: "Check campus access point telemetry.", internal: true }),
    });
    expect(internal.status).toBe(201);
    const publicReply = await request(`/api/v1/problem-reports/${report.id}/messages`, {
      method: "POST",
      headers: staffHeaders,
      body: JSON.stringify({ body: "We are checking the access point." }),
    });
    expect(publicReply.status).toBe(201);

    const reporterMessages = await request(`/api/v1/problem-reports/${report.id}/messages`, {
      headers: reporterHeaders,
    });
    expect(await reporterMessages.json()).toMatchObject({
      messages: [
        { body: "It happens most often after class.", internal: false },
        { body: "We are checking the access point.", internal: false },
      ],
    });
    const staffMessages = await request(`/api/v1/problem-reports/${report.id}/messages`, {
      headers: staffHeaders,
    });
    expect(await staffMessages.json()).toMatchObject({
      messages: [
        { body: "It happens most often after class.", internal: false },
        { body: "Check campus access point telemetry.", internal: true },
        { body: "We are checking the access point.", internal: false },
      ],
    });

    const reporterPostToSomeoneElsesReport = await request(
      `/api/v1/problem-reports/${report.id}/messages`,
      {
        method: "POST",
        headers: otherHeaders,
        body: JSON.stringify({ body: "Can I see this report?" }),
      },
    );
    expect(reporterPostToSomeoneElsesReport.status).toBe(404);

    const assignedWithoutOwner = await request(`/api/v1/problem-reports/${report.id}/state`, {
      method: "PATCH",
      headers: staffHeaders,
      body: JSON.stringify({ state: "assigned" }),
    });
    expect(assignedWithoutOwner.status).toBe(409);
    expect(await assignedWithoutOwner.json()).toMatchObject({
      error: { code: "PROBLEM_REPORT_STATE_CONFLICT" },
    });

    const priority = await request(`/api/v1/problem-reports/${report.id}/priority`, {
      method: "PATCH",
      headers: staffHeaders,
      body: JSON.stringify({ priorityKey: "urgent" }),
    });
    expect(priority.status).toBe(200);
    expect(await priority.json()).toMatchObject({ report: { priorityKey: "urgent" } });
    const invalidPriority = await request(`/api/v1/problem-reports/${report.id}/priority`, {
      method: "PATCH",
      headers: staffHeaders,
      body: JSON.stringify({ priorityKey: "wizard" }),
    });
    expect(invalidPriority.status).toBe(422);

    const assignment = await request(`/api/v1/problem-reports/${report.id}/assignment`, {
      method: "PUT",
      headers: staffHeaders,
      body: JSON.stringify({ assigneeId: repository.users.get("admin")!.id }),
    });
    expect(assignment.status).toBe(200);
    expect(await assignment.json()).toMatchObject({
      report: { state: "assigned", assignedToUsername: "admin" },
    });
    const invalidTransition = await request(`/api/v1/problem-reports/${report.id}/state`, {
      method: "PATCH",
      headers: staffHeaders,
      body: JSON.stringify({ state: "open" }),
    });
    expect(invalidTransition.status).toBe(409);

    const inProgress = await request(`/api/v1/problem-reports/${report.id}/state`, {
      method: "PATCH",
      headers: staffHeaders,
      body: JSON.stringify({ state: "in_progress" }),
    });
    expect(inProgress.status).toBe(200);
    const resolved = await request(`/api/v1/problem-reports/${report.id}/state`, {
      method: "PATCH",
      headers: staffHeaders,
      body: JSON.stringify({ state: "resolved" }),
    });
    expect(resolved.status).toBe(200);
    expect(await resolved.json()).toMatchObject({ report: { state: "resolved" } });
    const closedReply = await request(`/api/v1/problem-reports/${report.id}/messages`, {
      method: "POST",
      headers: reporterHeaders,
      body: JSON.stringify({ body: "The issue has returned." }),
    });
    expect(closedReply.status).toBe(409);
    const reporterMutation = await request(`/api/v1/problem-reports/${report.id}/state`, {
      method: "PATCH",
      headers: reporterHeaders,
      body: JSON.stringify({ state: "open" }),
    });
    expect(reporterMutation.status).toBe(403);
  });
});
