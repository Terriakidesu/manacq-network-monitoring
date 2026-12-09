import React, { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  BrowserRouter,
  NavLink,
  Navigate,
  Route,
  Routes,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Bell,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronLeft,
  CircleHelp,
  Clock3,
  Cpu,
  Download,
  EthernetPort,
  FileBarChart,
  Gauge,
  Globe2,
  HardDrive,
  LayoutDashboard,
  LockKeyhole,
  LoaderCircle,
  LogOut,
  Menu,
  MapPin,
  MessageSquareText,
  Network,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  Signal,
  Sparkles,
  TriangleAlert,
  X,
} from "lucide-react";
import {
  QueryClient,
  QueryClientProvider,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { observationFreshness } from "../../../packages/domain/src/health";
import "./styles.css";

interface User {
  id: string;
  username: string;
  role: "reporter" | "agent" | "network_admin" | "system_admin";
}

type Health = "healthy" | "degraded" | "failing" | "unknown";
type IncidentStatus = "open" | "acknowledged" | "recovered" | "resolved";

interface Device {
  id: string;
  campusId: string;
  campusName: string;
  name: string;
  hostname: string;
  location: string;
  model: string;
  fixture: boolean;
  health: Health;
  checkCount: number;
  lastObservedAt: string | null;
}

interface Check {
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

interface SnmpMetricDefinition {
  label: string;
  numeric: boolean;
  hidden?: boolean;
  unit?: string;
  scale?: number;
  unavailableValues?: string[];
}

const snmpMetricDefinitions: Record<string, SnmpMetricDefinition> = {
  "1.3.6.1.2.1.1.1.0": { label: "System description", numeric: false },
  "1.3.6.1.2.1.1.2.0": { label: "System object ID", numeric: false },
  "1.3.6.1.2.1.1.3.0": { label: "System uptime", numeric: true, unit: "s", scale: 0.01 },
  "1.3.6.1.2.1.1.4.0": { label: "System contact", numeric: false },
  "1.3.6.1.2.1.1.5.0": { label: "System name", numeric: false },
  "1.3.6.1.2.1.1.6.0": { label: "System location", numeric: false },
  "1.3.6.1.2.1.1.7.0": { label: "System services", numeric: true, hidden: true, unit: "service mask" },
  "1.3.6.1.4.1.5380.1.16.10.1.0": { label: "Device model", numeric: false },
  "1.3.6.1.4.1.5380.1.16.10.2.0": { label: "Manufacturer", numeric: false },
  "1.3.6.1.4.1.5380.1.16.10.3.0": { label: "Android version", numeric: false, hidden: true },
  "1.3.6.1.4.1.5380.1.16.10.4.0": { label: "Android API level", numeric: true, hidden: true },
  "1.3.6.1.4.1.5380.1.16.10.5.0": { label: "Device serial", numeric: false },
  "1.3.6.1.4.1.5380.1.16.2.1.0": { label: "Total memory", numeric: true, unit: "GiB", scale: 1 / 1_073_741_824 },
  "1.3.6.1.4.1.5380.1.16.2.2.0": { label: "Available memory", numeric: true, unit: "GiB", scale: 1 / 1_073_741_824 },
  "1.3.6.1.4.1.5380.1.16.2.3.0": { label: "Used memory", numeric: true, unit: "GiB", scale: 1 / 1_073_741_824 },
  "1.3.6.1.4.1.5380.1.16.2.4.0": { label: "Memory usage", numeric: true, unit: "%" },
  "1.3.6.1.4.1.5380.1.16.3.1.0": { label: "Total storage", numeric: true, hidden: true, unit: "GiB", scale: 1 / 1_073_741_824 },
  "1.3.6.1.4.1.5380.1.16.3.2.0": { label: "Available storage", numeric: true, hidden: true, unit: "GiB", scale: 1 / 1_073_741_824 },
  "1.3.6.1.4.1.5380.1.16.3.3.0": { label: "Used storage", numeric: true, hidden: true, unit: "GiB", scale: 1 / 1_073_741_824 },
  "1.3.6.1.4.1.5380.1.16.3.4.0": { label: "Storage usage", numeric: true, hidden: true, unit: "%" },
  "1.3.6.1.4.1.5380.1.16.4.1.0": { label: "Battery level", numeric: true, hidden: true, unit: "%" },
  "1.3.6.1.4.1.5380.1.16.4.2.0": { label: "Battery temperature", numeric: true, hidden: true, unit: "°C", scale: 0.1 },
  "1.3.6.1.4.1.5380.1.16.4.3.0": { label: "Battery voltage", numeric: true, hidden: true, unit: "mV" },
  "1.3.6.1.4.1.5380.1.16.4.4.0": { label: "Battery status", numeric: false, hidden: true },
  "1.3.6.1.4.1.5380.1.16.5.1.0": { label: "Network type", numeric: false },
  "1.3.6.1.4.1.5380.1.16.5.2.0": { label: "Wi-Fi SSID", numeric: false },
  "1.3.6.1.4.1.5380.1.16.5.3.0": { label: "Wi-Fi signal strength", numeric: true, unit: "dBm" },
  "1.3.6.1.4.1.5380.1.16.5.4.0": { label: "IP address", numeric: false },
  "1.3.6.1.4.1.5380.1.16.5.5.0": { label: "MAC address", numeric: false },
  "1.3.6.1.4.1.5380.1.16.6.1.0": { label: "CPU cores", numeric: true, unit: "cores" },
  "1.3.6.1.4.1.5380.1.16.6.2.0": {
    label: "CPU usage",
    numeric: true,
    unit: "%",
    unavailableValues: ["-1"],
  },
  "1.3.6.1.4.1.5380.1.16.6.3.0": { label: "CPU frequency", numeric: true, unit: "MHz" },
  "1.3.6.1.4.1.5380.1.16.7.1.0": { label: "Running processes", numeric: true, hidden: true, unit: "processes" },
  "1.3.6.1.4.1.5380.1.16.7.2.0": { label: "Device uptime", numeric: true, unit: "s", scale: 0.001 },
  "1.3.6.1.4.1.5380.1.16.1.1.0": { label: "Legacy sample", numeric: true },
};

function snmpMetricFor(check: Pick<Check, "kind" | "target">) {
  if (check.kind !== "snmp") return null;
  const oid = typeof check.target.oid === "string" ? check.target.oid : "";
  return {
    oid,
    ...(snmpMetricDefinitions[oid] ?? {
      label: oid ? `SNMP OID ${oid}` : "SNMP value",
      numeric: false,
    }),
  };
}

function checkDisplayName(check: Pick<Check, "kind" | "target">): string {
  return snmpMetricFor(check)?.label ?? `${check.kind.toUpperCase()} check`;
}

function formatCheckValue(
  check: Pick<Check, "kind" | "target"> | null,
  value: string | null,
  fallbackUnit: string | null,
): string {
  if (value === null) return "No value";
  if (value === "") return "Empty text value";
  const metric = check ? snmpMetricFor(check) : null;
  if (metric?.unavailableValues?.includes(value)) return "Unavailable";
  if (metric?.numeric) {
    const numeric = Number(value);
    if (Number.isFinite(numeric)) {
      const formatted = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 })
        .format(numeric * (metric.scale ?? 1));
      return metric.unit ? `${formatted} ${metric.unit}` : formatted;
    }
  }
  const unit = metric?.unit ?? fallbackUnit;
  const displayUnit = unit && !["SNMP value", "SNMP text", "SNMP OID"].includes(unit)
    ? unit
    : null;
  return displayUnit ? `${value} ${displayUnit}` : value;
}

function numericSnmpValue(check: Pick<Check, "kind" | "target">, value: string | null): number | null {
  const metric = snmpMetricFor(check);
  if (!metric?.numeric || value === null || metric.unavailableValues?.includes(value)) return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric * (metric.scale ?? 1) : null;
}

interface CheckRun {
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

interface Incident {
  id: string;
  checkId: string;
  checkKind: Check["kind"];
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

interface IncidentEvent {
  id: string;
  incidentId: string;
  eventType: string;
  detail: string | null;
  actor: string | null;
  createdAt: string;
}

type ProblemReportState =
  | "open"
  | "assigned"
  | "in_progress"
  | "waiting_reporter"
  | "awaiting_verification"
  | "resolved";

interface ProblemReport {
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

interface ProblemReportMessage {
  id: string;
  reportId: string;
  authorId: string;
  authorUsername: string;
  body: string;
  internal: boolean;
  createdAt: string;
}

interface ProblemReportIncidentLink {
  id: string;
  status: IncidentStatus;
  openedAt: string;
  recoveredAt: string | null;
  resolvedAt: string | null;
  deviceId: string;
  deviceName: string;
  campusId: string;
  campusName: string;
  checkKind: Check["kind"];
  lastFailureAt: string;
}

interface ObservationHistoryBucket {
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

interface ObservationHistorySample {
  observedAt: string;
  checkId: string;
  checkKind: Check["kind"];
  result: "success" | "failure" | "unknown";
  source: "scheduled" | "manual";
  latencyMs: number | null;
  value: string | null;
  unit: string | null;
  detail: string | null;
}

interface ObservationHistory {
  kind: "history";
  from: string;
  through: string;
  bucketSeconds: number;
  buckets: ObservationHistoryBucket[];
  samples: ObservationHistorySample[];
  samplesTruncated: boolean;
  incidents: ProblemReportIncidentLink[];
  incidentsTruncated: boolean;
}

interface IncidentSuggestion {
  incidentId: string;
  scope: "device" | "campus";
  overlapMinutes: number;
  reason: string;
}

interface CorrelationQueueReport {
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

interface CorrelationQueue {
  view: "review" | "linked" | "incidents";
  fromDate: string;
  throughDate: string;
  reports: CorrelationQueueReport[];
  incidentsWithoutReports: ProblemReportIncidentLink[];
  truncated: boolean;
}

interface ProblemReportEvidence {
  report: ProblemReport;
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

interface ProblemReportOptions {
  categories: { key: string; label: string; defaultPriority: string }[];
  priorities: { key: string; label: string; responseMinutes: number; resolutionHours: number }[];
  campuses: { id: string; name: string }[];
  devices: { id: string; campusId: string; campusName: string; name: string }[];
  staff: { id: string; username: string; role: User["role"] }[];
}

interface MonitoringAnalyticsDevice {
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

interface MonitoringAnalyticsDay {
  date: string;
  scheduledSamples: number;
  successSamples: number;
  failureSamples: number;
  unknownSamples: number;
  sampleSuccessRate: number | null;
  averageLatencyMs: number | null;
  p95LatencyMs: number | null;
}

interface MonitoringAnalytics {
  fromDate: string;
  throughDate: string;
  dataThrough: string;
  generatedAt: string;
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
    averageFirstResponseMinutes: number | null;
    averageResolutionMinutes: number | null;
  };
  devices: MonitoringAnalyticsDevice[];
  daily: MonitoringAnalyticsDay[];
}

interface Overview {
  totals: Record<Health, number>;
  activeIncidents: number;
  devices: Device[];
  worker: {
    status: "online" | "offline" | "unknown";
    heartbeatAt: string | null;
    lastSuccessfulCycleAt: string | null;
  };
  generatedAt: string;
}

interface Campus {
  id: string;
  name: string;
  slug: string;
  timezone: string;
}

function slugFromCampusName(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80)
    .replace(/-+$/g, "");
}

function isValidTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

interface ApiError extends Error {
  status?: number;
  code?: string;
}

function readBrowserCookie(name: string): string | null {
  const prefix = `${name}=`;
  const item = document.cookie
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(prefix));
  if (!item) return null;
  try {
    return decodeURIComponent(item.slice(prefix.length));
  } catch {
    return null;
  }
}

async function getCsrfToken(): Promise<string> {
  const cookieToken = readBrowserCookie("monitor_csrf");
  if (cookieToken) return cookieToken;
  const response = await fetch("/api/v1/auth/csrf", { credentials: "same-origin" });
  if (!response.ok) throw new Error("Could not start a secure session.");
  const body = (await response.json()) as { csrfToken: string };
  return body.csrfToken;
}

async function api<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const method = (options.method ?? "GET").toUpperCase();
  const headers = new Headers(options.headers);
  if (options.body && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  if (!["GET", "HEAD", "OPTIONS"].includes(method)) {
    headers.set("x-csrf-token", await getCsrfToken());
  }
  const response = await fetch(`/api/v1${path}`, {
    ...options,
    headers,
    credentials: "same-origin",
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as
      | { error?: { message?: string; code?: string } }
      | null;
    const error = new Error(
      body?.error?.message ?? `Request failed (${response.status})`,
    ) as ApiError;
    error.status = response.status;
    if (body?.error?.code) error.code = body.error.code;
    throw error;
  }
  return (await response.json()) as T;
}

async function clearUserScopedQueries(queryClient: QueryClient): Promise<void> {
  const isUserScoped = (query: { queryKey: readonly unknown[] }) =>
    query.queryKey[0] !== "session" && query.queryKey[0] !== "readiness";
  await queryClient.cancelQueries({ predicate: isUserScoped });
  queryClient.removeQueries({ predicate: isUserScoped });
}

function formatTime(value: string | null): string {
  if (!value) return "No observations yet";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Unknown";
  return new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
    month: "short",
    day: "numeric",
  }).format(date);
}

function formatUtcTime(value: string | null): string {
  if (!value) return "Time not recorded";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Unknown";
  return `${new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(date)} UTC`;
}

function localDateTimeInput(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

function dateTimeLocalToIso(value: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function timeAgo(value: string | null): string {
  if (!value) return "No observations";
  const seconds = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 1_000));
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3_600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3_600)}h ago`;
  return `${Math.floor(seconds / 86_400)}d ago`;
}

const healthLabels: Record<Health, string> = {
  healthy: "Healthy",
  degraded: "Degraded",
  failing: "Failing",
  unknown: "Unknown",
};

function HealthPill({ state }: { state: Health | "online" | "offline" }) {
  const label = state in healthLabels ? healthLabels[state as Health] : state;
  return (
    <span className={`health-pill health-${state}`}>
      <span className="health-dot" aria-hidden="true" />
      {label}
    </span>
  );
}

function useModalAccessibility(onClose: () => void) {
  const dialogRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const previouslyFocused = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
    const focusableSelector = [
      "a[href]",
      "button:not(:disabled)",
      "input:not(:disabled):not([type='hidden'])",
      "select:not(:disabled)",
      "textarea:not(:disabled)",
      "[tabindex]:not([tabindex='-1'])",
    ].join(",");
    const getFocusableElements = () =>
      Array.from(dialog.querySelectorAll<HTMLElement>(focusableSelector))
        .filter((element) => element.getClientRects().length > 0);

    const initialTarget =
      dialog.querySelector<HTMLElement>(
        "input:not(:disabled):not([type='hidden']),select:not(:disabled),textarea:not(:disabled)",
      ) ??
      getFocusableElements()[0] ??
      dialog;
    initialTarget.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;

      const focusableElements = getFocusableElements();
      if (!focusableElements.length) {
        event.preventDefault();
        dialog.focus();
        return;
      }

      const first = focusableElements[0]!;
      const last = focusableElements[focusableElements.length - 1]!;
      const activeElement = document.activeElement;
      if (event.shiftKey && (activeElement === first || !dialog.contains(activeElement))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (activeElement === last || !dialog.contains(activeElement))) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      previouslyFocused?.focus();
    };
  }, []);

  return dialogRef;
}

function App() {
  const queryClient = useQueryClient();
  const [menuOpen, setMenuOpen] = useState(false);
  const session = useQuery({
    queryKey: ["session"],
    queryFn: () => api<{ user: User | null }>("/auth/session"),
    retry: false,
  });
  const readiness = useQuery({
    queryKey: ["readiness"],
    queryFn: async () => {
      const response = await fetch("/readyz");
      if (!response.ok) throw new Error("The database is not ready");
      return await response.json();
    },
    retry: false,
    refetchInterval: 30_000,
  });
  const signOut = useMutation({
    mutationFn: () => api<{ status: string }>("/auth/logout", { method: "POST" }),
    onSettled: async () => {
      await clearUserScopedQueries(queryClient);
      await queryClient.invalidateQueries({ queryKey: ["session"] });
    },
  });

  if (session.isLoading) {
    return (
      <div className="screen-loader">
        <LoaderCircle size={24} className="spin" />
        <span>Checking your secure session</span>
      </div>
    );
  }
  if (!session.data?.user) {
    return <LoginPage apiUnavailable={Boolean(session.isError || readiness.isError)} />;
  }

  const user = session.data.user;
  const staff = user.role !== "reporter";
  const canManageMonitoring =
    user.role === "network_admin" || user.role === "system_admin";
  const navigation = staff
    ? [
        { label: "Overview", to: "/overview", icon: LayoutDashboard },
        { label: "Devices", to: "/devices", icon: Network },
        { label: "Incidents", to: "/incidents", icon: TriangleAlert, count: 0 },
        { label: "Problem reports", to: "/problem-reports", icon: CircleHelp },
        { label: "Monitoring reports", to: "/reports", icon: FileBarChart },
        { label: "Diagnostics", to: "/diagnostics", icon: Gauge },
      ]
    : [
        { label: "Network status", to: "/overview", icon: Signal },
        { label: "My reports", to: "/problem-reports", icon: CircleHelp },
      ];

  return (
    <div className="app-shell">
      <aside className={`sidebar ${menuOpen ? "sidebar-open" : ""}`}>
        <div className="brand">
          <div className="brand-mark"><Activity size={19} strokeWidth={2.6} /></div>
          <div>
            <span className="brand-name">Monitoring</span>
            <span className="brand-caption">Network operations</span>
          </div>
          <button
            className="icon-button mobile-close"
            aria-label="Close navigation"
            onClick={() => setMenuOpen(false)}
          >
            <X size={18} />
          </button>
        </div>
        <div className="workspace-switcher" aria-label="Current workspace">
          <div className="workspace-icon"><Network size={17} /></div>
          <div className="workspace-copy">
            <span className="workspace-label">Workspace</span>
            <strong>Campus network</strong>
          </div>
          <ChevronDown size={15} className="muted-icon" />
        </div>
        <p className="nav-heading">Monitor</p>
        <nav aria-label="Main navigation" className="primary-nav">
          {navigation.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              onClick={() => setMenuOpen(false)}
              className={({ isActive }) => `nav-link ${isActive ? "nav-link-active" : ""}`}
            >
              <item.icon size={17} strokeWidth={1.8} />
              <span>{item.label}</span>
              {"count" in item && item.count ? <span className="nav-count">{item.count}</span> : null}
            </NavLink>
          ))}
        </nav>
        {staff && (
          <>
            <p className="nav-heading nav-heading-lower">Manage</p>
            <nav aria-label="Management">
              <NavLink
                to="/settings"
                onClick={() => setMenuOpen(false)}
                className={({ isActive }) => `nav-link ${isActive ? "nav-link-active" : ""}`}
              >
                <Settings size={17} strokeWidth={1.8} />
                <span>Settings</span>
              </NavLink>
            </nav>
          </>
        )}
        <div className="sidebar-bottom">
          <div className={`worker-mini ${readiness.isError ? "worker-mini-warning" : ""}`}>
            <span className="worker-mini-pulse" />
            <span>{readiness.isError ? "Database unavailable" : "API & database"}</span>
            <span className="worker-mini-state">{readiness.isError ? "—" : "Ready"}</span>
          </div>
          <div className="sidebar-user">
            <div className="avatar">{user.username.slice(0, 1).toUpperCase()}</div>
            <div className="sidebar-user-copy">
              <strong>{user.username}</strong>
              <span>{user.role.replaceAll("_", " ")}</span>
            </div>
            <button
              className="icon-button sign-out-button"
              title="Sign out"
              aria-label="Sign out"
              onClick={() => signOut.mutate()}
              disabled={signOut.isPending}
            >
              <LogOut size={16} />
            </button>
          </div>
        </div>
      </aside>

      {menuOpen && (
        <button
          className="sidebar-scrim"
          onClick={() => setMenuOpen(false)}
          aria-label="Close navigation"
        />
      )}

      <div className="app-main">
        <header className="topbar">
          <button
            className="icon-button mobile-menu"
            aria-label="Open navigation"
            onClick={() => setMenuOpen(true)}
          >
            <Menu size={20} />
          </button>
          <div className="breadcrumb">
            <span>Network operations</span>
            <ChevronLeft size={14} className="breadcrumb-chevron" />
            <span className="breadcrumb-current">Monitoring</span>
          </div>
          <div className="topbar-actions">
            <span className="environment-tag"><span /> {import.meta.env.MODE === "production" ? "Production" : "Development"}</span>
            <div className="topbar-divider" />
            <div className="topbar-avatar" aria-label={`Signed in as ${user.username}`}>
              {user.username.slice(0, 1).toUpperCase()}
            </div>
          </div>
        </header>

        {readiness.isError && (
          <div className="global-notice" role="status">
            <TriangleAlert size={16} />
            <span>
              The API is running, but the database is not ready. Monitoring data is
              unavailable; no sample readings are being shown.
            </span>
          </div>
        )}

        <main className="page-content">
          <Routes>
            <Route path="/" element={<Navigate to="/overview" replace />} />
            <Route path="/overview" element={<OverviewPage staff={staff} />} />
            <Route path="/devices" element={staff ? <DevicesPage canManage={canManageMonitoring} /> : <Navigate to="/overview" replace />} />
            <Route path="/devices/:deviceId" element={staff ? <DevicePage canManage={canManageMonitoring} /> : <Navigate to="/overview" replace />} />
            <Route path="/incidents" element={staff ? <IncidentsPage /> : <Navigate to="/overview" replace />} />
            <Route path="/incidents/:incidentId" element={staff ? <IncidentDetailPage /> : <Navigate to="/overview" replace />} />
            <Route path="/problem-reports" element={<ProblemReportsPage staff={staff} userId={user.id} />} />
            <Route path="/problem-reports/:reportId" element={<ProblemReportDetailPage staff={staff} userId={user.id} />} />
            <Route path="/reports" element={staff ? <MonitoringReportsPage /> : <Navigate to="/overview" replace />} />
            <Route path="/diagnostics" element={staff ? <DiagnosticsPage /> : <Navigate to="/overview" replace />} />
            <Route path="/settings" element={staff ? <SettingsPage user={user} /> : <Navigate to="/overview" replace />} />
            <Route path="*" element={<Navigate to="/overview" replace />} />
          </Routes>
        </main>
      </div>
    </div>
  );
}

function LoginPage({ apiUnavailable }: { apiUnavailable: boolean }) {
  const queryClient = useQueryClient();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setLoading(true);
    try {
      await getCsrfToken();
      await api<{ user: User; csrfToken: string }>("/auth/login", {
        method: "POST",
        body: JSON.stringify({ username, password }),
      });
      await clearUserScopedQueries(queryClient);
      await queryClient.invalidateQueries({ queryKey: ["session"] });
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not sign in");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="login-page">
      <div className="login-brand">
        <div className="brand-mark"><Activity size={19} strokeWidth={2.6} /></div>
        <span className="brand-name">Monitoring</span>
      </div>
      <div className="login-card">
        <div className="login-icon"><ShieldCheck size={22} /></div>
        <p className="eyebrow">Network operations</p>
        <h1>Welcome back</h1>
        <p className="login-intro">Sign in to continue to your monitoring workspace.</p>
        {apiUnavailable && (
          <div className="inline-alert" role="status">
            <TriangleAlert size={16} />
            <span>Could not reach the monitoring service. Check that the API and database are running.</span>
          </div>
        )}
        <form onSubmit={submit} className="login-form">
          <label htmlFor="username">Username</label>
          <input
            id="username"
            name="username"
            autoComplete="username"
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            required
            maxLength={128}
          />
          <label htmlFor="password">Password</label>
          <input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            required
            maxLength={1024}
          />
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="primary-button login-submit" type="submit" disabled={loading}>
            {loading ? <LoaderCircle size={17} className="spin" /> : null}
            Sign in securely
            {!loading && <ArrowRight size={16} />}
          </button>
        </form>
        <p className="login-security"><ShieldCheck size={14} /> Your session is protected with secure cookies.</p>
      </div>
      <p className="login-footer">Network health, made clear.</p>
    </div>
  );
}

function PageHeading({
  eyebrow,
  title,
  description,
  action,
}: {
  eyebrow: string;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="page-heading">
      <div>
        <p className="eyebrow">{eyebrow}</p>
        <h1>{title}</h1>
        <p className="page-description">{description}</p>
      </div>
      {action}
    </div>
  );
}

function OverviewPage({ staff }: { staff: boolean }) {
  const overview = useQuery({
    queryKey: ["overview"],
    queryFn: () => api<Overview>("/overview"),
    refetchInterval: 15_000,
    retry: false,
  });
  const data = overview.data;
  const totalDevices = data ? Object.values(data.totals).reduce((total, count) => total + count, 0) : 0;
  const currentTime = useMemo(
    () => new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" }).format(new Date()),
    [],
  );

  return (
    <>
      <PageHeading
        eyebrow="Overview"
        title={staff ? "Network health" : "Network status"}
        description={staff ? "A real-time view of your campus network and monitoring activity." : "Current campus network availability from recent health checks."}
        action={
          <div className="heading-actions">
            <span className="date-label"><Clock3 size={15} /> {currentTime}</span>
            <button className="icon-button refresh-button" aria-label="Refresh data" onClick={() => void overview.refetch()}>
              <RefreshCw size={16} className={overview.isFetching ? "spin" : ""} />
            </button>
          </div>
        }
      />
      {overview.isError && <LoadError onRetry={() => void overview.refetch()} />}

      <section className={`stats-grid ${staff ? "" : "stats-grid-compact"}`} aria-label="Current network summary">
        <StatCard
          label="Healthy devices"
          value={data?.totals.healthy ?? "—"}
          icon={CheckCheck}
          tone="green"
          note={totalDevices === 0 ? "Awaiting first check" : `${data?.totals.healthy ?? 0} of ${totalDevices} devices`}
        />
        <StatCard
          label="Degraded"
          value={data?.totals.degraded ?? "—"}
          icon={Activity}
          tone="amber"
          note="Partial or stale check data"
        />
        <StatCard
          label="Failing"
          value={data?.totals.failing ?? "—"}
          icon={TriangleAlert}
          tone="red"
          note="Confirmed check failures"
        />
        {staff && <StatCard
          label="Active incidents"
          value={data?.activeIncidents ?? "—"}
          icon={Bell}
          tone="blue"
          note={data?.worker.status === "online" ? "Worker is reporting" : "Worker status unavailable"}
        />}
      </section>

      <div className="overview-grid">
        <section className="panel health-panel">
          <div className="panel-heading">
            <div>
              <h2>{staff ? "Campus health" : "Network availability"}</h2>
              <p>{staff ? "Device status across monitored locations" : "Aggregate status from recent device observations"}</p>
            </div>
            {staff && <NavLink className="text-button" to="/devices">
              View devices <ArrowRight size={14} />
            </NavLink>}
          </div>
          {overview.isLoading ? (
            <div className="panel-loading"><LoaderCircle size={18} className="spin" /> Loading monitoring data</div>
          ) : totalDevices === 0 ? (
            <EmptyState
              icon={Network}
              title="No devices registered"
              description="Register a network device to begin collecting real monitoring data."
              action={staff ? <NavLink className="secondary-button" to="/devices"><Plus size={15} /> Add a device</NavLink> : undefined}
            />
          ) : (
            <div className="health-content">
              <div className="health-donut" style={{ "--healthy-share": `${(data!.totals.healthy / totalDevices) * 100}%` } as React.CSSProperties}>
                <div>
                  <strong>{totalDevices}</strong>
                  <span>devices</span>
                </div>
              </div>
              <div className="health-legend">
                {(Object.keys(healthLabels) as Health[]).map((state) => (
                  <div className="health-legend-row" key={state}>
                    <HealthPill state={state} />
                    <strong>{data!.totals[state]}</strong>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>

        {staff && <section className="panel worker-panel">
          <div className="panel-heading">
            <div>
              <h2>Monitoring worker</h2>
              <p>Collection service status</p>
            </div>
            <div className="worker-icon"><Cpu size={19} /></div>
          </div>
          <div className="worker-status-row">
            {data?.worker.status === "online" ? (
              <HealthPill state="online" />
            ) : (
              <span className={`health-pill health-${data?.worker.status ?? "unknown"}`}>
                <span className="health-dot" />{data?.worker.status === "offline" ? "Offline" : "Unknown"}
              </span>
            )}
            <span className="worker-status-caption">
              {data?.worker.status === "online" ? "Checks are being collected" : "No current heartbeat"}
            </span>
          </div>
          <div className="worker-divider" />
          <div className="worker-detail-row">
            <span>Last heartbeat</span><strong>{formatTime(data?.worker.heartbeatAt ?? null)}</strong>
          </div>
          <div className="worker-detail-row">
            <span>Last successful cycle</span><strong>{formatTime(data?.worker.lastSuccessfulCycleAt ?? null)}</strong>
          </div>
          <div className="worker-info">
            <Sparkles size={14} />
            <span>A stopped worker does not count as a network outage.</span>
          </div>
        </section>}
      </div>

      {staff && <section className="panel devices-panel">
        <div className="panel-heading">
          <div>
            <h2>Monitored devices</h2>
            <p>Latest observed status, not estimated availability</p>
          </div>
          <NavLink className="text-button" to="/devices">See all <ArrowRight size={14} /></NavLink>
        </div>
        {!data?.devices.length ? (
          <div className="activity-empty">
            <div className="activity-empty-icon"><Activity size={18} /></div>
            <div>
              <strong>No monitoring activity yet</strong>
              <p>Check results and latency will appear here after the worker collects its first observation.</p>
            </div>
          </div>
        ) : (
          <DeviceTable devices={data.devices.slice(0, 5)} />
        )}
      </section>}
      <p className="data-footnote"><ShieldCheck size={14} /> Empty collection periods stay unknown. No readings are synthesized.</p>
    </>
  );
}

function StatCard({
  label,
  value,
  icon: Icon,
  tone,
  note,
}: {
  label: string;
  value: number | string;
  icon: typeof Activity;
  tone: string;
  note: string;
}) {
  return (
    <article className="stat-card">
      <div className="stat-top">
        <div className={`stat-icon stat-icon-${tone}`}><Icon size={17} strokeWidth={2} /></div>
      </div>
      <p className="stat-label">{label}</p>
      <div className="stat-value">{value}</div>
      <p className="stat-note">{note}</p>
    </article>
  );
}

function DevicesPage({ canManage }: { canManage: boolean }) {
  const [modalOpen, setModalOpen] = useState(false);
  const [search, setSearch] = useState("");
  const devices = useQuery({
    queryKey: ["devices"],
    queryFn: () => api<{ devices: Device[] }>("/devices"),
    retry: false,
  });
  const queryClient = useQueryClient();
  const visibleDevices = (devices.data?.devices ?? []).filter((device) => {
    const searchValue = search.trim().toLowerCase();
    return !searchValue || `${device.name} ${device.hostname} ${device.campusName} ${device.location}`
      .toLowerCase()
      .includes(searchValue);
  });

  return (
    <>
      <PageHeading
        eyebrow="Inventory"
        title="Devices"
        description={canManage
          ? "Register network equipment and configure the checks that measure it."
          : "Browse network equipment and review the checks that measure it."}
        action={canManage
          ? <button className="primary-button" onClick={() => setModalOpen(true)}><Plus size={16} /> Add device</button>
          : undefined}
      />
      <div className="toolbar">
        <label className="search-box">
          <Search size={16} />
          <input
            type="search"
            aria-label="Search devices"
            placeholder="Search devices, campuses..."
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
        <button className="secondary-button filter-button" onClick={() => void devices.refetch()}>
          <RefreshCw size={15} /> Refresh list
        </button>
        <span className="result-count">{visibleDevices.length} devices</span>
      </div>
      <section className="panel devices-list-panel">
        {devices.isLoading ? (
          <div className="panel-loading"><LoaderCircle size={18} className="spin" /> Loading devices</div>
        ) : devices.isError ? (
          <LoadError onRetry={() => void devices.refetch()} />
        ) : visibleDevices.length === 0 ? (
          <EmptyState
            icon={HardDrive}
            title={search ? "No matching devices" : "Your inventory is empty"}
            description={search
              ? "Try another name, location or campus."
              : canManage
                ? "Start with a campus device. Checks use approved network targets only."
                : "No devices have been registered in this workspace yet."}
            action={!search && canManage ? <button className="secondary-button" onClick={() => setModalOpen(true)}><Plus size={15} /> Register first device</button> : undefined}
          />
        ) : (
          <DeviceTable devices={visibleDevices} />
        )}
      </section>
      <p className="data-footnote"><ShieldCheck size={14} /> Only approved hostnames and ports can be monitored.</p>
      {canManage && modalOpen && (
        <DeviceModal
          onClose={() => setModalOpen(false)}
          onSaved={async () => {
            setModalOpen(false);
            await Promise.all([
              queryClient.invalidateQueries({ queryKey: ["devices"] }),
              queryClient.invalidateQueries({ queryKey: ["overview"] }),
            ]);
          }}
        />
      )}
    </>
  );
}

function DeviceTable({ devices }: { devices: Device[] }) {
  return (
    <div className="table-scroll">
      <table className="device-table">
        <thead>
          <tr>
            <th>DEVICE</th>
            <th>CAMPUS / LOCATION</th>
            <th>CHECKS</th>
            <th>STATUS</th>
            <th>LAST OBSERVED</th>
            <th><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          {devices.map((device) => (
            <tr key={device.id}>
              <td>
                <NavLink className="device-name-cell" to={`/devices/${device.id}`}>
                  <div className="device-type-icon"><EthernetPort size={17} /></div>
                  <span><strong>{device.name}</strong><small>{device.hostname}{device.fixture && <em>Fixture</em>}</small></span>
                </NavLink>
              </td>
              <td><span className="campus-cell">{device.campusName}</span><small className="table-subline">{device.location || "Location not set"}</small></td>
              <td><span className="check-count"><Activity size={14} /> {device.checkCount}</span></td>
              <td><HealthPill state={device.health} /></td>
              <td><span className="time-cell">{timeAgo(device.lastObservedAt)}</span><small className="table-subline">{formatTime(device.lastObservedAt)}</small></td>
              <td><NavLink className="row-arrow" aria-label={`Open ${device.name}`} to={`/devices/${device.id}`}><ArrowRight size={16} /></NavLink></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function DeviceModal({
  device,
  onClose,
  onSaved,
}: {
  device?: Device;
  onClose: () => void;
  onSaved: () => void;
}) {
  const dialogRef = useModalAccessibility(onClose);
  const campuses = useQuery({
    queryKey: ["campuses"],
    queryFn: () => api<{ campuses: Campus[] }>("/campuses"),
  });
  const [campusId, setCampusId] = useState(device?.campusId ?? "");
  const [name, setName] = useState(device?.name ?? "");
  const [hostname, setHostname] = useState(device?.hostname ?? "");
  const [location, setLocation] = useState(device?.location ?? "");
  const [model, setModel] = useState(device?.model ?? "");
  const [fixture, setFixture] = useState(device?.fixture ?? false);
  const [newCampus, setNewCampus] = useState(false);
  const [campusName, setCampusName] = useState("");
  const [error, setError] = useState("");
  const queryClient = useQueryClient();
  const save = useMutation({
    mutationFn: async () => {
      let selectedCampusId = campusId;
      if (!device && newCampus) {
        const campus = await api<Campus>("/campuses", {
          method: "POST",
          body: JSON.stringify({
            name: campusName,
            slug: campusName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, ""),
            timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
          }),
        });
        selectedCampusId = campus.id;
      }
      const body = JSON.stringify({
        campusId: selectedCampusId,
        name,
        hostname,
        location,
        model,
        fixture,
      });
      return await api<Device>(device ? `/devices/${device.id}` : "/devices", {
        method: device ? "PATCH" : "POST",
        body,
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["campuses"] });
      onSaved();
    },
    onError: (requestError) => setError(requestError instanceof Error ? requestError.message : "Could not save this device"),
  });

  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section
        ref={dialogRef}
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="device-modal-title"
        tabIndex={-1}
      >
        <div className="modal-heading">
          <div><p className="eyebrow">Inventory</p><h2 id="device-modal-title">{device ? "Edit device details" : "Add a device"}</h2></div>
          <button className="icon-button" aria-label="Close dialog" onClick={onClose}><X size={18} /></button>
        </div>
        <p className="modal-intro">{device
          ? "Update the inventory details for this router. Existing monitoring checks keep their configured targets."
          : "Start with the equipment identity. Monitoring checks can be added next."}</p>
        <form
          className="modal-form"
          onSubmit={(event) => {
            event.preventDefault();
            setError("");
            save.mutate();
          }}
        >
          <label htmlFor="device-name">Device name <span>Required</span></label>
          <input id="device-name" name="name" autoFocus required maxLength={120} value={name} onChange={(event) => setName(event.target.value)} placeholder="Main library switch" autoComplete="off" />
          <label htmlFor="device-host">Hostname or approved address <span>Required</span></label>
          <input id="device-host" name="hostname" required maxLength={253} value={hostname} onChange={(event) => setHostname(event.target.value)} placeholder="switch-01.campus.local" autoComplete="off" />
          <div className="form-two-columns">
            <div>
              <label htmlFor="device-campus">Campus <span>Required</span></label>
              {newCampus && !device ? (
                <div className="input-with-action">
                   <input id="device-campus" name="campusName" required value={campusName} onChange={(event) => setCampusName(event.target.value)} placeholder="North Campus" autoComplete="off" />
                  <button type="button" className="icon-button" aria-label="Choose existing campus" onClick={() => setNewCampus(false)}><X size={15} /></button>
                </div>
              ) : (
                <select
                  id="device-campus"
                  name="campusId"
                  required
                  value={campusId}
                  onChange={(event) => setCampusId(event.target.value)}
                  disabled={campuses.isLoading || !campuses.data?.campuses.length}
                >
                  <option value="">{campuses.data?.campuses.length ? "Select a campus" : "No campuses yet"}</option>
                  {campuses.data?.campuses.map((campus) => <option key={campus.id} value={campus.id}>{campus.name}</option>)}
                </select>
              )}
              {!newCampus && !device && (
                <button className="inline-link" type="button" onClick={() => setNewCampus(true)}>
                  <Plus size={13} /> Create a campus
                </button>
              )}
            </div>
            <div>
              <label htmlFor="device-location">Location</label>
              <input id="device-location" name="location" maxLength={160} value={location} onChange={(event) => setLocation(event.target.value)} placeholder="Building A · Level 2" autoComplete="off" />
            </div>
          </div>
          <label htmlFor="device-model">Model <span>Optional</span></label>
          <input id="device-model" name="model" maxLength={120} value={model} onChange={(event) => setModel(event.target.value)} placeholder="Model or manufacturer" autoComplete="off" />
          <label className="check-option">
            <input type="checkbox" name="fixture" checked={fixture} onChange={(event) => setFixture(event.target.checked)} />
            <span><strong>Fixture equipment</strong><small>Mark a controlled test target clearly in the inventory.</small></span>
          </label>
          {campuses.isError && (
            <div className="form-error" role="alert">
              Could not load campuses.
              <button type="button" className="inline-link" onClick={() => void campuses.refetch()}>Retry</button>
            </div>
          )}
          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="modal-actions">
            <button type="button" className="secondary-button" onClick={onClose}>Cancel</button>
            <button
              type="submit"
              className="primary-button"
              disabled={save.isPending || ((!newCampus || device) && (campuses.isLoading || campuses.isError || !campusId))}
            >
              {save.isPending ? <LoaderCircle size={16} className="spin" /> : device ? <Check size={16} /> : <Plus size={16} />}
              {device ? "Save changes" : "Save device"}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}

function DevicePage({ canManage }: { canManage: boolean }) {
  const { deviceId = "" } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const defaultHistoryWindow = useMemo(() => {
    const through = new Date();
    return {
      through: through.toISOString(),
      from: new Date(through.getTime() - 24 * 60 * 60_000).toISOString(),
    };
  }, []);
  const historyFrom = searchParams.get("from") ?? defaultHistoryWindow.from;
  const historyThrough = searchParams.get("through") ?? defaultHistoryWindow.through;
  const selectedHistoryCheck = searchParams.get("checkId") ?? "";
  const historyFromMs = Date.parse(historyFrom);
  const historyThroughMs = Date.parse(historyThrough);
  const historyRangeValid =
    Number.isFinite(historyFromMs) &&
    Number.isFinite(historyThroughMs) &&
    historyThroughMs > historyFromMs &&
    historyThroughMs <= Date.now() &&
    historyThroughMs - historyFromMs <= 7 * 24 * 60 * 60_000;
  const updateHistoryFilters = (values: Record<string, string>) => {
    const next = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(values)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    setSearchParams(next, { replace: true });
  };
  useEffect(() => {
    if (searchParams.has("from") && searchParams.has("through")) return;
    const next = new URLSearchParams(searchParams);
    if (!next.has("from")) next.set("from", defaultHistoryWindow.from);
    if (!next.has("through")) next.set("through", defaultHistoryWindow.through);
    setSearchParams(next, { replace: true });
  }, [defaultHistoryWindow, searchParams, setSearchParams]);
  const [addCheckOpen, setAddCheckOpen] = useState(false);
  const [editDetailsOpen, setEditDetailsOpen] = useState(false);
  const [runId, setRunId] = useState("");
  const queryClient = useQueryClient();
  const overview = useQuery({
    queryKey: ["overview"],
    queryFn: () => api<Overview>("/overview"),
    refetchInterval: 15_000,
    retry: false,
  });
  const device = overview.data?.devices.find(({ id }) => id === deviceId);
  const checks = useQuery({
    queryKey: ["checks", deviceId],
    queryFn: () => api<{ checks: Check[] }>(`/devices/${deviceId}/checks`),
    refetchInterval: 15_000,
    retry: false,
  });
  const historyQueryString = new URLSearchParams({
    deviceId,
    from: historyFrom,
    through: historyThrough,
    ...(selectedHistoryCheck ? { checkId: selectedHistoryCheck } : {}),
  }).toString();
  const history = useQuery({
    queryKey: ["device-history", deviceId, historyFrom, historyThrough, selectedHistoryCheck],
    queryFn: () => api<ObservationHistory>(`/monitoring/history?${historyQueryString}`),
    enabled: Boolean(device && historyRangeValid),
    retry: false,
  });
  const selectedRun = useQuery({
    queryKey: ["check-run", runId],
    queryFn: () => api<CheckRun>(`/check-runs/${runId}`),
    enabled: Boolean(runId),
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status === "queued" || status === "running" ? 1_000 : false;
    },
  });
  useEffect(() => {
    const status = selectedRun.data?.status;
    if (status !== "completed" && status !== "failed") return;
    void queryClient.invalidateQueries({ queryKey: ["checks", deviceId] });
    void queryClient.invalidateQueries({ queryKey: ["overview"] });
  }, [deviceId, queryClient, selectedRun.data?.id, selectedRun.data?.status]);
  const runCheck = useMutation({
    mutationFn: (checkId: string) =>
      api<CheckRun>(`/checks/${checkId}/runs`, { method: "POST" }),
    onSuccess: async (run) => {
      setRunId(run.id);
      await queryClient.invalidateQueries({ queryKey: ["checks", deviceId] });
    },
  });

  if (overview.isLoading) return <div className="panel-loading"><LoaderCircle size={18} className="spin" /> Loading device</div>;
  if (!device) {
    return (
      <div className="not-found">
        <div className="not-found-icon"><HardDrive size={21} /></div>
        <h1>Device not found</h1>
        <p>This device may have been removed, or is not visible to your account.</p>
        <NavLink className="secondary-button" to="/devices"><ChevronLeft size={15} /> Back to devices</NavLink>
      </div>
    );
  }

  const allCheckRows = checks.data?.checks ?? [];
  const checkRows = allCheckRows.filter((check) => !snmpMetricFor(check)?.hidden);
  const selectedCheck = checkRows.find((check) => check.id === selectedHistoryCheck) ?? null;
  const checkById = new Map(checkRows.map((check) => [check.id, check]));
  const disabledCheckCount = checkRows.filter((check) => !check.enabled).length;
  const checkedAt = new Date();
  return (
    <>
      <div className="back-link-row"><NavLink to="/devices"><ChevronLeft size={15} /> All devices</NavLink><span>/</span><span>{device.campusName}</span></div>
      <PageHeading
        eyebrow={device.campusName}
        title={device.name}
        description={`${device.hostname}${device.location ? ` · ${device.location}` : ""}`}
        action={
          <div className="heading-actions">
            <HealthPill state={device.health} />
            {canManage && (
              <button className="secondary-button" onClick={() => setEditDetailsOpen(true)}>
                <Pencil size={15} /> Edit details
              </button>
            )}
          </div>
        }
      />
      <div className="device-detail-cards">
        <section className="panel device-overview-card">
          <div className="panel-heading"><div><h2>Device overview</h2><p>Inventory and latest collection state</p></div><div className="device-type-icon"><EthernetPort size={18} /></div></div>
          <div className="detail-info-grid">
            <div><span>Campus</span><strong>{device.campusName}</strong></div>
            <div><span>Model</span><strong>{device.model || "Not specified"}</strong></div>
            <div><span>Location</span><strong>{device.location || "Not specified"}</strong></div>
            <div><span>Data freshness</span><strong>{timeAgo(device.lastObservedAt)}</strong></div>
          </div>
          {device.fixture && <div className="fixture-note"><Sparkles size={14} /> Controlled fixture equipment</div>}
        </section>
        <section className="panel latency-card">
          <div className="panel-heading"><div><h2>Recent checks</h2><p>Latest result and measured latency</p></div><div className="latency-icon"><Activity size={18} /></div></div>
          <div className="latency-summary"><strong>{checkRows.length}</strong><span>configured checks</span></div>
          <div className="worker-detail-row"><span>Latest observation</span><strong>{formatTime(device.lastObservedAt)}</strong></div>
          <p className="latency-footnote">No synthetic values are used for empty periods.</p>
        </section>
      </div>
      <section className="panel checks-panel">
        <div className="panel-heading">
          <div><h2>Monitoring checks</h2><p>TCP, HTTP, DNS and SNMP observations</p></div>
          {canManage && <button className="secondary-button" onClick={() => setAddCheckOpen(true)}><Plus size={15} /> Add check</button>}
        </div>
        {checks.isLoading ? (
          <div className="panel-loading"><LoaderCircle size={18} className="spin" /> Loading checks</div>
        ) : checks.isError ? (
          <LoadError onRetry={() => void checks.refetch()} />
        ) : checkRows.length === 0 ? (
          <EmptyState
            icon={Activity}
            title={allCheckRows.length ? "No visible checks" : "No checks configured"}
            description={allCheckRows.length
              ? "All configured checks are hidden or disabled."
              : canManage
                ? "Add a TCP, HTTP, DNS or SNMP check to start collecting actual observations."
                : "A network administrator can configure a TCP, HTTP, DNS or SNMP check for this device."}
            action={!allCheckRows.length && canManage
              ? <button className="secondary-button" onClick={() => setAddCheckOpen(true)}><Plus size={15} /> Configure first check</button>
              : undefined}
          />
        ) : (
          <div className="check-list">
            {checkRows.map((check) => {
              const metric = snmpMetricFor(check);
              const displayValue = formatCheckValue(check, check.value, check.unit);
              const freshness = observationFreshness(
                {
                  enabled: check.enabled,
                  lastResult: check.lastResult,
                  observedAt: check.lastObservedAt ? new Date(check.lastObservedAt) : null,
                  intervalSeconds: check.intervalSeconds,
                },
                checkedAt,
              );
              const result: Health =
                !check.enabled || freshness !== "fresh"
                  ? "unknown"
                  : check.lastResult === "success"
                    ? "healthy"
                    : check.lastResult === "failure"
                      ? "failing"
                      : "unknown";
              const run = selectedRun.data?.checkId === check.id ? selectedRun.data : null;
              return (
                <article className="check-row" key={check.id}>
                  <div className={`check-kind-icon check-kind-${check.kind}`}><CheckKindIcon kind={check.kind} /></div>
                  <div className="check-main">
                    <div className="check-title-row"><strong>{checkDisplayName(check)}</strong><HealthPill state={result} /></div>
                    <span className="check-target">{String(check.target.host)}{check.target.port ? `:${String(check.target.port)}` : ""}</span>
                    {metric?.oid && <span className="check-oid">OID <span translate="no">{metric.oid}</span></span>}
                    <span className="check-meta">Every {check.intervalSeconds}s · {freshness === "stale" ? "Stale · " : ""}Last observed {timeAgo(check.lastObservedAt)}</span>
                    {check.detail && <span className="check-detail">{check.detail}</span>}
                    {run && <span className={`run-status run-${run.status}`} role="status">
                      {run.status === "queued" || run.status === "running" ? <LoaderCircle size={13} className="spin" /> : run.result === "success" ? <Check size={13} /> : <AlertTriangle size={13} />}
                      {run.status === "completed" ? `Manual run ${run.result}` : run.status === "failed" ? "Collector error" : `Manual run ${run.status}`}
                      {run.latencyMs !== null ? ` · ${run.latencyMs} ms` : ""}
                    </span>}
                  </div>
                  <div className={check.kind === "snmp" ? "check-result check-result-snmp" : "check-result"}>
                    {check.kind === "snmp" ? (
                      <>
                        <strong className="check-value" title={displayValue}>{displayValue}</strong>
                        {check.latencyMs !== null && <span className="check-response-time">{check.latencyMs} ms SNMP response</span>}
                      </>
                    ) : (
                      <>
                        {check.latencyMs !== null && <strong>{check.latencyMs}<small> ms</small></strong>}
                        <span title={displayValue}>{displayValue}</span>
                      </>
                    )}
                  </div>
                  {canManage && (
                    <button
                      className="secondary-button run-button"
                      onClick={() => runCheck.mutate(check.id)}
                      disabled={runCheck.isPending || Boolean(run && ["queued", "running"].includes(run.status))}
                    >
                      {runCheck.isPending ? <LoaderCircle size={14} className="spin" /> : <Activity size={14} />}
                      Run now
                    </button>
                  )}
                </article>
              );
            })}
          </div>
        )}
        {runCheck.isError && <p className="form-error run-error" role="alert">{runCheck.error.message}</p>}
      </section>
      <section className="panel history-panel">
        <div className="panel-heading">
          <div><h2>Observation history</h2><p>Recorded results and measured latency · UTC</p></div>
          <button className="secondary-button" onClick={() => void history.refetch()} disabled={!historyRangeValid}>
            <RefreshCw size={14} className={history.isFetching ? "spin" : ""} /> Refresh
          </button>
        </div>
        <div className="history-controls">
          <label className="history-check-select">
            Check
            <select aria-label="Observation history check" value={selectedHistoryCheck} onChange={(event) => updateHistoryFilters({ checkId: event.target.value })}>
              <option value="">All checks · availability only</option>
              {checkRows.map((check) => (
                <option key={check.id} value={check.id}>
                  {checkDisplayName(check)}
                  {check.kind === "snmp"
                    ? ` · OID ${String(check.target.oid ?? "")}`
                    : ` · ${String(check.target.host)}${check.target.port ? `:${String(check.target.port)}` : ""}`}
                  {check.enabled ? "" : " · currently disabled"}
                </option>
              ))}
            </select>
          </label>
          <div className="history-range-presets" aria-label="History time range">
            {[
              { label: "1 hour", duration: 60 * 60_000 },
              { label: "24 hours", duration: 24 * 60 * 60_000 },
              { label: "7 days", duration: 7 * 24 * 60 * 60_000 },
            ].map(({ label, duration }) => (
              <button
                type="button"
                className={historyThroughMs - historyFromMs === duration ? "range-preset is-active" : "range-preset"}
                key={label}
                onClick={() => {
                  const end = new Date();
                  updateHistoryFilters({
                    from: new Date(end.getTime() - duration).toISOString(),
                    through: end.toISOString(),
                  });
                }}
              >
                {label}
              </button>
            ))}
          </div>
          <label>
            From <span>your local time</span>
            <input
              type="datetime-local"
              aria-label="History start time"
              value={localDateTimeInput(historyFrom)}
              onChange={(event) => {
                const value = dateTimeLocalToIso(event.target.value);
                updateHistoryFilters({ from: value ?? "" });
              }}
            />
          </label>
          <label>
            Through <span>your local time</span>
            <input
              type="datetime-local"
              aria-label="History end time"
              value={localDateTimeInput(historyThrough)}
              onChange={(event) => {
                const value = dateTimeLocalToIso(event.target.value);
                updateHistoryFilters({ through: value ?? "" });
              }}
            />
          </label>
        </div>
        <p className="history-time-note">Selected dates use your local time; timestamps and comparisons are displayed in UTC. Maximum range: 7 days.</p>
        {selectedHistoryCheck && checkRows.find(({ id }) => id === selectedHistoryCheck)?.enabled === false ? (
          <p className="history-time-note" role="note">This check is currently disabled. Empty buckets mean no observations; its historical enabled state is not available.</p>
        ) : !selectedHistoryCheck && disabledCheckCount > 0 ? (
          <p className="history-time-note" role="note">{disabledCheckCount} check{disabledCheckCount === 1 ? " is" : "s are"} currently disabled. Empty buckets mean no observations; enabled state is not inferred for past time periods.</p>
        ) : null}
        {!historyRangeValid ? (
          <p className="form-error" role="alert">Choose a valid range ending now or earlier, no longer than 7 days.</p>
        ) : history.isLoading ? (
          <div className="panel-loading"><LoaderCircle size={17} className="spin" /> Loading recorded observations</div>
        ) : history.isError ? (
          <LoadError onRetry={() => void history.refetch()} />
        ) : history.data ? (
          <>
            {selectedCheck?.kind === "snmp" && (
              <HistorySnmpValueChart
                check={selectedCheck}
                samples={history.data.samples}
                from={historyFrom}
                through={historyThrough}
              />
            )}
            <HistoryAvailabilityChart
              buckets={history.data.buckets}
              samples={history.data.samples}
              bucketSeconds={history.data.bucketSeconds}
              checks={checkRows}
              selectedCheck={selectedCheck}
            />
            <HistoryIncidentTrack
              incidents={history.data.incidents}
              from={historyFrom}
              through={historyThrough}
            />
            {history.data.samplesTruncated && (
              <p className="evidence-limit-note" role="status">Showing the most recent 1,000 observation details and SNMP values. The availability buckets still include all samples in this range; narrow the time range to see older values.</p>
            )}
            {history.data.incidentsTruncated && (
              <p className="evidence-limit-note" role="status">More than 200 confirmed incident periods overlap this range. Narrow the time range or select one check.</p>
            )}
            {selectedHistoryCheck ? (
              <HistoryLatencyChart buckets={history.data.buckets} />
            ) : (
              <p className="history-time-note">This chart combines availability only. Select one named check above to view its latency; select an SNMP metric to graph its values.</p>
            )}
            <details className="history-table-disclosure">
              <summary>View bucket totals ({history.data.buckets.length} buckets)</summary>
              <div className="table-scroll">
                <table className="analytics-table history-data-table">
                  <thead><tr><th>TIME · UTC</th><th>SUCCESS</th><th>FAILURE</th><th>UNKNOWN</th><th>GAP</th><th>AVG LATENCY</th><th>P95 LATENCY</th></tr></thead>
                  <tbody>
                    {history.data.buckets.map((bucket) => (
                      <tr key={bucket.bucketStart}>
                        <td>{formatUtcTime(bucket.bucketStart)}</td>
                        <td>{bucket.successSamples}</td>
                        <td>{bucket.failureSamples}</td>
                        <td>{bucket.unknownSamples}</td>
                        <td>{bucket.sampleCount === 0 ? "No samples" : "—"}</td>
                        <td>{bucket.averageLatencyMs === null ? "—" : `${bucket.averageLatencyMs.toFixed(1)} ms`}</td>
                        <td>{bucket.p95LatencyMs === null ? "—" : `${bucket.p95LatencyMs.toFixed(1)} ms`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
            <details className="history-table-disclosure">
              <summary>View observation details ({history.data.samples.length}{history.data.samplesTruncated ? "+" : ""} samples)</summary>
              <div className="table-scroll history-observation-scroll">
                <table className="analytics-table history-data-table history-observation-table">
                  <thead><tr><th>TIME · UTC</th><th>CHECK / OID</th><th>RESULT</th><th>SOURCE</th><th>VALUE</th><th>LATENCY</th><th>DETAIL</th></tr></thead>
                  <tbody>
                    {history.data.samples.map((sample) => (
                      <tr key={`${sample.checkId}:${sample.observedAt}`}>
                        <td>{formatUtcTime(sample.observedAt)}</td>
                        <td>
                          {checkById.has(sample.checkId)
                            ? checkDisplayName(checkById.get(sample.checkId)!)
                            : `${sample.checkKind.toUpperCase()} check`}
                          {checkById.get(sample.checkId)?.kind === "snmp" && (
                            <small className="history-oid-label">OID <span translate="no">{String(checkById.get(sample.checkId)?.target.oid ?? "")}</span></small>
                          )}
                        </td>
                        <td><span className={`history-result-label history-result-${sample.result}`}>{sample.result}</span></td>
                        <td>{sample.source}</td>
                        <td>{formatCheckValue(checkById.get(sample.checkId) ?? null, sample.value, sample.unit)}</td>
                        <td>{sample.latencyMs === null ? "—" : `${sample.latencyMs} ms`}</td>
                        <td>{sample.detail ?? "—"}</td>
                      </tr>
                    ))}
                    {!history.data.samples.length && <tr><td colSpan={7}>No observation details were recorded in this range.</td></tr>}
                  </tbody>
                </table>
              </div>
            </details>
          </>
        ) : null}
      </section>
      {canManage && addCheckOpen && <AddCheckModal device={device} onClose={() => setAddCheckOpen(false)} onCreated={async () => {
        setAddCheckOpen(false);
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ["checks", deviceId] }),
          queryClient.invalidateQueries({ queryKey: ["overview"] }),
        ]);
      }} />}
      {canManage && editDetailsOpen && (
        <DeviceModal
          device={device}
          onClose={() => setEditDetailsOpen(false)}
          onSaved={async () => {
            setEditDetailsOpen(false);
            await Promise.all([
              queryClient.invalidateQueries({ queryKey: ["overview"] }),
              queryClient.invalidateQueries({ queryKey: ["devices"] }),
            ]);
          }}
        />
      )}
    </>
  );
}

function HistorySnmpValueChart({
  check,
  samples,
  from,
  through,
}: {
  check: Check;
  samples: ObservationHistorySample[];
  from: string;
  through: string;
}) {
  const metric = snmpMetricFor(check);
  if (!metric) return null;
  if (!metric.numeric) {
    return (
      <div className="history-chart-block">
        <div className="history-chart-title">
          <strong>{metric.label} · non-numeric value</strong>
          <span>This value is not configured as a numeric metric. See its time-stamped readings in observation details.</span>
        </div>
      </div>
    );
  }

  const start = Date.parse(from);
  const end = Date.parse(through);
  const duration = Math.max(1, end - start);
  const width = 840;
  const height = 188;
  const left = 58;
  const right = 18;
  const top = 16;
  const bottom = 34;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;
  const observed = samples.map((sample) => ({
    sample,
    time: Date.parse(sample.observedAt),
    value: sample.result === "success" ? numericSnmpValue(check, sample.value) : null,
  })).filter(({ time }) => time >= start && time <= end);
  const values = observed.flatMap(({ value }) => value === null ? [] : [value]);
  if (!values.length) {
    return (
      <div className="history-chart-block">
        <div className="history-chart-title">
          <strong>{metric.label}{metric.unit ? ` (${metric.unit})` : ""}</strong>
          <span>No numeric readings were recorded in this time range.</span>
        </div>
      </div>
    );
  }

  const minValue = Math.min(...values);
  const maxValue = Math.max(...values);
  const padding = maxValue === minValue
    ? Math.max(Math.abs(maxValue) * 0.05, 1)
    : (maxValue - minValue) * 0.12;
  const axisMin = minValue - padding;
  const axisMax = maxValue + padding;
  const xAt = (time: number) => left + ((time - start) / duration) * plotWidth;
  const yAt = (value: number) => top + plotHeight - ((value - axisMin) / (axisMax - axisMin)) * plotHeight;
  const segments: Array<Array<{ sample: ObservationHistorySample; time: number; value: number }>> = [];
  let segment: Array<{ sample: ObservationHistorySample; time: number; value: number }> = [];
  let previousTime: number | null = null;
  for (const point of observed) {
    if (point.value === null) {
      if (segment.length) segments.push(segment);
      segment = [];
      previousTime = null;
      continue;
    }
    if (
      previousTime !== null &&
      point.time - previousTime > check.intervalSeconds * 3_000
    ) {
      if (segment.length) segments.push(segment);
      segment = [];
    }
    segment.push({ sample: point.sample, time: point.time, value: point.value });
    previousTime = point.time;
  }
  if (segment.length) segments.push(segment);

  const numberFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
  const formattedMetric = (value: number) =>
    `${numberFormat.format(value)}${metric.unit ? ` ${metric.unit}` : ""}`;
  const title = `${metric.label}${metric.unit ? ` (${metric.unit})` : ""} over time`;
  const chartDescription =
    `${title}; ${values.length} readings from ${formattedMetric(minValue)} to ${formattedMetric(maxValue)} in the selected time range.`;

  return (
    <div className="history-chart-block">
      <div className="history-chart-title">
        <strong>{metric.label}{metric.unit ? ` (${metric.unit})` : ""}</strong>
        <span>SNMP values for OID <code translate="no">{metric.oid}</code></span>
      </div>
      <svg
        className="history-chart history-value-chart"
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={chartDescription}
      >
        <title>{title}</title>
        <desc>{chartDescription} Exact readings and timestamps are listed in observation details.</desc>
        {[0, 0.5, 1].map((fraction) => {
          const value = axisMax - (axisMax - axisMin) * fraction;
          const y = top + plotHeight * fraction;
          return (
            <g key={fraction}>
              <line x1={left} x2={left + plotWidth} y1={y} y2={y} className="chart-gridline" />
              <text x={left - 8} y={y + 4} textAnchor="end" className="chart-axis-label">
                {numberFormat.format(value)}
              </text>
            </g>
          );
        })}
        {segments.map((points, index) => points.length > 1 ? (
          <path
            key={`value-line-${index}`}
            d={points.map((point, pointIndex) =>
              `${pointIndex === 0 ? "M" : "L"}${xAt(point.time).toFixed(1)},${yAt(point.value).toFixed(1)}`,
            ).join(" ")}
            className="history-value-line"
          />
        ) : null)}
        {segments.flatMap((points) => points.map((point) => {
          const label = [
            formatUtcTime(point.sample.observedAt),
            metric.label,
            formattedMetric(point.value),
            point.sample.latencyMs === null ? null : `${point.sample.latencyMs} ms response`,
          ].filter(Boolean).join(" · ");
          return (
            <circle
              key={`${point.sample.checkId}:${point.sample.observedAt}`}
              cx={xAt(point.time)}
              cy={yAt(point.value)}
              r="3"
              className="history-value-point"
            >
              <title>{label}</title>
            </circle>
          );
        }))}
        <text x={left} y={height - 8} className="chart-axis-label">{formatUtcTime(from)}</text>
        <text x={left + plotWidth} y={height - 8} textAnchor="end" className="chart-axis-label">{formatUtcTime(through)}</text>
      </svg>
      <div className="history-chart-legend">
        <span><i className="legend-value" /> {metric.label}{metric.unit ? ` (${metric.unit})` : ""}</span>
        <span>Exact readings and timestamps are listed in observation details below</span>
      </div>
    </div>
  );
}

function HistoryAvailabilityChart({
  buckets,
  samples,
  bucketSeconds,
  checks,
  selectedCheck,
}: {
  buckets: ObservationHistoryBucket[];
  samples: ObservationHistorySample[];
  bucketSeconds: number;
  checks: Check[];
  selectedCheck: Check | null;
}) {
  if (!buckets.length) {
    return <div className="history-chart-empty">No observations were recorded in this range.</div>;
  }
  const width = 840;
  const plotX = 18;
  const plotY = 18;
  const plotWidth = width - plotX * 2;
  const plotHeight = 92;
  const step = plotWidth / buckets.length;
  const barWidth = Math.max(1.5, Math.min(13, step * 0.62));
  const chartStart = Date.parse(buckets[0]!.bucketStart);
  const chartDuration = buckets.length * bucketSeconds * 1_000;
  const checksById = new Map(checks.map((check) => [check.id, check]));
  const chartTitle = selectedCheck
    ? `${checkDisplayName(selectedCheck)} availability`
    : "Availability across all checks";

  return (
    <div className="history-chart-block">
      <div className="history-chart-title">
        <strong>{chartTitle}</strong>
        <span>{selectedCheck
          ? `Pass/fail results for ${checkDisplayName(selectedCheck)}; empty buckets have no observations.`
          : "Combined pass/fail results only. Select one named SNMP metric above to graph its returned values."}</span>
      </div>
      <svg className="history-chart" viewBox={`0 0 ${width} 150`} role="img" aria-label={`${chartTitle} with success, failure, unknown, and collection gap buckets`}>
        <title>{chartTitle}</title>
        {[0, 0.5, 1].map((fraction) => (
          <line key={fraction} x1={plotX} x2={plotX + plotWidth} y1={plotY + plotHeight * fraction} y2={plotY + plotHeight * fraction} className="chart-gridline" />
        ))}
        {buckets.map((bucket, index) => {
          const x = plotX + index * step + (step - barWidth) / 2;
          if (bucket.sampleCount === 0) {
            return <rect key={bucket.bucketStart} x={x} y={plotY} width={barWidth} height={plotHeight} rx="1.5" className="history-gap-bar"><title>{`${formatUtcTime(bucket.bucketStart)} · No observations recorded`}</title></rect>;
          }
          let y = plotY + plotHeight;
          const segments = [
            { key: "success", count: bucket.successSamples, className: "history-success-bar" },
            { key: "failure", count: bucket.failureSamples, className: "history-failure-bar" },
            { key: "unknown", count: bucket.unknownSamples, className: "history-unknown-bar" },
          ];
          return (
            <g key={bucket.bucketStart}>
              {segments.map(({ key, count, className }) => {
                const segmentHeight = (count / bucket.sampleCount) * plotHeight;
                y -= segmentHeight;
                return count > 0 ? (
                  <rect key={key} x={x} y={y} width={barWidth} height={Math.max(segmentHeight, 1)} className={className}>
                    <title>{`${formatUtcTime(bucket.bucketStart)} · ${count} ${key} sample${count === 1 ? "" : "s"} · ${bucket.sampleCount} total`}</title>
                  </rect>
                ) : null;
              })}
            </g>
          );
        })}
        {samples.map((sample) => {
          const position = (Date.parse(sample.observedAt) - chartStart) / chartDuration;
          if (position < 0 || position > 1) return null;
          const y = sample.result === "success"
            ? plotY + 4
            : sample.result === "failure"
              ? plotY + 10
              : plotY + 16;
          const check = checksById.get(sample.checkId);
          const detail = [
            formatUtcTime(sample.observedAt),
            `${check ? checkDisplayName(check) : sample.checkKind.toUpperCase()} ${sample.result}`,
            sample.value === null ? null : formatCheckValue(check ?? null, sample.value, sample.unit),
            sample.latencyMs === null ? null : `${sample.latencyMs} ms`,
            sample.detail,
            sample.source,
          ].filter(Boolean).join(" · ");
          return (
            <circle
              key={`${sample.checkId}:${sample.observedAt}`}
              cx={plotX + position * plotWidth}
              cy={y}
              r="2"
              className={`history-sample-point history-sample-${sample.result}`}
              tabIndex={0}
              aria-label={detail}
            >
              <title>{detail}</title>
            </circle>
          );
        })}
        <text x={plotX} y="132" className="chart-axis-label">{formatUtcTime(buckets[0]!.bucketStart)}</text>
        <text x={plotX + plotWidth} y="132" textAnchor="end" className="chart-axis-label">{formatUtcTime(buckets.at(-1)!.bucketStart)}</text>
      </svg>
      <div className="history-chart-legend" aria-label="Availability chart legend">
        <span><i className="legend-success" /> Success</span>
        <span><i className="legend-failure" /> Failure</span>
        <span><i className="legend-unknown" /> Unknown result</span>
        <span><i className="legend-gap" /> No observations</span>
      </div>
    </div>
  );
}

function HistoryIncidentTrack({
  incidents,
  from,
  through,
}: {
  incidents: ProblemReportIncidentLink[];
  from: string;
  through: string;
}) {
  const rangeStart = Date.parse(from);
  const rangeEnd = Date.parse(through);
  const duration = Math.max(1, rangeEnd - rangeStart);
  const xAt = (timestamp: string) =>
    Math.max(0, Math.min(100, ((Date.parse(timestamp) - rangeStart) / duration) * 100));

  return (
    <div className="history-incident-track">
      <div className="history-incident-heading">
        <strong>Confirmed incidents</strong>
        <span>Separate from individual failed observations</span>
      </div>
      {incidents.length ? (
        <div className="history-incident-lane" role="group" aria-label="Incident periods overlapping this history range">
          {incidents.map((incident) => {
            const left = xAt(incident.openedAt);
            const endAt = incident.recoveredAt ?? incident.resolvedAt ?? through;
            const right = xAt(endAt);
            const width = Math.max(0.8, Math.min(100 - left, right - left));
            const ongoing = !incident.recoveredAt && !incident.resolvedAt;
            return (
              <NavLink
                key={incident.id}
                className={`history-incident-bar${ongoing ? " is-ongoing" : ""}`}
                to={`/incidents/${incident.id}`}
                style={{ left: `${left}%`, width: `${width}%` }}
                aria-label={`${incident.checkKind.toUpperCase()} incident on ${incident.deviceName}, ${incident.status}, opened ${formatUtcTime(incident.openedAt)}${ongoing ? ", ongoing" : `, ended ${formatUtcTime(endAt)}`}`}
                title={`${incident.deviceName} · ${incident.checkKind.toUpperCase()} · ${incident.status} · ${formatUtcTime(incident.openedAt)}–${ongoing ? "ongoing" : formatUtcTime(endAt)}`}
              />
            );
          })}
        </div>
      ) : (
        <p className="history-incident-empty">No confirmed incident period overlaps this selection.</p>
      )}
      {incidents.length > 0 && (
        <ul className="history-incident-links">
          {incidents.map((incident) => (
            <li key={incident.id}>
              <NavLink to={`/incidents/${incident.id}`}>
                {incident.checkKind.toUpperCase()} · {incident.status} · opened {formatUtcTime(incident.openedAt)}
                {!incident.recoveredAt && !incident.resolvedAt ? " · ongoing" : ""}
              </NavLink>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function HistoryLatencyChart({ buckets }: { buckets: ObservationHistoryBucket[] }) {
  const hasLatency = buckets.some((bucket) => bucket.averageLatencyMs !== null || bucket.p95LatencyMs !== null);
  if (!hasLatency) {
    return <div className="history-chart-block"><div className="history-chart-title"><strong>Latency</strong><span>No latency measurements were recorded for this check in the selected range.</span></div></div>;
  }
  const width = 840;
  const height = 164;
  const left = 38;
  const right = 18;
  const top = 18;
  const bottom = 30;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;
  const values = buckets.flatMap((bucket) =>
    [bucket.averageLatencyMs, bucket.p95LatencyMs].filter((value): value is number => value !== null),
  );
  const maxValue = Math.max(...values, 1);
  const xAt = (index: number) => left + (buckets.length <= 1 ? 0 : (index / (buckets.length - 1)) * plotWidth);
  const yAt = (value: number) => top + plotHeight - (value / maxValue) * plotHeight;
  const makePath = (key: "averageLatencyMs" | "p95LatencyMs") => {
    let drawing = false;
    return buckets.map((bucket, index) => {
      const value = bucket[key];
      if (value === null) {
        drawing = false;
        return "";
      }
      const command = drawing ? "L" : "M";
      drawing = true;
      return `${command}${xAt(index).toFixed(1)},${yAt(value).toFixed(1)}`;
    }).filter(Boolean).join(" ");
  };

  return (
    <div className="history-chart-block">
      <div className="history-chart-title"><strong>Measured latency</strong><span>Per-bucket average and p95 · gaps remain blank</span></div>
      <svg className="history-chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Average and p95 latency history">
        <title>Latency measured by the selected check</title>
        {[0, 0.5, 1].map((fraction) => (
          <g key={fraction}>
            <line x1={left} x2={left + plotWidth} y1={top + plotHeight * fraction} y2={top + plotHeight * fraction} className="chart-gridline" />
            <text x={left - 7} y={top + plotHeight * fraction + 4} textAnchor="end" className="chart-axis-label">{Math.round(maxValue * (1 - fraction))}</text>
          </g>
        ))}
        <path d={makePath("averageLatencyMs")} className="history-average-line" />
        <path d={makePath("p95LatencyMs")} className="history-p95-line" />
        {buckets.map((bucket, index) => bucket.averageLatencyMs !== null ? (
          <circle key={`avg-${bucket.bucketStart}`} cx={xAt(index)} cy={yAt(bucket.averageLatencyMs)} r="2.5" className="history-average-point">
            <title>{`${formatUtcTime(bucket.bucketStart)} · average ${bucket.averageLatencyMs.toFixed(1)} ms`}</title>
          </circle>
        ) : null)}
        {buckets.map((bucket, index) => bucket.p95LatencyMs !== null ? (
          <circle key={`p95-${bucket.bucketStart}`} cx={xAt(index)} cy={yAt(bucket.p95LatencyMs)} r="2.5" className="history-p95-point">
            <title>{`${formatUtcTime(bucket.bucketStart)} · p95 ${bucket.p95LatencyMs.toFixed(1)} ms`}</title>
          </circle>
        ) : null)}
        <text x={left} y={height - 8} className="chart-axis-label">{buckets[0] ? formatUtcTime(buckets[0].bucketStart) : ""}</text>
        <text x={left + plotWidth} y={height - 8} textAnchor="end" className="chart-axis-label">{buckets.at(-1) ? formatUtcTime(buckets.at(-1)!.bucketStart) : ""}</text>
      </svg>
      <div className="history-chart-legend">
        <span><i className="legend-average" /> Average</span>
        <span><i className="legend-p95" /> P95</span>
        <span>Milliseconds</span>
      </div>
    </div>
  );
}

const incidentStatusLabels: Record<IncidentStatus, string> = {
  open: "Open",
  acknowledged: "Acknowledged",
  recovered: "Recovered",
  resolved: "Resolved",
};

function IncidentStatusPill({ status }: { status: IncidentStatus }) {
  return <span className={`incident-status incident-status-${status}`}>{incidentStatusLabels[status]}</span>;
}

function IncidentsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const statusParam = searchParams.get("status");
  const status: "all" | IncidentStatus =
    statusParam === "open" ||
    statusParam === "acknowledged" ||
    statusParam === "recovered" ||
    statusParam === "resolved"
      ? statusParam
      : "all";
  const campusId = searchParams.get("campusId") ?? "all";
  const deviceId = searchParams.get("deviceId") ?? "all";
  const search = searchParams.get("q") ?? "";
  const updateFilter = (key: string, value: string) => {
    const next = new URLSearchParams(searchParams);
    if (!value || value === "all") next.delete(key);
    else next.set(key, value);
    setSearchParams(next, { replace: true });
  };
  const incidents = useQuery({
    queryKey: ["incidents"],
    queryFn: () => api<{ incidents: Incident[] }>("/incidents"),
    refetchInterval: 15_000,
    retry: false,
  });
  const rows = incidents.data?.incidents ?? [];
  const campuses = [...new Map(rows.map((incident) => [incident.campusId, incident.campusName])).entries()]
    .sort((left, right) => left[1].localeCompare(right[1]));
  const devices = [...new Map(rows.map((incident) => [
    incident.deviceId,
    `${incident.deviceName} · ${incident.campusName}`,
  ])).entries()]
    .sort((left, right) => left[1].localeCompare(right[1]));
  const searchValue = search.trim().toLowerCase();
  const visibleIncidents = rows.filter((incident) =>
    (status === "all" || incident.status === status) &&
    (campusId === "all" || incident.campusId === campusId) &&
    (deviceId === "all" || incident.deviceId === deviceId) &&
    (!searchValue || `${incident.deviceName} ${incident.deviceHostname} ${incident.campusName} ${incident.checkKind}`
      .toLowerCase()
      .includes(searchValue)),
  );

  return (
    <>
      <PageHeading
        eyebrow="Operations"
        title="Incidents"
        description="Investigate confirmed monitoring failures, record ownership and close resolved work."
        action={<button className="secondary-button" onClick={() => void incidents.refetch()}><RefreshCw size={15} className={incidents.isFetching ? "spin" : ""} /> Refresh</button>}
      />
      <section className="incident-filters" aria-label="Incident filters">
        <label className="search-box">
          <Search size={16} />
          <input
            type="search"
            aria-label="Search incidents"
            placeholder="Search device, campus or check..."
            value={search}
            onChange={(event) => updateFilter("q", event.target.value)}
          />
        </label>
        <label className="incident-filter-select">
          <span>State</span>
          <select value={status} onChange={(event) => updateFilter("status", event.target.value)}>
            <option value="all">All states</option>
            <option value="open">Open</option>
            <option value="acknowledged">Acknowledged</option>
            <option value="recovered">Recovered</option>
            <option value="resolved">Resolved</option>
          </select>
        </label>
        <label className="incident-filter-select">
          <span>Campus</span>
          <select value={campusId} onChange={(event) => updateFilter("campusId", event.target.value)}>
            <option value="all">All campuses</option>
            {campuses.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>
        <label className="incident-filter-select">
          <span>Device</span>
          <select value={deviceId} onChange={(event) => updateFilter("deviceId", event.target.value)}>
            <option value="all">All devices</option>
            {devices.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>
        <span className="incident-result-count">{visibleIncidents.length} incidents</span>
      </section>
      <section className="panel incidents-panel" aria-label="Incident list">
        {incidents.isLoading ? (
          <div className="panel-loading"><LoaderCircle size={18} className="spin" /> Loading incidents</div>
        ) : incidents.isError ? (
          <LoadError onRetry={() => void incidents.refetch()} />
        ) : visibleIncidents.length === 0 ? (
          <EmptyState
            icon={TriangleAlert}
            title={rows.length === 0 ? "No incidents recorded" : "No matching incidents"}
            description={rows.length === 0
              ? "Confirmed failure thresholds will create incidents here. Missing or stale data alone does not open an incident."
              : "Change the state, campus or search filters to see other incidents."}
          />
        ) : (
          <div className="incident-list">
            {visibleIncidents.map((incident) => (
              <NavLink className="incident-row" to={`/incidents/${incident.id}`} key={incident.id}>
                <div className={`incident-row-icon incident-row-icon-${incident.status}`}>
                  {incident.status === "resolved" ? <Check size={17} /> : <TriangleAlert size={17} />}
                </div>
                <div className="incident-row-main">
                  <div className="incident-row-title">
                    <strong>{incident.deviceName}</strong>
                    <IncidentStatusPill status={incident.status} />
                  </div>
                  <span>{incident.checkKind.toUpperCase()} check · {incident.deviceHostname}</span>
                  <small>{incident.campusName}{incident.acknowledgedBy ? ` · Acknowledged by ${incident.acknowledgedBy}` : ""}</small>
                </div>
                <div className="incident-row-time">
                  <strong>Last failure</strong>
                  <span>{timeAgo(incident.lastFailureAt)}</span>
                  <small>Opened {formatTime(incident.openedAt)}</small>
                </div>
                <ArrowRight className="incident-row-arrow" size={17} />
              </NavLink>
            ))}
          </div>
        )}
      </section>
      <p className="data-footnote"><ShieldCheck size={14} /> Incident changes are recorded with the acting staff member in the timeline and audit log.</p>
    </>
  );
}

function IncidentDetailPage() {
  const { incidentId = "" } = useParams();
  const [resolutionDetail, setResolutionDetail] = useState("");
  const queryClient = useQueryClient();
  const incident = useQuery({
    queryKey: ["incident", incidentId],
    queryFn: () => api<{ incident: Incident }>(`/incidents/${incidentId}`),
    enabled: Boolean(incidentId),
    refetchInterval: 15_000,
    retry: false,
  });
  const events = useQuery({
    queryKey: ["incident-events", incidentId],
    queryFn: () => api<{ events: IncidentEvent[] }>(`/incidents/${incidentId}/events`),
    enabled: Boolean(incidentId),
    retry: false,
  });
  const action = useMutation({
    mutationFn: async ({ kind, detail }: { kind: "acknowledge" | "resolve"; detail?: string }) =>
      await api<{ incident: Incident }>(`/incidents/${incidentId}/${kind}`, {
        method: "POST",
        ...(kind === "resolve" ? { body: JSON.stringify({ detail }) } : {}),
      }),
    onSuccess: async () => {
      setResolutionDetail("");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["incident", incidentId] }),
        queryClient.invalidateQueries({ queryKey: ["incident-events", incidentId] }),
        queryClient.invalidateQueries({ queryKey: ["incidents"] }),
        queryClient.invalidateQueries({ queryKey: ["overview"] }),
      ]);
    },
  });

  if (incident.isLoading) {
    return <div className="panel-loading"><LoaderCircle size={18} className="spin" /> Loading incident</div>;
  }
  if (incident.isError || !incident.data?.incident) {
    return (
      <div className="not-found">
        <div className="not-found-icon"><TriangleAlert size={21} /></div>
        <h1>Incident unavailable</h1>
        <p>This incident may have been removed, or the service could not load it.</p>
        <NavLink className="secondary-button" to="/incidents"><ChevronLeft size={15} /> Back to incidents</NavLink>
      </div>
    );
  }

  const item = incident.data.incident;
  const canResolve = item.status !== "resolved";
  const incidentStart = Date.parse(item.openedAt);
  const incidentEnd = Math.min(
    Date.now(),
    Date.parse(item.recoveredAt ?? item.resolvedAt ?? new Date().toISOString()),
  );
  const reportWindowThrough = new Date(incidentEnd + 24 * 60 * 60_000);
  let reportWindowFrom = new Date(incidentStart - 24 * 60 * 60_000);
  if (reportWindowThrough.getTime() - reportWindowFrom.getTime() > 365 * 24 * 60 * 60_000) {
    reportWindowFrom = new Date(reportWindowThrough.getTime() - 365 * 24 * 60 * 60_000);
  }
  const relatedReportsFilters = new URLSearchParams({
    from: reportWindowFrom.toISOString().slice(0, 10),
    through: new Date(Math.min(reportWindowThrough.getTime(), Date.now())).toISOString().slice(0, 10),
    campusId: item.campusId,
    deviceId: item.deviceId,
    view: "linked",
    incidentId: item.id,
  });
  const relatedReportsUrl = `/reports?${relatedReportsFilters}`;
  return (
    <>
      <div className="back-link-row"><NavLink to="/incidents"><ChevronLeft size={15} /> All incidents</NavLink><span>/</span><span>{item.campusName}</span></div>
      <PageHeading
        eyebrow={`${item.campusName} · ${item.checkKind} check`}
        title={item.deviceName}
        description={`${item.deviceHostname} · Incident opened ${formatTime(item.openedAt)}`}
        action={<IncidentStatusPill status={item.status} />}
      />
      <div className="incident-detail-grid">
        <section className="panel incident-summary-panel">
          <div className="panel-heading"><div><h2>Incident summary</h2><p>Confirmed monitoring failure and response state</p></div><div className="incident-summary-icon"><TriangleAlert size={18} /></div></div>
          <div className="incident-summary-fields">
            <div><span>Campus</span><strong>{item.campusName}</strong></div>
            <div><span>Device</span><strong>{item.deviceName}</strong></div>
            <div><span>Check</span><strong>{item.checkKind.toUpperCase()} · {item.deviceHostname}</strong></div>
            <div><span>Opened</span><strong>{formatTime(item.openedAt)}</strong></div>
            <div><span>Last failure</span><strong>{formatTime(item.lastFailureAt)}</strong></div>
            <div><span>Acknowledged</span><strong>{item.acknowledgedBy ? `${item.acknowledgedBy} · ${formatTime(item.acknowledgedAt)}` : "Not acknowledged"}</strong></div>
            {item.recoveredAt && <div><span>Recovered</span><strong>{formatTime(item.recoveredAt)}</strong></div>}
            {item.resolvedAt && <div><span>Resolved</span><strong>{formatTime(item.resolvedAt)}</strong></div>}
          </div>
          <NavLink className="secondary-button incident-related-reports-link" to={relatedReportsUrl}>
            <FileBarChart size={14} /> View related reports
          </NavLink>
          {item.status === "open" && (
            <button className="secondary-button incident-action-button" onClick={() => action.mutate({ kind: "acknowledge" })} disabled={action.isPending}>
              {action.isPending ? <LoaderCircle size={15} className="spin" /> : <CheckCheck size={15} />}
              Acknowledge incident
            </button>
          )}
          {canResolve && (
            <form className="resolve-incident-form" onSubmit={(event) => {
              event.preventDefault();
              action.mutate({ kind: "resolve", detail: resolutionDetail });
            }}>
              <label htmlFor="resolution-detail">Resolution note <span>Optional</span></label>
              <textarea
                id="resolution-detail"
                maxLength={1_000}
                rows={3}
                value={resolutionDetail}
                onChange={(event) => setResolutionDetail(event.target.value)}
                placeholder="What was done to resolve this incident?"
              />
              <button className="primary-button" type="submit" disabled={action.isPending}>
                {action.isPending ? <LoaderCircle size={15} className="spin" /> : <Check size={15} />}
                Resolve incident
              </button>
            </form>
          )}
          {action.isError && <p className="form-error incident-action-error" role="alert">{action.error.message}</p>}
        </section>
        <section className="panel incident-timeline-panel">
          <div className="panel-heading"><div><h2>Incident timeline</h2><p>Automated and staff actions</p></div><Clock3 size={18} className="timeline-heading-icon" /></div>
          {events.isLoading ? (
            <div className="panel-loading"><LoaderCircle size={18} className="spin" /> Loading timeline</div>
          ) : events.isError ? (
            <LoadError onRetry={() => void events.refetch()} />
          ) : !events.data?.events.length ? (
            <div className="timeline-empty">No events have been recorded for this incident yet.</div>
          ) : (
            <ol className="incident-timeline">
              {events.data.events.map((event) => (
                <li key={event.id}>
                  <span className={`timeline-event-dot timeline-dot-${event.eventType}`} aria-hidden="true" />
                  <div className="timeline-event-content">
                    <div className="timeline-event-heading">
                      <strong>{incidentEventLabel(event.eventType)}</strong>
                      <time dateTime={event.createdAt}>{formatTime(event.createdAt)}</time>
                    </div>
                    {event.detail && <p>{event.detail}</p>}
                    <small>{event.actor ?? "Monitoring worker"}</small>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    </>
  );
}

function incidentEventLabel(eventType: string): string {
  const labels: Record<string, string> = {
    failure_confirmed: "Failure threshold confirmed",
    recovered: "Monitoring recovered",
    auto_resolved: "Automatically resolved",
    acknowledged: "Incident acknowledged",
    resolved: "Incident manually resolved",
  };
  return labels[eventType] ?? eventType.replaceAll("_", " ");
}

const problemReportStateLabels: Record<ProblemReportState, string> = {
  open: "Open",
  assigned: "Assigned",
  in_progress: "In progress",
  waiting_reporter: "Waiting for reporter",
  awaiting_verification: "Awaiting verification",
  resolved: "Resolved",
};

function ProblemReportStatePill({ state }: { state: ProblemReportState }) {
  return <span className={`problem-report-state problem-report-state-${state}`}>{problemReportStateLabels[state]}</span>;
}

function ProblemReportSlaPill({ state }: { state: ProblemReport["slaState"] }) {
  const labels: Record<ProblemReport["slaState"], string> = {
    on_track: "On track",
    met: "Met",
    overdue: "Overdue",
    breached: "Breached",
  };
  return <span className={`problem-report-sla problem-report-sla-${state}`}>{labels[state]}</span>;
}

function ProblemReportsPage({ staff, userId }: { staff: boolean; userId: string }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const [createOpen, setCreateOpen] = useState(false);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const queryString = searchParams.toString();
  const reports = useQuery({
    queryKey: ["problem-reports", userId, staff, queryString],
    queryFn: () => api<{ reports: ProblemReport[] }>(
      `/problem-reports${queryString ? `?${queryString}` : ""}`,
    ),
    refetchInterval: staff ? 15_000 : false,
    retry: false,
  });
  const options = useQuery({
    queryKey: ["problem-report-options", userId],
    queryFn: () => api<ProblemReportOptions>("/problem-reports/options"),
    retry: false,
  });
  const updateFilter = (key: string, value: string) => {
    const next = new URLSearchParams(searchParams);
    if (!value || value === "all") next.delete(key);
    else next.set(key, value);
    setSearchParams(next, { replace: true });
  };
  const state = searchParams.get("state") ?? "";
  const priorityKey = searchParams.get("priorityKey") ?? "";
  const assignment = searchParams.get("assignment") ?? "";
  const query = searchParams.get("q") ?? "";

  return (
    <>
      <PageHeading
        eyebrow="Support"
        title={staff ? "Problem reports" : "My reports"}
        description={staff
          ? "Review incoming network problems, coordinate responses and keep reporters informed."
          : "Track your network problem reports and continue the conversation with support."}
        action={(
          <div className="report-heading-actions">
            {staff && <button className="secondary-button" onClick={() => void reports.refetch()}><RefreshCw size={15} className={reports.isFetching ? "spin" : ""} /> Refresh</button>}
            <button className="primary-button" onClick={() => setCreateOpen(true)}><Plus size={15} /> New report</button>
          </div>
        )}
      />
      <section className={staff ? "problem-report-filters is-staff" : "problem-report-filters"} aria-label="Problem report filters">
        <label className="search-box">
          <Search size={16} />
          <input
            type="search"
            aria-label="Search problem reports"
            placeholder={staff ? "Search reference, subject or reporter..." : "Search your reports..."}
            value={query}
            onChange={(event) => updateFilter("q", event.target.value)}
          />
        </label>
        <label className="problem-report-filter">
          <span>State</span>
          <select aria-label="Report state" value={state} onChange={(event) => updateFilter("state", event.target.value)}>
            <option value="">All reports</option>
            <option value="active">Active</option>
            {staff && <option value="overdue">SLA overdue</option>}
            {Object.entries(problemReportStateLabels).map(([key, label]) => (
              <option key={key} value={key}>{label}</option>
            ))}
          </select>
        </label>
        {staff && (
          <>
            <label className="problem-report-filter">
              <span>Priority</span>
              <select aria-label="Report priority" value={priorityKey} onChange={(event) => updateFilter("priorityKey", event.target.value)}>
                <option value="">All priorities</option>
                {(options.data?.priorities ?? []).map((priority) => (
                  <option key={priority.key} value={priority.key}>{priority.label}</option>
                ))}
              </select>
            </label>
            <label className="problem-report-filter">
              <span>Assignment</span>
              <select aria-label="Report assignment" value={assignment} onChange={(event) => updateFilter("assignment", event.target.value)}>
                <option value="">Everyone</option>
                <option value="mine">Assigned to me</option>
                <option value="unassigned">Unassigned</option>
              </select>
            </label>
          </>
        )}
        <span className="problem-report-result-count">
          {reports.data?.reports.length ?? 0} reports
        </span>
      </section>
      <section className="panel problem-reports-panel" aria-label={staff ? "Problem report queue" : "Your problem reports"}>
        {reports.isLoading ? (
          <div className="panel-loading"><LoaderCircle size={18} className="spin" /> Loading reports</div>
        ) : reports.isError ? (
          <LoadError onRetry={() => void reports.refetch()} />
        ) : !reports.data?.reports.length ? (
          <EmptyState
            icon={CircleHelp}
            title={query || state || priorityKey || assignment ? "No matching reports" : staff ? "No problem reports" : "You have no reports"}
            description={staff
              ? "New reports submitted by network users will appear here."
              : "If you are experiencing a network problem, send a report and support can investigate it."}
            action={!staff ? <button className="primary-button" onClick={() => setCreateOpen(true)}><Plus size={15} /> Report a problem</button> : undefined}
          />
        ) : (
          <div className="problem-report-list">
            {reports.data.reports.map((report) => (
              <NavLink className="problem-report-row" to={`/problem-reports/${report.id}`} key={report.id}>
                <div className="problem-report-row-main">
                  <div className="problem-report-row-title">
                    <span className="problem-report-reference">{report.reference}</span>
                    <strong>{report.subject}</strong>
                    <ProblemReportStatePill state={report.state} />
                  </div>
                  <span className="problem-report-row-description">
                    {report.categoryLabel} · {report.campusName}{report.deviceName ? ` · ${report.deviceName}` : ""}
                  </span>
                  <small>
                    {staff ? `Reported by ${report.reporterUsername}` : report.assignedToUsername ? `Assigned to ${report.assignedToUsername}` : "Support has not assigned this report yet"}
                    {" · "}
                    Updated {timeAgo(report.updatedAt)}
                  </small>
                </div>
                <div className="problem-report-row-meta">
                  <span className={`problem-report-priority problem-report-priority-${report.priorityKey}`}>{report.priorityLabel}</span>
                  <ProblemReportSlaPill state={report.slaState} />
                </div>
                <ArrowRight className="problem-report-row-arrow" size={17} />
              </NavLink>
            ))}
          </div>
        )}
      </section>
      <p className="data-footnote"><ShieldCheck size={14} /> Reports are visible only to their reporter and authorized staff.</p>
      {createOpen && options.data && (
        <CreateProblemReportModal
          options={options.data}
          onClose={() => setCreateOpen(false)}
          onCreated={async (report) => {
            setCreateOpen(false);
            await queryClient.invalidateQueries({ queryKey: ["problem-reports"] });
            navigate(`/problem-reports/${report.id}`);
          }}
        />
      )}
      {createOpen && !options.data && (options.isLoading || options.isError) && (
        <ProblemReportOptionsDialog
          hasError={options.isError}
          retrying={options.isFetching}
          onClose={() => setCreateOpen(false)}
          onRetry={() => void options.refetch()}
        />
      )}
    </>
  );
}

function ProblemReportOptionsDialog({
  hasError,
  retrying,
  onClose,
  onRetry,
}: {
  hasError: boolean;
  retrying: boolean;
  onClose: () => void;
  onRetry: () => void;
}) {
  const dialogRef = useModalAccessibility(onClose);
  const title = hasError ? "Report form unavailable" : "Loading report options";

  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section
        ref={dialogRef}
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="report-options-dialog-title"
        tabIndex={-1}
      >
        <div className="modal-heading">
          <h2 id="report-options-dialog-title">{title}</h2>
          <button className="icon-button" aria-label="Close dialog" onClick={onClose}>
            <X size={18} />
          </button>
        </div>
        {hasError ? (
          <p className="form-error" role="alert">
            Could not load report options. Check your connection and try again.
          </p>
        ) : (
          <div className="panel-loading" role="status">
            <LoaderCircle size={18} className="spin" /> Loading report options
          </div>
        )}
        <div className="modal-actions">
          <button type="button" className="secondary-button" onClick={onClose}>Close</button>
          {hasError && (
            <button type="button" className="primary-button" onClick={onRetry} disabled={retrying}>
              {retrying ? <LoaderCircle size={15} className="spin" /> : <RefreshCw size={15} />}
              {retrying ? "Retrying" : "Retry"}
            </button>
          )}
        </div>
      </section>
    </div>
  );
}

function CreateProblemReportModal({
  options,
  onClose,
  onCreated,
}: {
  options: ProblemReportOptions;
  onClose: () => void;
  onCreated: (report: ProblemReport) => void;
}) {
  const dialogRef = useModalAccessibility(onClose);
  const [subject, setSubject] = useState("");
  const [description, setDescription] = useState("");
  const [categoryKey, setCategoryKey] = useState(options.categories[0]?.key ?? "");
  const [campusId, setCampusId] = useState(options.campuses[0]?.id ?? "");
  const [deviceId, setDeviceId] = useState("");
  const [startedAt, setStartedAt] = useState("");
  const [endedAt, setEndedAt] = useState("");
  const [error, setError] = useState("");
  const create = useMutation({
    mutationFn: async () => api<{ report: ProblemReport }>("/problem-reports", {
      method: "POST",
      body: JSON.stringify({
        subject,
        description,
        categoryKey,
        campusId,
        ...(deviceId ? { deviceId } : {}),
        ...(dateTimeLocalToIso(startedAt) ? { startedAt: dateTimeLocalToIso(startedAt)! } : {}),
        ...(dateTimeLocalToIso(endedAt) ? { endedAt: dateTimeLocalToIso(endedAt)! } : {}),
      }),
    }),
    onSuccess: ({ report }) => onCreated(report),
    onError: (requestError) => setError(requestError instanceof Error ? requestError.message : "Could not submit this report"),
  });
  const category = options.categories.find(({ key }) => key === categoryKey);
  const defaultPriority = options.priorities.find(({ key }) => key === category?.defaultPriority);
  const campusDevices = options.devices.filter((device) => device.campusId === campusId);

  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section
        ref={dialogRef}
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="problem-report-modal-title"
        tabIndex={-1}
      >
        <div className="modal-heading">
          <div><p className="eyebrow">Support</p><h2 id="problem-report-modal-title">Report a network problem</h2></div>
          <button className="icon-button" aria-label="Close dialog" onClick={onClose}><X size={18} /></button>
        </div>
        <p className="modal-intro">Describe what happened and where. Support can compare your report with available monitoring evidence.</p>
        <form className="modal-form problem-report-create-form" onSubmit={(event) => {
          event.preventDefault();
          setError("");
          const start = dateTimeLocalToIso(startedAt);
          const end = dateTimeLocalToIso(endedAt);
          if (end && (!start || Date.parse(end) <= Date.parse(start) || Date.parse(end) > Date.now())) {
            setError("Enter an end time after the start time, no later than now.");
            return;
          }
          create.mutate();
        }}>
          <label htmlFor="problem-report-subject">Subject</label>
          <input id="problem-report-subject" autoFocus required maxLength={160} value={subject} onChange={(event) => setSubject(event.target.value)} placeholder="Short summary of the problem" />
          <label htmlFor="problem-report-description">What happened?</label>
          <textarea id="problem-report-description" required maxLength={4_000} rows={4} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Include symptoms, affected services and what you have already tried." />
          <div className="form-two-columns">
            <div>
              <label htmlFor="problem-report-category">Category</label>
              <select id="problem-report-category" required value={categoryKey} onChange={(event) => setCategoryKey(event.target.value)}>
                {options.categories.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="problem-report-campus">Campus</label>
              <select id="problem-report-campus" required value={campusId} onChange={(event) => {
                setCampusId(event.target.value);
                setDeviceId("");
              }}>
                {options.campuses.map((campus) => <option key={campus.id} value={campus.id}>{campus.name}</option>)}
              </select>
            </div>
          </div>
          <div className="form-two-columns">
            <div>
              <label htmlFor="problem-report-device">Affected device <span>Optional</span></label>
              <select id="problem-report-device" value={deviceId} onChange={(event) => setDeviceId(event.target.value)}>
                <option value="">Not sure / not listed</option>
                {campusDevices.map((device) => <option key={device.id} value={device.id}>{device.name}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="problem-report-started">When did it start? <span>Optional</span></label>
              <input id="problem-report-started" type="datetime-local" max={localDateTimeInput(new Date().toISOString())} value={startedAt} onChange={(event) => {
                setStartedAt(event.target.value);
                if (endedAt && event.target.value && endedAt < event.target.value) setEndedAt("");
              }} />
            </div>
          </div>
          <div>
            <label htmlFor="problem-report-ended">When did it stop? <span>Optional</span></label>
            <input id="problem-report-ended" type="datetime-local" max={localDateTimeInput(new Date().toISOString())} min={startedAt || undefined} value={endedAt} onChange={(event) => setEndedAt(event.target.value)} />
            <p className="field-help">Occurrence times help staff compare your report with monitoring evidence. If the end is unknown, leave it blank.</p>
          </div>
          {defaultPriority && <p className="field-help">Default priority: {defaultPriority.label} · response target {defaultPriority.responseMinutes} min · resolution target {defaultPriority.resolutionHours} hr</p>}
          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="modal-actions">
            <button type="button" className="secondary-button" onClick={onClose}>Cancel</button>
            <button className="primary-button" type="submit" disabled={create.isPending || !options.campuses.length}>
              {create.isPending ? <LoaderCircle size={15} className="spin" /> : <Plus size={15} />}
              Submit report
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}

function ProblemReportDetailPage({ staff, userId }: { staff: boolean; userId: string }) {
  const { reportId = "" } = useParams();
  const queryClient = useQueryClient();
  const [reply, setReply] = useState("");
  const [internal, setInternal] = useState(false);
  const [incidentToLink, setIncidentToLink] = useState("");
  const reportQuery = useQuery({
    queryKey: ["problem-report", userId, reportId],
    queryFn: () => api<{ report: ProblemReport; incidents?: ProblemReportIncidentLink[] }>(`/problem-reports/${reportId}`),
    enabled: Boolean(reportId),
    refetchInterval: 15_000,
    retry: false,
  });
  const messages = useQuery({
    queryKey: ["problem-report-messages", userId, reportId],
    queryFn: () => api<{ messages: ProblemReportMessage[] }>(`/problem-reports/${reportId}/messages`),
    enabled: Boolean(reportId),
    refetchInterval: 15_000,
    retry: false,
  });
  const options = useQuery({
    queryKey: ["problem-report-options", userId],
    queryFn: () => api<ProblemReportOptions>("/problem-reports/options"),
    enabled: staff,
    retry: false,
  });
  const report = reportQuery.data?.report;
  const linkedIncidents = reportQuery.data?.incidents ?? [];
  const incidentOptions = useQuery({
    queryKey: ["problem-report-device-incidents", userId, report?.deviceId, report?.campusId],
    queryFn: () => {
      const filter = new URLSearchParams(report?.deviceId
        ? { deviceId: report.deviceId }
        : { campusId: report?.campusId ?? "" });
      return api<{ incidents: Incident[] }>(`/incidents?${filter}`);
    },
    enabled: staff && Boolean(report?.campusId),
    retry: false,
  });
  const reportEvidence = useQuery({
    queryKey: ["problem-report-evidence", userId, reportId],
    queryFn: () => api<ProblemReportEvidence>(`/problem-reports/${reportId}/evidence`),
    enabled: staff && Boolean(report),
    retry: false,
  });
  const refreshReport = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["problem-report", userId, reportId] }),
      queryClient.invalidateQueries({ queryKey: ["problem-report-messages", userId, reportId] }),
      queryClient.invalidateQueries({ queryKey: ["problem-report-evidence", userId, reportId] }),
      queryClient.invalidateQueries({ queryKey: ["problem-reports"] }),
      queryClient.invalidateQueries({ queryKey: ["evidence-correlation"] }),
    ]);
  };
  const update = useMutation({
    mutationFn: async ({ path, method, body }: { path: string; method: string; body: unknown }) =>
      api<{ report: ProblemReport }>(path, { method, body: JSON.stringify(body) }),
    onSuccess: refreshReport,
  });
  const sendMessage = useMutation({
    mutationFn: async () => api(`/problem-reports/${reportId}/messages`, {
      method: "POST",
      body: JSON.stringify({ body: reply, ...(staff ? { internal } : {}) }),
    }),
    onSuccess: async () => {
      setReply("");
      setInternal(false);
      await refreshReport();
    },
  });
  const linkIncident = useMutation({
    mutationFn: async (incidentId: string) => api(`/problem-reports/${reportId}/incidents`, {
      method: "POST",
      body: JSON.stringify({ incidentId }),
    }),
    onSuccess: async () => {
      setIncidentToLink("");
      await refreshReport();
      await incidentOptions.refetch();
    },
  });
  const unlinkIncident = useMutation({
    mutationFn: (incidentId: string) => api(`/problem-reports/${reportId}/incidents/${incidentId}`, { method: "DELETE" }),
    onSuccess: refreshReport,
  });
  const dismissSuggestion = useMutation({
    mutationFn: (incidentId: string) => api(`/problem-reports/${reportId}/incidents/${incidentId}/dismiss`, { method: "POST" }),
    onSuccess: refreshReport,
  });

  if (reportQuery.isLoading) {
    return <div className="panel-loading"><LoaderCircle size={18} className="spin" /> Loading report</div>;
  }
  if (reportQuery.isError || !report) {
    return (
      <div className="not-found">
        <div className="not-found-icon"><CircleHelp size={21} /></div>
        <h1>Report unavailable</h1>
        <p>This report may have been removed, or it belongs to another reporter.</p>
        <NavLink className="secondary-button" to="/problem-reports"><ChevronLeft size={15} /> Back to reports</NavLink>
      </div>
    );
  }
  const stateTransitions: Record<ProblemReportState, ProblemReportState[]> = {
    open: ["assigned", "in_progress", "waiting_reporter", "awaiting_verification", "resolved"],
    assigned: ["in_progress", "waiting_reporter", "awaiting_verification", "resolved"],
    in_progress: ["waiting_reporter", "awaiting_verification", "resolved"],
    waiting_reporter: ["in_progress", "awaiting_verification", "resolved"],
    awaiting_verification: ["in_progress", "resolved"],
    resolved: ["open"],
  };
  const stateOptions = stateTransitions[report.state];
  const linkedIds = new Set(linkedIncidents.map(({ id }) => id));
  const availableIncidents = (incidentOptions.data?.incidents ?? []).filter(({ id }) => !linkedIds.has(id));
  const evidenceAnchor = new Date(report.startedAt ?? report.createdAt);
  const evidenceFromDate = new Date(evidenceAnchor.getTime() - 24 * 60 * 60_000).toISOString().slice(0, 10);
  const evidenceThroughDate = new Date(Math.min(
    evidenceAnchor.getTime() + 24 * 60 * 60_000,
    Date.now(),
  )).toISOString().slice(0, 10);
  const evidenceSearch = new URLSearchParams({
    from: evidenceFromDate,
    through: evidenceThroughDate,
    view: "review",
    reportId: report.id,
    campusId: report.campusId,
    ...(report.deviceId ? { deviceId: report.deviceId } : {}),
  });
  const reportEvidenceUrl = `/reports?${evidenceSearch}`;

  return (
    <>
      <div className="back-link-row"><NavLink to="/problem-reports"><ChevronLeft size={15} /> {staff ? "All reports" : "My reports"}</NavLink><span>/</span><span>{report.reference}</span></div>
      <PageHeading
        eyebrow={`${staff ? report.reporterUsername : "Your report"} · ${report.categoryLabel}`}
        title={report.subject}
        description={`${report.reference} · ${report.campusName}${report.deviceName ? ` · ${report.deviceName}` : ""} · Submitted ${formatTime(report.createdAt)}`}
        action={<ProblemReportStatePill state={report.state} />}
      />
      <div className="problem-report-detail-grid">
        <div className="problem-report-detail-main">
          <section className="panel problem-report-description-panel">
            <div className="panel-heading"><div><h2>Report details</h2><p>Submitted by {report.reporterUsername}</p></div><span className={`problem-report-priority problem-report-priority-${report.priorityKey}`}>{report.priorityLabel} priority</span></div>
            <p className="problem-report-description">{report.description}</p>
            <div className="problem-report-facts">
              <div><span>Category</span><strong>{report.categoryLabel}</strong></div>
              <div><span>Campus</span><strong>{report.campusName}</strong></div>
              <div><span>Affected device</span><strong>{report.deviceName ?? "Not specified"}</strong></div>
              <div><span>Problem started</span><strong>{report.startedAt ? formatTime(report.startedAt) : "Not specified"}</strong></div>
              <div><span>Problem stopped</span><strong>{report.endedAt ? formatTime(report.endedAt) : "Not recorded"}</strong></div>
              <div><span>Assigned to</span><strong>{report.assignedToUsername ?? "Unassigned"}</strong></div>
              <div><span>Last updated</span><strong>{formatTime(report.updatedAt)}</strong></div>
            </div>
            {staff && <NavLink className="secondary-button evidence-open-link" to={reportEvidenceUrl}><Activity size={14} /> View monitoring evidence</NavLink>}
          </section>
          <section className="panel problem-report-conversation-panel">
            <div className="panel-heading"><div><h2>Conversation</h2><p>{staff ? "Public replies and staff-only notes" : "Replies from support"}</p></div><MessageSquareText size={18} className="timeline-heading-icon" /></div>
            {messages.isLoading ? (
              <div className="panel-loading"><LoaderCircle size={18} className="spin" /> Loading conversation</div>
            ) : messages.isError ? (
              <LoadError onRetry={() => void messages.refetch()} />
            ) : (
              <>
                {!messages.data?.messages.length ? (
                  <div className="problem-report-no-messages">No replies have been added yet.</div>
                ) : (
                  <ol className="problem-report-messages">
                    {messages.data.messages.map((message) => (
                      <li className={message.internal ? "problem-report-message is-internal" : "problem-report-message"} key={message.id}>
                        <div className="problem-report-message-heading">
                          <strong>{message.authorUsername}</strong>
                          {message.internal && <span className="internal-note-badge"><LockKeyhole size={11} /> Staff only</span>}
                          <time dateTime={message.createdAt}>{formatTime(message.createdAt)}</time>
                        </div>
                        <p>{message.body}</p>
                      </li>
                    ))}
                  </ol>
                )}
                {report.state === "resolved" ? (
                  <p className="problem-report-closed-note">This report is resolved. Ask support to reopen it if the problem returns.</p>
                ) : (
                  <form className="problem-report-reply-form" onSubmit={(event) => {
                    event.preventDefault();
                    sendMessage.mutate();
                  }}>
                    <label htmlFor="problem-report-reply">{staff && internal ? "Internal note" : "Reply"}</label>
                    <textarea id="problem-report-reply" required maxLength={4_000} rows={3} value={reply} onChange={(event) => setReply(event.target.value)} placeholder={staff && internal ? "Visible only to staff..." : "Write a reply..."} />
                    {staff && <label className="internal-note-toggle"><input type="checkbox" checked={internal} onChange={(event) => setInternal(event.target.checked)} /> Add as a staff-only internal note</label>}
                    {sendMessage.isError && <p className="form-error" role="alert">{sendMessage.error.message}</p>}
                    <button className="primary-button" type="submit" disabled={sendMessage.isPending}>
                      {sendMessage.isPending ? <LoaderCircle size={15} className="spin" /> : <ArrowRight size={15} />}
                      {internal ? "Add internal note" : "Send reply"}
                    </button>
                  </form>
                )}
              </>
            )}
          </section>
        </div>
        <aside className="problem-report-detail-side">
          <section className="panel problem-report-sla-panel">
            <div className="panel-heading"><div><h2>Service targets</h2><p>Measured from report submission</p></div><ProblemReportSlaPill state={report.slaState} /></div>
            <div className="problem-report-sla-fields">
              <div><span>First response</span><strong>{report.responseSla === "met" || report.responseSla === "breached" ? formatTime(report.firstResponseAt) : formatTime(report.responseDueAt)}</strong><ProblemReportSlaPill state={report.responseSla === "due" ? "on_track" : report.responseSla} /></div>
              <div><span>Resolution target</span><strong>{report.resolvedAt ? formatTime(report.resolvedAt) : formatTime(report.resolutionDueAt)}</strong><ProblemReportSlaPill state={report.resolutionSla === "due" ? "on_track" : report.resolutionSla} /></div>
            </div>
            {report.resolvedAt && <p className="problem-report-resolved-at">Resolved {formatTime(report.resolvedAt)}</p>}
          </section>
          {staff && (
            <section className="panel problem-report-controls-panel">
              <div className="panel-heading"><div><h2>Queue actions</h2><p>Changes are recorded in the conversation</p></div><Settings size={17} className="timeline-heading-icon" /></div>
              {options.data ? (
                <div className="problem-report-controls">
                  <label>Update state
                    <select value="" onChange={(event) => event.target.value && update.mutate({ path: `/problem-reports/${report.id}/state`, method: "PATCH", body: { state: event.target.value } })}>
                      <option value="">Choose next state</option>
                      {stateOptions.map((nextState) => <option key={nextState} value={nextState}>{problemReportStateLabels[nextState]}</option>)}
                    </select>
                  </label>
                  <label>Priority
                    <select value={report.priorityKey} onChange={(event) => update.mutate({ path: `/problem-reports/${report.id}/priority`, method: "PATCH", body: { priorityKey: event.target.value } })}>
                      {options.data.priorities.map((priority) => <option key={priority.key} value={priority.key}>{priority.label}</option>)}
                    </select>
                  </label>
                  <label>Assigned to
                    <select value={report.assignedTo ?? "unassigned"} onChange={(event) => update.mutate({ path: `/problem-reports/${report.id}/assignment`, method: "PUT", body: { assigneeId: event.target.value || "unassigned" } })}>
                      <option value="unassigned">Unassigned</option>
                      {options.data.staff.map((person) => <option key={person.id} value={person.id}>{person.username}</option>)}
                    </select>
                  </label>
                  {report.campusId && (
                    <form className="problem-report-link-form" onSubmit={(event) => {
                      event.preventDefault();
                      linkIncident.mutate(incidentToLink);
                    }}>
                      <label htmlFor="link-report-incident">{report.deviceId ? "Link same-device incident" : "Link same-campus incident"}</label>
                      <select id="link-report-incident" value={incidentToLink} onChange={(event) => setIncidentToLink(event.target.value)}>
                        <option value="">{report.deviceId ? "Select a device incident" : "Select a campus incident"}</option>
                        {availableIncidents.map((incident) => <option key={incident.id} value={incident.id}>{incident.deviceName} · {incident.checkKind.toUpperCase()} · {incident.status} · {formatTime(incident.openedAt)}</option>)}
                      </select>
                      <button className="secondary-button" type="submit" disabled={!incidentToLink || linkIncident.isPending}>
                        {linkIncident.isPending ? <LoaderCircle size={14} className="spin" /> : <Plus size={14} />}
                        Link incident
                      </button>
                    </form>
                  )}
                  {(update.isError || linkIncident.isError) && <p className="form-error" role="alert">{(update.error ?? linkIncident.error)?.message}</p>}
                </div>
              ) : options.isError ? (
                <LoadError onRetry={() => void options.refetch()} />
              ) : (
                <div className="panel-loading"><LoaderCircle size={18} className="spin" /> Loading queue options</div>
              )}
            </section>
          )}
          {staff && (
            <section className="panel problem-report-incidents-panel">
              <div className="panel-heading"><div><h2>Monitoring evidence</h2><p>Suggestions need staff review; links are not proof of cause.</p></div><TriangleAlert size={17} className="timeline-heading-icon" /></div>
              {reportEvidence.isLoading ? (
                <div className="panel-loading"><LoaderCircle size={16} className="spin" /> Comparing evidence</div>
              ) : reportEvidence.isError ? (
                <LoadError onRetry={() => void reportEvidence.refetch()} />
              ) : reportEvidence.data?.incidents.length ? (
                <ul className="problem-report-linked-incidents">
                  {reportEvidence.data.incidents.map(({ incident, linked, dismissed, suggestion }) => (
                    <li key={incident.id} className="report-evidence-item">
                      <div className="report-evidence-item-copy">
                        <NavLink to={`/incidents/${incident.id}`}>
                          <span>{incident.deviceName} · {incident.checkKind.toUpperCase()} · {incident.status}</span>
                          <small>Opened {formatTime(incident.openedAt)}</small>
                        </NavLink>
                        {suggestion && <p>{suggestion.reason}</p>}
                        {linked && <small className="evidence-confirmed-label">Staff-linked for review · not root-cause proof</small>}
                        {dismissed && <small className="evidence-dismissed-label">Suggestion dismissed by staff</small>}
                      </div>
                      {linked ? (
                        <button className="text-button" onClick={() => unlinkIncident.mutate(incident.id)} disabled={unlinkIncident.isPending}>Remove link</button>
                      ) : dismissed ? (
                        <span className="evidence-dismissed-label">Dismissed</span>
                      ) : (
                        <div className="report-evidence-actions">
                          <button className="secondary-button" onClick={() => {
                            linkIncident.mutate(incident.id);
                          }} disabled={linkIncident.isPending}>Link</button>
                          <button className="text-button" onClick={() => dismissSuggestion.mutate(incident.id)} disabled={dismissSuggestion.isPending}>Dismiss</button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              ) : reportEvidence.data?.window ? (
                <div className="timeline-empty">No active incident suggestion remains. Previously dismissed matches are kept hidden; review observation history before drawing conclusions.</div>
              ) : (
                <div className="timeline-empty">No problem occurrence time was recorded. Submission time is not used to infer a match.</div>
              )}
              {(unlinkIncident.isError || dismissSuggestion.isError) && <p className="form-error" role="alert">{(unlinkIncident.error ?? dismissSuggestion.error)?.message}</p>}
            </section>
          )}
        </aside>
      </div>
    </>
  );
}

function CheckKindIcon({ kind }: { kind: Check["kind"] }) {
  if (kind === "dns") return <Globe2 size={17} />;
  if (kind === "http") return <Activity size={17} />;
  if (kind === "snmp") return <Gauge size={17} />;
  return <EthernetPort size={17} />;
}

function AddCheckModal({ device, onClose, onCreated }: { device: Device; onClose: () => void; onCreated: () => void }) {
  const dialogRef = useModalAccessibility(onClose);
  const [kind, setKind] = useState<Check["kind"]>("tcp");
  const [host, setHost] = useState(device.hostname);
  const [port, setPort] = useState(kind === "tcp" ? "443" : "80");
  const [path, setPath] = useState("/");
  const [expectedStatus, setExpectedStatus] = useState("200");
  const [oid, setOid] = useState("1.3.6.1.2.1.1.3.0");
  const [intervalSeconds, setIntervalSeconds] = useState("60");
  const [error, setError] = useState("");
  const createCheck = useMutation({
    mutationFn: async () => {
      const target: Record<string, unknown> = { host };
      if (["tcp", "http", "snmp"].includes(kind)) target.port = Number(port);
      if (kind === "http") {
        target.path = path;
        target.expectedStatus = Number(expectedStatus);
      }
      if (kind === "snmp") target.oid = oid;
      return await api<Check>(`/devices/${device.id}/checks`, {
        method: "POST",
        body: JSON.stringify({ kind, target, intervalSeconds: Number(intervalSeconds), timeoutMs: 3_000 }),
      });
    },
    onSuccess: onCreated,
    onError: (requestError) => setError(requestError instanceof Error ? requestError.message : "Could not configure this check"),
  });
  const changeKind = (next: Check["kind"]) => {
    setKind(next);
    if (next === "tcp") setPort("443");
    else if (next === "http") setPort("80");
    else if (next === "snmp") setPort("161");
  };

  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section
        ref={dialogRef}
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="check-modal-title"
        tabIndex={-1}
      >
        <div className="modal-heading"><div><p className="eyebrow">Monitoring</p><h2 id="check-modal-title">Configure a check</h2></div><button className="icon-button" aria-label="Close dialog" onClick={onClose}><X size={18} /></button></div>
        <p className="modal-intro">The monitoring worker connects to this target. Use a host you trust.</p>
        <form className="modal-form" onSubmit={(event) => { event.preventDefault(); setError(""); createCheck.mutate(); }}>
          <label htmlFor="check-kind">Check type</label>
          <select id="check-kind" value={kind} onChange={(event) => changeKind(event.target.value as Check["kind"])}>
            <option value="tcp">TCP reachability</option><option value="http">HTTP response</option><option value="dns">DNS resolution</option><option value="snmp">SNMPv2c value</option>
          </select>
          <label htmlFor="check-host">{kind === "dns" ? "Hostname to resolve" : kind === "http" ? "Host or URL" : "Hostname or IP"}</label>
          <input id="check-host" required maxLength={253} value={host} onChange={(event) => setHost(event.target.value)} />
          {kind !== "dns" && (
            <div className="form-two-columns">
              <div><label htmlFor="check-port">Port</label><input id="check-port" type="number" min="1" max="65535" required value={port} onChange={(event) => setPort(event.target.value)} /></div>
              <div><label htmlFor="check-interval">Interval (seconds)</label><input id="check-interval" type="number" min="10" max="86400" required value={intervalSeconds} onChange={(event) => setIntervalSeconds(event.target.value)} /></div>
            </div>
          )}
          {kind === "dns" && <div><label htmlFor="check-interval">Interval (seconds)</label><input id="check-interval" type="number" min="10" max="86400" required value={intervalSeconds} onChange={(event) => setIntervalSeconds(event.target.value)} /></div>}
          {kind === "http" && <div className="form-two-columns"><div><label htmlFor="check-path">Request path</label><input id="check-path" maxLength={2048} value={path} onChange={(event) => setPath(event.target.value)} /></div><div><label htmlFor="check-status">Expected status</label><input id="check-status" type="number" min="100" max="599" value={expectedStatus} onChange={(event) => setExpectedStatus(event.target.value)} /></div></div>}
          {kind === "snmp" && <div><label htmlFor="check-oid">Numeric OID</label><input id="check-oid" required maxLength={128} value={oid} onChange={(event) => setOid(event.target.value)} /><p className="field-help">The community is configured privately on the worker and is never stored with the check.</p></div>}
          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="modal-actions"><button type="button" className="secondary-button" onClick={onClose}>Cancel</button><button className="primary-button" type="submit" disabled={createCheck.isPending}>{createCheck.isPending ? <LoaderCircle size={15} className="spin" /> : <Plus size={15} />} Save check</button></div>
        </form>
      </section>
    </div>
  );
}

function formatAnalyticsRate(value: number | null): string {
  return value === null ? "—" : `${(value * 100).toFixed(1)}%`;
}

function formatAnalyticsMinutes(value: number | null): string {
  if (value === null) return "—";
  if (value < 60) return `${value.toFixed(1)} min`;
  const hours = Math.floor(value / 60);
  const minutes = Math.round(value % 60);
  return minutes ? `${hours}h ${minutes}m` : `${hours}h`;
}

function formatAnalyticsDate(value: string): string {
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${value}T00:00:00.000Z`));
}

function formatAnalyticsTimestamp(value: string): string {
  return new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(value));
}

function isValidUtcDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function AnalyticsTrendCharts({
  days,
  hasLatencyScope,
}: {
  days: MonitoringAnalyticsDay[];
  hasLatencyScope: boolean;
}) {
  return (
    <section className="analytics-trend-grid" aria-label="Monitoring trends">
      <div className="panel analytics-trend-panel">
        <div className="panel-heading"><div><h2>Availability trend</h2><p>Daily sample mix · empty days remain gaps</p></div><Activity size={17} className="timeline-heading-icon" /></div>
        {days.length ? <DailyAvailabilityChart days={days} /> : <div className="history-chart-empty">No observations in this date range.</div>}
        <div className="history-chart-legend">
          <span><i className="legend-success" /> Success</span><span><i className="legend-failure" /> Failure</span><span><i className="legend-unknown" /> Unknown</span><span><i className="legend-gap" /> No samples</span>
        </div>
      </div>
      <div className="panel analytics-trend-panel">
        <div className="panel-heading"><div><h2>Latency trend</h2><p>Daily average and p95 from measured samples</p></div><Gauge size={17} className="timeline-heading-icon" /></div>
        {hasLatencyScope
          ? days.some((day) => day.averageLatencyMs !== null || day.p95LatencyMs !== null)
            ? <DailyLatencyChart days={days} />
            : <div className="history-chart-empty">No latency was measured for this check in the selected range.</div>
          : <div className="history-chart-empty">Select one device and one check above to see latency without combining unrelated measurements.</div>}
        <div className="history-chart-legend">
          <span><i className="legend-average" /> Average</span><span><i className="legend-p95" /> P95</span><span>Milliseconds</span>
        </div>
      </div>
    </section>
  );
}

function DailyAvailabilityChart({ days }: { days: MonitoringAnalyticsDay[] }) {
  const width = 840;
  const plotX = 10;
  const plotY = 12;
  const plotWidth = width - plotX * 2;
  const plotHeight = 100;
  const step = plotWidth / days.length;
  const barWidth = Math.max(1, Math.min(12, step * 0.65));
  return (
    <svg className="history-chart analytics-svg-chart" viewBox={`0 0 ${width} 142`} role="img" aria-label="Daily success, failure and unknown observation sample proportions">
      <title>Daily availability sample mix</title>
      {[0, 0.5, 1].map((fraction) => (
        <line key={fraction} x1={plotX} x2={plotX + plotWidth} y1={plotY + plotHeight * fraction} y2={plotY + plotHeight * fraction} className="chart-gridline" />
      ))}
      {days.map((day, index) => {
        const x = plotX + index * step + (step - barWidth) / 2;
        const count = day.successSamples + day.failureSamples + day.unknownSamples;
        if (!count) return <rect key={day.date} x={x} y={plotY} width={barWidth} height={plotHeight} className="history-gap-bar"><title>{`${day.date} UTC · no scheduled samples`}</title></rect>;
        let y = plotY + plotHeight;
        return (
          <g key={day.date}>
            {[
              { key: "success", count: day.successSamples, className: "history-success-bar" },
              { key: "failure", count: day.failureSamples, className: "history-failure-bar" },
              { key: "unknown", count: day.unknownSamples, className: "history-unknown-bar" },
            ].map(({ key, count: n, className }) => {
              const segmentHeight = (n / count) * plotHeight;
              y -= segmentHeight;
              return n ? <rect key={key} x={x} y={y} width={barWidth} height={Math.max(segmentHeight, 1)} className={className}><title>{`${day.date} UTC · ${n} ${key} samples · success rate ${formatAnalyticsRate(day.sampleSuccessRate)}`}</title></rect> : null;
            })}
          </g>
        );
      })}
      <text x={plotX} y="132" className="chart-axis-label">{days[0] ? formatAnalyticsDate(days[0].date) : ""}</text>
      <text x={plotX + plotWidth} y="132" textAnchor="end" className="chart-axis-label">{days.at(-1) ? formatAnalyticsDate(days.at(-1)!.date) : ""}</text>
    </svg>
  );
}

function DailyLatencyChart({ days }: { days: MonitoringAnalyticsDay[] }) {
  const values = days.flatMap((day) =>
    [day.averageLatencyMs, day.p95LatencyMs].filter((value): value is number => value !== null),
  );
  const maxValue = Math.max(...values, 1);
  const width = 840;
  const height = 142;
  const left = 32;
  const right = 10;
  const top = 12;
  const bottom = 28;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;
  const xAt = (index: number) => left + (days.length <= 1 ? 0 : (index / (days.length - 1)) * plotWidth);
  const yAt = (value: number) => top + plotHeight - (value / maxValue) * plotHeight;
  const makePath = (key: "averageLatencyMs" | "p95LatencyMs") => {
    let drawing = false;
    return days.map((day, index) => {
      const value = day[key];
      if (value === null) {
        drawing = false;
        return "";
      }
      const command = drawing ? "L" : "M";
      drawing = true;
      return `${command}${xAt(index).toFixed(1)},${yAt(value).toFixed(1)}`;
    }).filter(Boolean).join(" ");
  };
  return (
    <svg className="history-chart analytics-svg-chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Daily average and p95 measured latency">
      <title>Latency trends over the selected UTC date range</title>
      {[0, 0.5, 1].map((fraction) => (
        <g key={fraction}>
          <line x1={left} x2={left + plotWidth} y1={top + plotHeight * fraction} y2={top + plotHeight * fraction} className="chart-gridline" />
          <text x={left - 5} y={top + plotHeight * fraction + 4} textAnchor="end" className="chart-axis-label">{Math.round(maxValue * (1 - fraction))}</text>
        </g>
      ))}
      <path d={makePath("averageLatencyMs")} className="history-average-line" />
      <path d={makePath("p95LatencyMs")} className="history-p95-line" />
      {days.map((day, index) => day.averageLatencyMs !== null ? (
        <circle key={`avg-${day.date}`} cx={xAt(index)} cy={yAt(day.averageLatencyMs)} r="2.2" className="history-average-point">
          <title>{`${day.date} UTC · average ${day.averageLatencyMs.toFixed(1)} ms`}</title>
        </circle>
      ) : null)}
      {days.map((day, index) => day.p95LatencyMs !== null ? (
        <circle key={`p95-${day.date}`} cx={xAt(index)} cy={yAt(day.p95LatencyMs)} r="2.2" className="history-p95-point">
          <title>{`${day.date} UTC · p95 ${day.p95LatencyMs.toFixed(1)} ms`}</title>
        </circle>
      ) : null)}
      <text x={left} y={height - 7} className="chart-axis-label">{days[0] ? formatAnalyticsDate(days[0].date) : ""}</text>
      <text x={left + plotWidth} y={height - 7} textAnchor="end" className="chart-axis-label">{days.at(-1) ? formatAnalyticsDate(days.at(-1)!.date) : ""}</text>
    </svg>
  );
}

function MonitoringReportsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const today = new Date().toISOString().slice(0, 10);
  const defaultFrom = new Date(Date.now() - 29 * 24 * 60 * 60 * 1_000)
    .toISOString()
    .slice(0, 10);
  const from = searchParams.get("from") ?? defaultFrom;
  const through = searchParams.get("through") ?? today;
  const campusId = searchParams.get("campusId") ?? "";
  const deviceId = searchParams.get("deviceId") ?? "";
  const checkId = searchParams.get("checkId") ?? "";
  const reportState = searchParams.get("reportState") ?? "";
  const incidentStatus = searchParams.get("incidentStatus") ?? "";

  useEffect(() => {
    if (searchParams.has("from") && searchParams.has("through")) return;
    const next = new URLSearchParams(searchParams);
    if (!next.has("from")) next.set("from", defaultFrom);
    if (!next.has("through")) next.set("through", today);
    setSearchParams(next, { replace: true });
  }, [defaultFrom, searchParams, setSearchParams, today]);

  const dateRangeValid =
    isValidUtcDate(from) &&
    isValidUtcDate(through) &&
    from <= through &&
    through <= today &&
    (Date.parse(`${through}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) /
      (24 * 60 * 60 * 1_000) < 366;
  const analyticsFiltersValid = dateRangeValid && (!checkId || Boolean(deviceId));
  const filterQuery = new URLSearchParams({ from, through });
  if (campusId) filterQuery.set("campusId", campusId);
  if (deviceId) filterQuery.set("deviceId", deviceId);
  if (checkId) filterQuery.set("checkId", checkId);
  const queryString = filterQuery.toString();
  const campuses = useQuery({
    queryKey: ["campuses"],
    queryFn: () => api<{ campuses: Campus[] }>("/campuses"),
    retry: false,
  });
  const devices = useQuery({
    queryKey: ["devices"],
    queryFn: () => api<{ devices: Device[] }>("/devices"),
    retry: false,
  });
  const selectedDeviceChecks = useQuery({
    queryKey: ["analytics-checks", deviceId],
    queryFn: () => api<{ checks: Check[] }>(`/devices/${deviceId}/checks`),
    enabled: Boolean(deviceId),
    retry: false,
  });
  const analytics = useQuery({
    queryKey: ["monitoring-analytics", queryString],
    queryFn: () => api<MonitoringAnalytics>(`/analytics/availability?${queryString}`),
    enabled: analyticsFiltersValid,
    retry: false,
  });
  const updateFilters = (values: Record<string, string>) => {
    const next = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(values)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    setSearchParams(next, { replace: true });
  };
  const visibleDevices = (devices.data?.devices ?? []).filter((device) =>
    !campusId || device.campusId === campusId,
  );
  const data = analytics.data;

  return (
    <>
      <PageHeading
        eyebrow="Analytics"
        title="Monitoring reports"
        description="Review observed availability, outage duration and support response across a UTC date range."
        action={(
          <a
            className="secondary-button"
            href={`/api/v1/exports/availability.csv?${queryString}`}
            download
            aria-disabled={!analyticsFiltersValid || !data}
            onClick={(event) => {
              if (!analyticsFiltersValid || !data) event.preventDefault();
            }}
          >
            <Download size={15} /> Export CSV
          </a>
        )}
      />
      <section className="panel analytics-filter-panel" aria-label="Monitoring report filters">
        <div className="analytics-filter-grid">
          <label>
            Start date <span>UTC, inclusive</span>
            <input
              type="date"
              aria-label="Report start date"
              value={isValidUtcDate(from) ? from : ""}
              max={today}
              onChange={(event) => updateFilters({ from: event.target.value })}
            />
          </label>
          <label>
            End date <span>UTC, inclusive</span>
            <input
              type="date"
              aria-label="Report end date"
              value={isValidUtcDate(through) ? through : ""}
              max={today}
              onChange={(event) => updateFilters({ through: event.target.value })}
            />
          </label>
          <label>
            Campus
            <select
              aria-label="Report campus"
              value={campusId}
              onChange={(event) => updateFilters({ campusId: event.target.value, deviceId: "", checkId: "" })}
            >
              <option value="">All campuses</option>
              {(campuses.data?.campuses ?? []).map((campus) => (
                <option key={campus.id} value={campus.id}>{campus.name}</option>
              ))}
            </select>
          </label>
          <label>
            Device
            <select
              aria-label="Report device"
              value={deviceId}
              onChange={(event) => updateFilters({ deviceId: event.target.value, checkId: "" })}
            >
              <option value="">All devices</option>
              {visibleDevices.map((device) => (
                <option key={device.id} value={device.id}>{device.name}</option>
              ))}
            </select>
          </label>
          <label>
            Check
            <select
              aria-label="Report check"
              value={checkId}
              disabled={!deviceId || selectedDeviceChecks.isLoading}
              onChange={(event) => updateFilters({ checkId: event.target.value })}
            >
              <option value="">{deviceId ? "All device checks" : "Choose a device first"}</option>
              {(selectedDeviceChecks.data?.checks ?? []).map((check) => (
                <option key={check.id} value={check.id}>
                  {check.kind.toUpperCase()} · {String(check.target.host)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Report state
            <select
              aria-label="Evidence report state"
              value={reportState}
              onChange={(event) => updateFilters({ reportState: event.target.value })}
            >
              <option value="">All report states</option>
              {Object.entries(problemReportStateLabels).map(([key, label]) => (
                <option key={key} value={key}>{label}</option>
              ))}
            </select>
          </label>
          <label>
            Incident state
            <select
              aria-label="Evidence incident state"
              value={incidentStatus}
              onChange={(event) => updateFilters({ incidentStatus: event.target.value })}
            >
              <option value="">All incident states</option>
              <option value="open">Open</option>
              <option value="acknowledged">Acknowledged</option>
              <option value="recovered">Recovered</option>
              <option value="resolved">Resolved</option>
            </select>
          </label>
        </div>
        <div className="analytics-filter-footer">
          <p className="analytics-method-note">
            <ShieldCheck size={14} />
            Availability is the success rate of scheduled known samples, not time-weighted uptime.
            Unknown samples and empty days stay visible; manual checks are excluded.
          </p>
          <button className="text-button analytics-reset-button" onClick={() => updateFilters({
            from: defaultFrom,
            through: today,
            campusId: "",
            deviceId: "",
            checkId: "",
            reportState: "",
            incidentStatus: "",
            view: "",
            reportId: "",
            incidentId: "",
          })}>Reset filters</button>
          <button className="secondary-button" onClick={() => void analytics.refetch()} disabled={!analyticsFiltersValid || analytics.isFetching}>
            <RefreshCw size={14} className={analytics.isFetching ? "spin" : ""} /> Refresh report
          </button>
        </div>
      </section>

      {!dateRangeValid ? (
        <p className="form-error analytics-range-error" role="alert">
          Choose a valid UTC range of at most 366 days ending today or earlier.
        </p>
      ) : !analyticsFiltersValid ? (
        <p className="form-error analytics-range-error" role="alert">Choose a device before selecting one check.</p>
      ) : analytics.isLoading ? (
        <div className="panel-loading"><LoaderCircle size={18} className="spin" /> Calculating monitoring report</div>
      ) : analytics.isError ? (
        <LoadError onRetry={() => void analytics.refetch()} />
      ) : data ? (
        <>
          <p className="analytics-through-note">
            Data included through {formatAnalyticsTimestamp(data.dataThrough)} UTC for {formatAnalyticsDate(data.fromDate)}–{formatAnalyticsDate(data.throughDate)}.
          </p>
          <section className="stats-grid analytics-stats-grid" aria-label="Monitoring report summary">
            <StatCard
              label="Sample success rate"
              value={formatAnalyticsRate(data.totals.sampleSuccessRate)}
              icon={CheckCheck}
              tone="green"
              note={`${data.totals.successSamples} succeeded · ${data.totals.failureSamples} failed · ${data.totals.unknownSamples} unknown`}
            />
            <StatCard
              label="Scheduled samples"
              value={data.totals.scheduledSamples}
              icon={Activity}
              tone="blue"
              note={`${data.totals.devices} devices in this selection`}
            />
            <StatCard
              label="Incidents opened"
              value={data.totals.incidentsOpened}
              icon={TriangleAlert}
              tone="red"
              note={`${formatAnalyticsMinutes(data.totals.outageMinutes)} outage in range`}
            />
            <StatCard
              label="Problem reports"
              value={data.totals.reportsSubmitted}
              icon={FileBarChart}
              tone="amber"
              note={`${data.totals.reportsResolved} resolved · avg ${formatAnalyticsMinutes(data.totals.averageResolutionMinutes)}`}
            />
          </section>

          <p className="analytics-scope-note">
            Scope: {campusId ? (campuses.data?.campuses.find(({ id }) => id === campusId)?.name ?? "Selected campus") : "All campuses"}
            {deviceId ? ` · ${visibleDevices.find(({ id }) => id === deviceId)?.name ?? "Selected device"}` : ""}
            {checkId ? ` · ${selectedDeviceChecks.data?.checks.find(({ id }) => id === checkId)?.kind.toUpperCase() ?? "Selected check"}` : ""}
            {" · "}Refreshed {formatAnalyticsTimestamp(data.generatedAt)} UTC
          </p>
          <AnalyticsTrendCharts days={data.daily} hasLatencyScope={Boolean(checkId)} />

          <section className="panel analytics-panel">
            <div className="panel-heading">
              <div><h2>Daily observations</h2><p>Scheduled samples and measured latency by UTC day</p></div>
              <Activity size={17} className="timeline-heading-icon" />
            </div>
            <div className="table-scroll analytics-table-scroll">
              <table className="analytics-table" aria-label="Daily monitoring observations">
                <thead>
                  <tr>
                    <th>UTC DATE</th>
                    <th>SCHEDULED SAMPLES</th>
                    <th>SUCCESS RATE</th>
                    <th>SUCCESS / FAILURE / UNKNOWN</th>
                    <th>AVG LATENCY</th>
                    <th>P95 LATENCY</th>
                  </tr>
                </thead>
                <tbody>
                  {data.daily.map((day) => (
                    <tr key={day.date}>
                      <td>{formatAnalyticsDate(day.date)}</td>
                      <td>{day.scheduledSamples}</td>
                      <td>{formatAnalyticsRate(day.sampleSuccessRate)}</td>
                      <td>{day.successSamples} / {day.failureSamples} / {day.unknownSamples}</td>
                      <td>{day.averageLatencyMs === null ? "—" : `${day.averageLatencyMs.toFixed(1)} ms`}</td>
                      <td>{day.p95LatencyMs === null ? "—" : `${day.p95LatencyMs.toFixed(1)} ms`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="panel analytics-panel analytics-device-panel">
            <div className="panel-heading">
              <div><h2>Device performance</h2><p>Availability, incidents and report response by device</p></div>
              <Network size={17} className="timeline-heading-icon" />
            </div>
            {data.devices.length ? (
              <div className="table-scroll analytics-table-scroll">
                <table className="analytics-table analytics-device-table" aria-label="Device monitoring performance">
                  <thead>
                    <tr>
                      <th>CAMPUS / DEVICE</th>
                      <th>SAMPLE SUCCESS</th>
                      <th>SAMPLES S / F / U</th>
                      <th>AVG / P95 LATENCY</th>
                      <th>INCIDENTS / OUTAGE</th>
                      <th>REPORTS SUBMITTED / RESOLVED</th>
                      <th>AVG FIRST RESPONSE / RESOLUTION</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.devices.map((device) => (
                      <tr key={device.deviceId}>
                        <td><strong>{device.deviceName}</strong><small>{device.campusName}</small></td>
                        <td>{formatAnalyticsRate(device.sampleSuccessRate)}</td>
                        <td>{device.successSamples} / {device.failureSamples} / {device.unknownSamples}</td>
                        <td>
                          {checkId
                            ? `${device.averageLatencyMs === null ? "—" : `${device.averageLatencyMs.toFixed(1)} ms`} / ${device.p95LatencyMs === null ? "—" : `${device.p95LatencyMs.toFixed(1)} ms`}`
                            : "Select one check"}
                          <small>{checkId ? `${device.latencySamples} measured samples` : "Latency is not combined across checks"}</small>
                        </td>
                        <td>{device.incidentsOpened}<small>{formatAnalyticsMinutes(device.outageMinutes)} outage</small></td>
                        <td>{device.reportsSubmitted} / {device.reportsResolved}</td>
                        <td>
                          {formatAnalyticsMinutes(device.averageFirstResponseMinutes)}
                          {" / "}
                          {formatAnalyticsMinutes(device.averageResolutionMinutes)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState
                icon={Network}
                title="No devices match these filters"
                description="Try a different campus or device selection."
              />
            )}
          </section>
          <p className="data-footnote">
            <ShieldCheck size={14} />
            Empty sample windows have no success rate. SNMP raw values are not combined because the current inventory does not retain counter/gauge semantics.
          </p>
        </>
      ) : null}
      <EvidenceReviewPanel
        from={from}
        through={through}
        campusId={campusId}
        deviceId={deviceId}
        filtersValid={dateRangeValid}
      />
    </>
  );
}

function EvidenceReviewPanel({
  from,
  through,
  campusId,
  deviceId,
  filtersValid,
}: {
  from: string;
  through: string;
  campusId: string;
  deviceId: string;
  filtersValid: boolean;
}) {
  const [searchParams, setSearchParams] = useSearchParams();
  const viewParam = searchParams.get("view");
  const view: CorrelationQueue["view"] =
    viewParam === "linked" || viewParam === "incidents" ? viewParam : "review";
  const selectedReportId = searchParams.get("reportId") ?? "";
  const incidentId = searchParams.get("incidentId") ?? "";
  const query = new URLSearchParams({ from, through, view });
  if (campusId) query.set("campusId", campusId);
  if (deviceId) query.set("deviceId", deviceId);
  if (searchParams.get("reportState")) query.set("reportState", searchParams.get("reportState")!);
  if (searchParams.get("incidentStatus")) query.set("incidentStatus", searchParams.get("incidentStatus")!);
  if (incidentId) query.set("incidentId", incidentId);
  const queue = useQuery({
    queryKey: ["evidence-correlation", query.toString()],
    queryFn: () => api<CorrelationQueue>(`/evidence/correlation?${query}`),
    enabled: filtersValid,
    retry: false,
  });
  const detail = useQuery({
    queryKey: ["problem-report-evidence", "monitoring-reports", selectedReportId],
    queryFn: () => api<ProblemReportEvidence>(`/problem-reports/${selectedReportId}/evidence`),
    enabled: Boolean(selectedReportId),
    retry: false,
  });
  const selectedIncident = useQuery({
    queryKey: ["incident", incidentId],
    queryFn: () => api<{ incident: Incident }>(`/incidents/${incidentId}`),
    enabled: Boolean(incidentId),
    retry: false,
  });
  const updateUrl = (updates: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(updates)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    setSearchParams(next, { replace: true });
  };
  const selectReport = (reportId: string) => updateUrl({ reportId, incidentId: null });
  const detailData = detail.data;
  const queueData = queue.data;
  const relatedReports = queueData?.reports.filter((report) =>
    report.linkedIncidents.some(({ id }) => id === incidentId) ||
    report.suggestions.some(({ incident: candidate }) => candidate.id === incidentId),
  ) ?? [];

  return (
    <>
      <section className="panel evidence-review-panel" aria-labelledby="evidence-review-title">
        <div className="panel-heading">
          <div>
            <p className="eyebrow">Compare support and monitoring</p>
            <h2 id="evidence-review-title">Problem correlation</h2>
            <p>Compare reported occurrence times with recorded check results and incidents. Suggestions are evidence for review, not proof of cause.</p>
          </div>
          <button className="secondary-button" onClick={() => void queue.refetch()} disabled={!filtersValid}>
            <RefreshCw size={14} className={queue.isFetching ? "spin" : ""} /> Refresh
          </button>
        </div>
        <div className="evidence-queue-tabs" role="tablist" aria-label="Evidence review queue">
          {[
            { key: "review", label: "Reports to review" },
            { key: "linked", label: "Linked reports" },
            { key: "incidents", label: "Incidents without reports" },
          ].map((tab) => (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={view === tab.key}
              className={view === tab.key ? "evidence-queue-tab is-active" : "evidence-queue-tab"}
              onClick={() => updateUrl({ view: tab.key, reportId: null })}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {!filtersValid ? (
          <div className="timeline-empty">Correct the date range above to load evidence.</div>
        ) : queue.isLoading ? (
          <div className="panel-loading"><LoaderCircle size={17} className="spin" /> Loading filtered evidence</div>
        ) : queue.isError ? (
          <LoadError onRetry={() => void queue.refetch()} />
        ) : view === "incidents" ? (
          queueData?.incidentsWithoutReports.length ? (
            <ul className="evidence-incident-list">
              {queueData.incidentsWithoutReports.map((incident) => (
                <li key={incident.id}>
                  <span className="evidence-incident-icon"><TriangleAlert size={15} /></span>
                  <div>
                    <strong>{incident.deviceName} · {incident.checkKind.toUpperCase()}</strong>
                    <small>{incident.campusName} · {incident.status} · Opened {formatUtcTime(incident.openedAt)}</small>
                    <small className="evidence-uncertainty">No report is linked; this does not mean nobody was affected.</small>
                  </div>
                  <div className="evidence-incident-actions">
                    <button className="secondary-button" onClick={() => updateUrl({ incidentId: incident.id, view: "review", reportId: null })}>Review evidence</button>
                    <NavLink className="text-button" to={`/incidents/${incident.id}`}>Open incident <ArrowRight size={13} /></NavLink>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState icon={TriangleAlert} title="No unlinked incidents in this range" description="Try a wider time range or another campus/device." />
          )
        ) : queueData?.reports.length ? (
          <div className="evidence-report-list">
            {queueData.reports.map((report) => (
              <article className="evidence-report-card" key={report.id}>
                <div className="evidence-report-heading">
                  <div>
                    <span className="problem-report-reference">{report.reference}</span>
                    <h3>{report.subject}</h3>
                    <p>{report.campusName}{report.deviceName ? ` · ${report.deviceName}` : " · Device not specified"}</p>
                    <small>
                      {report.startedAt
                        ? `Problem time: ${formatUtcTime(report.startedAt)}${report.endedAt ? ` – ${formatUtcTime(report.endedAt)}` : " · end not recorded"}`
                        : `Occurrence time not recorded · submitted ${formatUtcTime(report.createdAt)}`}
                    </small>
                  </div>
                  <button className="secondary-button" onClick={() => selectReport(report.id)}>Review timeline <ArrowRight size={13} /></button>
                </div>
                {view === "linked" && (
                  <div className="evidence-confirmed-links">
                    <span>Staff-linked evidence · not confirmation of root cause</span>
                    {report.linkedIncidents.map((incident) => (
                      <NavLink key={incident.id} to={`/incidents/${incident.id}`}>
                        {incident.deviceName} · {incident.checkKind.toUpperCase()} · {incident.status} · {formatUtcTime(incident.openedAt)}
                      </NavLink>
                    ))}
                  </div>
                )}
              </article>
            ))}
          </div>
        ) : (
          <EmptyState
            icon={CircleHelp}
            title={view === "review" ? "No reports need review in this range" : "No linked reports in this range"}
            description="Try a wider date range or choose another campus or device."
          />
        )}
        {queueData?.truncated && (
          <p className="evidence-limit-note" role="status">Showing the first 200 reports/incidents and up to 500 candidate incidents. Narrow the date range or select a campus/device to see a smaller set.</p>
        )}
        <p className="evidence-footnote"><ShieldCheck size={14} /> A staff link records an association for review; it does not prove the incident caused the reported problem.</p>
      </section>

      {incidentId && (
        <section className="panel evidence-detail-panel" aria-labelledby="incident-evidence-title">
          {selectedIncident.isLoading ? (
            <div className="panel-loading"><LoaderCircle size={17} className="spin" /> Loading incident evidence</div>
          ) : selectedIncident.isError || !selectedIncident.data?.incident ? (
            <LoadError onRetry={() => void selectedIncident.refetch()} />
          ) : (
            <>
              <div className="panel-heading">
                <div>
                  <p className="eyebrow">Incident evidence · {selectedIncident.data.incident.checkKind.toUpperCase()}</p>
                  <h2 id="incident-evidence-title">{selectedIncident.data.incident.deviceName}</h2>
                  <p>{selectedIncident.data.incident.campusName} · {selectedIncident.data.incident.status} · Opened {formatUtcTime(selectedIncident.data.incident.openedAt)} · Last failure {formatUtcTime(selectedIncident.data.incident.lastFailureAt)}{selectedIncident.data.incident.recoveredAt ? ` · Recovered ${formatUtcTime(selectedIncident.data.incident.recoveredAt)}` : selectedIncident.data.incident.resolvedAt ? ` · Resolved ${formatUtcTime(selectedIncident.data.incident.resolvedAt)}` : " · Ongoing"}</p>
                </div>
                <div className="evidence-detail-actions">
                  <NavLink className="secondary-button" to={`/incidents/${incidentId}`}>Open full incident <ArrowRight size={13} /></NavLink>
                  <button className="text-button" onClick={() => updateUrl({ incidentId: null })}>Close evidence</button>
                </div>
              </div>
              <div className="evidence-detail-records">
                <h3>Related user reports</h3>
                {relatedReports.length ? (
                  <ul className="evidence-suggestion-list">
                    {relatedReports.map((report) => {
                      const suggestion = report.suggestions.find(({ incident: candidate }) => candidate.id === incidentId);
                      const linked = report.linkedIncidents.some(({ id }) => id === incidentId);
                      return (
                        <li key={report.id}>
                          <div>
                            <strong>{report.reference} · {report.subject}</strong>
                            <small>{report.campusName}{report.deviceName ? ` · ${report.deviceName}` : " · Device not specified"}</small>
                            <small>{report.startedAt ? `Reported ${formatUtcTime(report.startedAt)}${report.endedAt ? ` – ${formatUtcTime(report.endedAt)}` : " · end not recorded"}` : `Occurrence time unknown · submitted ${formatUtcTime(report.createdAt)}`}</small>
                            {suggestion && <small>{suggestion.reason}</small>}
                            {linked && <small className="evidence-confirmed-label">Staff-linked for review · not root-cause proof</small>}
                          </div>
                          <NavLink className="secondary-button" to={`/problem-reports/${report.id}`}>Open report <ArrowRight size={13} /></NavLink>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <div className="timeline-empty">
                    {view === "review"
                      ? "No overlapping report suggestion was found. An incident without a report does not mean nobody was affected."
                      : "No staff-linked report was found for this incident."}
                  </div>
                )}
              </div>
              <p className="evidence-footnote"><ShieldCheck size={14} /> Suggested overlaps are review leads; linked records do not establish root cause.</p>
            </>
          )}
        </section>
      )}

      {selectedReportId && (
        <section className="panel evidence-detail-panel" aria-labelledby="evidence-detail-title">
          {detail.isLoading ? (
            <div className="panel-loading"><LoaderCircle size={17} className="spin" /> Loading report evidence</div>
          ) : detail.isError || !detailData ? (
            <LoadError onRetry={() => void detail.refetch()} />
          ) : (
            <>
              <div className="panel-heading">
                <div>
                  <p className="eyebrow">Evidence review · {detailData.report.reference}</p>
                  <h2 id="evidence-detail-title">{detailData.report.subject}</h2>
                  <p>{detailData.report.campusName}{detailData.report.deviceName ? ` · ${detailData.report.deviceName}` : " · Device not specified"} · Submitted {formatUtcTime(detailData.report.createdAt)}</p>
                </div>
                <div className="evidence-detail-actions">
                  <NavLink className="secondary-button" to={`/problem-reports/${detailData.report.id}`}>Open full report <ArrowRight size={13} /></NavLink>
                  {detailData.report.startedAt && (
                    <button className="secondary-button" onClick={() => {
                      const anchor = Date.parse(detailData.report.startedAt!);
                      const end = detailData.report.endedAt ? Date.parse(detailData.report.endedAt) : anchor;
                      const todayUtc = new Date().toISOString().slice(0, 10);
                      const throughDate = new Date(Math.min(end + 24 * 60 * 60_000, Date.now())).toISOString().slice(0, 10);
                      const fromDate = new Date(anchor - 24 * 60 * 60_000).toISOString().slice(0, 10);
                      updateUrl({
                        from: fromDate,
                        through: throughDate > todayUtc ? todayUtc : throughDate,
                        campusId: detailData.report.campusId,
                        deviceId: detailData.report.deviceId,
                      });
                    }}>Zoom to problem</button>
                  )}
                  <button className="text-button" onClick={() => updateUrl({ reportId: null })}>Close evidence</button>
                </div>
              </div>
              {!detailData.report.startedAt && (
                <div className="evidence-time-uncertain" role="note">
                  <Clock3 size={15} /> No problem occurrence time was recorded. Submission time is shown for context only and is not treated as the time the issue happened.
                </div>
              )}
              {detailData.window && (
                <>
                  <p className="evidence-window-note">{detailData.window.note} All times below are UTC.</p>
                  <EvidenceTimeline evidence={detailData} />
                </>
              )}
              <p className="evidence-footnote"><ShieldCheck size={14} /> Missing observations are shown as gaps; they are not reported as healthy or zero latency.</p>
            </>
          )}
        </section>
      )}
    </>
  );
}

function EvidenceTimeline({ evidence }: { evidence: ProblemReportEvidence }) {
  const { report, window, history, incidents } = evidence;
  if (!window) return null;
  const from = Date.parse(window.from);
  const through = Date.parse(window.through);
  const duration = Math.max(1, through - from);
  const bucketSeconds = evidence.bucketSeconds ?? (
    history.length > 1
      ? Math.max(1, (Date.parse(history[1]!.bucketStart) - Date.parse(history[0]!.bucketStart)) / 1_000)
      : 300
  );
  const xAt = (value: string) => Math.max(0, Math.min(100, ((Date.parse(value) - from) / duration) * 100));
  const eventEnd = (incident: ProblemReportIncidentLink) =>
    incident.recoveredAt ?? incident.resolvedAt ?? window.through;
  const reportStart = report.startedAt ? xAt(report.startedAt) : 0;
  const reportEnd = report.endedAt
    ? xAt(report.endedAt)
    : Math.min(100, xAt(report.startedAt!) + (30 * 60_000 / duration) * 100);

  return (
    <div className="evidence-timeline" role="group" aria-label="Aligned problem report and monitoring evidence timeline">
      <div className="evidence-timeline-axis"><span>{formatUtcTime(window.from)}</span><span>{formatUtcTime(window.through)}</span></div>
      <div className="evidence-track">
        <div className="evidence-track-label"><strong>Check observations</strong><small>Failure, unknown and empty buckets stay distinct</small></div>
        <div className="evidence-track-line">
          {history.map((bucket) => {
            const left = xAt(bucket.bucketStart);
            const width = Math.max(0.35, (bucket.sampleCount > 0 ? 0.75 : 0.5) * 100 * bucketSeconds / duration);
            const state = bucket.sampleCount === 0
              ? "gap"
              : bucket.failureSamples > 0
                ? "failure"
                : bucket.unknownSamples > 0
                  ? "unknown"
                  : "success";
            return <span
              key={bucket.bucketStart}
              className={`evidence-observation evidence-observation-${state}`}
              style={{ left: `${left}%`, width: `${Math.min(width, 2)}%` }}
              title={`${formatUtcTime(bucket.bucketStart)} · ${bucket.sampleCount === 0 ? "No observations" : `${bucket.successSamples} success, ${bucket.failureSamples} failure, ${bucket.unknownSamples} unknown`}`}
            />;
          })}
        </div>
      </div>
      <div className="evidence-track">
        <div className="evidence-track-label"><strong>Confirmed incidents</strong><small>Based on monitoring state transitions</small></div>
        <div className="evidence-track-line">
          {incidents.map(({ incident, linked, dismissed }) => {
            const left = xAt(incident.openedAt);
            const right = xAt(eventEnd(incident));
            const span = Math.max(0.6, right - left);
            return <span
              key={incident.id}
              className={`evidence-incident-span${linked ? " is-linked" : dismissed ? " is-dismissed" : ""}`}
              style={{ left: `${left}%`, width: `${Math.min(span, 100 - left)}%` }}
              title={`${linked ? "Staff-linked" : dismissed ? "Suggestion dismissed" : "Suggested"} · ${incident.deviceName} · ${formatUtcTime(incident.openedAt)}–${formatUtcTime(eventEnd(incident))}`}
            />;
          })}
        </div>
      </div>
      <div className="evidence-track">
        <div className="evidence-track-label">
          <strong>Reported problem</strong>
          <small>{report.endedAt ? "User-reported occurrence period" : "Start known · 30-minute review window only"}</small>
        </div>
        <div className="evidence-track-line evidence-report-track">
          {report.endedAt ? (
            <span className="evidence-reported-span" style={{ left: `${reportStart}%`, width: `${Math.max(0.6, reportEnd - reportStart)}%` }} title={`Reported ${formatUtcTime(report.startedAt)}–${formatUtcTime(report.endedAt)}`} />
          ) : (
            <>
              <span className="evidence-reported-window" style={{ left: `${reportStart}%`, width: `${Math.max(0.6, reportEnd - reportStart)}%` }} title="Estimated review window after known start; actual problem duration not recorded" />
              <span className="evidence-reported-start" style={{ left: `${reportStart}%` }} title={`Reported start ${formatUtcTime(report.startedAt)}`} />
            </>
          )}
        </div>
      </div>
      <div className="history-chart-legend evidence-timeline-legend">
        <span><i className="legend-success" /> Successful samples</span>
        <span><i className="legend-failure" /> Failed samples/incidents</span>
        <span><i className="legend-dismissed" /> Dismissed suggestion</span>
        <span><i className="legend-unknown" /> Unknown result</span>
        <span><i className="legend-gap" /> Collection gap</span>
      </div>
    </div>
  );
}

function DiagnosticsPage() {
  const readiness = useQuery({
    queryKey: ["diagnostics-readiness"],
    queryFn: async () => {
      const response = await fetch("/readyz");
      const data = await response.json();
      return { status: response.status, data };
    },
    refetchInterval: 15_000,
  });
  const overview = useQuery({ queryKey: ["overview"], queryFn: () => api<Overview>("/overview"), retry: false });

  return (
    <>
      <PageHeading eyebrow="Operations" title="Diagnostics" description="Service readiness, worker health and check freshness." action={<button className="secondary-button" onClick={() => void Promise.all([readiness.refetch(), overview.refetch()])}><RefreshCw size={15} /> Refresh</button>} />
      <section className="diagnostics-grid">
        <DiagnosticCard title="API process" subtitle="HTTP liveness endpoint" status="online" detail="API process is responding" icon={Globe2} />
        <DiagnosticCard title="PostgreSQL" subtitle="Database-backed readiness" status={readiness.data?.status === 200 ? "online" : "unknown"} detail={readiness.data?.status === 200 ? "Connection is ready" : "Database connection unavailable"} icon={HardDrive} />
        <DiagnosticCard title="Monitoring worker" subtitle="Last reported heartbeat" status={overview.data?.worker.status ?? "unknown"} detail={formatTime(overview.data?.worker.heartbeatAt ?? null)} icon={Cpu} />
      </section>
      <section className="panel diagnostic-note-panel"><div className="diagnostic-note-icon"><ShieldCheck size={18} /></div><div><h2>Collection gaps remain visible</h2><p>Diagnostics do not convert a missing worker heartbeat or stale observation into a target failure.</p></div></section>
    </>
  );
}

function DiagnosticCard({
  title,
  subtitle,
  status,
  detail,
  icon: Icon,
}: {
  title: string;
  subtitle: string;
  status: string;
  detail: string;
  icon: typeof Activity;
}) {
  return (
    <section className="panel diagnostic-card">
      <div className="diagnostic-card-top"><div className="device-type-icon"><Icon size={17} /></div><HealthPill state={status === "online" ? "online" : "unknown"} /></div>
      <h2>{title}</h2><p>{subtitle}</p>
      <div className="diagnostic-card-detail">{detail}</div>
    </section>
  );
}

function SettingsPage({ user }: { user: User }) {
  const campuses = useQuery({
    queryKey: ["campuses"],
    queryFn: () => api<{ campuses: Campus[] }>("/campuses"),
    retry: false,
  });
  const canManageCampuses = user.role === "network_admin" || user.role === "system_admin";
  const [editorCampus, setEditorCampus] = useState<Campus | null | undefined>(undefined);
  const campusList = campuses.data?.campuses ?? [];
  const roleLabel = user.role.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());

  return (
    <>
      <PageHeading
        eyebrow="Workspace"
        title="Settings"
        description="Manage campus details and review your workspace access."
      />
      <div className="settings-layout">
        <section className="panel settings-campus-panel" aria-labelledby="settings-campus-heading">
          <div className="panel-heading">
            <div>
              <h2 id="settings-campus-heading">Campus directory</h2>
              <p>Campus names, URL slugs and local time zones used across the workspace.</p>
            </div>
            <div className="settings-campus-actions">
              <span className="settings-campus-count">
                {campuses.data
                  ? `${campusList.length} ${campusList.length === 1 ? "campus" : "campuses"}`
                  : "Campus list"}
              </span>
              {canManageCampuses && (
                <button className="primary-button" onClick={() => setEditorCampus(null)}>
                  <Plus size={15} /> Add campus
                </button>
              )}
            </div>
          </div>

          {campuses.isLoading ? (
            <div className="panel-loading"><LoaderCircle size={16} className="spin" /> Loading campuses</div>
          ) : campuses.isError ? (
            <LoadError onRetry={() => void campuses.refetch()} />
          ) : campusList.length === 0 ? (
            <EmptyState
              icon={MapPin}
              title="No campuses yet"
              description={canManageCampuses
                ? "Add a campus to make it available in device inventory and problem reports."
                : "No campuses have been configured. Ask a network administrator to add one."}
            />
          ) : (
            <ul className="campus-settings-list">
              {campusList.map((campus) => (
                <li className="campus-settings-row" key={campus.id}>
                  <div className="campus-settings-identity">
                    <span className="campus-settings-icon"><MapPin size={17} /></span>
                    <span className="campus-settings-name">
                      <strong>{campus.name}</strong>
                      <small>/{campus.slug}</small>
                    </span>
                  </div>
                  <div className="campus-settings-timezone">
                    <span>Time zone</span>
                    <strong>{campus.timezone}</strong>
                  </div>
                  {canManageCampuses && (
                    <button
                      className="secondary-button settings-edit-button"
                      aria-label={`Edit ${campus.name}`}
                      onClick={() => setEditorCampus(campus)}
                    >
                      <Pencil size={14} /> Edit
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="panel settings-access-panel" aria-labelledby="settings-access-heading">
          <div className="panel-heading">
            <div>
              <h2 id="settings-access-heading">Workspace access</h2>
              <p>Permissions are determined by your account role.</p>
            </div>
            <LockKeyhole size={17} className="timeline-heading-icon" aria-hidden="true" />
          </div>
          <dl className="settings-access-facts">
            <div><dt>Signed in as</dt><dd>{user.username}</dd></div>
            <div><dt>Role</dt><dd>{roleLabel}</dd></div>
            <div><dt>Campus visibility</dt><dd>All campuses</dd></div>
          </dl>
          <p className="settings-access-note">
            {canManageCampuses
              ? "You can create and edit campus details. Account provisioning and role changes are controlled outside this workspace."
              : "You can view campus details. Campus changes are restricted to network administrators."}
          </p>
        </section>
      </div>

      {editorCampus !== undefined && (
        <CampusEditorModal
          campus={editorCampus}
          onClose={() => setEditorCampus(undefined)}
          onSaved={() => setEditorCampus(undefined)}
        />
      )}
    </>
  );
}

function CampusEditorModal({
  campus,
  onClose,
  onSaved,
}: {
  campus: Campus | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(campus?.name ?? "");
  const [slug, setSlug] = useState(campus?.slug ?? "");
  const [timezone, setTimezone] = useState(
    campus?.timezone ?? (Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"),
  );
  const [slugEdited, setSlugEdited] = useState(Boolean(campus));
  const [error, setError] = useState("");
  const saveCampus = useMutation({
    mutationFn: () => api<Campus>(
      campus ? `/campuses/${campus.id}` : "/campuses",
      {
        method: campus ? "PATCH" : "POST",
        body: JSON.stringify({ name: name.trim(), slug: slug.trim().toLowerCase(), timezone: timezone.trim() }),
      },
    ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["campuses"] });
      onSaved();
    },
    onError: (requestError) => {
      setError(requestError instanceof Error ? requestError.message : "Could not save this campus");
    },
  });
  const dialogRef = useModalAccessibility(() => {
    if (!saveCampus.isPending) onClose();
  });

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (!name.trim()) {
      setError("Enter a campus name.");
      return;
    }
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug.trim().toLowerCase())) {
      setError("Use a URL slug with lowercase letters, numbers and single hyphens.");
      return;
    }
    if (!isValidTimeZone(timezone.trim())) {
      setError("Enter a valid IANA time zone, such as UTC or Europe/London.");
      return;
    }
    saveCampus.mutate();
  }

  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section
        ref={dialogRef}
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="campus-editor-title"
        aria-describedby="campus-editor-intro"
        aria-busy={saveCampus.isPending}
        tabIndex={-1}
      >
        <div className="modal-heading">
          <div>
            <p className="eyebrow">Campus directory</p>
            <h2 id="campus-editor-title">{campus ? "Edit campus" : "Add a campus"}</h2>
          </div>
          <button className="icon-button" aria-label="Close dialog" onClick={onClose} disabled={saveCampus.isPending}>
            <X size={18} />
          </button>
        </div>
        <p className="modal-intro" id="campus-editor-intro">
          Keep the campus name, URL slug and time zone consistent for inventory and support workflows.
        </p>
        <form className="modal-form campus-editor-form" onSubmit={submit}>
          <label htmlFor="campus-name">Campus name <span>Required</span></label>
          <input
            id="campus-name"
            autoFocus
            autoComplete="organization"
            required
            maxLength={120}
            value={name}
            onChange={(event) => {
              const value = event.target.value;
              setName(value);
              if (!slugEdited) setSlug(slugFromCampusName(value));
            }}
            placeholder="North Campus"
          />
          <label htmlFor="campus-slug">URL slug <span>Required</span></label>
          <input
            id="campus-slug"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            required
            maxLength={80}
            pattern="[a-z0-9]+(?:-[a-z0-9]+)*"
            value={slug}
            onChange={(event) => {
              setSlugEdited(true);
              setSlug(event.target.value);
            }}
            aria-describedby="campus-slug-help"
            placeholder="north-campus"
          />
          <p className="field-help" id="campus-slug-help">Lowercase letters, numbers and hyphens only.</p>
          <label htmlFor="campus-timezone">Time zone <span>Required</span></label>
          <input
            id="campus-timezone"
            list="campus-timezone-options"
            required
            maxLength={80}
            value={timezone}
            onChange={(event) => setTimezone(event.target.value)}
            aria-describedby="campus-timezone-help"
            placeholder="Europe/London"
          />
          <datalist id="campus-timezone-options">
            <option value="UTC" />
            <option value="America/New_York" />
            <option value="America/Chicago" />
            <option value="America/Denver" />
            <option value="America/Los_Angeles" />
            <option value="Europe/London" />
            <option value="Europe/Paris" />
            <option value="Asia/Tokyo" />
            <option value="Asia/Singapore" />
            <option value="Australia/Sydney" />
          </datalist>
          <p className="field-help" id="campus-timezone-help">Use a valid IANA time zone. Reports continue to use UTC.</p>
          {error && <div className="inline-alert" role="alert"><TriangleAlert size={15} /> {error}</div>}
          <div className="modal-actions">
            <button type="button" className="secondary-button" onClick={onClose} disabled={saveCampus.isPending}>Cancel</button>
            <button className="primary-button" type="submit" disabled={saveCampus.isPending}>
              {saveCampus.isPending
                ? <LoaderCircle size={15} className="spin" />
                : campus ? <Check size={15} /> : <Plus size={15} />}
              {saveCampus.isPending ? "Saving…" : campus ? "Save changes" : "Add campus"}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}

function EmptyState({
  icon: Icon,
  title,
  description,
  action,
}: {
  icon: typeof Activity;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="empty-state">
      <div className="empty-icon"><Icon size={20} /></div>
      <h3>{title}</h3>
      <p>{description}</p>
      {action}
    </div>
  );
}

function LoadError({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="load-error" role="alert">
      <div className="error-icon"><TriangleAlert size={17} /></div>
      <div><strong>Could not load workspace data</strong><p>Check the API and database connection, then retry.</p></div>
      <button className="secondary-button" onClick={onRetry}><RefreshCw size={14} /> Retry</button>
    </div>
  );
}

function createClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 10_000,
        refetchOnWindowFocus: false,
      },
    },
  });
}

function Root() {
  const client = useMemo(createClient, []);
  return (
    <QueryClientProvider client={client}>
      <BrowserRouter><App /></BrowserRouter>
    </QueryClientProvider>
  );
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode><Root /></React.StrictMode>,
);
