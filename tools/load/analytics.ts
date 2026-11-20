import { performance } from "node:perf_hooks";
import {
  createDatabase,
  runMigrations,
} from "../../packages/database/src";
import { PostgresRepository } from "../../apps/api/src/repository";
import { parseLoadTestArguments } from "./arguments";

const dayMilliseconds = 24 * 60 * 60 * 1_000;

function databaseNameFromUrl(value: string): string {
  const url = new URL(value);
  if (!["postgres:", "postgresql:"].includes(url.protocol)) {
    throw new Error("TEST_DATABASE_URL must use PostgreSQL.");
  }
  const name = decodeURIComponent(url.pathname.replace(/^\/+/, ""));
  if (!/(?:^|[_-])test$/i.test(name)) {
    throw new Error("TEST_DATABASE_URL must name a disposable database ending in _test or -test.");
  }
  return name;
}

function utcDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function percentile(values: number[], percentileValue: number): number {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.max(0, Math.ceil(sorted.length * percentileValue) - 1)] ?? 0;
}

async function createFixture(
  sql: NonNullable<ReturnType<typeof createDatabase>>,
  campusId: string,
  options: ReturnType<typeof parseLoadTestArguments>,
  fromDate: string,
): Promise<void> {
  await sql.begin(async (transaction) => {
    await transaction`
      INSERT INTO campuses (id, name, slug, timezone)
      VALUES (${campusId}, 'Disposable load fixture', ${`load-${campusId}`}, 'UTC')
    `;
    await transaction`
      INSERT INTO devices (
        campus_id, name, hostname, location, model, is_fixture
      )
      SELECT ${campusId}, 'Load device ' || generated.device_number,
        '127.0.0.1', 'Disposable load fixture', 'Synthetic', true
      FROM generate_series(1, ${options.devices}) AS generated(device_number)
    `;
    await transaction`
      INSERT INTO checks (
        device_id, kind, target, interval_seconds, timeout_ms,
        failure_threshold, recovery_threshold, auto_resolve_seconds, enabled
      )
      SELECT device.id, 'tcp', '{"host":"127.0.0.1","port":80}'::jsonb,
        60, 1_000, 3, 1, 300, false
      FROM devices device
      CROSS JOIN generate_series(1, ${options.checksPerDevice}) AS check_number
      WHERE device.campus_id = ${campusId}
    `;

    await transaction`
      WITH samples AS (
        SELECT check_definition.id AS check_id,
          day_offset,
          sample_number,
          (${fromDate}::date::timestamp AT TIME ZONE 'UTC')
            + day_offset * interval '1 day'
            + make_interval(
              secs => floor(sample_number * 86400.0 / (${options.samplesPerDay} + 1))::integer
            ) AS observed_at
        FROM checks check_definition
        JOIN devices device ON device.id = check_definition.device_id
        CROSS JOIN generate_series(0, ${options.historyDays - 1}) AS days(day_offset)
        CROSS JOIN generate_series(1, ${options.samplesPerDay}) AS samples(sample_number)
        WHERE device.campus_id = ${campusId}
      ),
      inserted_runs AS (
        INSERT INTO check_runs (
          check_id, source, status, queued_at, completed_at
        )
        SELECT check_id, 'scheduled', 'completed', observed_at, observed_at
        FROM samples
        RETURNING id, check_id, queued_at
      )
      INSERT INTO observations (
        check_id, run_id, observed_at, result, latency_ms, source
      )
      SELECT run.check_id, run.id, sample.observed_at,
        CASE
          WHEN mod(sample.sample_number, 20) = 0 THEN 'failure'
          WHEN mod(sample.sample_number, 20) = 1 THEN 'unknown'
          ELSE 'success'
        END,
        CASE WHEN mod(sample.sample_number, 20) = 1
          THEN NULL
          ELSE 20 + mod(sample.sample_number, 100)
        END,
        'scheduled'
      FROM inserted_runs run
      JOIN samples sample
        ON sample.check_id = run.check_id
        AND sample.observed_at = run.queued_at
    `;
  });
}

async function removeFixture(
  sql: NonNullable<ReturnType<typeof createDatabase>>,
  campusId: string,
): Promise<void> {
  await sql.begin(async (transaction) => {
    await transaction`DELETE FROM devices WHERE campus_id = ${campusId}`;
    await transaction`DELETE FROM campuses WHERE id = ${campusId}`;
  });
}

export async function runAnalyticsLoadTest(args: string[]): Promise<void> {
  const options = parseLoadTestArguments(args);
  const testDatabaseUrl = process.env.TEST_DATABASE_URL;
  if (!testDatabaseUrl) throw new Error("TEST_DATABASE_URL is required.");
  const databaseName = databaseNameFromUrl(testDatabaseUrl);
  const sql = createDatabase(testDatabaseUrl);
  if (!sql) throw new Error("Could not connect to TEST_DATABASE_URL.");

  const campusId = crypto.randomUUID();
  let fixtureCreated = false;
  try {
    await runMigrations(sql);
    const todayUtc = new Date();
    todayUtc.setUTCHours(0, 0, 0, 0);
    const from = new Date(todayUtc.getTime() - options.historyDays * dayMilliseconds);
    const through = new Date(todayUtc.getTime() - dayMilliseconds);
    const fromDate = utcDate(from);
    const throughDate = utcDate(through);
    await createFixture(sql, campusId, options, fromDate);
    fixtureCreated = true;

    const repository = new PostgresRepository(sql);
    const filters = {
      from,
      to: todayUtc,
      fromDate,
      throughDate,
      campusId,
    };
    const durations: number[] = [];
    for (let iteration = 0; iteration < options.iterations; iteration += options.concurrency) {
      const waveSize = Math.min(
        options.concurrency,
        options.iterations - iteration,
      );
      const wave = await Promise.all(
        Array.from({ length: waveSize }, async () => {
          const startedAt = performance.now();
          await repository.monitoringAnalytics(filters);
          return performance.now() - startedAt;
        }),
      );
      durations.push(...wave);
    }

    const sampleCount = options.devices *
      options.checksPerDevice *
      options.historyDays *
      options.samplesPerDay;
    console.info(JSON.stringify({
      event: "load_test.analytics.completed",
      database: databaseName,
      devices: options.devices,
      checksPerDevice: options.checksPerDevice,
      historyDays: options.historyDays,
      samplesPerDay: options.samplesPerDay,
      syntheticObservations: sampleCount,
      concurrentRequests: options.concurrency,
      iterations: options.iterations,
      latencyMs: {
        min: Number(Math.min(...durations).toFixed(2)),
        median: Number(percentile(durations, 0.5).toFixed(2)),
        p95: Number(percentile(durations, 0.95).toFixed(2)),
        max: Number(Math.max(...durations).toFixed(2)),
      },
    }));
  } finally {
    try {
      if (fixtureCreated) await removeFixture(sql, campusId);
    } finally {
      await sql.end();
    }
  }
}

if (import.meta.main) {
  try {
    await runAnalyticsLoadTest(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Analytics load test failed.");
    process.exitCode = 1;
  }
}
