CREATE SEQUENCE problem_report_reference_seq;

CREATE TABLE problem_report_priorities (
  key text PRIMARY KEY,
  label text NOT NULL,
  response_minutes integer NOT NULL CHECK (response_minutes > 0),
  resolution_hours integer NOT NULL CHECK (resolution_hours > 0),
  sort_order integer NOT NULL UNIQUE
);

INSERT INTO problem_report_priorities (key, label, response_minutes, resolution_hours, sort_order)
VALUES
  ('urgent', 'Urgent', 30, 4, 1),
  ('high', 'High', 60, 8, 2),
  ('normal', 'Normal', 240, 24, 3),
  ('low', 'Low', 480, 48, 4);

CREATE TABLE problem_report_categories (
  key text PRIMARY KEY,
  label text NOT NULL,
  default_priority text NOT NULL REFERENCES problem_report_priorities(key),
  sort_order integer NOT NULL UNIQUE
);

INSERT INTO problem_report_categories (key, label, default_priority, sort_order)
VALUES
  ('connectivity', 'Connectivity', 'high', 1),
  ('coverage', 'Coverage', 'normal', 2),
  ('speed', 'Speed', 'normal', 3),
  ('access', 'Access and login', 'high', 4),
  ('device', 'Device', 'low', 5),
  ('other', 'Other', 'normal', 6);

CREATE TABLE problem_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference text NOT NULL UNIQUE,
  reporter_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  subject text NOT NULL CHECK (char_length(subject) BETWEEN 1 AND 160),
  description text NOT NULL CHECK (char_length(description) BETWEEN 1 AND 4000),
  category_key text NOT NULL REFERENCES problem_report_categories(key),
  campus_id uuid NOT NULL REFERENCES campuses(id) ON DELETE RESTRICT,
  device_id uuid REFERENCES devices(id) ON DELETE SET NULL,
  state text NOT NULL DEFAULT 'open'
    CHECK (state IN ('open', 'assigned', 'in_progress', 'waiting_reporter', 'awaiting_verification', 'resolved')),
  priority_key text NOT NULL REFERENCES problem_report_priorities(key),
  assigned_to uuid REFERENCES users(id) ON DELETE SET NULL,
  started_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  first_response_at timestamptz,
  response_due_at timestamptz NOT NULL,
  resolution_due_at timestamptz NOT NULL
);

CREATE INDEX problem_reports_reporter_idx ON problem_reports(reporter_id, created_at DESC);
CREATE INDEX problem_reports_queue_idx ON problem_reports(state, updated_at DESC);
CREATE INDEX problem_reports_priority_idx ON problem_reports(priority_key, created_at DESC);
CREATE INDEX problem_reports_response_due_idx
  ON problem_reports(response_due_at)
  WHERE resolved_at IS NULL AND first_response_at IS NULL;
CREATE INDEX problem_reports_resolution_due_idx
  ON problem_reports(resolution_due_at)
  WHERE resolved_at IS NULL;

CREATE TABLE problem_report_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id uuid NOT NULL REFERENCES problem_reports(id) ON DELETE CASCADE,
  author_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 4000),
  internal boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX problem_report_messages_report_idx
  ON problem_report_messages(report_id, created_at, id);

CREATE TABLE problem_report_incidents (
  report_id uuid NOT NULL REFERENCES problem_reports(id) ON DELETE CASCADE,
  incident_id uuid NOT NULL REFERENCES incidents(id) ON DELETE RESTRICT,
  linked_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (report_id, incident_id)
);

CREATE INDEX problem_report_incidents_incident_idx
  ON problem_report_incidents(incident_id);
