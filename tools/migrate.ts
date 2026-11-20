import { createDatabase, runMigrations } from "../packages/database/src";

const database = createDatabase();
if (!database) {
  console.error("DATABASE_URL is required to run migrations.");
  process.exitCode = 1;
} else {
  try {
    const applied = await runMigrations(database);
    console.log(
      applied.length > 0
        ? `Applied migrations: ${applied.join(", ")}`
        : "Database schema is up to date.",
    );
  } catch (error) {
    console.error("Database migration failed:", error);
    process.exitCode = 1;
  } finally {
    await database.end();
  }
}
