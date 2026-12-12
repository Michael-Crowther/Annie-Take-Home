import { randomUUID } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import type { BookingError, BookingStatus, ClubId } from "@annie/domain";
import type { ExternalBooking } from "../adapters/club-adapter";
import { isProviderError } from "../adapters/errors";
import type { AppDatabase } from "../db/client";
import { bookingAttempts, bookings } from "../db/schema";
import { publicBooking, type BookingHttpResult, type PublicBooking } from "./booking";

/** A club that can cancel. Northside can also read one reservation back. */
export type CancellationClub = {
  clubId: ClubId;
  cancelBooking(externalId: string): Promise<void>;
  getBooking?(externalId: string): Promise<ExternalBooking>;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const tails = new Map<string, Promise<void>>();

type OwnedBooking = {
  id: string;
  clubId: string;
  externalBookingId: string | null;
  status: string;
  endsAt: Date;
};

/**
 * Upcoming and past rows for this session, earliest start first.
 * Another session's rows are omitted.
 */
export async function listSessionBookings(
  db: AppDatabase,
  sessionId: string,
): Promise<PublicBooking[]> {
  const rows = await db
    .select({ id: bookings.id })
    .from(bookings)
    .where(eq(bookings.sessionId, sessionId))
    .orderBy(asc(bookings.startsAt), asc(bookings.id));
  const listed: PublicBooking[] = [];
  for (const row of rows) {
    const booking = await publicBooking(db, row.id);
    if (booking) listed.push(booking);
  }
  return listed;
}

/** One booking owned by this session. Any other id is a 404. */
export async function getSessionBooking(
  db: AppDatabase,
  sessionId: string,
  bookingId: string,
): Promise<BookingHttpResult> {
  if (!UUID.test(bookingId)) return notFound();
  const row = await loadOwned(db, sessionId, bookingId);
  if (!row) return notFound();
  const booking = await publicBooking(db, row.id);
  if (!booking) return notFound();
  return { status: 200, body: { booking } };
}

/**
 * Cancels one owned booking. `cancelled` is written only after Northside
 * accepts the delete or Riverside returns `status: cancelled`. A lost
 * response stays `unknown`. Riverside cannot be reconciled from the schedule,
 * so an unknown Riverside row is left unknown.
 */
export async function cancelSessionBooking(
  db: AppDatabase,
  clubs: CancellationClub[],
  command: { sessionId: string; bookingId: string },
  options?: { now?: Date },
): Promise<BookingHttpResult> {
  if (!UUID.test(command.bookingId)) return notFound();
  return withLock(`cancel:${command.bookingId}`, () =>
    cancelLocked(db, clubs, command.sessionId, command.bookingId, options?.now ?? new Date()),
  );
}

async function cancelLocked(
  db: AppDatabase,
  clubs: CancellationClub[],
  sessionId: string,
  bookingId: string,
  now: Date,
): Promise<BookingHttpResult> {
  const row = await loadOwned(db, sessionId, bookingId);
  if (!row) return notFound();

  if (row.status === "cancelled") {
    return { status: 200, body: { booking: await publicBooking(db, row.id) } };
  }
  if (row.endsAt.getTime() <= now.getTime()) {
    return refused(await publicBooking(db, row.id), "This time has already passed.");
  }
  if (row.status === "pending" || row.status === "booking") {
    return refused(await publicBooking(db, row.id), "This reservation is still being created.");
  }
  if (row.status === "failed") {
    return refused(await publicBooking(db, row.id), "This reservation was not booked.");
  }

  if (row.status === "unknown" || row.status === "cancelling") {
    const reconciled = await reconcile(db, clubs, row);
    if (reconciled === "cancelled") {
      return { status: 200, body: { booking: await publicBooking(db, row.id) } };
    }
    if (reconciled !== "confirmed") {
      return {
        status: 409,
        body: {
          booking: await publicBooking(db, row.id),
          error: {
            code: "UNKNOWN",
            message: "This reservation needs attention before it can be cancelled.",
          },
        },
      };
    }
  }

  return cancelConfirmed(db, clubs, row);
}

/**
 * Northside reads `GET /bookings/{id}`. Riverside's schedule has no member
 * number, so a lost Riverside reservation cannot be attributed and stays unknown.
 */
async function reconcile(
  db: AppDatabase,
  clubs: CancellationClub[],
  row: OwnedBooking,
): Promise<"cancelled" | "confirmed" | "unknown"> {
  const club = findClub(clubs, row.clubId);
  if (row.clubId !== "northside" || !club?.getBooking || !row.externalBookingId) {
    await markStatus(db, row.id, "unknown");
    await recordAttempt(db, row, "reconcile_unavailable", "UNKNOWN", "The club reservation could not be read.");
    return "unknown";
  }

  try {
    const remote = await club.getBooking(row.externalBookingId);
    if (remote.status === "cancelled") {
      await markStatus(db, row.id, "cancelled");
      await recordAttempt(db, row, "reconciled_cancelled", null, null);
      return "cancelled";
    }
    if (remote.status === "confirmed") {
      await markStatus(db, row.id, "confirmed");
      await recordAttempt(db, row, "reconciled_confirmed", null, null);
      return "confirmed";
    }
  } catch (error) {
    await markStatus(db, row.id, "unknown");
    await recordAttempt(db, row, "reconcile_unavailable", errorCode(error), errorText(error));
    return "unknown";
  }

  await markStatus(db, row.id, "unknown");
  await recordAttempt(db, row, "reconcile_unavailable", "UNKNOWN", "The club reservation could not be read.");
  return "unknown";
}

async function cancelConfirmed(
  db: AppDatabase,
  clubs: CancellationClub[],
  row: OwnedBooking,
): Promise<BookingHttpResult> {
  const correlationId = randomUUID();
  const club = findClub(clubs, row.clubId);
  if (!club) {
    return {
      status: 503,
      body: {
        booking: await publicBooking(db, row.id),
        error: { code: "PROVIDER_UNAVAILABLE", message: "The club is unavailable." },
      },
    };
  }
  if (!row.externalBookingId) {
    await markStatus(db, row.id, "unknown");
    logCancel({ correlationId, clubId: row.clubId, outcome: "unknown", error: "UNKNOWN" });
    return {
      status: 200,
      body: {
        booking: await publicBooking(db, row.id),
        error: { code: "UNKNOWN", message: "The club reservation id is missing." },
      },
    };
  }

  await markStatus(db, row.id, "cancelling");
  try {
    await club.cancelBooking(row.externalBookingId);
  } catch (error) {
    return finishProviderFailure(db, row, correlationId, error);
  }

  await recordAttempt(db, row, "cancelled", null, null);
  try {
    await markStatus(db, row.id, "cancelled");
  } catch (error) {
    await markStatus(db, row.id, "unknown");
    logCancel({ correlationId, clubId: row.clubId, outcome: "unknown", error: "UNKNOWN" });
    return {
      status: 200,
      body: {
        booking: await publicBooking(db, row.id),
        error: { code: "UNKNOWN", message: errorText(error) },
      },
    };
  }
  logCancel({ correlationId, clubId: row.clubId, outcome: "cancelled" });
  return { status: 200, body: { booking: await publicBooking(db, row.id) } };
}

async function finishProviderFailure(
  db: AppDatabase,
  row: OwnedBooking,
  correlationId: string,
  error: unknown,
): Promise<BookingHttpResult> {
  const code = errorCode(error);
  await recordAttempt(db, row, isLost(error) ? "unknown" : "rejected", code, errorText(error));

  if (isLost(error)) {
    await markStatus(db, row.id, "unknown");
    logCancel({ correlationId, clubId: row.clubId, outcome: "unknown", error: code });
    return {
      status: 200,
      body: {
        booking: await publicBooking(db, row.id),
        error: { code, message: errorText(error) },
      },
    };
  }

  // A 403 means the reservation is still booked. A 404 means this id was never
  // theirs, so it stays visible as unknown instead of cancelled or confirmed.
  if (isProviderError(error) && error.status === 404) {
    await markStatus(db, row.id, "unknown");
    logCancel({ correlationId, clubId: row.clubId, outcome: "unknown", error: code });
    return {
      status: 422,
      body: {
        booking: await publicBooking(db, row.id),
        error: { code, message: "The club does not have this reservation." },
      },
    };
  }

  await markStatus(db, row.id, "confirmed");
  const status = isProviderError(error) && error.status === 403 ? 403 : providerHttpStatus(code);
  logCancel({ correlationId, clubId: row.clubId, outcome: "rejected", error: code });
  return {
    status,
    body: {
      booking: await publicBooking(db, row.id),
      error: { code, message: errorText(error) },
    },
  };
}

async function loadOwned(
  db: AppDatabase,
  sessionId: string,
  bookingId: string,
): Promise<OwnedBooking | undefined> {
  const [row] = await db
    .select({
      id: bookings.id,
      clubId: bookings.clubId,
      externalBookingId: bookings.externalBookingId,
      status: bookings.status,
      endsAt: bookings.endsAt,
    })
    .from(bookings)
    .where(and(eq(bookings.id, bookingId), eq(bookings.sessionId, sessionId)));
  return row;
}

async function markStatus(db: AppDatabase, bookingId: string, status: BookingStatus): Promise<void> {
  await db.update(bookings).set({ status, updatedAt: new Date() }).where(eq(bookings.id, bookingId));
}

async function recordAttempt(
  db: AppDatabase,
  row: OwnedBooking,
  outcome: string,
  errorCodeValue: string | null,
  errorMessage: string | null,
): Promise<void> {
  await db.insert(bookingAttempts).values({
    bookingId: row.id,
    clubId: row.clubId,
    outcome,
    errorCode: errorCodeValue,
    errorMessage: errorMessage?.slice(0, 500) ?? null,
  });
}

function findClub(clubs: CancellationClub[], clubId: string): CancellationClub | undefined {
  return clubs.find((club) => club.clubId === clubId);
}

function isLost(error: unknown): boolean {
  if (!isProviderError(error)) return true;
  if (error.code === "PROVIDER_UNAVAILABLE") return true;
  return error.code === "UNKNOWN" && (error.status === undefined || error.status >= 500);
}

function errorCode(error: unknown): BookingError {
  return isProviderError(error) ? error.code : "UNKNOWN";
}

function errorText(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return "The club request failed.";
}

function providerHttpStatus(code: BookingError): number {
  if (code === "UNAUTHORIZED") return 502;
  if (code === "PROVIDER_UNAVAILABLE") return 503;
  if (code === "RATE_LIMITED") return 429;
  return 422;
}

function notFound(): BookingHttpResult {
  return {
    status: 404,
    body: { error: { code: "INVALID_REQUEST", message: "That booking was not found." } },
  };
}

function refused(booking: PublicBooking | undefined, message: string): BookingHttpResult {
  return {
    status: 409,
    body: { booking, error: { code: "INVALID_REQUEST", message } },
  };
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

function logCancel(entry: {
  correlationId: string;
  clubId: string;
  outcome: string;
  error?: string;
}): void {
  console.info(JSON.stringify(entry));
}
