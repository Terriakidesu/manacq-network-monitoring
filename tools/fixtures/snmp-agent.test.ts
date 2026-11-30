import { afterEach, describe, expect, test } from "bun:test";
import {
  createSnmpFixtureModel,
  startSnmpFixture,
  snmpFixtureOids,
  type RunningSnmpFixture,
} from "./snmp-agent";
import { runSnmpProbe, type ProbePolicy } from "../../packages/probes/src";

const fixtures: RunningSnmpFixture[] = [];

afterEach(async () => {
  await Promise.all(fixtures.splice(0).map((fixture) => fixture.close()));
});

describe("local SNMP demo fixture", () => {
  test("produces bounded, smoothly varying readings and increasing counters", () => {
    const model = createSnmpFixtureModel();
    const readings = Array.from({ length: 48 }, (_, index) =>
      model(index * 5_000),
    );

    expect(new Set(readings.map((reading) => reading.cpuPercent)).size).toBeGreaterThan(5);
    expect(new Set(readings.map((reading) => reading.memoryPercent)).size).toBeGreaterThan(2);
    expect(new Set(readings.map((reading) => reading.temperatureC)).size).toBeGreaterThan(2);
    expect(readings.every((reading) => reading.cpuPercent >= 14 && reading.cpuPercent <= 86)).toBe(true);
    expect(readings.every((reading) => reading.memoryPercent >= 42 && reading.memoryPercent <= 78)).toBe(true);
    expect(readings.every((reading) => reading.temperatureC >= 34 && reading.temperatureC <= 58)).toBe(true);
    expect(readings.slice(1).every((reading, index) =>
      reading.receivedOctets > readings[index]!.receivedOctets,
    )).toBe(true);
    expect(readings.slice(1).every((reading, index) =>
      reading.uptimeTicks >= readings[index]!.uptimeTicks,
    )).toBe(true);
  });

  test("serves changing metrics through real local SNMP requests", async () => {
    const fixture = await startSnmpFixture({ port: 0, intervalMs: 1_000 });
    fixtures.push(fixture);
    const policy: ProbePolicy = {
      allowedHosts: ["127.0.0.1"],
      allowedPorts: [fixture.port],
      timeoutMs: 1_000,
    };

    const firstReading = await runSnmpProbe(
      {
        kind: "snmp",
        host: "127.0.0.1",
        port: fixture.port,
        oid: snmpFixtureOids.receivedOctets,
      },
      policy,
      "fixture-community",
    );
    await new Promise((resolve) => setTimeout(resolve, 1_100));
    const secondReading = await runSnmpProbe(
      {
        kind: "snmp",
        host: "127.0.0.1",
        port: fixture.port,
        oid: snmpFixtureOids.receivedOctets,
      },
      policy,
      "fixture-community",
    );
    const cpuReading = await runSnmpProbe(
      {
        kind: "snmp",
        host: "127.0.0.1",
        port: fixture.port,
        oid: snmpFixtureOids.cpu,
      },
      policy,
      "fixture-community",
    );
    const additionalReadings = await Promise.all(
      [
        snmpFixtureOids.memory,
        snmpFixtureOids.temperature,
        snmpFixtureOids.uptime,
      ].map((oid) =>
        runSnmpProbe(
          { kind: "snmp", host: "127.0.0.1", port: fixture.port, oid },
          policy,
          "fixture-community",
        ),
      ),
    );

    expect(firstReading.result).toBe("success");
    expect(secondReading.result).toBe("success");
    expect(BigInt(secondReading.value!)).toBeGreaterThan(BigInt(firstReading.value!));
    expect(cpuReading.result).toBe("success");
    expect(Number(cpuReading.value)).toBeGreaterThanOrEqual(14);
    expect(Number(cpuReading.value)).toBeLessThanOrEqual(86);
    expect(additionalReadings.every((reading) => reading.result === "success")).toBe(true);
  });
});
