import { describe, expect, test } from "bun:test";
import {
  aggregateDeviceHealth,
  availabilitySampleRate,
  observationFreshness,
  type CheckHealth,
} from "./health";

const now = new Date("2026-01-01T12:00:00.000Z");
const freshSuccess: CheckHealth = {
  enabled: true,
  lastResult: "success",
  observedAt: new Date("2026-01-01T11:59:00.000Z"),
  intervalSeconds: 60,
};

describe("monitoring health semantics", () => {
  test("never-run and stale checks are not counted as successful", () => {
    expect(
      observationFreshness(
        { ...freshSuccess, observedAt: null },
        now,
      ),
    ).toBe("never");
    expect(
      observationFreshness(
        { ...freshSuccess, observedAt: new Date("2026-01-01T11:50:00Z") },
        now,
      ),
    ).toBe("stale");
    expect(aggregateDeviceHealth([{ ...freshSuccess, observedAt: null }], now))
      .toBe("unknown");
  });

  test("failure dominates current checks; collection gaps are degraded", () => {
    expect(
      aggregateDeviceHealth(
        [
          freshSuccess,
          { ...freshSuccess, lastResult: "failure" },
        ],
        now,
      ),
    ).toBe("failing");
    expect(
      aggregateDeviceHealth(
        [freshSuccess, { ...freshSuccess, observedAt: null }],
        now,
      ),
    ).toBe("degraded");
  });

  test("availability is null for no known samples and sample-based otherwise", () => {
    expect(availabilitySampleRate(["unknown"])).toBeNull();
    expect(availabilitySampleRate(["success", "failure", "unknown"])).toBe(0.5);
  });
});
