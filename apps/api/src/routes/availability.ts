import { Hono } from "hono";
import { DENVER_TIMEZONE, type Sport } from "@annie/domain";
import type { AppEnv } from "../auth/session";
import {
  loadAvailability,
  parseBookableDate,
  parseSport,
  type AvailabilitySource,
} from "../services/availability";

export function registerAvailabilityRoutes(
  app: Hono<AppEnv>,
  sources: () => AvailabilitySource[],
  options?: { now?: () => Date },
): void {
  app.get("/api/availability", async (c) => {
    const now = options?.now?.() ?? new Date();
    const date = parseBookableDate(c.req.query("date"), now);
    const sport = parseSport(c.req.query("sport"));
    if (!date.ok || !sport) {
      return c.json(
        { error: { code: "INVALID_REQUEST", message: invalidAvailabilityMessage(date, sport) } },
        400,
      );
    }

    const merged = await loadAvailability(sources(), { date: date.date, sport });
    if (!merged.ok) {
      return c.json(
        { error: { code: merged.error, message: "Availability is unavailable." } },
        503,
      );
    }

    return c.json({
      date: date.date,
      sport,
      timezone: DENVER_TIMEZONE,
      slots: merged.slots,
      incomplete: merged.incomplete,
    });
  });
}

function invalidAvailabilityMessage(
  date: { ok: true; date: string } | { ok: false; message: string },
  sport: Sport | undefined,
): string {
  const problems = [
    date.ok ? undefined : date.message,
    sport ? undefined : "Sport must be tennis or pickleball.",
  ].filter((problem): problem is string => problem !== undefined);
  return problems.join(" ");
}
