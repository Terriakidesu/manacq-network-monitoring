import { createConnection } from "node:net";
import { performance } from "node:perf_hooks";
import * as snmp from "net-snmp";
import type { SnmpVarbind } from "net-snmp";

export type ProbeKind = "tcp" | "http" | "dns" | "snmp";
export type ProbeStatus = "success" | "failure" | "unknown";

export interface ProbeTarget {
  kind: ProbeKind;
  host: string;
  port?: number;
  path?: string;
  expectedStatus?: number;
  oid?: string;
}

export function normalizeProbeTarget<T extends { host: string }>(target: T): T {
  return { ...target, host: target.host.trim() };
}

export function parseProbeTarget(
  value: unknown,
  kind: ProbeKind,
): ProbeTarget & Record<string, unknown> {
  const parsed = typeof value === "string" ? JSON.parse(value) as unknown : value;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Stored probe target must be a JSON object");
  }

  const target = parsed as Record<string, unknown>;
  if (typeof target.host !== "string") {
    throw new Error("Stored probe target must include a hostname");
  }
  if (target.port !== undefined && typeof target.port !== "number") {
    throw new Error("Stored probe target port must be a number");
  }
  if (target.path !== undefined && typeof target.path !== "string") {
    throw new Error("Stored probe target path must be a string");
  }
  if (target.expectedStatus !== undefined && typeof target.expectedStatus !== "number") {
    throw new Error("Stored expected HTTP status must be a number");
  }
  if (target.oid !== undefined && typeof target.oid !== "string") {
    throw new Error("Stored SNMP OID must be a string");
  }

  const normalized = normalizeProbeTarget(
    { ...target, kind } as ProbeTarget & Record<string, unknown>,
  );
  if (!normalized.host) {
    throw new Error("Stored probe target must include a hostname");
  }
  return normalized;
}

export interface ProbePolicy {
  timeoutMs: number;
  maxRedirects?: number;
}

export interface ProbeObservation {
  observedAt: string;
  result: ProbeStatus;
  latencyMs: number | null;
  value: string | null;
  unit: string | null;
  detail: string | null;
}

const safeDetail = (message: string): string =>
  message.replace(/[\r\n\t]+/g, " ").slice(0, 240);

export function decodeSnmpCounter64(raw: unknown): string | null {
  if (
    !Buffer.isBuffer(raw) ||
    raw.length === 0 ||
    raw.length > 9 ||
    (raw.length === 9 && raw[0] !== 0)
  ) {
    return null;
  }

  // BER encodes unsigned Counter64 values in the minimum number of
  // octets, with a leading zero when needed to keep the value positive.
  const bytes = raw.length === 9 ? raw.subarray(1) : raw;
  return BigInt(`0x${bytes.toString("hex")}`).toString();
}

export function assertValidProbeTarget(
  target: ProbeTarget,
  policy: ProbePolicy,
): void {
  const normalizedTarget = normalizeProbeTarget(target);
  let host = normalizedTarget.host.toLowerCase().replace(/\.$/, "");
  let requestedPort = normalizedTarget.port ?? (normalizedTarget.kind === "snmp" ? 161 : undefined);

  if (normalizedTarget.kind === "http") {
    const url = new URL(
      host.startsWith("http://") || host.startsWith("https://")
        ? host
        : `http://${host}${requestedPort ? `:${requestedPort}` : ""}`,
    );
    host = url.hostname.toLowerCase().replace(/\.$/, "");
    requestedPort ??= url.port
      ? Number(url.port)
      : url.protocol === "https:"
        ? 443
        : 80;
  }

  if (!host) {
    throw new Error("Probe target must include a hostname");
  }
  if (
    requestedPort !== undefined &&
    (!Number.isInteger(requestedPort) ||
      requestedPort < 1 ||
      requestedPort > 65_535)
  ) {
    throw new Error("Probe target port must be between 1 and 65535");
  }
  if (!Number.isFinite(policy.timeoutMs) || policy.timeoutMs < 100 || policy.timeoutMs > 30_000) {
    throw new Error("Probe timeout must be between 100 and 30000 milliseconds");
  }
}

function failed(startedAt: number, detail: string): ProbeObservation {
  return {
    observedAt: new Date().toISOString(),
    result: "failure",
    latencyMs: Math.round(performance.now() - startedAt),
    value: null,
    unit: null,
    detail: safeDetail(detail),
  };
}

export async function runTcpProbe(
  target: ProbeTarget,
  policy: ProbePolicy,
): Promise<ProbeObservation> {
  const normalizedTarget = normalizeProbeTarget(target);
  assertValidProbeTarget(normalizedTarget, policy);
  if (!normalizedTarget.port) throw new Error("TCP checks require a port");
  const port = normalizedTarget.port;
  const started = performance.now();

  return await new Promise((resolve) => {
    const socket = createConnection({ host: normalizedTarget.host, port });
    let settled = false;
    const finish = (observation: ProbeObservation) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(observation);
    };

    socket.setTimeout(policy.timeoutMs);
    socket.once("connect", () =>
      finish({
        observedAt: new Date().toISOString(),
        result: "success",
        latencyMs: Math.round(performance.now() - started),
        value: null,
        unit: null,
        detail: null,
      }),
    );
    socket.once("timeout", () => finish(failed(started, "Connection timed out")));
    socket.once("error", (error: NodeJS.ErrnoException) => {
      const messages: Record<string, string> = {
        ECONNREFUSED: "Connection refused",
        ETIMEDOUT: "Connection timed out",
        EHOSTUNREACH: "Host is unreachable",
        ENETUNREACH: "Network is unreachable",
        ENOTFOUND: "Host could not be resolved",
      };
      finish(failed(started, messages[error.code ?? ""] ?? "Connection failed"));
    });
  });
}

export async function runHttpProbe(
  target: ProbeTarget,
  policy: ProbePolicy,
): Promise<ProbeObservation> {
  const normalizedTarget = normalizeProbeTarget(target);
  assertValidProbeTarget(normalizedTarget, policy);
  const port = normalizedTarget.port ?? (normalizedTarget.host.startsWith("https://") ? 443 : 80);
  const maxRedirects = Math.min(Math.max(policy.maxRedirects ?? 3, 0), 5);
  let current = new URL(
    normalizedTarget.host.startsWith("http://") || normalizedTarget.host.startsWith("https://")
      ? normalizedTarget.host
      : `http://${normalizedTarget.host}:${port}`,
  );
  if (normalizedTarget.path) current.pathname = normalizedTarget.path;
  const started = performance.now();
  const signal = AbortSignal.timeout(policy.timeoutMs);

  for (let redirectCount = 0; redirectCount <= maxRedirects; redirectCount++) {
    const currentPort =
      current.port.length > 0
        ? Number(current.port)
        : current.protocol === "https:"
          ? 443
          : 80;
    if (
      !["http:", "https:"].includes(current.protocol) ||
      current.username ||
      current.password ||
      !Number.isInteger(currentPort) ||
      currentPort < 1 ||
      currentPort > 65_535
    ) {
      return failed(started, "HTTP target or redirect is invalid");
    }

    try {
      const response = await fetch(current, {
        redirect: "manual",
        signal,
        headers: { "user-agent": "manacq-network-monitor/0.1" },
      });
      const location = response.headers.get("location");
      if (
        response.status >= 300 &&
        response.status < 400 &&
        location &&
        redirectCount < maxRedirects
      ) {
        await response.body?.cancel();
        current = new URL(location, current);
        continue;
      }

      await response.body?.cancel();
      const expected = normalizedTarget.expectedStatus ?? 200;
      const matches = response.status === expected;
      return {
        observedAt: new Date().toISOString(),
        result: matches ? "success" : "failure",
        latencyMs: Math.round(performance.now() - started),
        value: String(response.status),
        unit: "HTTP status",
        detail: matches ? null : `Expected HTTP ${expected}, received ${response.status}`,
      };
    } catch (error) {
      return failed(
        started,
        error instanceof Error ? error.message : "HTTP request failed",
      );
    }
  }

  return failed(started, "Redirect limit exceeded");
}

export async function runDnsProbe(
  target: ProbeTarget,
  policy: ProbePolicy,
): Promise<ProbeObservation> {
  const normalizedTarget = normalizeProbeTarget(target);
  assertValidProbeTarget(normalizedTarget, policy);
  const started = performance.now();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const records = await Promise.race([
      Bun.dns.lookup(normalizedTarget.host, { family: 0 }),
      new Promise<never>((_, reject) =>
        (timeout = setTimeout(
          () => reject(new Error("DNS lookup timed out")),
          policy.timeoutMs,
        )),
      ),
    ]);
    return {
      observedAt: new Date().toISOString(),
      result: records.length > 0 ? "success" : "failure",
      latencyMs: Math.round(performance.now() - started),
      value: records.map((record) => record.address).join(", "),
      unit: "addresses",
      detail: records.length > 0 ? null : "No address records found",
    };
  } catch (error) {
    return failed(started, error instanceof Error ? error.message : "DNS lookup failed");
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

export async function runSnmpProbe(
  target: ProbeTarget,
  policy: ProbePolicy,
  community: string,
): Promise<ProbeObservation> {
  const normalizedTarget = normalizeProbeTarget(target);
  assertValidProbeTarget(normalizedTarget, policy);
  const port = normalizedTarget.port ?? 161;
  if (!normalizedTarget.oid || !/^(\d+\.)+\d+$/.test(normalizedTarget.oid)) {
    throw new Error("SNMP checks require a valid numeric OID");
  }
  if (!community) throw new Error("SNMP community is not configured");

  const started = performance.now();
  const session = snmp.createSession(normalizedTarget.host, community, {
    port,
    version: snmp.Version2c,
    timeout: policy.timeoutMs,
    retries: 0,
    transport: "udp4",
  });

  return await new Promise((resolve) => {
    const close = () => session.close();
    const timeout = setTimeout(() => {
      close();
      resolve(failed(started, "SNMP request timed out"));
    }, policy.timeoutMs + 100);

    session.get([normalizedTarget.oid!], (error: Error | null, varbinds: SnmpVarbind[]) => {
      clearTimeout(timeout);
      if (error) {
        close();
        resolve(failed(started, "SNMP request failed"));
        return;
      }

      const varbind = varbinds[0];
      close();
      if (!varbind || snmp.isVarbindError(varbind)) {
        resolve(failed(started, "SNMP agent returned an unsupported value"));
        return;
      }

      const raw: unknown = varbind.value;
      let value: string;
      let unit = "SNMP value";
      if (varbind.type === snmp.ObjectType.Counter64) {
        const decoded = decodeSnmpCounter64(raw);
        if (decoded === null) {
          resolve(failed(started, "SNMP Counter64 value was malformed"));
          return;
        }
        value = decoded;
      } else if (
        [
          snmp.ObjectType.Integer,
          snmp.ObjectType.Counter,
          snmp.ObjectType.Gauge,
          snmp.ObjectType.TimeTicks,
          snmp.ObjectType.Integer32,
          snmp.ObjectType.Counter32,
          snmp.ObjectType.Gauge32,
          snmp.ObjectType.Unsigned32,
        ].includes(varbind.type)
      ) {
        if (typeof raw !== "number" || !Number.isFinite(raw)) {
          resolve(failed(started, "SNMP numeric value was malformed"));
          return;
        }
        value = String(raw);
      } else if (varbind.type === snmp.ObjectType.OctetString) {
        if (typeof raw === "string") {
          value = raw;
        } else if (Buffer.isBuffer(raw)) {
          const decoded = raw.toString("utf8");
          if (!Buffer.from(decoded, "utf8").equals(raw)) {
            resolve(failed(started, "SNMP text value was not valid UTF-8"));
            return;
          }
          value = decoded;
        } else {
          resolve(failed(started, "SNMP text value was malformed"));
          return;
        }
        unit = "SNMP text";
      } else if (varbind.type === snmp.ObjectType.OID) {
        const candidate = typeof raw === "string"
          ? raw
          : Array.isArray(raw) &&
              raw.every((arc) => typeof arc === "number" && Number.isInteger(arc) && arc >= 0)
            ? raw.join(".")
            : "";
        if (!/^(\d+\.)+\d+$/.test(candidate)) {
          resolve(failed(started, "SNMP object identifier was malformed"));
          return;
        }
        value = candidate;
        unit = "SNMP OID";
      } else {
        resolve(failed(started, "SNMP value has an unsupported type"));
        return;
      }
      resolve({
        observedAt: new Date().toISOString(),
        result: "success",
        latencyMs: Math.round(performance.now() - started),
        value,
        unit,
        detail: null,
      });
    });
  });
}

export async function runProbe(
  target: ProbeTarget,
  policy: ProbePolicy,
  snmpCommunity = "",
): Promise<ProbeObservation> {
  switch (target.kind) {
    case "tcp":
      return await runTcpProbe(target, policy);
    case "http":
      return await runHttpProbe(target, policy);
    case "dns":
      return await runDnsProbe(target, policy);
    case "snmp":
      return await runSnmpProbe(target, policy, snmpCommunity);
  }
}
