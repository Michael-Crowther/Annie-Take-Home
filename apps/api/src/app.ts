import { Hono } from "hono";
import { cors } from "hono/cors";
import { sessionMiddleware, type AppEnv } from "./auth/session";
import type { AppDatabase } from "./db/client";
import { registerAvailabilityRoutes } from "./routes/availability";
import { registerBookingRoutes } from "./routes/bookings";
import { registerConfigurationRoutes } from "./routes/configuration";
import { registerSessionRoutes } from "./routes/session";
import type { AvailabilitySource } from "./services/availability";
import type { BookingClub } from "./services/booking";
import { northsideAdapterFromEnv } from "./adapters/northside";
import { riversideAdapterFromEnv } from "./adapters/riverside";

export type ServerOptions = {
  availability?: AvailabilitySource[];
  bookingClubs?: BookingClub[];
  now?: () => Date;
};

export function createServer(db: AppDatabase, options: ServerOptions = {}) {
  const app = new Hono();

  app.use(
    "*",
    cors({
      origin: "http://localhost:3000",
      credentials: true,
      allowHeaders: ["Content-Type", "Authorization", "Idempotency-Key"],
      allowMethods: ["POST", "GET", "OPTIONS"],
      exposeHeaders: ["Content-Length"],
      maxAge: 600,
    }),
  );

  app.get("/", (c) => c.text("Hono API running"));

  const api = new Hono<AppEnv>();
  api.use("*", sessionMiddleware(db));
  registerSessionRoutes(api, db);
  registerConfigurationRoutes(api, { now: options.now });
  registerAvailabilityRoutes(api, () => options.availability ?? adaptersFromEnv(), {
    now: options.now,
  });
  registerBookingRoutes(api, db, () => options.bookingClubs ?? adaptersFromEnv(), {
    now: options.now,
  });
  app.route("/", api);

  return app;
}

function adaptersFromEnv() {
  return [northsideAdapterFromEnv(), riversideAdapterFromEnv()];
}
