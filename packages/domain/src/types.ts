import { z } from "zod";

/** Both clubs book on this calendar. Northside never returns a timezone of its own. */
export const DENVER_TIMEZONE = "America/Denver";

export const sportSchema = z.enum(["tennis", "pickleball"]);
export type Sport = z.infer<typeof sportSchema>;

export const clubIdSchema = z.enum(["northside", "riverside"]);
export type ClubId = z.infer<typeof clubIdSchema>;

export const bookingErrorSchema = z.enum([
  "SLOT_UNAVAILABLE",
  "ALREADY_BOOKED",
  "INVALID_REQUEST",
  "MEMBER_NOT_FOUND",
  "AMBIGUOUS_MEMBER",
  "UNAUTHORIZED",
  "RATE_LIMITED",
  "PROVIDER_UNAVAILABLE",
  "UNKNOWN",
]);
export type BookingError = z.infer<typeof bookingErrorSchema>;

export const bookingStatusSchema = z.enum([
  "pending",
  "booking",
  "confirmed",
  "failed",
  "unknown",
  "cancelling",
  "cancelled",
]);
export type BookingStatus = z.infer<typeof bookingStatusSchema>;

export const slotOptionSchema = z.object({
  clubId: clubIdSchema,
  courtId: z.string().min(1),
  reservationTypeId: z.string().min(1),
});
export type SlotOption = z.infer<typeof slotOptionSchema>;

export const availableSlotSchema = z.object({
  sport: sportSchema,
  startsAt: z.string().min(1),
  endsAt: z.string().min(1),
  durationMinutes: z.number().int().positive(),
  options: z.array(slotOptionSchema).min(1),
});
export type AvailableSlot = z.infer<typeof availableSlotSchema>;

export const clubConfigurationSchema = z.object({
  id: clubIdSchema,
  name: z.string().min(1),
  timezone: z.string().min(1),
  courts: z.array(
    z.object({
      externalId: z.string().min(1),
      name: z.string().min(1),
      sports: z.array(sportSchema).min(1),
    }),
  ),
  reservationTypes: z.array(
    z.object({
      externalId: z.string().min(1),
      name: z.string().min(1),
      sport: sportSchema,
      durationMinutes: z.number().int().positive(),
    }),
  ),
});
export type ClubConfiguration = z.infer<typeof clubConfigurationSchema>;

/**
 * A verified match reuses an external member, including one recovered from
 * Northside's duplicate-create response. Creation is a separate outcome so
 * callers can tell a new directory row from an existing one.
 */
export const memberMatchSchema = z.discriminatedUnion("outcome", [
  z.object({ outcome: z.literal("verified"), externalId: z.string().min(1) }),
  z.object({ outcome: z.literal("not_found") }),
  z.object({ outcome: z.literal("ambiguous") }),
  z.object({ outcome: z.literal("created"), externalId: z.string().min(1) }),
  z.object({ outcome: z.literal("stale_directory") }),
]);
export type MemberMatch = z.infer<typeof memberMatchSchema>;

export type ClubAvailabilityResult =
  | { clubId: ClubId; ok: true; slots: AvailableSlot[] }
  | { clubId: ClubId; ok: false; error: BookingError };

export type MergedAvailability =
  | {
      ok: true;
      slots: AvailableSlot[];
      incomplete: Array<{ clubId: ClubId; error: BookingError }>;
    }
  | { ok: false; error: "PROVIDER_UNAVAILABLE" };
