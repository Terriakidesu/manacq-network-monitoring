import { resolve } from "node:path";

if (process.env.NODE_ENV === "production") {
  console.error("The local demo runner cannot be used with NODE_ENV=production.");
  process.exitCode = 1;
} else {
  const fixturePort = Number(process.env.SNMP_FIXTURE_PORT ?? 1_161);
  if (!Number.isInteger(fixturePort) || fixturePort < 1 || fixturePort > 65_535) {
    console.error("SNMP_FIXTURE_PORT must be an integer between 1 and 65535.");
    process.exitCode = 1;
  } else {
    const root = resolve(import.meta.dir, "..");
    const configuredHosts = (process.env.PROBE_ALLOWED_HOSTS ?? "localhost,127.0.0.1")
      .split(",")
      .map((host) => host.trim())
      .filter(Boolean);
    const configuredPorts = (process.env.PROBE_ALLOWED_PORTS ?? "80,443,53,161")
      .split(",")
      .map((port) => Number(port.trim()))
      .filter((port) => Number.isInteger(port) && port >= 1 && port <= 65_535);
    const env = {
      ...process.env,
      NODE_ENV: "development",
      PROBE_ALLOWED_HOSTS: [...new Set([...configuredHosts, "127.0.0.1"])].join(","),
      PROBE_ALLOWED_PORTS: [...new Set([...configuredPorts, fixturePort])].join(","),
      SNMP_COMMUNITY: process.env.SNMP_COMMUNITY?.trim() || "fixture-community",
      SNMP_FIXTURE_PORT: String(fixturePort),
    };
    const bun = process.execPath;
    const processes = [
      {
        name: "SNMP simulator",
        command: [bun, "tools/fixtures/snmp-agent.ts"],
      },
      {
        name: "API",
        command: [bun, "--watch", "apps/api/src/index.ts"],
      },
      {
        name: "Web app",
        command: [bun, "run", "--cwd", "apps/web", "dev"],
      },
      {
        name: "Worker",
        command: [bun, "--watch", "apps/worker/src/index.ts"],
      },
    ] as const;

    console.info("Starting local demo services. Press Ctrl+C once to stop them all.");
    console.info("Web app: http://127.0.0.1:5173");

    const children: { name: string; process: ReturnType<typeof Bun.spawn> }[] = [];
    let stopping = false;
    let requestedStop = false;
    let exitCode = 0;

    const stopAll = (signal: NodeJS.Signals) => {
      if (stopping) return;
      stopping = true;
      for (const child of children) {
        try {
          child.process.kill(signal);
        } catch {
          // A process may have exited while the other services were stopping.
        }
      }
    };

    process.once("SIGINT", () => {
      requestedStop = true;
      stopAll("SIGINT");
    });
    process.once("SIGTERM", () => {
      requestedStop = true;
      stopAll("SIGTERM");
    });

    for (const spec of processes) {
      try {
        children.push({
          name: spec.name,
          process: Bun.spawn([...spec.command], {
            cwd: root,
            env,
            stdout: "inherit",
            stderr: "inherit",
          }),
        });
      } catch (error) {
        console.error(
          `Could not start ${spec.name}:`,
          error instanceof Error ? error.message : error,
        );
        exitCode = 1;
        stopAll("SIGTERM");
        break;
      }
    }

    if (children.length > 0) {
      await Promise.all(
        children.map(async (child) => {
          const code = await child.process.exited;
          if (!stopping) {
            console.error(`${child.name} stopped unexpectedly (exit ${code}).`);
            exitCode = code || 1;
            stopAll("SIGTERM");
          } else if (!requestedStop && code !== 0) {
            exitCode = code;
          }
        }),
      );
    }

    process.exitCode = exitCode;
  }
}
