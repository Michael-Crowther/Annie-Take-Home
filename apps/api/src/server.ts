import { existsSync } from "node:fs";
import { serve } from "@hono/node-server";
import { createServer } from "./app";
import { databaseFromEnv } from "./db/client";

if (existsSync(".env")) {
  process.loadEnvFile(".env");
}

const { db } = databaseFromEnv();
const app = createServer(db);
const port = 8080;

serve({
  fetch: app.fetch,
  port,
});

console.log(`API listening on http://localhost:${port}`);
