import { Hono } from "hono";
import { cors } from "hono/cors";
import { trpcServer } from "@hono/trpc-server";
import { sessionMiddleware, type AppEnv } from "./auth/session";
import type { AppDatabase } from "./db/client";
import { registerAvailabilityRoutes } from "./routes/availability";
import { registerBookingRoutes } from "./routes/bookings";
import { registerConfigurationRoutes } from "./routes/configuration";
import { registerSessionRoutes } from "./routes/session";
import type { AvailabilitySource } from "./services/availability";
import { northsideAdapterFromEnv } from "./adapters/northside";
import { riversideAdapterFromEnv } from "./adapters/riverside";
import { createContext } from "./trpc/context";
import { appRouter } from "./trpc/router";

export type ServerOptions = {
  availability?: AvailabilitySource[];
  now?: () => Date;
};

export function createServer(db: AppDatabase, options: ServerOptions = {}) {
  const app = new Hono();

  app.use(
    "*",
    cors({
      origin: "http://localhost:3000",
      credentials: true,
      allowHeaders: ["Content-Type", "Authorization"],
      allowMethods: ["POST", "GET", "OPTIONS"],
      exposeHeaders: ["Content-Length"],
      maxAge: 600,
    }),
  );

  app.get("/", (c) => c.text("Hono API running"));

  app.use(
    "/trpc/*",
    trpcServer({
      router: appRouter,
      createContext,
    }),
  );

  const api = new Hono<AppEnv>();
  api.use("*", sessionMiddleware(db));
  registerSessionRoutes(api, db);
  registerConfigurationRoutes(api, { now: options.now });
  registerAvailabilityRoutes(api, () => options.availability ?? adaptersFromEnv(), {
    now: options.now,
  });
  registerBookingRoutes(api);
  app.route("/", api);

  return app;
}

function adaptersFromEnv(): AvailabilitySource[] {
  return [northsideAdapterFromEnv(), riversideAdapterFromEnv()];
}
