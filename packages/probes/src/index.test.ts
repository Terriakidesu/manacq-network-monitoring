import { afterEach, describe, expect, test } from "bun:test";
import { createServer as createHttpServer } from "node:http";
import { createServer, type Server } from "node:net";
import { createSocket } from "node:dgram";
import * as snmp from "net-snmp";
import {
  assertValidProbeTarget,
  decodeSnmpCounter64,
  parseProbeTarget,
  runDnsProbe,
  runHttpProbe,
  runSnmpProbe,
  runTcpProbe,
  type ProbePolicy,
} from "./index";

const servers: Server[] = [];
const policy: ProbePolicy = {
  timeoutMs: 500,
};

afterEach(() => {
  for (const server of servers.splice(0)) server.close();
});

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  servers.push(server);
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing TCP fixture address");
  return address.port;
}

describe("network probes", () => {
  test("parses probe targets returned as JSONB strings", () => {
    expect(parseProbeTarget('{"host":" 127.0.0.1 ","port":8080}', "tcp")).toEqual({
      kind: "tcp",
      host: "127.0.0.1",
      port: 8080,
    });
    expect(parseProbeTarget({ host: " localhost " }, "dns")).toEqual({
      kind: "dns",
      host: "localhost",
    });
    expect(() => parseProbeTarget('"not an object"', "tcp")).toThrow(
      "Stored probe target must be a JSON object",
    );
    expect(() => parseProbeTarget({ host: " \t " }, "dns")).toThrow(
      "Stored probe target must include a hostname",
    );
  });

  test("target validation accepts any hostname and valid port", () => {
    expect(() =>
      assertValidProbeTarget(
        {
          kind: "snmp",
          host: "10.214.217.233",
          port: 1161,
          oid: "1.3.6.1.2.1.1.3.0",
        },
        policy,
      ),
    ).not.toThrow();
    expect(() =>
      assertValidProbeTarget(
        { kind: "tcp", host: "example.com", port: 65_536 },
        policy,
      ),
    ).toThrow("between 1 and 65535");
  });

  test("TCP reports real local success and refusal", async () => {
    const server = createServer((socket) => socket.end());
    const port = await listen(server);
    const success = await runTcpProbe({ kind: "tcp", host: " 127.0.0.1 ", port }, policy);
    expect(success.result).toBe("success");
    expect(success.latencyMs).not.toBeNull();
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    servers.splice(servers.indexOf(server), 1);
    const refused = await runTcpProbe({ kind: "tcp", host: "127.0.0.1", port }, policy);
    expect(refused.result).toBe("failure");
    expect(refused.detail).toBe("Connection refused");
  });

  test("DNS resolves localhost", async () => {
    const result = await runDnsProbe({ kind: "dns", host: " localhost " }, policy);
    expect(result.result).toBe("success");
    expect(result.value).toContain("127.0.0.1");
  });

  test("HTTP follows redirects without static host or port allowlists", async () => {
    const destinationPort = await listen(
      createHttpServer((_request, response) => {
        response.writeHead(204);
        response.end();
      }),
    );
    const port = await listen(
      createHttpServer((_request, response) => {
        response.writeHead(302, {
          location: `http://127.0.0.1:${destinationPort}/redirected`,
        });
        response.end();
      }),
    );
    const result = await runHttpProbe(
      {
        kind: "http",
        host: `  http://127.0.0.1:${port}  `,
        expectedStatus: 204,
      },
      policy,
    );
    expect(result.result).toBe("success");
    expect(result.value).toBe("204");
  });

  test("HTTP timeout applies to the full redirect chain", async () => {
    let requests = 0;
    const port = await listen(
      createHttpServer((_request, response) => {
        const hop = requests++;
        setTimeout(() => {
          response.writeHead(302, { location: `/hop-${hop + 1}` });
          response.end();
        }, 100);
      }),
    );
    const result = await runHttpProbe(
      { kind: "http", host: `http://127.0.0.1:${port}` },
      {
        ...policy,
        timeoutMs: 250,
        maxRedirects: 5,
      },
    );

    expect(result.result).toBe("failure");
    expect(requests).toBeLessThan(6);
  });

  test("SNMP reads a real local Counter64 without converting through a number", async () => {
    const reservation = createSocket("udp4");
    await new Promise<void>((resolve, reject) => {
      reservation.once("error", reject);
      reservation.bind(0, "127.0.0.1", resolve);
    });
    const address = reservation.address();
    if (typeof address === "string") throw new Error("Expected UDP address");
    const port = address.port;
    await new Promise<void>((resolve) => reservation.close(() => resolve()));

    const agent = snmp.createAgent(
      { port, address: "127.0.0.1", disableAuthorization: true, transport: "udp4" },
      (error) => {
        if (error) throw error;
      },
    );
    const socket = Object.values(agent.listener.sockets)[0];
    if (!socket) throw new Error("SNMP fixture did not create a listener socket");
    await new Promise<void>((resolve) => socket.once("listening", resolve));
    agent.getMib().registerProvider({
      name: "testCounter64",
      type: snmp.MibProviderType.Scalar,
      oid: "1.3.6.1.4.1.99999.1",
      scalarType: snmp.ObjectType.Counter64,
      maxAccess: snmp.MaxAccess["read-only"],
    });
    agent.getMib().setScalarValue(
      "testCounter64",
      Buffer.from("fffffffffffffff0", "hex"),
    );

    try {
      const result = await runSnmpProbe(
        {
          kind: "snmp",
          host: " 127.0.0.1 ",
          port,
          oid: "1.3.6.1.4.1.99999.1.0",
        },
        policy,
        "fixture-community",
      );
      expect(result.result).toBe("success");
      expect(result.value).toBe("18446744073709551600");
      expect(result.unit).toBe("SNMP value");
    } finally {
      await new Promise<void>((resolve) => agent.close(() => resolve()));
    }
  });

  test("Counter64 decoder supports short and sign-padded BER values", () => {
    expect(decodeSnmpCounter64(Buffer.from("01e06ef000", "hex"))).toBe("8060334080");
    expect(decodeSnmpCounter64(Buffer.from("00ffffffffffffffff", "hex"))).toBe(
      "18446744073709551615",
    );
    expect(decodeSnmpCounter64(Buffer.from("00", "hex"))).toBe("0");
    expect(decodeSnmpCounter64(Buffer.from("", "hex"))).toBeNull();
    expect(decodeSnmpCounter64(Buffer.alloc(10))).toBeNull();
    expect(decodeSnmpCounter64(Buffer.from("01ffffffffffffffff", "hex"))).toBeNull();
  });

  test("SNMP returns text and object identifiers as values", async () => {
    const reservation = createSocket("udp4");
    await new Promise<void>((resolve, reject) => {
      reservation.once("error", reject);
      reservation.bind(0, "127.0.0.1", resolve);
    });
    const address = reservation.address();
    if (typeof address === "string") throw new Error("Expected UDP address");
    const port = address.port;
    await new Promise<void>((resolve) => reservation.close(() => resolve()));

    const agent = snmp.createAgent(
      { port, address: "127.0.0.1", disableAuthorization: true, transport: "udp4" },
      (error) => {
        if (error) throw error;
      },
    );
    const socket = Object.values(agent.listener.sockets)[0];
    if (!socket) throw new Error("SNMP fixture did not create a listener socket");
    await new Promise<void>((resolve) => socket.once("listening", resolve));

    agent.getMib().registerProvider({
      name: "testText",
      type: snmp.MibProviderType.Scalar,
      oid: "1.3.6.1.4.1.99999.4",
      scalarType: snmp.ObjectType.OctetString,
      maxAccess: snmp.MaxAccess["read-only"],
    });
    agent.getMib().registerProvider({
      name: "testObjectId",
      type: snmp.MibProviderType.Scalar,
      oid: "1.3.6.1.4.1.99999.5",
      scalarType: snmp.ObjectType.OID,
      maxAccess: snmp.MaxAccess["read-only"],
    });
    agent.getMib().setScalarValue("testText", "Android test device");
    agent.getMib().setScalarValue("testObjectId", "1.3.6.1.4.1.99999.5");

    try {
      const text = await runSnmpProbe(
        { kind: "snmp", host: "127.0.0.1", port, oid: "1.3.6.1.4.1.99999.4.0" },
        policy,
        "fixture-community",
      );
      const objectId = await runSnmpProbe(
        { kind: "snmp", host: "127.0.0.1", port, oid: "1.3.6.1.4.1.99999.5.0" },
        policy,
        "fixture-community",
      );

      expect(text.result).toBe("success");
      expect(text.value).toBe("Android test device");
      expect(text.unit).toBe("SNMP text");
      expect(objectId.result).toBe("success");
      expect(objectId.value).toBe("1.3.6.1.4.1.99999.5");
      expect(objectId.unit).toBe("SNMP OID");
    } finally {
      await new Promise<void>((resolve) => agent.close(() => resolve()));
    }
  });
});
