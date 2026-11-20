import { createDatabase } from "../../packages/database/src";

const username = process.argv[2]?.trim();
const password = process.env.MONITORING_ADMIN_PASSWORD;
const sql = createDatabase();

if (!sql) {
  console.error("DATABASE_URL is required. Use a new, isolated application database.");
  process.exitCode = 1;
} else if (!username || !/^[a-zA-Z0-9._-]{1,64}$/.test(username)) {
  console.error("Usage: MONITORING_ADMIN_PASSWORD=... bun run bootstrap:admin -- <username>");
  process.exitCode = 1;
} else if (!password || password.length < 12 || password.length > 1_024) {
  console.error("Set MONITORING_ADMIN_PASSWORD to a value between 12 and 1024 characters.");
  process.exitCode = 1;
} else {
  try {
    const passwordHash = await Bun.password.hash(password, {
      algorithm: "argon2id",
      memoryCost: 19_456,
      timeCost: 2,
    });
    const created = await sql.begin(async (transaction) => {
      await transaction`SELECT pg_advisory_xact_lock(682910424)`;
      const existing = await transaction<{ count: number }[]>`
        SELECT count(*)::integer AS count FROM users
      `;
      if ((existing[0]?.count ?? 0) > 0) {
        throw new Error("Bootstrap refused because an account already exists.");
      }
      const users = await transaction<{ id: string }[]>`
        INSERT INTO users (username, password_hash, role)
        VALUES (${username}, ${passwordHash}, 'system_admin')
        RETURNING id
      `;
      const user = users[0];
      if (!user) throw new Error("Administrator account was not created.");
      await transaction`
        INSERT INTO audit_log (actor_id, action, entity_type, entity_id)
        VALUES (${user.id}, 'account.bootstrap', 'user', ${user.id})
      `;
      return user;
    });
    console.info(`Created the initial system administrator account "${username}" (${created.id}).`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Administrator bootstrap failed.");
    process.exitCode = 1;
  } finally {
    await sql.end();
  }
}
