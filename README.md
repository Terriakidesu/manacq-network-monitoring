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

## Run the services

Use separate terminals:

```sh
bun run dev:api
bun run dev:web
bun run dev:worker
```

The API listens on `127.0.0.1:3001`; Vite listens on `127.0.0.1:5173` and proxies API and readiness requests. The worker is a separate process. Configure `PROBE_ALLOWED_HOSTS` and `PROBE_ALLOWED_PORTS` for explicitly approved test fixtures; production must set an explicit allowlist. SNMPv2c credentials are supplied to the worker using `SNMP_COMMUNITY`, not stored in check definitions.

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
