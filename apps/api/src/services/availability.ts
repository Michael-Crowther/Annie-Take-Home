import { Temporal } from "@js-temporal/polyfill";
import {
  DENVER_TIMEZONE,
  mergeAvailability,
  type AvailableSlot,
  type BookingError,
  type ClubAvailabilityResult,
  type ClubId,
  type MergedAvailability,
  type Sport,
} from "@annie/domain";
import { isProviderError } from "../adapters/errors";

/** Inclusive Denver dates a guest can ask to book. Today is a Denver calendar day. */
export const BOOKABLE_DAYS_AHEAD = 90;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export type AvailabilitySource = {
  clubId: ClubId;
  getAvailability(date: string, sport: Sport): Promise<AvailableSlot[]>;
};

export type BookableRange = {
  start: string;
  end: string;
};

export function bookableRange(now: Date): BookableRange {
  const today = denverDate(now);
  return {
    start: today.toString(),
    end: today.add({ days: BOOKABLE_DAYS_AHEAD }).toString(),
  };
}

export function publicConfiguration(now = new Date()) {
  return {
    timezone: DENVER_TIMEZONE,
    sports: ["tennis", "pickleball"] as const,
    clubs: [
      { id: "northside" as const, name: "Northside Racquet Club" },
      { id: "riverside" as const, name: "Riverside Sports Center" },
    ],
    bookableRange: bookableRange(now),
  };
}

export function parseSport(value: string | undefined): Sport | undefined {
  if (value === "tennis" || value === "pickleball") return value;
  return undefined;
}

export function parseBookableDate(
  value: string | undefined,
  now: Date,
): { ok: true; date: string } | { ok: false; message: string } {
  const range = bookableRange(now);
  if (!value || !ISO_DATE.test(value)) {
    return { ok: false, message: "Enter a date as YYYY-MM-DD." };
  }
  let date: Temporal.PlainDate;
  try {
    date = Temporal.PlainDate.from(value);
  } catch {
    return { ok: false, message: "Enter a real calendar date." };
  }
  if (Temporal.PlainDate.compare(date, Temporal.PlainDate.from(range.start)) < 0 ||
    Temporal.PlainDate.compare(date, Temporal.PlainDate.from(range.end)) > 0) {
    return {
      ok: false,
      message: `Choose a date from ${range.start} through ${range.end}.`,
    };
  }
  return { ok: true, date: date.toString() };
}

/**
 * Asks every club at once. Slots for another sport, or options for another
 * club, are dropped before the shared merge. A thrown adapter error becomes
 * that club's failure and does not cancel the other request.
 */
export async function loadAvailability(
  sources: AvailabilitySource[],
  input: { date: string; sport: Sport },
): Promise<MergedAvailability> {
  const settled = await Promise.allSettled(
    sources.map((source) => source.getAvailability(input.date, input.sport)),
  );
  const results = settled.map((result, index): ClubAvailabilityResult => {
    const source = sources[index];
    if (!source) {
      throw new Error("Availability source is missing");
    }
    if (result.status === "rejected") {
      return { clubId: source.clubId, ok: false, error: errorCode(result.reason) };
    }
    return {
      clubId: source.clubId,
      ok: true,
      slots: slotsForClub(source.clubId, result.value, input.sport),
    };
  });
  return mergeAvailability(results);
}

function slotsForClub(
  clubId: ClubId,
  slots: AvailableSlot[],
  sport: Sport,
): AvailableSlot[] {
  return slots.flatMap((slot) => {
    if (slot.sport !== sport) return [];
    const options = slot.options.filter((option) => option.clubId === clubId);
    if (options.length === 0) return [];
    return [{ ...slot, options }];
  });
}

function errorCode(error: unknown): BookingError {
  return isProviderError(error) ? error.code : "PROVIDER_UNAVAILABLE";
}

function denverDate(now: Date): Temporal.PlainDate {
  return Temporal.Instant.fromEpochMilliseconds(now.getTime())
    .toZonedDateTimeISO(DENVER_TIMEZONE)
    .toPlainDate();
}
