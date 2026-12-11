import { Hono } from "hono";
import { cors } from "hono/cors";
import { trpcServer } from "@hono/trpc-server";
import { sessionMiddleware, type AppEnv } from "./auth/session";
import type { AppDatabase } from "./db/client";
import { registerBookingRoutes } from "./routes/bookings";
import { registerSessionRoutes } from "./routes/session";
import { createContext } from "./trpc/context";
import { appRouter } from "./trpc/router";

export function createServer(db: AppDatabase) {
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
  registerBookingRoutes(api);
  app.route("/", api);

  return app;
}
