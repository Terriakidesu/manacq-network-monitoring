import { createApiApp } from "./app";

const portValue = Number(process.env.API_PORT ?? 3001);
const port = Number.isInteger(portValue) && portValue > 0 && portValue <= 65_535
  ? portValue
  : 3001;
const hostname = process.env.API_HOST?.trim() || "127.0.0.1";

const app = createApiApp().listen({ hostname, port });
console.info(
  JSON.stringify({
    event: "api.started",
    host: app.server?.hostname,
    port: app.server?.port,
    databaseConfigured: Boolean(process.env.DATABASE_URL),
  }),
);
