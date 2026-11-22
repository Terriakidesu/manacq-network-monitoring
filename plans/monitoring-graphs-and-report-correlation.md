# Monitoring graphs and report correlation

## Goal

Make two questions easy to answer:

1. Is the network getting better or worse?
2. Do user-reported problems line up with recorded network failures?

Keep the interface understandable: shared filters, a few useful graphs, clear explanations, and links to the underlying evidence. This remains a local proof of concept, not a production rollout.

## Current state

- The overview has a basic health donut.
- Monitoring reports provide daily and per-device tables, summary figures, and CSV exports.
- Staff can manually link a problem report to an incident on the same device.
- There are no real observation-history graphs or automatic correlation suggestions.
- The device Observation history section still contains an unfinished message.

## What to build

### 1. Real device history

Replace the unfinished Observation history section with:

- An availability timeline showing successful checks, failed checks, and unknown results.
- A latency graph for checks that actually measure latency.
- A check selector and simple time ranges: last hour, 24 hours, 7 days, and custom.
- Incident periods drawn on the timeline, with links to incident details.
- Tooltips showing timestamp, result, check type, latency when available, and failure details.

Rules:

- Missing or stale observations must be visible as gaps, never successful checks or zero latency.
- Clearly distinguish a failed observation from a confirmed incident.
- Label time zones explicitly. Use UTC for analytics and correlation comparisons.
- Do not combine unrelated check latency into one misleading line.

### 2. Monitoring report graphs

Add two focused graphs above the existing tables:

- **Availability over time:** successful, failed, and unknown observations by time bucket, with sample counts available.
- **Latency over time:** average and p95 latency for the selected device/check scope.

Use one page-level filter bar for campus, device, check type where applicable, and date range. Keep the current tables and CSV export as the detailed, accessible alternative.

Show the selected scope, last refresh time, and data coverage so a nearly empty graph is not mistaken for a healthy network.

### 3. Shared problems-and-outages timeline

Add an **Evidence** view within Monitoring reports, controlled by the same campus, device, and time filters.

Show three aligned rows on one time axis:

1. Recorded check failures and collection gaps.
2. Confirmed incident periods.
3. User-reported problem periods or occurrence markers.

Selecting a report or incident opens a compact evidence summary with:

- Campus and device.
- When the problem occurred and when it was submitted.
- Relevant failure or incident times.
- Existing links and suggested matches.
- A link to open the complete report, device, or incident.

Keep the timeline readable on mobile with stacked rows and a bounded horizontal scroll area rather than making the entire page scroll sideways.

### 4. Explainable matching suggestions

Suggest related incidents without automatically claiming they caused a report.

Start with simple rules:

- **Same device + overlapping times:** strongest suggestion.
- **Same campus + overlapping times:** broader suggestion requiring staff review, especially when no device was selected.
- **Unknown occurrence time:** identify the uncertainty; do not treat submission time as confirmed occurrence time.
- **Nearby but non-overlapping times:** optionally show as nearby evidence, clearly separate from overlap matches.

Use the report's recorded problem start/end times where available. Confirm the existing data fields before adding any new ones. If needed, add an optional occurrence end time with validation that it follows the start time.

For a report without an end time, compare against its known start point and a clearly stated search window. Do not silently treat it as an indefinitely ongoing outage.

Every suggestion must explain itself, for example:

> Same device; incident overlapped the reported problem by 12 minutes.

Include:

- Suggested incident, check type, and state.
- Match reason and relevant times.
- **Link incident** action.
- **Dismiss suggestion** action that persists for that report/incident pair.
- **Remove link** action for correcting an existing association.

Campus-level suggestions must be supported deliberately by API permissions and validation; the current same-device linking rule must not be bypassed in the browser.

### 5. A small review queue

Provide three staff-only views:

- **Reports needing review:** reports without a staff-confirmed incident link, with suggestions where available.
- **Linked reports:** reports with confirmed associations.
- **Incidents without reports:** incidents that have no linked user reports.

Keep uncertainty explicit:

- “No matching evidence found” is not “the report is wrong.”
- “Incident without reports” is not “nobody was affected.”
- “Linked” means staff associated the records, not that root cause was proven.

Allow filtering by campus, device, report state, incident state, and time range without introducing a separate set of controls inside every card.

## Necessary supporting work

### API and storage

- Add a bounded observation-history endpoint with device/check scope and time range.
- Return chronological, bucketed data appropriate to the selected range; preserve counts and missing-data meaning.
- Define documented range and result-size limits. Avoid sending an entire observation history to the browser.
- Add staff-only evidence and suggestion endpoints.
- Persist suggestion dismissals and link/unlink actions with acting user and timestamps.
- Preserve existing link history and prevent duplicate associations.
- Add indexes only where the history and overlap queries need them.
- Validate dates, time zones, identifiers, campus/device relationships, and access on the server.

### Permissions

- Keep raw monitoring evidence and correlation review restricted to staff.
- Only authorized staff can link, unlink, or dismiss suggestions.
- Reporter accounts must not gain access to other users' reports or private notes.
- Continue enforcing CSRF protection for every change.
- Treat suggestion explanations as data: never include private report conversation text in shared analytics.

### Reliability and performance

- Compare times consistently in UTC, with explicit display labels.
- Clip incident periods to the selected window; clearly mark incidents still ongoing.
- Use overlap queries that include incidents opened before the selected range.
- Keep unknown observations, disabled checks, and collection gaps distinct.
- Do not fabricate per-bucket p95 by averaging existing p95 values.
- Do not silently truncate matching records; show limits or pagination.
- Reuse existing query caching and invalidate affected evidence after link/unlink/dismiss actions.

## Quality-of-life features

Keep these small and useful:

- Shareable URLs preserving filters, date range, and selected report/incident.
- “View monitoring evidence” from a problem report.
- “View related reports” from an incident.
- “Zoom to this problem” to focus the timeline on its relevant window.
- A visible reset-filters action.
- Legends that explain failed checks, incidents, unknown results, and gaps.
- Clear loading, empty, error, and retry states.
- Keyboard-accessible controls and a table/list alternative to each graph.
- Mobile-friendly labels and controls; reduced-motion support.
- Refresh without losing the current filters or selection.

Do not add predictive AI, complex confidence percentages, a network topology map, or an external notification system for this slice.

## Delivery order

### Phase 1 — History and foundations

1. Confirm observation, incident, and report occurrence fields.
2. Define history/overlap response shapes and query limits.
3. Implement the history endpoint and its tests.
4. Replace the unfinished device history section with real graphs and a data table.

**Done when:** a device's recorded results and latency can be inspected over time, with gaps shown correctly and no unfinished history message.

### Phase 2 — Report graphs and shared evidence

1. Add availability and latency graphs to Monitoring reports.
2. Build the shared timeline using the existing page-level filters.
3. Add evidence summaries and navigation to full records.
4. Preserve tables, CSV behavior, and filtered URLs.

**Done when:** staff can select a real report and visually compare its problem times with failures and incident periods.

### Phase 3 — Suggestions and review workflow

1. Implement deterministic same-device and campus-level suggestions.
2. Add explicit link/unlink and persistent dismissal actions with audit history.
3. Add the three review queue views.
4. Add cross-links from reports and incidents.

**Done when:** staff can understand why a match was suggested, confirm or reject it, and return later without losing their decision.

### Phase 4 — Polish and verification

1. Add the quality-of-life features above.
2. Verify desktop/mobile layouts, keyboard operation, and screen-reader labels.
3. Check API permissions, boundary cases, and query sizes.
4. Remove obsolete history-placeholder markup and styling after replacement.

**Done when:** the acceptance checks below pass with visible test evidence.

## Verification and acceptance checks

Use controlled fixtures and a disposable `_test` database only. Do not connect to legacy or production databases. Browser mocks can verify UI behavior, but cannot substitute for PostgreSQL integration verification.

### Matching fixtures

Cover at least:

- Same device and overlapping incident/report times.
- Same campus but different or unspecified device.
- Same device with no overlap.
- Incident opened before the selected window.
- Ongoing incident, point-in-time report, and report without a reliable occurrence time.
- Report submitted well after the actual problem.
- A daylight-saving/time-zone boundary.
- Several check incidents affecting one report, without duplicate suggestions.
- Dismissed suggestion, removed link, and already-linked incident.
- Missing observations with no confirmed incident.

### Tests

- Unit tests for overlap rules, time buckets, and gap handling.
- API tests for filters, bounds, authorization, CSRF, and link/dismiss actions.
- PostgreSQL integration tests for history retrieval, overlap queries, persistence, and audit records.
- Browser tests for graphs, evidence selection, review actions, refresh, and shareable filters.
- Responsive checks at 320px, 390px, tablet, and desktop widths.
- Keyboard tests and readable table/list alternatives.
- Run `bun run typecheck`, `bun run test`, and `bun run build`.

### Final user-facing acceptance

- [ ] Device history contains actual recorded results, not an unfinished notice.
- [ ] Availability and latency trends are visible without opening a CSV.
- [ ] A report's occurrence time can be compared with monitoring failures on one screen.
- [ ] Each suggested association has a clear, factual reason.
- [ ] Staff can link, unlink, and dismiss with persistent, audited results.
- [ ] Reports with no evidence and incidents with no reports remain easy to find.
- [ ] Unknown data never appears as healthy or as zero latency.
- [ ] Reporter privacy and staff permissions are preserved.
- [ ] Existing reports, incident workflows, tables, and exports continue to work.
- [ ] Real database verification is reported separately from mocked browser checks.
