import { Hono } from "hono";
import { requireSession, type AppEnv } from "../auth/session";

/** Session gate only. Listing and cancellation arrive in a later phase. */
export function registerBookingRoutes(app: Hono<AppEnv>): void {
  app.get("/api/bookings", requireSession(), (c) => c.json({ bookings: [] }));
}
