# Manacq Network Monitoring

Manacq Network Monitoring is a proof-of-concept network monitoring application built with Bun, Elysia, PostgreSQL, React, and Vite. It is an independent rebuild: it does not read or modify the legacy application's files or database.

> [!WARNING]
> This project is not intended for deployment. Keep development and test work on isolated, disposable databases, and use only controlled probe targets. See [Operations](docs/operations.md) for the backup and restore rehearsal boundaries.

## Features

- Campus and device inventory
- TCP, HTTP, DNS, and SNMPv2c checks
- Scheduled and manual checks, observations, and incident lifecycle
- Problem reports, analytics, CSV exports, and diagnostics
- A local SNMP simulator for exploring the end-to-end monitoring flow

## Architecture

| Component | Role |
| --- | --- |
| `apps/api` | Elysia API; listens on `127.0.0.1:3001` by default |
| `apps/web` | React application served by Vite at `127.0.0.1:5173`; proxies API and readiness requests |
| `apps/worker` | Claims queued checks, runs probes, and records observations |
| `packages/database` | PostgreSQL access and explicit schema migrations |
| `packages/domain` | Monitoring and incident domain logic |
| `packages/probes` | TCP, HTTP, DNS, and SNMPv2c probe implementations |
| `tools` | Local demo, fixture, bootstrap, migration, and maintenance commands |

## Quick start

### Prerequisites

- Bun 1.4.x
- PostgreSQL 16 or newer
- Windows, macOS, or Linux

### Set up an isolated database

Install dependencies and copy the example environment file:

```sh
bun install
```

On Windows PowerShell:

```powershell
Copy-Item .env.example .env
```

On macOS or Linux:

```sh
cp .env.example .env
```

Create a dedicated development database and update `DATABASE_URL` in `.env` with its connection details. Do not use the legacy, production, or pilot database.

Apply the schema explicitly:

```sh
bun run db:migrate
```

Migrations are not run automatically by the API or worker.

### Create the first administrator

Set `MONITORING_ADMIN_PASSWORD` in your local secret manager or process environment, then run:

```sh
bun run bootstrap:admin -- admin
```

Bootstrap hashes the password with Argon2id, requires 12–1024 characters, and refuses to run if any account already exists. Do not put a real password in a command-line argument or commit `.env`.

### Start the demo

```sh
bun run demo
```

Open [http://127.0.0.1:5173](http://127.0.0.1:5173) and sign in with the administrator account. The demo starts the API, web app, worker, and simulated SNMP device; press Ctrl+C in that terminal to stop them.

The demo runner adds `127.0.0.1` and the simulator port to the child processes' probe allowlists and supplies a local SNMP community if `SNMP_COMMUNITY` is unset. These changes apply only to the child processes and do not modify `.env`. The demo runner refuses to start with `NODE_ENV=production`.

## Explore SNMP data

In the application, register a device with hostname `127.0.0.1`, then add an **SNMPv2c value** check using port `1161` and one of these OIDs:

| OID | Simulated metric |
| --- | --- |
| `1.3.6.1.4.1.99999.1.0` | CPU utilization (%) |
| `1.3.6.1.4.1.99999.2.0` | Memory utilization (%) |
| `1.3.6.1.4.1.99999.3.0` | Device temperature (°C) |
| `1.3.6.1.4.1.99999.4.0` | Received octets (`Counter64`) |
| `1.3.6.1.2.1.1.3.0` | System uptime (`TimeTicks`) |

The local-only simulator updates every five seconds. CPU, memory, and temperature vary smoothly; received octets and uptime increase monotonically. These are simulated values for exercising the API, worker, database, and UI—not measurements from physical equipment.

To start the SNMP fixture without the rest of the demo:

```sh
bun run fixture:snmp
```

## Development

`bun run dev` starts the API and web app. To also run the worker, start it in another terminal:

```sh
bun run dev:worker
```

For the full local setup, including the simulator, use `bun run demo`.

The API listens on `127.0.0.1:3001` by default. Vite listens on `127.0.0.1:5173` and proxies `/api` and `/readyz` to the API.

| Endpoint | Purpose |
| --- | --- |
| `/healthz` | API liveness; does not require a database connection |
| `/readyz` | Database readiness |

The API can start without a database so liveness remains observable, but application data operations and the worker require PostgreSQL.

## Configuration

The root `.env.example` documents the common local settings. Important variables include:

| Variable | Purpose |
| --- | --- |
| `NODE_ENV` | Runtime mode; use `development` locally |
| `DATABASE_URL` | PostgreSQL connection for the API, worker, and database tools |
| `API_HOST`, `API_PORT` | API bind address and port; default to `127.0.0.1` and `3001` |
| `SESSION_TTL_HOURS` | Session lifetime; defaults to `12` hours |
| `WORKER_ID`, `WORKER_CONCURRENCY` | Worker identity and concurrency; concurrency defaults to `4` |
| `PROBE_ALLOWED_HOSTS`, `PROBE_ALLOWED_PORTS` | Explicit targets permitted for probes; defaults allow loopback hosts and ports `80,443,53,161` in development |
| `SNMP_COMMUNITY` | SNMPv2c community supplied to the worker; it is not stored in check definitions |
| `MONITORING_ADMIN_PASSWORD` | Bootstrap-only secret used to create the initial administrator |
| `TEST_DATABASE_URL` | Optional disposable PostgreSQL database for integration tests and the analytics load harness |
| `SNMP_FIXTURE_PORT`, `SNMP_FIXTURE_INTERVAL_MS` | Optional SNMP simulator port and update interval |

Configure `PROBE_ALLOWED_HOSTS` and `PROBE_ALLOWED_PORTS` to explicitly approve probe targets. Production must use an explicit allowlist; do not expose broad or untrusted targets.

## Commands

| Command | Description |
| --- | --- |
| `bun run demo` | Start the local web app, API, worker, and SNMP simulator |
| `bun run dev` | Start the API and web app |
| `bun run dev:worker` | Start the monitoring worker |
| `bun run db:migrate` | Apply pending database migrations explicitly |
| `bun run bootstrap:admin -- <username>` | Create the first administrator; requires `MONITORING_ADMIN_PASSWORD` |
| `bun run fixture:snmp` | Start the local SNMP simulator |
| `bun run db:prune-observations -- --before <UTC timestamp>` | Preview removal of observations older than a cutoff |
| `bun run load:analytics -- --devices <n> --checks-per-device <n> --history-days <n> --samples-per-day <n> --concurrency <n> --iterations <n>` | Run the analytics load harness against `TEST_DATABASE_URL` |

Observation cleanup previews by default. Deletion requires `--apply` and `--confirm-database <exact-database-name>`; no retention age or automatic schedule is configured.

The analytics harness requires `TEST_DATABASE_URL` to name a disposable database ending in `_test` or `-test`, and all workload values are required. It creates synthetic data, reports latency percentiles without a pass/fail target, and removes its fixture afterward.

## Validation and safety

Run the standard validation checks with:

```sh
bun run typecheck
bun run test
bun run build
```

Use `bun run test:probes` or `bun run test:api` to run focused test suites. Probe tests use local TCP, HTTP, DNS, and SNMP fixtures. PostgreSQL integration tests are skipped unless `TEST_DATABASE_URL` is set; if enabled, it must point to a disposable database ending in `_test` or `-test`. Never run integration or load tests against a production, pilot, or otherwise valuable database.

The current implementation is a proof of concept. Production packaging, real-equipment piloting, automated production backups, and cutover are out of scope. No legacy import is planned. Backup and restore rehearsals must remain isolated to disposable databases; see [Operations](docs/operations.md).
