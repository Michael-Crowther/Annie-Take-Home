import { existsSync } from "node:fs";
import { serve } from "@hono/node-server";
import { createServer } from "./app";
import { databaseFromEnv } from "./db/client";

if (existsSync(".env")) {
  process.loadEnvFile(".env");
}

const { db } = databaseFromEnv();
const app = createServer(db);
const port = Number(process.env.PORT) || 8080;

serve({
  fetch: app.fetch,
  hostname: "0.0.0.0",
  port,
});

console.log(`API listening on http://localhost:${port}`);
