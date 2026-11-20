# Migration plan: Network Monitoring and Reporting

Build a **new, independent application in a separate directory** using **Bun + Elysia + Vite + React**, keeping the existing Go application untouched as a reference and rollback option.

This is a **scoped rebuild**, not a line-by-line conversion.

## 1. Scope and assumptions

For planning purposes:

- **Monitoring** includes inventory, network checks, metrics, incidents and diagnostics.
- **Reporting** includes both user-submitted network problems and generated monitoring summaries/exports.
- PostgreSQL remains the database.
- The first deployment should support Windows, matching the current environment.
- Existing data should be preservable, but importing it is a deliberate migration step—not something development does automatically.
- No production database changes occur during development.

The interpretation of “reporting,” destination directory and data-import requirements should be confirmed before implementation.

### Keep and rebuild

| Area | Included functionality |
|---|---|
| Inventory | Campuses, device registration, locations, models and capability profiles |
| Availability | TCP reachability, HTTP and DNS checks |
| SNMP | Existing SNMPv2c checks and supported numeric measurements |
| History | Observations, latency, metric history and freshness |
| Incidents | Automatic opening, acknowledgement, recovery and resolution |
| Dashboard | Campus health, device status, latency and incident summaries |
| Problem reports | Submission, conversations, assignment, status and incident linking |
| Monitoring reports | Availability, incidents, device performance and problem-report summaries |
| Security | Accounts, sessions, permissions and audit logging |
| Operations | Worker health, diagnostics, retention and monitoring settings |

### Exclude from the new application

- Pi-hole/AdGuard integrations and related UI.
- DNS-filter policies.
- Bandwidth restriction and enforcement features.
- Policy definitions, versions and approvals.
- Academic access requests and approval workflows.
- Integration jobs for policy enforcement.
- Daily usage limits and devices-per-user settings.
- Coverage expansion planning.
- Approval-only role.
- Settings and documentation specific to those removed modules.

**Keep DNS health checks and measured traffic metrics.** These monitor the network; they do not filter DNS or enforce bandwidth limits.

### Defer unless explicitly requested

- SNMPv3.
- ICMP ping: current “reachable” checks use TCP, not ICMP.
- Automatic network discovery.
- Network configuration changes.
- Email/SMS/push notifications.
- Scheduled report delivery.
- PDF generation.
- Attachments.
- Controller-specific integrations.
- Redis, distributed queues or microservices.

These should not delay the initial migration.

---

## 2. Directory and repository strategy

Suggested destination:

```text
D:\Dev\Go\network-management          Existing application: unchanged
D:\Dev\bun\manacq-network-monitoring            New application: proposed
```

The destination is a placeholder until confirmed.

Use an independent Git repository with its own:

- Dependencies and lockfile.
- Environment configuration.
- Database and credentials.
- Build scripts.
- Tests.
- Deployment definitions.
- Documentation.

Do not copy `.env`, existing binaries, session data, development artifacts or secrets into the new repository.

### Proposed structure

```text
network-monitoring/
├── apps/
│   ├── api/
│   │   └── src/
│   │       ├── modules/
│   │       │   ├── auth/
│   │       │   ├── inventory/
│   │       │   ├── monitoring/
│   │       │   ├── incidents/
│   │       │   ├── problem-reports/
│   │       │   ├── analytics/
│   │       │   └── settings/
│   │       └── index.ts
│   ├── web/
│   │   └── src/
│   │       ├── app/
│   │       ├── features/
│   │       ├── components/
│   │       └── lib/
│   └── worker/
│       └── src/
├── packages/
│   ├── contracts/
│   ├── database/
│   ├── domain/
│   ├── probes/
│   └── config/
├── tools/
│   ├── admin/
│   └── migration/
├── tests/
│   ├── integration/
│   ├── e2e/
│   └── fixtures/
├── deploy/
├── docs/
├── package.json
├── bun.lock
└── .env.example
```

Use Bun workspaces. Share domain logic and contracts, but never expose database code or secrets to the frontend.

---

## 3. Target architecture

```text
Browser
   │
   ▼
React application
   │ /api/v1
   ▼
Elysia API ───────────────► PostgreSQL
                                ▲
                                │
                         Bun monitoring worker
                                │
                                ▼
                         Network equipment
```

### Recommended stack

| Concern | Choice |
|---|---|
| Runtime/package manager | Bun |
| Language | TypeScript, strict mode |
| API | Elysia |
| Frontend | React + Vite |
| Routing | React Router |
| Server-state handling | TanStack Query |
| Database | PostgreSQL |
| Data access | Drizzle with a Bun-compatible PostgreSQL driver, validated first |
| Schema changes | Reviewed, versioned SQL migrations |
| API contracts | Elysia schemas and generated OpenAPI |
| Unit/integration tests | Bun test |
| Browser tests | Playwright |
| Charts | A React chart library selected during the dashboard phase |

Pin the actual versions after compatibility testing.

### Deployment rules

- API and worker remain separate processes.
- Development uses Vite’s proxy for `/api`.
- Production serves the React build and API under one origin.
- The Vite development server is not the production frontend server.
- PostgreSQL remains the only required stateful service.
- Schema migrations run as an explicit deployment step, not independently from every process.

---

## 4. Database strategy

### Recommended approach: new database with selective import

Because the scope is shrinking substantially, create a clean database for the new application rather than modifying the old application’s schema.

This provides:

- No risk to the existing application during development.
- No unwanted policy tables in the new schema.
- A simpler migration history.
- Explicit treatment of removed roles and settings.
- Repeatable import rehearsals.

### Preserve or map these entities

- Users.
- Campuses.
- Devices and capability metadata.
- Check definitions.
- Observations and measured values.
- Latest-check state.
- Incidents and incident events.
- Problem reports, messages and incident links.
- Relevant monitoring settings.
- Audit history where appropriate.

Preserve UUIDs when practical to retain relationships. Handle identity sequences explicitly after importing numeric IDs.

### Do not import into active modules

- Policies and policy versions.
- Academic access requests.
- Enforcement integration jobs.
- Coverage plans.
- Policy-only settings.

Those records remain in the original database and its backups. Historical audit entries mentioning removed modules can remain archived without recreating those features.

### Import requirements

The import tool must:

1. Read the legacy database using read-only credentials.
2. Validate its schema version.
3. Support validation-only execution.
4. Preserve timestamps and relationships.
5. Reject unsupported check definitions rather than silently changing them.
6. Produce row counts, mapping results and validation failures.
7. Refuse accidental repeated imports unless explicitly supported.
8. Never write to the legacy database.

Do not copy the Goose migration-history table. The new database gets its own migration history.

### Import disposition

The owner confirmed that there is no retained legacy dataset; the legacy records were test/dummy data. Do not connect to or import from the legacy database. Start the new application with a clean schema and explicitly created disposable fixtures. Revisit the importer only if retained historical data are later identified.

### Observation retention tooling

Do not choose a retention period until expected history and reporting needs are approved. The current maintenance command takes an explicit UTC cutoff, previews by default, and requires both `--apply` and confirmation of the exact target database name to delete. Deletes run in bounded batches and remove observation rows only; check runs, incidents, reports, and audit records are retained. No automatic retention schedule is configured.

---

## 5. Authentication and authorization

Retain the current security model rather than replacing it with browser-stored JWTs.

### Sessions

- Opaque session token in an `HttpOnly` cookie.
- Store only the token hash in PostgreSQL.
- Secure cookies in production.
- Appropriate SameSite policy.
- CSRF protection for login and state-changing requests.
- Session rotation after authentication.
- Session expiry and logout.
- Account disablement revokes access promptly.
- Login rate limiting.
- No secrets in application logs.

Existing passwords are Argon2id PHC hashes. Test them against Bun’s password verification support before selecting the final implementation.

**Plan to require a fresh login after cutover.** Preserving passwords does not require preserving active sessions.

### Proposed roles

| Role | Permissions |
|---|---|
| Student/reporter | View permitted network status; submit and view own reports |
| Agent | Work the report queue and read monitoring data |
| Network administrator | Manage inventory/checks and operate monitoring |
| System administrator | Manage accounts, configuration and all monitoring functions |

Remove the approval-only role from the new application.

Any existing `approver` account requires an explicit mapping decision. Do not automatically promote it to administrator.

All access restrictions must be enforced by the API, including ownership checks and exclusion of internal messages from student responses.

---

## 6. Monitoring engine

This is the highest-risk part and should be validated before building most screens.

### Supported checks

| Check | Required behavior |
|---|---|
| TCP | Connect to a configured host and port |
| HTTP | Check response status with bounded timeout and redirects |
| DNS | Resolve the configured name and record the result |
| SNMP | Read configured OIDs and supported metric sources |

Do not call TCP reachability “ping” in the interface.

### Shared probe contract

Each probe returns:

- Check identifier.
- Observation timestamp.
- Result: success, failure or unknown.
- Latency where measured.
- Optional measured value and unit.
- Sanitized diagnostic detail.

Staleness should be derived from observation age and scheduling expectations, not manufactured as a successful measurement.

### Worker requirements

- Bounded concurrent execution.
- Per-check timeouts and cancellation.
- Safe check claiming or leases.
- No duplicate concurrent execution of the same check.
- Expired-lease recovery after crashes.
- Transactional observation/current-state/incident updates.
- Worker heartbeat and last-successful-cycle visibility.
- Graceful shutdown.
- Controlled retry behavior.
- Separate collector failures from confirmed target failures.

A stopped worker or failed database connection must not make the whole network appear offline.

### SNMP requirements

Port the semantics in `internal/monitor/snmp.go` and its tests, including:

- Scalar reads.
- Client-table counts.
- Counter-derived rates.
- Signal aggregation.
- Missing/unsupported OIDs.
- Timeouts and malformed responses.
- Counter resets and wraparound.
- First-sample behavior when a rate cannot yet be calculated.
- Large counter precision: do not blindly convert Counter64 values to JavaScript numbers.

Keep simulated fixture equipment explicitly labelled. Never generate monitoring readings to fill empty charts.

### Manual diagnostics

Replace long-running probe work inside API requests with:

1. Authorized request to run a check.
2. Persisted execution request.
3. Worker execution.
4. UI polling for completion.

Manual and scheduled execution must use the same probe implementation and concurrency safeguards.

### Probe security

The application intentionally reaches internal systems, so use configurable approved network ranges rather than a blanket ban on private addresses.

Restrict:

- Who can create targets.
- Allowed protocols and ports.
- Loopback, metadata and other sensitive destinations as appropriate.
- Redirect destinations.
- Response sizes and execution time.
- Exposure of SNMP credentials in responses and logs.

---

## 7. Incidents and health calculations

Extract the existing business rules into testable domain services.

### Preserve

- Configurable consecutive-failure thresholds.
- Incident deduplication.
- Acknowledgement and actor tracking.
- Recovery recording.
- Configurable auto-resolution after successful checks.
- Manual resolution with audit history.
- Incident timelines.
- Links between incidents and user reports.

Document deliberate behavior changes rather than copying implementation bugs.

### Define metric semantics before implementing charts

Specify:

- Device health when its checks disagree.
- Treatment of disabled and never-run checks.
- When observations become stale.
- How unknown periods affect availability.
- Whether availability is sample-based or time-weighted.
- Campus aggregation rules.
- Partial reporting periods.
- Latency aggregation.
- Traffic-rate units and counter handling.

Display collection gaps explicitly. An empty dataset must not become “100% uptime.”

Use UTC storage, explicit display/report timezones and consistent time-range boundaries.

The first monitoring-analytics slice uses these explicit rules:

- Date filters are inclusive UTC calendar dates, translated to a half-open timestamp range; the end is capped at the current time for an in-progress day.
- Availability is a sample success rate over scheduled observations: successes divided by success plus failure samples. Unknown samples are counted separately and excluded from the denominator. No known samples means no rate; this is not time-weighted uptime.
- Mean and p95 latency use non-null latency values from scheduled observations only. Daily rows are emitted even for days with no samples.
- Incident frequency counts incidents opened in the range. Outage minutes are the overlap between the range and each incident's open-to-recovered interval, using resolution time only when recovery was not recorded.
- Problem-report counts use reports submitted in the range. Response and resolution averages include only milestones that occurred before the range end; reports without a device remain in filtered totals.
- Raw SNMP values are not aggregated until counter/gauge semantics and measurement units are modeled.

---

## 8. React application

Build around monitoring tasks rather than recreating every legacy page.

### Proposed navigation

```text
Overview
Devices
Incidents
Problem reports
Monitoring reports
Diagnostics
Settings
```

Students/reporters receive a smaller interface:

```text
Network status
My reports
Report a problem
```

### Main screens

**Overview**
- Campus health.
- Healthy, degraded, failing and unknown counts.
- Active incidents.
- Recent monitoring activity.
- Data freshness and worker health.

**Devices**
- Search, filters and server-side pagination.
- Registration and editing.
- Overview, checks, metrics, history and settings tabs.
- Capability-aware empty states.

**Incidents**
- Filters by state, severity, campus and device.
- Timeline.
- Acknowledge/resolve actions.
- Related reports.

**Problem reports**
- Submission and own-report tracking.
- Staff queue.
- Assignment, priority and status.
- Public replies and internal notes.
- Correlated monitoring evidence.
- Incident linking.
- Existing SLA targets retained initially, unless intentionally removed.

**Monitoring reports**
- Date range and campus/device filters.
- Availability summary.
- Incident frequency and duration.
- Latency and supported metric trends.
- Problem-report counts and resolution metrics.
- CSV export and print-friendly views.

**Diagnostics**
- API/database readiness.
- Worker heartbeat.
- Check freshness.
- Manual execution status.
- Sanitized recent errors.

**Settings**
- Monitoring intervals and thresholds.
- Incident recovery rules.
- Relevant report categories and SLA targets.
- Retention.
- Accounts and permissions.

### UI standards

- URL-backed filters and tabs.
- Loading, empty, stale, permission-denied and error states.
- Accessible forms and keyboard navigation.
- Responsive layouts.
- No invented readings or misleading charts.
- Background polling initially; WebSockets are unnecessary for the first release.

---

## 9. API design

Use versioned endpoints under `/api/v1`.

| Area | Example routes |
|---|---|
| Authentication | `/auth/session`, `/auth/login`, `/auth/logout` |
| Inventory | `/campuses`, `/devices`, `/devices/:id` |
| Checks | `/devices/:id/checks`, `/checks/:id` |
| Observations | `/checks/:id/observations` |
| Manual execution | `/checks/:id/runs`, `/check-runs/:id` |
| Dashboard | `/overview`, `/campuses/:id/health` |
| Incidents | `/incidents`, `/incidents/:id/events` |
| Problem reports | `/problem-reports`, `/problem-reports/:id/messages` |
| Analytics | `/analytics/availability`, `/analytics/incidents` |
| Exports | `/exports/availability.csv` |
| Operations | `/diagnostics`, `/settings`, `/users` |

Retain `/healthz` for process liveness and `/readyz` for database-backed readiness.

API conventions:

- Request and response validation.
- Stable machine-readable error codes.
- Parameterized SQL.
- Allowlisted sorting and bounded pagination.
- Consistent timestamp/ID serialization.
- Explicit decimal and bigint handling.
- Response schemas that prevent accidental secret disclosure.
- Export access checks identical to screen access checks.
- CSV formula-injection protection.
- Request IDs and structured logs.

---

## 10. Implementation phases and gates

| Phase | Deliverables | Completion gate |
|---|---|---|
| **0. Scope and baseline** | Confirm removals, reporting meaning, destination, role mapping and data needs; inventory retained workflows | Approved feature matrix |
| **1. Compatibility spikes** | PostgreSQL driver, Argon2id verification, TCP/HTTP/DNS/SNMP, Windows process behavior | All critical dependencies work under the selected Bun version |
| **2. Foundation** | Workspace, strict TypeScript, configuration, logging, migrations, API shell, React shell and test setup | Reproducible build and isolated test database |
| **3. Identity and inventory** | Sessions, permissions, account CLI, campuses, devices and check definitions | Role/ownership tests and working inventory flow |
| **4. Monitoring vertical slice** | Worker scheduling, probes, observations, freshness and device history | Real fixture result visible end-to-end; duplicate/crash tests pass |
| **5. Incidents and dashboard** | Threshold rules, dedupe, timelines, summaries and charts | Domain tests and dashboard/query agreement |
| **6. Problem reporting** | Student flow, queue, messages, assignment, evidence and SLA behavior | Ownership/privacy and lifecycle tests pass |
| **7. Analytics and exports** | Defined report calculations, filters, CSV and print views | Report totals match independently verified SQL |
| **8. Data disposition and hardening** | No-import decision, security tests, observation retention, disposable restore/load rehearsals | No legacy/production access; local hardening checks pass; fleet-capacity acceptance is out of scope |
| **9. Deployment and pilot (out of scope)** | Service definitions, production backups and real-equipment pilot | Not applicable to this proof of concept |
| **10. Cutover (out of scope)** | Final import, traffic switch and operational verification | Not applicable; no deployment or cutover will occur |

Build vertical slices: API, database, worker behavior and UI together. Avoid implementing the entire backend before validating that the frontend and real probes work with it.

Phase 8's legacy-import deliverable is waived for the current scope because no retained legacy data exists. Local security, retention and restore checks apply. A representative-capacity acceptance target is not applicable to this proof of concept; no fleet size, history requirement or retention period was supplied.

The analytics load harness accepts an explicit workload, requires a disposable `TEST_DATABASE_URL`, and removes its synthetic fixture on completion. Its output is a measurement, not a capacity acceptance threshold.

Owner scope clarification: this application is a proof of concept and will not be deployed. Service packaging, real-equipment pilots, production backup automation, and cutover are intentionally out of scope. Continue using only controlled probe fixtures and disposable databases.

---

## 11. Verification plan

### Unit tests

- Role permissions.
- Session handling.
- Input validation.
- Incident transitions and deduplication.
- Availability/freshness calculations.
- Counter-to-rate conversion.
- SLA calculations.
- Report time boundaries.

### PostgreSQL integration tests

- Migration from an empty database.
- Import transformations and ID preservation (not applicable: no retained source data).
- Foreign keys and relational integrity.
- Observation/incident transactions.
- Worker leases and restart behavior.
- Filtering and pagination.
- Retention without damaging linked records.
- Representative analytics queries.

Use isolated test databases or schemas—never the pilot database.

### Probe tests

Use controlled local fixtures for:

- TCP success/refusal/timeout.
- HTTP expected/unexpected status and redirects.
- DNS success/failure.
- SNMP scalar/table/counter/signal readings.
- Unsupported data and partial failures.

### Browser tests

- Browser login/logout and core workflows for reporter and staff roles; role permissions are covered by API tests.
- Student cannot read another student’s report.
- Internal staff notes never appear to students.
- Unauthorized direct API requests fail.
- Register device → configure check → observe real result.
- Failure → incident → recovery.
- Submit report → staff reply → resolution.
- Filters, pagination and CSV access.

### Reliability tests

- Database interruption.
- Worker crash and restart.
- Duplicate worker startup.
- Slow/unreachable devices.
- API restart during a report submission.
- Backup restoration.
- Synthetic load measurement; fleet-capacity acceptance is out of scope.

Set performance targets only if the project scope changes; base them on approved fleet, check interval, retention and concurrency inputs rather than guesses.

---

## 12. Deployment, cutover and rollback

### Development and pilot

- Separate database, service names and ports.
- Legacy application continues unchanged.
- New probes target fixtures first.
- Pilot checks against real equipment run only after authorization.
- Avoid doubling the probe load across the whole fleet during parallel testing.

### Production cutover

1. Rehearse the import and record its duration.
2. Verify backups can actually be restored.
3. Announce a short maintenance window.
4. Stop legacy writes and the legacy worker.
5. Take the final consistent database snapshot/export.
6. Run and validate the import.
7. Start the new API and worker.
8. Switch the application URL/proxy.
9. Require fresh logins.
10. Verify monitoring, incident rules, permissions and report submission.
11. Watch logs, worker heartbeat and freshness during the observation window.

### Rollback

Keep the old application and database intact.

If rollback is required:

- Stop the new worker before restarting the old one.
- Switch traffic back.
- Preserve the new database for investigation.
- Reconcile reports, messages and other writes created after cutover.

**Rollback is not automatically lossless once the new application accepts writes.** Define that reconciliation procedure before launch.

---

## 13. Proof-of-concept acceptance

This checklist records the accepted proof-of-concept scope, not production readiness or a production migration:

- [x] The new application runs independently in its own directory.
- [x] The legacy application and database remain untouched; verification used only controlled fixtures and the disposable database.
- [x] Legacy user-policy/enforcement modules and tables are absent; probe-target allowlists remain only as security controls.
- [x] Supported probes produce verified observations from local fixtures.
- [x] Unknown and stale states are distinct from outages.
- [x] Incidents open, deduplicate, recover and resolve correctly.
- [x] Reporters can submit reports without exposing another reporter's data.
- [x] Staff can investigate reports using linked monitoring incidents.
- [x] Monitoring reports and exports match documented calculations.
- [x] Password/history import is not applicable: the owner confirmed there is no retained legacy data.
- [x] API/worker service installation and real-equipment piloting are out of scope; this proof of concept will not be deployed.
- [x] Security, integration and browser checks pass (evidence below).
- [x] Backup restore was rehearsed on a disposable database; production rollback is out of scope.
- [x] Setup and operations documentation matches the proof-of-concept scope.

### Verification evidence (2026-11-20)

- `bun run test`: 22 passed, 4 optional integration tests skipped, 0 failed.
- With `TEST_DATABASE_URL` set to `manacq_network_monitoring_test`, `bun run test:api`: 11 passed, 0 failed.
- `bun run test:probes`: 5 passed, 0 failed. `bun run build`: typecheck passed and Vite built 1,636 modules.
- Playwright on the local UI exercised reporter login and report submission; staff assignment, private note, public reply and state change; reporter visibility (public reply visible, private note hidden); another reporter's direct request returned 404; and a staff member linked an existing fixture incident. At 390×844, the problem-report view had no horizontal overflow and the mobile navigation opened and closed.
- Disposable-database checks found no policy/enforcement tables. Temporary browser-test users, sessions and reports were removed afterward. The synthetic analytics load harness and disposable restore rehearsal are separately recorded above and in `docs/operations.md`.
- A bounded analytics load smoke run created 48 synthetic observations and issued four requests at concurrency two; its fixture was removed. This confirms the harness works, not that any fleet-capacity target has been met.

No representative-fleet capacity threshold is asserted: the expected fleet, history and retention requirements were not specified and are outside this proof-of-concept scope.

**Initial milestone completed:** password/session verification, PostgreSQL access, the four probe types, and an end-to-end monitoring workflow were validated using local fixtures.

The in-scope proof-of-concept work was executed as incremental vertical slices and is tracked in Git history. Deployment, production load acceptance and cutover remain intentionally out of scope.
