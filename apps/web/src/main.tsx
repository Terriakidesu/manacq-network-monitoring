import React, { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  BrowserRouter,
  NavLink,
  Navigate,
  Route,
  Routes,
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
  EthernetPort,
  FileBarChart,
  Gauge,
  Globe2,
  HardDrive,
  LayoutDashboard,
  LoaderCircle,
  LogOut,
  Menu,
  Network,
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
            <span className="brand-name">manacq</span>
            <span className="brand-caption">NETWORK OPERATIONS</span>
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
        <p className="nav-heading">MONITOR</p>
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
            <p className="nav-heading nav-heading-lower">MANAGE</p>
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
            <Route path="/devices" element={staff ? <DevicesPage /> : <Navigate to="/overview" replace />} />
            <Route path="/devices/:deviceId" element={staff ? <DevicePage /> : <Navigate to="/overview" replace />} />
            <Route path="/incidents" element={staff ? <IncidentsPage /> : <Navigate to="/overview" replace />} />
            <Route path="/incidents/:incidentId" element={staff ? <IncidentDetailPage /> : <Navigate to="/overview" replace />} />
            <Route path="/problem-reports" element={<PlaceholderPage title="Problem reports" icon={CircleHelp} />} />
            <Route path="/reports" element={staff ? <PlaceholderPage title="Monitoring reports" icon={FileBarChart} /> : <Navigate to="/overview" replace />} />
            <Route path="/diagnostics" element={staff ? <DiagnosticsPage /> : <Navigate to="/overview" replace />} />
            <Route path="/settings" element={staff ? <PlaceholderPage title="Settings" icon={Settings} /> : <Navigate to="/overview" replace />} />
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
        <span className="brand-name">manacq</span>
      </div>
      <div className="login-card">
        <div className="login-icon"><ShieldCheck size={22} /></div>
        <p className="eyebrow">NETWORK OPERATIONS</p>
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
        eyebrow="OVERVIEW"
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
            {staff && <button className="text-button" onClick={() => window.location.assign("/devices")}>
              View devices <ArrowRight size={14} />
            </button>}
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

function DevicesPage() {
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
        eyebrow="INVENTORY"
        title="Devices"
        description="Register network equipment and configure the checks that measure it."
        action={<button className="primary-button" onClick={() => setModalOpen(true)}><Plus size={16} /> Add device</button>}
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
            description={search ? "Try another name, location or campus." : "Start with a campus device. Checks use approved network targets only."}
            action={!search ? <button className="secondary-button" onClick={() => setModalOpen(true)}><Plus size={15} /> Register first device</button> : undefined}
          />
        ) : (
          <DeviceTable devices={visibleDevices} />
        )}
      </section>
      <p className="data-footnote"><ShieldCheck size={14} /> Only approved hostnames and ports can be monitored.</p>
      {modalOpen && (
        <DeviceModal
          onClose={() => setModalOpen(false)}
          onCreated={async () => {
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

function DeviceModal({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const campuses = useQuery({
    queryKey: ["campuses"],
    queryFn: () => api<{ campuses: Campus[] }>("/campuses"),
  });
  const [campusId, setCampusId] = useState("");
  const [name, setName] = useState("");
  const [hostname, setHostname] = useState("");
  const [location, setLocation] = useState("");
  const [model, setModel] = useState("");
  const [fixture, setFixture] = useState(false);
  const [newCampus, setNewCampus] = useState(false);
  const [campusName, setCampusName] = useState("");
  const [error, setError] = useState("");
  const queryClient = useQueryClient();
  const create = useMutation({
    mutationFn: async () => {
      let selectedCampusId = campusId;
      if (newCampus) {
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
      return await api<Device>("/devices", {
        method: "POST",
        body: JSON.stringify({ campusId: selectedCampusId, name, hostname, location, model, fixture }),
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["campuses"] });
      onCreated();
    },
    onError: (requestError) => setError(requestError instanceof Error ? requestError.message : "Could not save this device"),
  });

  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="device-modal-title">
        <div className="modal-heading">
          <div><p className="eyebrow">INVENTORY</p><h2 id="device-modal-title">Add a device</h2></div>
          <button className="icon-button" aria-label="Close dialog" onClick={onClose}><X size={18} /></button>
        </div>
        <p className="modal-intro">Start with the equipment identity. Monitoring checks can be added next.</p>
        <form
          className="modal-form"
          onSubmit={(event) => {
            event.preventDefault();
            setError("");
            create.mutate();
          }}
        >
          <label htmlFor="device-name">Device name <span>Required</span></label>
          <input id="device-name" autoFocus required maxLength={120} value={name} onChange={(event) => setName(event.target.value)} placeholder="Main library switch" />
          <label htmlFor="device-host">Hostname or approved address <span>Required</span></label>
          <input id="device-host" required maxLength={253} value={hostname} onChange={(event) => setHostname(event.target.value)} placeholder="switch-01.campus.local" />
          <div className="form-two-columns">
            <div>
              <label htmlFor="device-campus">Campus <span>Required</span></label>
              {newCampus ? (
                <div className="input-with-action">
                  <input id="device-campus" required value={campusName} onChange={(event) => setCampusName(event.target.value)} placeholder="North Campus" />
                  <button type="button" className="icon-button" aria-label="Choose existing campus" onClick={() => setNewCampus(false)}><X size={15} /></button>
                </div>
              ) : (
                <select
                  id="device-campus"
                  required
                  value={campusId}
                  onChange={(event) => setCampusId(event.target.value)}
                  disabled={campuses.isLoading || !campuses.data?.campuses.length}
                >
                  <option value="">{campuses.data?.campuses.length ? "Select a campus" : "No campuses yet"}</option>
                  {campuses.data?.campuses.map((campus) => <option key={campus.id} value={campus.id}>{campus.name}</option>)}
                </select>
              )}
              {!newCampus && (
                <button className="inline-link" type="button" onClick={() => setNewCampus(true)}>
                  <Plus size={13} /> Create a campus
                </button>
              )}
            </div>
            <div>
              <label htmlFor="device-location">Location</label>
              <input id="device-location" maxLength={160} value={location} onChange={(event) => setLocation(event.target.value)} placeholder="Building A · Level 2" />
            </div>
          </div>
          <label htmlFor="device-model">Model <span>Optional</span></label>
          <input id="device-model" maxLength={120} value={model} onChange={(event) => setModel(event.target.value)} placeholder="Model or manufacturer" />
          <label className="check-option">
            <input type="checkbox" checked={fixture} onChange={(event) => setFixture(event.target.checked)} />
            <span><strong>Fixture equipment</strong><small>Mark a controlled test target clearly in the inventory.</small></span>
          </label>
          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="modal-actions">
            <button type="button" className="secondary-button" onClick={onClose}>Cancel</button>
            <button type="submit" className="primary-button" disabled={create.isPending || campuses.isLoading}>
              {create.isPending ? <LoaderCircle size={16} className="spin" /> : <Plus size={16} />}
              Save device
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}

function DevicePage() {
  const { deviceId = "" } = useParams();
  const [addCheckOpen, setAddCheckOpen] = useState(false);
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

  const checkRows = checks.data?.checks ?? [];
  const checkedAt = new Date();
  return (
    <>
      <div className="back-link-row"><NavLink to="/devices"><ChevronLeft size={15} /> All devices</NavLink><span>/</span><span>{device.campusName}</span></div>
      <PageHeading
        eyebrow={device.campusName.toUpperCase()}
        title={device.name}
        description={`${device.hostname}${device.location ? ` · ${device.location}` : ""}`}
        action={<HealthPill state={device.health} />}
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
          <button className="secondary-button" onClick={() => setAddCheckOpen(true)}><Plus size={15} /> Add check</button>
        </div>
        {checks.isLoading ? (
          <div className="panel-loading"><LoaderCircle size={18} className="spin" /> Loading checks</div>
        ) : checks.isError ? (
          <LoadError onRetry={() => void checks.refetch()} />
        ) : checkRows.length === 0 ? (
          <EmptyState icon={Activity} title="No checks configured" description="Add a TCP, HTTP, DNS or SNMP check to start collecting actual observations." action={<button className="secondary-button" onClick={() => setAddCheckOpen(true)}><Plus size={15} /> Configure first check</button>} />
        ) : (
          <div className="check-list">
            {checkRows.map((check) => {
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
                    <div className="check-title-row"><strong>{check.kind.toUpperCase()} check</strong><HealthPill state={result} /></div>
                    <span className="check-target">{String(check.target.host)}{check.target.port ? `:${String(check.target.port)}` : ""}</span>
                    <span className="check-meta">Every {check.intervalSeconds}s · {freshness === "stale" ? "Stale · " : ""}Last observed {timeAgo(check.lastObservedAt)}</span>
                    {check.detail && <span className="check-detail">{check.detail}</span>}
                    {run && <span className={`run-status run-${run.status}`} role="status">
                      {run.status === "queued" || run.status === "running" ? <LoaderCircle size={13} className="spin" /> : run.result === "success" ? <Check size={13} /> : <AlertTriangle size={13} />}
                      {run.status === "completed" ? `Manual run ${run.result}` : run.status === "failed" ? "Collector error" : `Manual run ${run.status}`}
                      {run.latencyMs !== null ? ` · ${run.latencyMs} ms` : ""}
                    </span>}
                  </div>
                  <div className="check-result">
                    {check.latencyMs !== null && <strong>{check.latencyMs}<small> ms</small></strong>}
                    <span>{check.value ? `${check.value} ${check.unit ?? ""}` : "No value"}</span>
                  </div>
                  <button
                    className="secondary-button run-button"
                    onClick={() => runCheck.mutate(check.id)}
                    disabled={runCheck.isPending || Boolean(run && ["queued", "running"].includes(run.status))}
                  >
                    {runCheck.isPending ? <LoaderCircle size={14} className="spin" /> : <Activity size={14} />}
                    Run now
                  </button>
                </article>
              );
            })}
          </div>
        )}
        {runCheck.isError && <p className="form-error run-error" role="alert">{runCheck.error.message}</p>}
      </section>
      <section className="panel history-panel">
        <div className="panel-heading"><div><h2>Observation history</h2><p>Recorded results over time</p></div></div>
        <div className="history-empty"><div className="history-chart-placeholder" aria-hidden="true" />
          <div className="history-empty-copy"><Clock3 size={16} /><span>Observation history is not available in this initial slice. Latest results are shown above.</span></div>
        </div>
      </section>
      {addCheckOpen && <AddCheckModal device={device} onClose={() => setAddCheckOpen(false)} onCreated={async () => {
        setAddCheckOpen(false);
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ["checks", deviceId] }),
          queryClient.invalidateQueries({ queryKey: ["overview"] }),
        ]);
      }} />}
    </>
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
        eyebrow="OPERATIONS"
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
  return (
    <>
      <div className="back-link-row"><NavLink to="/incidents"><ChevronLeft size={15} /> All incidents</NavLink><span>/</span><span>{item.campusName}</span></div>
      <PageHeading
        eyebrow={`${item.campusName.toUpperCase()} · ${item.checkKind.toUpperCase()} CHECK`}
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

function CheckKindIcon({ kind }: { kind: Check["kind"] }) {
  if (kind === "dns") return <Globe2 size={17} />;
  if (kind === "http") return <Activity size={17} />;
  if (kind === "snmp") return <Gauge size={17} />;
  return <EthernetPort size={17} />;
}

function AddCheckModal({ device, onClose, onCreated }: { device: Device; onClose: () => void; onCreated: () => void }) {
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
      <section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="check-modal-title">
        <div className="modal-heading"><div><p className="eyebrow">MONITORING</p><h2 id="check-modal-title">Configure a check</h2></div><button className="icon-button" aria-label="Close dialog" onClick={onClose}><X size={18} /></button></div>
        <p className="modal-intro">Targets must match the approved probe host and port lists.</p>
        <form className="modal-form" onSubmit={(event) => { event.preventDefault(); setError(""); createCheck.mutate(); }}>
          <label htmlFor="check-kind">Check type</label>
          <select id="check-kind" value={kind} onChange={(event) => changeKind(event.target.value as Check["kind"])}>
            <option value="tcp">TCP reachability</option><option value="http">HTTP response</option><option value="dns">DNS resolution</option><option value="snmp">SNMPv2c value</option>
          </select>
          <label htmlFor="check-host">{kind === "dns" ? "Hostname to resolve" : kind === "http" ? "Approved hostname or URL" : "Approved host"}</label>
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
      <PageHeading eyebrow="OPERATIONS" title="Diagnostics" description="Service readiness, worker health and check freshness." action={<button className="secondary-button" onClick={() => void Promise.all([readiness.refetch(), overview.refetch()])}><RefreshCw size={15} /> Refresh</button>} />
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

function PlaceholderPage({ title, icon: Icon }: { title: string; icon: typeof Activity }) {
  return (
    <>
      <PageHeading eyebrow="NETWORK OPERATIONS" title={title} description="Tools for keeping your campus network reliable." />
      <section className="panel coming-soon-panel">
        <div className="coming-soon-icon"><Icon size={21} /></div>
        <p className="eyebrow">MIGRATION IN PROGRESS</p>
        <h2>This workspace is being built</h2>
        <p>This area will be enabled as its end-to-end API, permissions and data workflows are ready.</p>
        <p className="coming-soon-note">No placeholder records or monitoring results are displayed.</p>
      </section>
    </>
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
      <div><strong>Could not load monitoring data</strong><p>Check the API and database connection, then retry.</p></div>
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
