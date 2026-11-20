import postgres, { type Sql } from "postgres";
import { readdir } from "node:fs/promises";
import { join } from "node:path";

export { countObservationsBefore, pruneObservationsBefore } from "./retention";

export function createDatabase(
  connectionString = process.env.DATABASE_URL,
): Sql | null {
  if (!connectionString) return null;
  return postgres(connectionString, {
    max: 10,
    connect_timeout: 5,
    idle_timeout: 20,
    onnotice: () => {},
  });
}

export async function runMigrations(sql: Sql): Promise<string[]> {
  const migrationDirectory = join(import.meta.dir, "../migrations");
  const files = (await readdir(migrationDirectory))
    .filter((file) => /^\d+_[a-z0-9_]+\.sql$/.test(file))
    .sort();

  return await sql.begin(async (transaction) => {
    await transaction`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `;
    await transaction`SELECT pg_advisory_xact_lock(682910423)`;
    const appliedRows = await transaction<{ version: string }[]>`
      SELECT version FROM schema_migrations
    `;
    const applied = new Set(appliedRows.map((row) => row.version));
    const newlyApplied: string[] = [];

    for (const file of files) {
      if (applied.has(file)) continue;
      const contents = await Bun.file(join(migrationDirectory, file)).text();
      for (const statement of contents.split(";")) {
        if (statement.trim()) await transaction.unsafe(statement);
      }
      await transaction`INSERT INTO schema_migrations (version) VALUES (${file})`;
      newlyApplied.push(file);
    }

    return newlyApplied;
  });
}
