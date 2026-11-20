CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  username text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  role text NOT NULL CHECK (role IN ('reporter', 'agent', 'network_admin', 'system_admin')),
  disabled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
  token_hash char(64) PRIMARY KEY,
  csrf_hash char(64) NOT NULL,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_user_id_idx ON sessions(user_id);
CREATE INDEX sessions_expiry_idx ON sessions(expires_at);

CREATE TABLE campuses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text NOT NULL UNIQUE,
  timezone text NOT NULL DEFAULT 'UTC',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campus_id uuid NOT NULL REFERENCES campuses(id) ON DELETE RESTRICT,
  name text NOT NULL,
  hostname text NOT NULL,
  location text NOT NULL DEFAULT '',
  model text NOT NULL DEFAULT '',
  is_fixture boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX devices_campus_id_idx ON devices(campus_id);

CREATE TABLE checks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  device_id uuid NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('tcp', 'http', 'dns', 'snmp')),
  target jsonb NOT NULL,
  interval_seconds integer NOT NULL DEFAULT 60 CHECK (interval_seconds BETWEEN 10 AND 86400),
  timeout_ms integer NOT NULL DEFAULT 3000 CHECK (timeout_ms BETWEEN 100 AND 30000),
  failure_threshold integer NOT NULL DEFAULT 3 CHECK (failure_threshold BETWEEN 1 AND 100),
  recovery_threshold integer NOT NULL DEFAULT 1 CHECK (recovery_threshold BETWEEN 1 AND 100),
  auto_resolve_seconds integer NOT NULL DEFAULT 300 CHECK (auto_resolve_seconds BETWEEN 0 AND 604800),
  enabled boolean NOT NULL DEFAULT true,
  next_due_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX checks_device_id_idx ON checks(device_id);
CREATE INDEX checks_due_idx ON checks(next_due_at) WHERE enabled;

CREATE TABLE check_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  check_id uuid NOT NULL REFERENCES checks(id) ON DELETE CASCADE,
  requested_by uuid REFERENCES users(id) ON DELETE SET NULL,
  source text NOT NULL CHECK (source IN ('scheduled', 'manual')),
  status text NOT NULL CHECK (status IN ('queued', 'running', 'completed', 'failed')),
  attempts integer NOT NULL DEFAULT 0,
  queued_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  completed_at timestamptz,
  lease_expires_at timestamptz,
  error_code text
);
CREATE INDEX check_runs_queue_idx ON check_runs(queued_at) WHERE status = 'queued';
CREATE INDEX check_runs_check_id_idx ON check_runs(check_id, queued_at DESC);
CREATE UNIQUE INDEX check_runs_one_active_per_check_idx
  ON check_runs(check_id) WHERE status IN ('queued', 'running');

CREATE TABLE observations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  check_id uuid NOT NULL REFERENCES checks(id) ON DELETE CASCADE,
  run_id uuid NOT NULL UNIQUE REFERENCES check_runs(id) ON DELETE CASCADE,
  observed_at timestamptz NOT NULL,
  result text NOT NULL CHECK (result IN ('success', 'failure', 'unknown')),
  latency_ms integer CHECK (latency_ms IS NULL OR latency_ms >= 0),
  value_text text,
  unit text,
  detail text,
  source text NOT NULL CHECK (source IN ('scheduled', 'manual'))
);
CREATE INDEX observations_check_time_idx ON observations(check_id, observed_at DESC);

CREATE TABLE incidents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  check_id uuid NOT NULL REFERENCES checks(id) ON DELETE RESTRICT,
  status text NOT NULL CHECK (status IN ('open', 'acknowledged', 'recovered', 'resolved')),
  opened_at timestamptz NOT NULL DEFAULT now(),
  acknowledged_at timestamptz,
  acknowledged_by uuid REFERENCES users(id) ON DELETE SET NULL,
  recovered_at timestamptz,
  resolved_at timestamptz,
  last_failure_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX incidents_one_active_per_check_idx
  ON incidents(check_id) WHERE status IN ('open', 'acknowledged', 'recovered');

CREATE TABLE incident_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  incident_id uuid NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  actor_id uuid REFERENCES users(id) ON DELETE SET NULL,
  event_type text NOT NULL,
  detail text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX incident_events_incident_idx ON incident_events(incident_id, created_at);

CREATE TABLE worker_heartbeat (
  worker_id text PRIMARY KEY,
  started_at timestamptz NOT NULL,
  heartbeat_at timestamptz NOT NULL,
  last_successful_cycle_at timestamptz
);

CREATE TABLE audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid REFERENCES users(id) ON DELETE SET NULL,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_log_created_at_idx ON audit_log(created_at DESC);
