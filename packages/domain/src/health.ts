export type HealthState = "healthy" | "degraded" | "failing" | "unknown";
export type ProbeResult = "success" | "failure" | "unknown";

export interface CheckHealth {
  enabled: boolean;
  lastResult: ProbeResult | null;
  observedAt: Date | null;
  intervalSeconds: number;
}

export function observationFreshness(
  check: CheckHealth,
  now: Date,
  staleAfterIntervals = 2,
): "fresh" | "stale" | "never" {
  if (!check.observedAt) return "never";
  const staleAfterMs =
    Math.max(1, check.intervalSeconds) * Math.max(1, staleAfterIntervals) * 1_000;
  return now.getTime() - check.observedAt.getTime() > staleAfterMs
    ? "stale"
    : "fresh";
}

export function aggregateDeviceHealth(
  checks: CheckHealth[],
  now: Date,
): HealthState {
  const enabled = checks.filter((check) => check.enabled);
  if (enabled.length === 0) return "unknown";

  const current = enabled.filter(
    (check) =>
      observationFreshness(check, now) === "fresh" &&
      check.lastResult !== null &&
      check.lastResult !== "unknown",
  );
  if (current.length === 0) return "unknown";
  if (current.some((check) => check.lastResult === "failure")) return "failing";
  if (current.length < enabled.length) return "degraded";
  if (enabled.some((check) => check.lastResult === "failure")) return "degraded";
  return "healthy";
}

export function availabilitySampleRate(
  samples: ProbeResult[],
): number | null {
  const known = samples.filter((sample) => sample !== "unknown");
  if (known.length === 0) return null;
  return known.filter((sample) => sample === "success").length / known.length;
}
