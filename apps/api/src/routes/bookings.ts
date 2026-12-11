import { Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { requireSession, type AppEnv } from "../auth/session";
import type { AppDatabase } from "../db/client";
import { bookCourt, type BookingClub } from "../services/booking";

/** Listing and cancellation arrive in a later phase. Creating a booking is this route. */
export function registerBookingRoutes(
  app: Hono<AppEnv>,
  db: AppDatabase,
  clubs: () => BookingClub[],
  options?: { now?: () => Date },
): void {
  app.get("/api/bookings", requireSession(), (c) => c.json({ bookings: [] }));

  app.post("/api/bookings", requireSession(), async (c) => {
    const session = c.get("session");
    if (!session) {
      return c.json({ error: { code: "UNAUTHORIZED", message: "A session is required." } }, 401);
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      return c.json({ error: { code: "INVALID_REQUEST", message: "Enter a booking request." } }, 400);
    }
    const body = payload && typeof payload === "object" ? payload as Record<string, unknown> : {};
    const result = await bookCourt(db, clubs(), {
      sessionId: session.id,
      idempotencyKey: c.req.header("idempotency-key") ?? "",
      firstName: stringField(body.firstName),
      lastName: stringField(body.lastName),
      phone: stringField(body.phone),
      sport: stringField(body.sport),
      startsAt: stringField(body.startsAt),
      endsAt: stringField(body.endsAt),
      externalMemberId: optionalString(body.externalMemberId),
      memberClubId: optionalString(body.memberClubId),
    }, { now: options?.now?.() });
    return c.json(result.body, result.status as ContentfulStatusCode);
  });
}

function stringField(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}
