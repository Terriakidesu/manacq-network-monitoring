ALTER TABLE problem_reports
  ADD COLUMN ended_at timestamptz,
  ADD CONSTRAINT problem_reports_occurrence_window_check
    CHECK (ended_at IS NULL OR (started_at IS NOT NULL AND ended_at > started_at));

CREATE INDEX problem_reports_started_at_idx ON problem_reports(started_at);
CREATE INDEX incidents_opened_at_idx ON incidents(opened_at);

CREATE TABLE problem_report_incident_dismissals (
  report_id uuid NOT NULL REFERENCES problem_reports(id) ON DELETE CASCADE,
  incident_id uuid NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  dismissed_by uuid REFERENCES users(id) ON DELETE SET NULL,
  dismissed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (report_id, incident_id)
);

CREATE INDEX problem_report_incident_dismissals_incident_idx
  ON problem_report_incident_dismissals(incident_id);
