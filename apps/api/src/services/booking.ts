import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { Temporal } from "@js-temporal/polyfill";
import { and, eq, gt, inArray, lt } from "drizzle-orm";
import {
  DENVER_TIMEZONE,
  normalizeUsPhone,
  type AvailableSlot,
  type BookingError,
  type ClubId,
  type Sport,
} from "@annie/domain";
import type { CreateBookingInput, ExternalBooking } from "../adapters/club-adapter";
import { isProviderError } from "../adapters/errors";
import type { AppDatabase } from "../db/client";
import {
  bookingAttempts,
  bookings,
  clubs,
  courts,
  externalMemberships,
  idempotencyKeys,
  reservationTypes,
} from "../db/schema";
import { parseBookableDate } from "./availability";
import { ensureClubMember, inferIssuingClubs, type ClubMemberClient } from "./members";
import { orderBookingOptions } from "./selection-policy";

export type BookingClub = ClubMemberClient & {
  getAvailability(date: string, sport: Sport): Promise<AvailableSlot[]>;
  createBooking(input: CreateBookingInput): Promise<ExternalBooking>;
};

export type BookCourtCommand = {
  sessionId: string;
  idempotencyKey: string;
  firstName: string;
  lastName: string;
  phone: string;
  sport: string;
  startsAt: string;
  endsAt: string;
  externalMemberId?: string;
};

export type PublicBooking = {
  id: string;
  status: string;
  clubName: string;
  courtName: string;
  sport: Sport;
  startsAt: string;
  endsAt: string;
  activity: string | null;
};

export type BookingHttpResult = {
  status: number;
  body: {
    booking?: PublicBooking;
    error?: { code: BookingError | "INVALID_REQUEST"; message: string };
  };
};

type NormalizedCommand = {
  sessionId: string;
  idempotencyKey: string;
  firstName: string;
  lastName: string;
  phone: string;
  sport: Sport;
  startsAt: Temporal.Instant;
  endsAt: Temporal.Instant;
  durationMinutes: number;
  externalMemberId?: string;
  memberClubIds: ClubId[];
  requestHash: string;
};

type ChosenOption = {
  clubId: ClubId;
  courtId: string;
  reservationTypeId: string;
};

type ConfirmationWrite = (
  db: AppDatabase,
  input: { bookingId: string; externalBookingId: string; personId: string },
) => Promise<void>;

const tails = new Map<string, Promise<void>>();

/**
 * Commits the idempotency key and a pending booking before any member or
 * reservation request. A documented slot conflict tries the next court.
 * A timeout or an unreadable create response stays `unknown` and stops.
 */
export async function bookCourt(
  db: AppDatabase,
  clubsForBooking: BookingClub[],
  command: BookCourtCommand,
  options?: { now?: Date; writeConfirmation?: ConfirmationWrite },
): Promise<BookingHttpResult> {
  const normalized = normalizeCommand(command, options?.now ?? new Date());
  if (!normalized.ok) return normalized.result;

  return withLock(`idempotency:${normalized.command.idempotencyKey}`, () =>
    bookWithIdempotency(db, clubsForBooking, normalized.command, options?.writeConfirmation),
  );
}

async function bookWithIdempotency(
  db: AppDatabase,
  clubsForBooking: BookingClub[],
  command: NormalizedCommand,
  writeConfirmation?: ConfirmationWrite,
): Promise<BookingHttpResult> {
  const existing = await loadIdempotency(db, command.idempotencyKey);
  if (existing) {
    if (!sameHash(existing.requestHash, command.requestHash)) {
      return {
        status: 409,
        body: {
          error: {
            code: "INVALID_REQUEST",
            message: "This idempotency key was already used for a different request.",
          },
        },
      };
    }
    return replayBooking(db, existing.bookingId);
  }

  return withLock(`session:${command.sessionId}`, () =>
    withLock(slotLockKey(command), () =>
      bookSlot(db, clubsForBooking, command, writeConfirmation),
    ),
  );
}

async function bookSlot(
  db: AppDatabase,
  clubsForBooking: BookingClub[],
  command: NormalizedCommand,
  writeConfirmation?: ConfirmationWrite,
): Promise<BookingHttpResult> {
  if (await sessionAlreadyBooked(db, command)) {
    return failure(409, "ALREADY_BOOKED", "You've already booked a court at this time!");
  }

  const correlationId = randomUUID();
  const date = denverDate(command.startsAt);
  const fetched = await Promise.all(
    clubsForBooking.map(async (club) => {
      try {
        const slots = await club.getAvailability(date, command.sport);
        return { club, slots, failed: false };
      } catch {
        return { club, slots: [] as AvailableSlot[], failed: true };
      }
    }),
  );
  if (fetched.length > 0 && fetched.every((result) => result.failed)) {
    return failure(503, "PROVIDER_UNAVAILABLE", "Availability is unavailable.");
  }

  const ranked = orderBookingOptions(
    dedupeOptions(fetched.flatMap((result) => optionsForInterval(result.slots, command))),
    await confirmedLoad(db, command.startsAt, command.endsAt),
  );
  const [first] = ranked;
  if (!first) {
    return failure(409, "SLOT_UNAVAILABLE", "That time is no longer available.");
  }

  if (command.externalMemberId) {
    const inferred = await inferIssuingClubs(
      clubsForBooking,
      { firstName: command.firstName, lastName: command.lastName, phone: command.phone },
      command.externalMemberId,
    );
    if (inferred.outcome === "not_found") {
      return failure(422, "MEMBER_NOT_FOUND", "That member id was not found.");
    }
    if (inferred.outcome === "ambiguous") {
      return failure(422, "AMBIGUOUS_MEMBER", "More than one member matches. Check the name and phone number.");
    }
    if (inferred.outcome === "unavailable") {
      return failure(503, "PROVIDER_UNAVAILABLE", "The club directory is unavailable.");
    }
    command.memberClubIds = inferred.clubIds;
  }

  const bookingId = await insertPending(db, command, first);
  let blocking: BookingError = "SLOT_UNAVAILABLE";

  for (const option of ranked) {
    const club = clubsForBooking.find((candidate) => candidate.clubId === option.clubId);
    if (!club) continue;
    await assignOption(db, bookingId, option);

    let slots: AvailableSlot[];
    try {
      slots = await club.getAvailability(date, command.sport);
    } catch (error) {
      const code = errorCode(error);
      await recordAttempt(db, bookingId, option, "skipped", code, errorText(error));
      logBooking({ correlationId, clubId: option.clubId, courtId: option.courtId, outcome: "skipped", error: code });
      blocking = code;
      continue;
    }
    if (!optionIsOpen(slots, option, command)) {
      await recordAttempt(db, bookingId, option, "skipped", "SLOT_UNAVAILABLE", "The court is no longer open.");
      logBooking({
        correlationId,
        clubId: option.clubId,
        courtId: option.courtId,
        outcome: "skipped",
        error: "SLOT_UNAVAILABLE",
      });
      blocking = "SLOT_UNAVAILABLE";
      continue;
    }

    let memberId: string;
    let personId: string;
    try {
      const resolved = await resolveMember(db, club, command);
      if (!resolved.ok) {
        await recordAttempt(db, bookingId, option, "failed", resolved.code, resolved.message);
        await markStatus(db, bookingId, "failed");
        logBooking({
          correlationId,
          clubId: option.clubId,
          courtId: option.courtId,
          outcome: "failed",
          error: resolved.code,
        });
        return present(db, bookingId, httpStatus(resolved.code, "failed"), resolved.code, resolved.message);
      }
      memberId = resolved.externalId;
      personId = resolved.personId;
    } catch (error) {
      const code = errorCode(error);
      await recordAttempt(db, bookingId, option, "failed", code, errorText(error));
      await markStatus(db, bookingId, "failed");
      logBooking({ correlationId, clubId: option.clubId, courtId: option.courtId, outcome: "failed", error: code });
      return present(db, bookingId, httpStatus(code, "failed"), code, errorText(error));
    }

    await db
      .update(bookings)
      .set({ personId, status: "booking", updatedAt: new Date() })
      .where(eq(bookings.id, bookingId));

    try {
      const external = await club.createBooking({
        courtId: option.courtId,
        reservationTypeId: option.reservationTypeId,
        startsAt: utc(command.startsAt),
        durationMinutes: command.durationMinutes,
        memberId,
      });
      try {
        await (writeConfirmation ?? confirmBooking)(db, {
          bookingId,
          externalBookingId: external.externalId,
          personId,
        });
      } catch {
        await markUnknown(db, bookingId, external.externalId, personId);
        await recordAttempt(
          db,
          bookingId,
          option,
          "unknown",
          "UNKNOWN",
          "The reservation was saved but the local record failed.",
        );
        logBooking({
          correlationId,
          clubId: option.clubId,
          courtId: option.courtId,
          outcome: "unknown",
          error: "UNKNOWN",
        });
        return present(db, bookingId, 200, "UNKNOWN", "The reservation may have been created. It needs attention.");
      }
      await recordAttempt(db, bookingId, option, "confirmed", null, null);
      logBooking({ correlationId, clubId: option.clubId, courtId: option.courtId, outcome: "confirmed" });
      return present(db, bookingId, 201);
    } catch (error) {
      const code = errorCode(error);
      if (code === "SLOT_UNAVAILABLE") {
        await recordAttempt(db, bookingId, option, "slot_unavailable", code, errorText(error));
        logBooking({
          correlationId,
          clubId: option.clubId,
          courtId: option.courtId,
          outcome: "slot_unavailable",
          error: code,
        });
        blocking = "SLOT_UNAVAILABLE";
        continue;
      }
      if (isLostCreate(error)) {
        await markStatus(db, bookingId, "unknown");
        await recordAttempt(db, bookingId, option, "unknown", code, errorText(error));
        logBooking({ correlationId, clubId: option.clubId, courtId: option.courtId, outcome: "unknown", error: code });
        return present(db, bookingId, 200, code, "The reservation may have been created. It needs attention.");
      }
      await markStatus(db, bookingId, "failed");
      await recordAttempt(db, bookingId, option, "failed", code, errorText(error));
      logBooking({ correlationId, clubId: option.clubId, courtId: option.courtId, outcome: "failed", error: code });
      return present(db, bookingId, httpStatus(code, "failed"), code, errorText(error));
    }
  }

  await markStatus(db, bookingId, "failed");
  logBooking({ correlationId, outcome: "failed", error: blocking });
  const message = blocking === "SLOT_UNAVAILABLE"
    ? "That time is no longer available."
    : "The reservation was not created.";
  return present(db, bookingId, httpStatus(blocking, "failed"), blocking, message);
}

function normalizeCommand(
  command: BookCourtCommand,
  now: Date,
): { ok: true; command: NormalizedCommand } | { ok: false; result: BookingHttpResult } {
  const idempotencyKey = command.idempotencyKey.trim();
  if (!idempotencyKey || idempotencyKey.length > 200) {
    return { ok: false, result: invalid("An Idempotency-Key header is required.") };
  }
  const firstName = collapse(command.firstName);
  const lastName = collapse(command.lastName);
  const phone = normalizeUsPhone(command.phone);
  if (!firstName || !lastName || !phone.ok) {
    return { ok: false, result: invalid("Enter a first name, last name, and 10-digit US phone number.") };
  }
  if (command.sport !== "tennis" && command.sport !== "pickleball") {
    return { ok: false, result: invalid("Sport must be tennis or pickleball.") };
  }
  const startsAt = parseTimestamp(command.startsAt);
  const endsAt = parseTimestamp(command.endsAt);
  if (!startsAt || !endsAt || Temporal.Instant.compare(endsAt, startsAt) <= 0) {
    return { ok: false, result: invalid("Enter a start and end time.") };
  }
  const durationMinutes = startsAt.until(endsAt, { largestUnit: "minute" }).total({ unit: "minute" });
  if (!Number.isInteger(durationMinutes) || durationMinutes <= 0) {
    return { ok: false, result: invalid("The reservation length must be a whole number of minutes.") };
  }
  const date = parseBookableDate(denverDate(startsAt), now);
  if (!date.ok) return { ok: false, result: invalid(date.message) };

  const externalMemberId = command.externalMemberId?.trim() || undefined;

  const normalized: NormalizedCommand = {
    sessionId: command.sessionId,
    idempotencyKey,
    firstName,
    lastName,
    phone: phone.e164,
    sport: command.sport,
    startsAt,
    endsAt,
    durationMinutes,
    externalMemberId,
    memberClubIds: [],
    requestHash: "",
  };
  normalized.requestHash = hashCommand(normalized);
  return { ok: true, command: normalized };
}

function hashCommand(command: NormalizedCommand): string {
  return createHash("sha256")
    .update(JSON.stringify({
      firstName: command.firstName,
      lastName: command.lastName,
      phone: command.phone,
      sport: command.sport,
      startsAt: utc(command.startsAt),
      endsAt: utc(command.endsAt),
      externalMemberId: command.externalMemberId ?? null,
    }))
    .digest("hex");
}

async function insertPending(
  db: AppDatabase,
  command: NormalizedCommand,
  option: ChosenOption,
): Promise<string> {
  const courtId = await localCourtId(db, option);
  const reservationTypeId = await localTypeId(db, option);
  return db.transaction(async (tx) => {
    const [booking] = await tx
      .insert(bookings)
      .values({
        sessionId: command.sessionId,
        clubId: option.clubId,
        courtId,
        reservationTypeId,
        sport: command.sport,
        startsAt: new Date(command.startsAt.epochMilliseconds),
        endsAt: new Date(command.endsAt.epochMilliseconds),
        status: "pending",
      })
      .returning({ id: bookings.id });
    if (!booking) throw new Error("Booking was not saved");
    await tx.insert(idempotencyKeys).values({
      key: command.idempotencyKey,
      requestHash: command.requestHash,
      bookingId: booking.id,
      status: "pending",
    });
    return booking.id;
  });
}

async function resolveMember(
  db: AppDatabase,
  club: BookingClub,
  command: NormalizedCommand,
): Promise<{ ok: true; externalId: string; personId: string } | { ok: false; code: BookingError; message: string }> {
  const issuedHere = command.memberClubIds.includes(club.clubId);
  const match = await ensureClubMember(db, club, {
    firstName: command.firstName,
    lastName: command.lastName,
    phone: command.phone,
    externalMemberId: issuedHere ? command.externalMemberId : undefined,
    memberClubId: issuedHere ? club.clubId : undefined,
  });
  if (match.outcome === "ambiguous") {
    return {
      ok: false,
      code: "AMBIGUOUS_MEMBER",
      message: "More than one member matches. Check the name and phone number.",
    };
  }
  if (match.outcome === "stale_directory") {
    return { ok: false, code: "PROVIDER_UNAVAILABLE", message: "The club directory is unavailable." };
  }
  if (match.outcome !== "verified" && match.outcome !== "created") {
    return { ok: false, code: "MEMBER_NOT_FOUND", message: "No club member matches." };
  }
  const [link] = await db
    .select({ personId: externalMemberships.personId })
    .from(externalMemberships)
    .where(and(
      eq(externalMemberships.clubId, club.clubId),
      eq(externalMemberships.externalMemberId, match.externalId),
    ));
  if (!link) return { ok: false, code: "UNKNOWN", message: "The member link was not saved." };
  return { ok: true, externalId: match.externalId, personId: link.personId };
}

const OCCUPIED_STATUSES = ["pending", "booking", "confirmed", "unknown", "cancelling"] as const;

async function sessionAlreadyBooked(db: AppDatabase, command: NormalizedCommand): Promise<boolean> {
  const [row] = await db
    .select({ id: bookings.id })
    .from(bookings)
    .where(and(
      eq(bookings.sessionId, command.sessionId),
      inArray(bookings.status, [...OCCUPIED_STATUSES]),
      lt(bookings.startsAt, new Date(command.endsAt.epochMilliseconds)),
      gt(bookings.endsAt, new Date(command.startsAt.epochMilliseconds)),
    ))
    .limit(1);
  return row !== undefined;
}

async function confirmedLoad(
  db: AppDatabase,
  start: Temporal.Instant,
  end: Temporal.Instant,
): Promise<(clubId: ClubId) => number> {
  const rows = await db
    .select({ clubId: bookings.clubId })
    .from(bookings)
    .where(and(
      eq(bookings.status, "confirmed"),
      lt(bookings.startsAt, new Date(end.epochMilliseconds)),
      gt(bookings.endsAt, new Date(start.epochMilliseconds)),
    ));
  const counts = new Map<ClubId, number>();
  for (const row of rows) {
    if (row.clubId !== "northside" && row.clubId !== "riverside") continue;
    counts.set(row.clubId, (counts.get(row.clubId) ?? 0) + 1);
  }
  return (clubId) => counts.get(clubId) ?? 0;
}

async function present(
  db: AppDatabase,
  bookingId: string,
  status: number,
  code?: BookingError,
  message?: string,
): Promise<BookingHttpResult> {
  const booking = await publicBooking(db, bookingId);
  await db
    .update(idempotencyKeys)
    .set({ status: booking?.status ?? "failed" })
    .where(eq(idempotencyKeys.bookingId, bookingId));
  return {
    status,
    body: {
      booking,
      error: code && message ? { code, message } : undefined,
    },
  };
}

async function replayBooking(db: AppDatabase, bookingId: string | null): Promise<BookingHttpResult> {
  if (!bookingId) {
    return invalid("This booking request is already in progress.");
  }
  const [booking] = await db.select().from(bookings).where(eq(bookings.id, bookingId));
  if (!booking || booking.status === "pending" || booking.status === "booking") {
    return {
      status: 409,
      body: { error: { code: "INVALID_REQUEST", message: "This booking request is already in progress." } },
    };
  }
  const attempts = await db
    .select()
    .from(bookingAttempts)
    .where(eq(bookingAttempts.bookingId, bookingId));
  const attempt = attempts.sort((left, right) => left.attemptedAt.getTime() - right.attemptedAt.getTime()).at(-1);
  const code = attempt?.errorCode as BookingError | null | undefined;
  const http = httpStatus(code ?? "UNKNOWN", booking.status);
  return {
    status: booking.status === "confirmed" ? 201 : booking.status === "unknown" ? 200 : http,
    body: {
      booking: await publicBooking(db, bookingId),
      error: booking.status === "confirmed" || !code
        ? undefined
        : { code, message: attempt?.errorMessage || "The reservation was not created." },
    },
  };
}

export async function publicBooking(db: AppDatabase, bookingId: string): Promise<PublicBooking | undefined> {
  const [booking] = await db.select().from(bookings).where(eq(bookings.id, bookingId));
  if (!booking || (booking.sport !== "tennis" && booking.sport !== "pickleball")) return undefined;
  const [club] = await db.select().from(clubs).where(eq(clubs.id, booking.clubId));
  const [court] = booking.courtId
    ? await db.select().from(courts).where(eq(courts.id, booking.courtId))
    : [];
  return {
    id: booking.id,
    status: booking.status,
    clubName: club?.name ?? booking.clubId,
    courtName: court?.name ?? "Court",
    sport: booking.sport,
    startsAt: utc(Temporal.Instant.fromEpochMilliseconds(booking.startsAt.getTime())),
    endsAt: utc(Temporal.Instant.fromEpochMilliseconds(booking.endsAt.getTime())),
    activity: await bookingActivity(db, booking.id, booking.clubId, booking.status),
  };
}

const CLUB_SHORT_NAME: Record<string, string> = {
  northside: "Northside",
  riverside: "Riverside",
};

/** A documented slot conflict at the other club, followed by a confirmed booking. */
async function bookingActivity(
  db: AppDatabase,
  bookingId: string,
  clubId: string,
  status: string,
): Promise<string | null> {
  if (status !== "confirmed") return null;
  const attempts = await db
    .select({ clubId: bookingAttempts.clubId, outcome: bookingAttempts.outcome })
    .from(bookingAttempts)
    .where(eq(bookingAttempts.bookingId, bookingId));
  const conflict = attempts.find((attempt) => attempt.outcome === "slot_unavailable" && attempt.clubId !== clubId);
  const taken = conflict ? CLUB_SHORT_NAME[conflict.clubId] : undefined;
  const booked = CLUB_SHORT_NAME[clubId];
  if (!taken || !booked) return null;
  return `${taken} was taken, so this was booked at ${booked}.`;
}

async function confirmBooking(
  db: AppDatabase,
  input: { bookingId: string; externalBookingId: string; personId: string },
): Promise<void> {
  await db
    .update(bookings)
    .set({
      status: "confirmed",
      externalBookingId: input.externalBookingId,
      personId: input.personId,
      updatedAt: new Date(),
    })
    .where(eq(bookings.id, input.bookingId));
}

async function markUnknown(
  db: AppDatabase,
  bookingId: string,
  externalBookingId: string | undefined,
  personId: string,
): Promise<void> {
  await db
    .update(bookings)
    .set({
      status: "unknown",
      externalBookingId,
      personId,
      updatedAt: new Date(),
    })
    .where(eq(bookings.id, bookingId));
}

async function markStatus(
  db: AppDatabase,
  bookingId: string,
  status: "failed" | "unknown" | "booking",
): Promise<void> {
  await db.update(bookings).set({ status, updatedAt: new Date() }).where(eq(bookings.id, bookingId));
}

async function assignOption(db: AppDatabase, bookingId: string, option: ChosenOption): Promise<void> {
  await db
    .update(bookings)
    .set({
      clubId: option.clubId,
      courtId: await localCourtId(db, option),
      reservationTypeId: await localTypeId(db, option),
      updatedAt: new Date(),
    })
    .where(eq(bookings.id, bookingId));
}

async function localCourtId(db: AppDatabase, option: ChosenOption): Promise<string | null> {
  const [court] = await db
    .select({ id: courts.id })
    .from(courts)
    .where(and(eq(courts.clubId, option.clubId), eq(courts.externalId, option.courtId)));
  return court?.id ?? null;
}

async function localTypeId(db: AppDatabase, option: ChosenOption): Promise<string | null> {
  const [type] = await db
    .select({ id: reservationTypes.id })
    .from(reservationTypes)
    .where(and(
      eq(reservationTypes.clubId, option.clubId),
      eq(reservationTypes.externalId, option.reservationTypeId),
    ));
  return type?.id ?? null;
}

async function recordAttempt(
  db: AppDatabase,
  bookingId: string,
  option: ChosenOption,
  outcome: string,
  errorCodeValue: string | null,
  errorMessage: string | null,
): Promise<void> {
  await db.insert(bookingAttempts).values({
    bookingId,
    clubId: option.clubId,
    outcome,
    errorCode: errorCodeValue,
    errorMessage: errorMessage?.slice(0, 500) ?? null,
  });
}

async function loadIdempotency(db: AppDatabase, key: string) {
  const [row] = await db.select().from(idempotencyKeys).where(eq(idempotencyKeys.key, key));
  return row;
}

function optionsForInterval(slots: AvailableSlot[], command: NormalizedCommand): ChosenOption[] {
  return slots.flatMap((slot) => {
    if (slot.sport !== command.sport) return [];
    if (!sameInstant(slot.startsAt, command.startsAt) || !sameInstant(slot.endsAt, command.endsAt)) {
      return [];
    }
    return slot.options.map((option) => ({
      clubId: option.clubId,
      courtId: option.courtId,
      reservationTypeId: option.reservationTypeId,
    }));
  });
}

function optionIsOpen(slots: AvailableSlot[], option: ChosenOption, command: NormalizedCommand): boolean {
  return optionsForInterval(slots, command).some((candidate) =>
    candidate.clubId === option.clubId &&
    candidate.courtId === option.courtId &&
    candidate.reservationTypeId === option.reservationTypeId,
  );
}

function dedupeOptions(options: ChosenOption[]): ChosenOption[] {
  const unique = new Map<string, ChosenOption>();
  for (const option of options) {
    unique.set(`${option.clubId}|${option.courtId}|${option.reservationTypeId}`, option);
  }
  return [...unique.values()];
}

function isLostCreate(error: unknown): boolean {
  if (!isProviderError(error)) return true;
  return error.code === "PROVIDER_UNAVAILABLE" || error.code === "UNKNOWN";
}

function errorCode(error: unknown): BookingError {
  return isProviderError(error) ? error.code : "UNKNOWN";
}

function errorText(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return "The club request failed.";
}

function httpStatus(code: BookingError, bookingStatus: string): number {
  if (bookingStatus === "unknown") return 200;
  if (bookingStatus === "confirmed") return 201;
  if (code === "SLOT_UNAVAILABLE") return 409;
  if (code === "UNAUTHORIZED") return 502;
  if (code === "PROVIDER_UNAVAILABLE") return 503;
  if (code === "RATE_LIMITED") return 429;
  return 422;
}

function invalid(message: string): BookingHttpResult {
  return { status: 400, body: { error: { code: "INVALID_REQUEST", message } } };
}

function failure(status: number, code: BookingError, message: string): BookingHttpResult {
  return { status, body: { error: { code, message } } };
}

function slotLockKey(command: NormalizedCommand): string {
  return `slot:${command.sport}:${utc(command.startsAt)}:${utc(command.endsAt)}`;
}

function logBooking(entry: {
  correlationId: string;
  clubId?: string;
  courtId?: string;
  outcome: string;
  error?: string;
}): void {
  console.info(JSON.stringify(entry));
}

function denverDate(instant: Temporal.Instant): string {
  return instant.toZonedDateTimeISO(DENVER_TIMEZONE).toPlainDate().toString();
}

function utc(instant: Temporal.Instant): string {
  return instant.toString({ fractionalSecondDigits: 0 });
}

function sameInstant(value: string, expected: Temporal.Instant): boolean {
  const parsed = parseTimestamp(value);
  return parsed !== undefined && parsed.equals(expected);
}

function parseTimestamp(value: string): Temporal.Instant | undefined {
  try {
    return Temporal.Instant.from(value);
  } catch {
    try {
      return Temporal.ZonedDateTime.from(value).toInstant();
    } catch {
      return undefined;
    }
  }
}

function collapse(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

function sameHash(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const previous = tails.get(key) ?? Promise.resolve();
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = previous.then(() => gate);
  tails.set(key, tail);
  await previous;
  try {
    return await fn();
  } finally {
    release();
    if (tails.get(key) === tail) tails.delete(key);
  }
}
