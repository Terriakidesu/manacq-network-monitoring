import type { Sql } from "postgres";

const MAX_BATCH_SIZE = 50_000;

function validateRetentionInput(before: Date, batchSize?: number): void {
  if (Number.isNaN(before.getTime())) {
    throw new Error("Retention cutoff must be a valid date.");
  }
  if (before.getTime() > Date.now()) {
    throw new Error("Retention cutoff must not be in the future.");
  }
  if (
    batchSize !== undefined &&
    (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > MAX_BATCH_SIZE)
  ) {
    throw new Error(`Retention batch size must be between 1 and ${MAX_BATCH_SIZE}.`);
  }
}

export async function countObservationsBefore(
  sql: Sql,
  before: Date,
): Promise<bigint> {
  validateRetentionInput(before);
  const rows = await sql<{ count: string }[]>`
    SELECT count(*)::text AS count
    FROM observations
    WHERE observed_at < ${before}
  `;
  return BigInt(rows[0]?.count ?? "0");
}

export async function pruneObservationsBefore(
  sql: Sql,
  before: Date,
  batchSize = 5_000,
): Promise<{ deleted: bigint; batches: number }> {
  validateRetentionInput(before, batchSize);
  let deleted = 0n;
  let batches = 0;

  while (true) {
    const rows = await sql.begin(async (transaction) =>
      await transaction<{ id: string }[]>`
        WITH stale AS (
          SELECT id
          FROM observations
          WHERE observed_at < ${before}
          ORDER BY observed_at, id
          FOR UPDATE
          LIMIT ${batchSize}
        )
        DELETE FROM observations observation
        USING stale
        WHERE observation.id = stale.id
        RETURNING observation.id
      `,
    );
    if (rows.length === 0) break;
    deleted += BigInt(rows.length);
    batches += 1;
  }

  return { deleted, batches };
}
