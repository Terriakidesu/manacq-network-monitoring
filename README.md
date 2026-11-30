# Manacq Network Monitoring

A new, independent network monitoring application built with Bun, Elysia, PostgreSQL, React and Vite. It is a scoped rebuild; it does not read or modify the legacy application's files or database.

## Development prerequisites

- Bun 1.4.x
- PostgreSQL 16 or newer
- Windows, macOS or Linux

Install dependencies with `bun install`, then create a dedicated development database. Copy `.env.example` to `.env` and set `DATABASE_URL` to that new database. Do not point development at the legacy or production database.

Schema changes are explicit:

```sh
bun run db:migrate
```

Migrations are never run automatically by the API or worker. To create the first administrator, provide `MONITORING_ADMIN_PASSWORD` through a local secret manager or process environment, then run:

```sh
bun run bootstrap:admin -- admin
```

Bootstrap is one-time, requires an Argon2id password of at least 12 characters, and refuses to run after any account exists. Never pass a real password as a command-line argument or commit `.env`.

## Run the local demo

After configuring PostgreSQL, applying migrations, and bootstrapping an administrator, start the web app, API, worker, and simulated SNMP device together:

```sh
bun run demo
```

Open `http://127.0.0.1:5173` and sign in with the administrator account. Press Ctrl+C in the same terminal to stop all demo processes. The demo command adds the loopback host and simulated-device port to the child processes' probe allowlists and supplies a local SNMP community if one is not configured; it does not change `.env`.

To see SNMP observations in the application, register a device with hostname `127.0.0.1`, then add an **SNMPv2c value** check with port `1161` and one of these OIDs:

| OID | Simulated metric |
|---|---|
| `1.3.6.1.4.1.99999.1.0` | CPU utilization (%) |
| `1.3.6.1.4.1.99999.2.0` | Memory utilization (%) |
| `1.3.6.1.4.1.99999.3.0` | Device temperature (°C) |
| `1.3.6.1.4.1.99999.4.0` | Received octets (`Counter64`) |
| `1.3.6.1.2.1.1.3.0` | System uptime (`TimeTicks`) |

The local-only simulator updates every five seconds. CPU, memory, and temperature move smoothly within plausible ranges; received octets and uptime increase monotonically. These are simulated readings for demonstrating the real API/worker/database/UI flow, not measurements from physical equipment. The SNMP fixture can also be started by itself with `bun run fixture:snmp`.

The API listens on `127.0.0.1:3001`; Vite listens on `127.0.0.1:5173` and proxies API and readiness requests. Configure `PROBE_ALLOWED_HOSTS` and `PROBE_ALLOWED_PORTS` for explicitly approved probe targets; production must set an explicit allowlist. SNMPv2c credentials are supplied to the worker using `SNMP_COMMUNITY`, not stored in check definitions.

`/healthz` reports API liveness. `/readyz` checks database readiness. The API may start without a database so liveness remains observable, but application data operations require PostgreSQL.

## Validation

```sh
bun run typecheck
bun run test
bun run build
```

Probe tests use local TCP, HTTP, DNS and SNMP fixtures. The database migration is isolated and explicit. Real integration tests should use a disposable database with a name ending in `_test`; never run them against a production or pilot database.

## Current migration slice

The current implementation is a proof of concept and is not intended for deployment. It includes identity sessions, campus/device inventory, TCP/HTTP/DNS/SNMPv2c checks, observations, a leased worker queue, incident lifecycle, problem reports, analytics/CSV exports, diagnostics, and device/check workflows. The owner confirmed the legacy records were test/dummy data, so no legacy import is planned. Production service packaging, real-equipment piloting, automated backups and cutover are out of scope; the local backup/restore procedure is rehearsed only on a disposable database.

Observation cleanup is available as an explicit maintenance command. It previews by default; deletion requires `--apply` and confirmation of the exact target database name. No retention age or automatic schedule is configured.

The analytics load harness requires `TEST_DATABASE_URL` ending in `_test` or `-test` and explicit workload values for devices, checks per device, history days, samples per day, concurrency, and iterations. It creates a synthetic fixture, reports latency percentiles without inventing a pass/fail target, and removes its fixture afterward.
