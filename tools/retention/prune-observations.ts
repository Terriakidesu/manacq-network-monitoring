import {
  countObservationsBefore,
  createDatabase,
  pruneObservationsBefore,
} from "../../packages/database/src";
import { parseRetentionArguments } from "./arguments";

function databaseNameFromUrl(value: string): string {
  const url = new URL(value);
  const databaseName = decodeURIComponent(url.pathname.replace(/^\/+/, ""));
  if (!databaseName) throw new Error("DATABASE_URL must include a database name.");
  return databaseName;
}

export async function runRetentionCommand(args: string[]): Promise<void> {
  const options = parseRetentionArguments(args);
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is required.");
  const databaseName = databaseNameFromUrl(connectionString);
  if (options.apply && options.confirmDatabase !== databaseName) {
    throw new Error(
      `Refusing to prune "${databaseName}". Repeat --apply with --confirm-database "${databaseName}".`,
    );
  }

  const sql = createDatabase(connectionString);
  if (!sql) throw new Error("Could not connect to the retention database.");
  try {
    if (!options.apply) {
      const observations = await countObservationsBefore(sql, options.before);
      console.info(JSON.stringify({
        event: "retention.preview",
        database: databaseName,
        before: options.before.toISOString(),
        observations: observations.toString(),
        apply: false,
      }));
      return;
    }

    const result = await pruneObservationsBefore(
      sql,
      options.before,
      options.batchSize,
    );
    console.info(JSON.stringify({
      event: "retention.completed",
      database: databaseName,
      before: options.before.toISOString(),
      observationsDeleted: result.deleted.toString(),
      batches: result.batches,
      apply: true,
    }));
  } finally {
    await sql.end();
  }
}

if (import.meta.main) {
  try {
    await runRetentionCommand(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Retention command failed.");
    process.exitCode = 1;
  }
}
