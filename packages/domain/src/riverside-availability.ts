import { Temporal } from "@js-temporal/polyfill";
import { intervalsOverlap } from "./intervals";
import { groupSlots } from "./group-slots";
import {
  alignToQuarterHour,
  parseInstant,
  parseLocalTime,
  toUtcTimestamp,
  zonedDateTime,
} from "./time";
import type { AvailableSlot, ClubId, Sport } from "./types";

/** Riverside's schedule keeps cancelled rows. Only this exact status frees the court. */
export const CANCELLED_RESERVATION_STATUS = "cancelled";

export type RiversideCourt = {
  externalId: string;
  sports: Sport[];
};

export type RiversideReservation = {
  courtId: string;
  startsAt: string;
  endsAt: string;
  status: string;
  /** Present so tests can prove a tennis booking blocks pickleball. The court is shared. */
  sport?: Sport;
};

export type DayHours = {
  open: string;
  close: string;
};

export type RiversideAvailabilityInput = {
  clubId: ClubId;
  date: string;
  sport: Sport;
  timeZone: string;
  hours: DayHours;
  durationMinutes: number;
  reservationTypeId: string;
  courts: RiversideCourt[];
  reservations: RiversideReservation[];
  /** Slots whose start is at or before this instant are omitted. */
  now?: string;
};

export function reservationBlocksCourt(status: string): boolean {
  return status !== CANCELLED_RESERVATION_STATUS;
}

export function generateRiversideAvailability(
  input: RiversideAvailabilityInput,
): AvailableSlot[] {
  if (input.durationMinutes <= 0) {
    return [];
  }

  const open = zonedDateTime(
    input.date,
    parseLocalTime(input.hours.open),
    input.timeZone,
  );
  const close = zonedDateTime(
    input.date,
    parseLocalTime(input.hours.close),
    input.timeZone,
  );
  const closeInstant = close.toInstant();
  if (Temporal.Instant.compare(closeInstant, open.toInstant()) <= 0) {
    return [];
  }

  const now = input.now ? parseInstant(input.now) : undefined;
  const blocking = input.reservations
    .filter((reservation) => reservationBlocksCourt(reservation.status))
    .map((reservation) => ({
      courtId: reservation.courtId,
      start: parseInstant(reservation.startsAt),
      end: parseInstant(reservation.endsAt),
    }));

  const courts = input.courts
    .filter((court) => court.sports.includes(input.sport))
    .sort((left, right) => left.externalId.localeCompare(right.externalId));

  const slots: AvailableSlot[] = [];
  let cursor = alignToQuarterHour(open);

  while (Temporal.Instant.compare(cursor.toInstant(), closeInstant) < 0) {
    const start = cursor.toInstant();
    const end = start.add({ minutes: input.durationMinutes });
    const fits = Temporal.Instant.compare(end, closeInstant) <= 0;
    const stillAhead =
      now === undefined || Temporal.Instant.compare(start, now) > 0;

    if (fits && stillAhead) {
      for (const court of courts) {
        const blocked = blocking.some(
          (reservation) =>
            reservation.courtId === court.externalId &&
            intervalsOverlap(start, end, reservation.start, reservation.end),
        );
        if (blocked) continue;

        slots.push({
          sport: input.sport,
          startsAt: toUtcTimestamp(start),
          endsAt: toUtcTimestamp(end),
          durationMinutes: input.durationMinutes,
          options: [
            {
              clubId: input.clubId,
              courtId: court.externalId,
              reservationTypeId: input.reservationTypeId,
            },
          ],
        });
      }
    }

    const next = cursor.add({ minutes: 15 });
    if (Temporal.ZonedDateTime.compare(next, cursor) <= 0) {
      break;
    }
    cursor = next;
  }

  return groupSlots(slots);
}
