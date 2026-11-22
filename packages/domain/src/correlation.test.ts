import { describe, expect, test } from "bun:test";
import { suggestRelatedIncidents } from "./correlation";

const report = {
  id: "report-1",
  campusId: "campus-1",
  deviceId: "device-1",
  startedAt: "2026-11-22T10:00:00.000Z",
  endedAt: "2026-11-22T10:30:00.000Z",
};
const incident = {
  id: "incident-1",
  campusId: "campus-1",
  deviceId: "device-1",
  status: "resolved" as const,
  openedAt: "2026-11-22T10:10:00.000Z",
  recoveredAt: "2026-11-22T10:20:00.000Z",
  resolvedAt: null,
};

describe("report and incident correlation", () => {
  test("explains same-device overlap duration", () => {
    expect(suggestRelatedIncidents(report, [incident])).toEqual([{
      incidentId: incident.id,
      scope: "device",
      overlapMinutes: 10,
      reason: "Same device; incident overlapped the reported period by 10 min.",
    }]);
  });

  test("does not match a different device when a report names a device", () => {
    expect(suggestRelatedIncidents(report, [{ ...incident, deviceId: "device-2" }])).toEqual([]);
  });

  test("uses same-campus matching only when the report has no selected device", () => {
    expect(suggestRelatedIncidents({ ...report, deviceId: null }, [
      { ...incident, deviceId: "device-2" },
      { ...incident, campusId: "campus-2" },
    ])).toMatchObject([{ incidentId: incident.id, scope: "campus" }]);
  });

  test("uses a stated 30-minute window for reports without an end time", () => {
    expect(suggestRelatedIncidents({ ...report, endedAt: null }, [{
      ...incident,
      openedAt: "2026-11-22T10:29:00.000Z",
      recoveredAt: "2026-11-22T10:31:00.000Z",
    }])).toMatchObject([{
      overlapMinutes: 1,
      reason: "Same device; incident overlapped the 30-minute window after the reported start.",
    }]);
  });

  test("rejects an empty reported occurrence interval", () => {
    expect(suggestRelatedIncidents({ ...report, endedAt: report.startedAt }, [incident])).toEqual([]);
  });

  test("matches incidents that opened before the reported occurrence window", () => {
    expect(suggestRelatedIncidents(report, [{
      ...incident,
      openedAt: "2026-11-22T09:40:00.000Z",
      recoveredAt: "2026-11-22T10:10:00.000Z",
    }])).toMatchObject([{ overlapMinutes: 10 }]);
  });

  test("returns one explainable suggestion per overlapping check incident", () => {
    const secondIncident = {
      ...incident,
      id: "incident-2",
      openedAt: "2026-11-22T10:12:00.000Z",
      recoveredAt: "2026-11-22T10:25:00.000Z",
    };
    const matches = suggestRelatedIncidents(report, [incident, secondIncident]);
    expect(matches.map(({ incidentId }) => incidentId)).toEqual(["incident-2", incident.id]);
    expect(new Set(matches.map(({ incidentId }) => incidentId)).size).toBe(2);
  });

  test("compares timestamps across a daylight-saving offset change as absolute UTC instants", () => {
    const dstReport = {
      ...report,
      startedAt: "2026-03-08T01:30:00-05:00",
      endedAt: "2026-03-08T03:30:00-04:00",
    };
    expect(suggestRelatedIncidents(dstReport, [{
      ...incident,
      openedAt: "2026-03-08T06:50:00.000Z",
      recoveredAt: "2026-03-08T07:10:00.000Z",
    }])).toMatchObject([{ overlapMinutes: 20 }]);
  });

  test("does not infer occurrence time from submission when it is unknown", () => {
    expect(suggestRelatedIncidents({ ...report, startedAt: null }, [incident])).toEqual([]);
  });

  test("excludes dismissed suggestions and incidents outside the interval", () => {
    expect(suggestRelatedIncidents(report, [incident], new Set([incident.id]))).toEqual([]);
    expect(suggestRelatedIncidents(report, [{
      ...incident,
      openedAt: "2026-11-22T11:00:00.000Z",
      recoveredAt: "2026-11-22T11:10:00.000Z",
    }])).toEqual([]);
  });

  test("treats ongoing incidents as ending at now", () => {
    expect(suggestRelatedIncidents(report, [{
      ...incident,
      status: "open",
      openedAt: "2026-11-22T10:20:00.000Z",
      recoveredAt: null,
    }], new Set(), new Date("2026-11-22T10:25:00.000Z"))).toMatchObject([
      { overlapMinutes: 5 },
    ]);
  });
});
