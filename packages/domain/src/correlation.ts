export interface CorrelationReport {
  id: string;
  campusId: string;
  deviceId: string | null;
  startedAt: string | null;
  endedAt: string | null;
}

export interface CorrelationIncident {
  id: string;
  campusId: string;
  deviceId: string;
  status: "open" | "acknowledged" | "recovered" | "resolved";
  openedAt: string;
  recoveredAt: string | null;
  resolvedAt: string | null;
}

export interface IncidentSuggestion {
  incidentId: string;
  scope: "device" | "campus";
  overlapMinutes: number;
  reason: string;
}

const REPORT_START_WINDOW_MS = 30 * 60_000;

export function suggestRelatedIncidents(
  report: CorrelationReport,
  incidents: CorrelationIncident[],
  dismissedIncidentIds: ReadonlySet<string> = new Set(),
  now = new Date(),
): IncidentSuggestion[] {
  if (!report.startedAt) return [];
  const start = Date.parse(report.startedAt);
  const explicitEnd = report.endedAt ? Date.parse(report.endedAt) : Number.NaN;
  if (!Number.isFinite(start) || (report.endedAt && (!Number.isFinite(explicitEnd) || explicitEnd <= start))) {
    return [];
  }

  const end = Number.isFinite(explicitEnd)
    ? explicitEnd
    : start + REPORT_START_WINDOW_MS;
  const matches: IncidentSuggestion[] = [];

  for (const incident of incidents) {
    if (dismissedIncidentIds.has(incident.id)) continue;
    const scope = report.deviceId
      ? incident.deviceId === report.deviceId
        ? "device"
        : null
      : incident.campusId === report.campusId
        ? "campus"
        : null;
    if (!scope) continue;

    const incidentStart = Date.parse(incident.openedAt);
    const incidentEnd = Date.parse(
      incident.recoveredAt ?? incident.resolvedAt ?? now.toISOString(),
    );
    if (!Number.isFinite(incidentStart) || !Number.isFinite(incidentEnd)) continue;
    const overlapMs = Math.min(end, incidentEnd) - Math.max(start, incidentStart);
    if (overlapMs <= 0) continue;

    const overlapMinutes = Math.max(1, Math.round(overlapMs / 60_000));
    const qualifier = scope === "device" ? "Same device" : "Same campus";
    const reason = Number.isFinite(explicitEnd)
      ? `${qualifier}; incident overlapped the reported period by ${overlapMinutes} min.`
      : `${qualifier}; incident overlapped the 30-minute window after the reported start.`;
    matches.push({ incidentId: incident.id, scope, overlapMinutes, reason });
  }

  return matches.sort((left, right) =>
    (left.scope === right.scope ? 0 : left.scope === "device" ? -1 : 1) ||
    right.overlapMinutes - left.overlapMinutes ||
    left.incidentId.localeCompare(right.incidentId),
  );
}
