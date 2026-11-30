import { performance } from "node:perf_hooks";
import * as snmp from "net-snmp";
import type { SnmpAgent } from "net-snmp";

export interface SnmpFixtureReadings {
  cpuPercent: number;
  memoryPercent: number;
  temperatureC: number;
  receivedOctets: bigint;
  uptimeTicks: number;
}

export interface SnmpFixtureOptions {
  port?: number;
  intervalMs?: number;
  onReadings?: (readings: SnmpFixtureReadings) => void;
}

export interface RunningSnmpFixture {
  port: number;
  close(): Promise<void>;
}

export const snmpFixtureOids = {
  cpu: "1.3.6.1.4.1.99999.1.0",
  memory: "1.3.6.1.4.1.99999.2.0",
  temperature: "1.3.6.1.4.1.99999.3.0",
  receivedOctets: "1.3.6.1.4.1.99999.4.0",
  uptime: "1.3.6.1.2.1.1.3.0",
} as const;

const defaultPort = 1_161;
const defaultIntervalMs = 5_000;
const counter64Mask = (1n << 64n) - 1n;

const clamp = (value: number, minimum: number, maximum: number) =>
  Math.min(maximum, Math.max(minimum, value));

function createScalarValue(value: bigint): Buffer {
  const buffer = Buffer.alloc(8);
  buffer.writeBigUInt64BE(value & counter64Mask);
  return buffer;
}

export function createSnmpFixtureModel(seed = 0x5eed1234) {
  let randomState = seed >>> 0 || 1;
  let previousElapsedMs = 0;
  let cpuPercent = 34;
  let memoryPercent = 58;
  let temperatureC = 42;
  let receivedOctets = 843_200_000n;

  const randomSigned = () => {
    randomState ^= randomState << 13;
    randomState ^= randomState >>> 17;
    randomState ^= randomState << 5;
    return (randomState >>> 0) / 0xffff_ffff * 2 - 1;
  };

  return (elapsedMs: number): SnmpFixtureReadings => {
    const monotonicElapsedMs = Math.max(previousElapsedMs, elapsedMs, 0);
    const elapsedSeconds = monotonicElapsedMs / 1_000;
    const deltaSeconds = (monotonicElapsedMs - previousElapsedMs) / 1_000;
    previousElapsedMs = monotonicElapsedMs;

    const burstPhase = ((elapsedSeconds + 18) % 90) - 63;
    const cpuBurst = 25 * Math.exp(-((burstPhase / 6) ** 2));
    const cpuTarget = clamp(
      32 +
        10 * Math.sin(elapsedSeconds / 21) +
        5 * Math.sin(elapsedSeconds / 6.5) +
        cpuBurst +
        randomSigned() * 2,
      14,
      86,
    );
    cpuPercent += (cpuTarget - cpuPercent) * 0.42;

    const memoryTarget = clamp(
      58 +
        5 * Math.sin(elapsedSeconds / 54) +
        2 * Math.sin(elapsedSeconds / 13) +
        randomSigned() * 0.8,
      42,
      78,
    );
    memoryPercent += (memoryTarget - memoryPercent) * 0.16;

    const temperatureTarget = clamp(
      42 +
        3 * Math.sin(elapsedSeconds / 36) +
        1.2 * Math.sin(elapsedSeconds / 9) +
        randomSigned() * 0.5,
      34,
      58,
    );
    temperatureC += (temperatureTarget - temperatureC) * 0.28;

    const bytesPerSecond = Math.max(
      20_000,
      82_000 +
        30_000 * Math.sin(elapsedSeconds / 23) +
        Math.max(cpuPercent - 30, 0) * 900,
    );
    receivedOctets += BigInt(
      Math.max(0, Math.round(bytesPerSecond * deltaSeconds)),
    );

    return {
      cpuPercent: Math.round(cpuPercent),
      memoryPercent: Math.round(memoryPercent),
      temperatureC: Math.round(temperatureC),
      receivedOctets,
      uptimeTicks: Math.floor(elapsedSeconds * 100) % 4_294_967_296,
    };
  };
}

export async function startSnmpFixture(
  options: SnmpFixtureOptions = {},
): Promise<RunningSnmpFixture> {
  const port = options.port ?? defaultPort;
  const intervalMs = options.intervalMs ?? defaultIntervalMs;
  if (!Number.isInteger(port) || port < 0 || port > 65_535) {
    throw new Error("SNMP fixture port must be between 0 and 65535");
  }
  if (!Number.isInteger(intervalMs) || intervalMs < 1_000 || intervalMs > 60_000) {
    throw new Error("SNMP fixture interval must be between 1000 and 60000 ms");
  }

  const agent: SnmpAgent = snmp.createAgent(
    {
      port,
      address: "127.0.0.1",
      disableAuthorization: true,
      transport: "udp4",
    },
    (error) => {
      if (error) console.error("SNMP fixture agent error:", error.message);
    },
  );
  const sockets = Object.values(agent.listener.sockets);
  if (sockets.length === 0) {
    await new Promise<void>((resolve) => agent.close(resolve));
    throw new Error("SNMP fixture did not create a listener socket");
  }

  try {
    await Promise.all(
      sockets.map(
        (socket) =>
          new Promise<void>((resolve, reject) => {
            socket.once("listening", resolve);
            socket.once("error", reject);
          }),
      ),
    );
  } catch (error) {
    await new Promise<void>((resolve) => agent.close(resolve));
    throw error;
  }

  const actualAddress = sockets[0]!.address();
  if (typeof actualAddress === "string") {
    await new Promise<void>((resolve) => agent.close(resolve));
    throw new Error("SNMP fixture did not expose its bound UDP port");
  }
  const actualPort = actualAddress.port;
  const mib = agent.getMib();
  const providerDefinitions = [
    { name: "fixtureCpu", oid: snmpFixtureOids.cpu, scalarType: snmp.ObjectType.Gauge32 },
    { name: "fixtureMemory", oid: snmpFixtureOids.memory, scalarType: snmp.ObjectType.Gauge32 },
    { name: "fixtureTemperature", oid: snmpFixtureOids.temperature, scalarType: snmp.ObjectType.Gauge32 },
    { name: "fixtureReceivedOctets", oid: snmpFixtureOids.receivedOctets, scalarType: snmp.ObjectType.Counter64 },
    { name: "fixtureUptime", oid: snmpFixtureOids.uptime, scalarType: snmp.ObjectType.TimeTicks },
  ] as const;

  for (const provider of providerDefinitions) {
    mib.registerProvider({
      name: provider.name,
      type: snmp.MibProviderType.Scalar,
      oid: provider.oid.slice(0, -2),
      scalarType: provider.scalarType,
      maxAccess: snmp.MaxAccess["read-only"],
    });
  }

  const model = createSnmpFixtureModel();
  const startedAt = performance.now();
  const update = () => {
    const readings = model(performance.now() - startedAt);
    mib.setScalarValue("fixtureCpu", readings.cpuPercent);
    mib.setScalarValue("fixtureMemory", readings.memoryPercent);
    mib.setScalarValue("fixtureTemperature", readings.temperatureC);
    mib.setScalarValue(
      "fixtureReceivedOctets",
      createScalarValue(readings.receivedOctets),
    );
    mib.setScalarValue("fixtureUptime", readings.uptimeTicks);
    options.onReadings?.(readings);
  };

  update();
  const interval = setInterval(update, intervalMs);
  let closePromise: Promise<void> | undefined;
  return {
    port: actualPort,
    close: () => {
      if (!closePromise) {
        clearInterval(interval);
        closePromise = new Promise<void>((resolve) => agent.close(resolve));
      }
      return closePromise;
    },
  };
}

function formatReadings(readings: SnmpFixtureReadings): string {
  return [
    `CPU ${readings.cpuPercent}%`,
    `memory ${readings.memoryPercent}%`,
    `temperature ${readings.temperatureC}°C`,
    `received ${readings.receivedOctets} octets`,
    `uptime ${Math.floor(readings.uptimeTicks / 100)}s`,
  ].join(" · ");
}

if (import.meta.main) {
  const requestedPort = Number(process.env.SNMP_FIXTURE_PORT ?? defaultPort);
  const intervalMs = Number(
    process.env.SNMP_FIXTURE_INTERVAL_MS ?? defaultIntervalMs,
  );

  try {
    const fixture = await startSnmpFixture({
      port: requestedPort,
      intervalMs,
      onReadings: (readings) =>
        console.info(`[snmp-fixture] ${formatReadings(readings)}`),
    });
    console.info(
      `[snmp-fixture] listening on 127.0.0.1:${fixture.port} (SNMPv2c, loopback only)`,
    );
    console.info("[snmp-fixture] Ctrl+C stops the simulator");

    let shuttingDown = false;
    const shutdown = async () => {
      if (shuttingDown) return;
      shuttingDown = true;
      await fixture.close();
      console.info("[snmp-fixture] stopped");
    };
    process.once("SIGINT", () => void shutdown());
    process.once("SIGTERM", () => void shutdown());
    await new Promise<void>((resolve) => {
      process.once("SIGINT", resolve);
      process.once("SIGTERM", resolve);
    });
  } catch (error) {
    console.error(
      "Could not start SNMP fixture:",
      error instanceof Error ? error.message : error,
    );
    process.exitCode = 1;
  }
}
