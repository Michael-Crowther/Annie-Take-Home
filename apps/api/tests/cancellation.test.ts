import { config } from "dotenv";
import { and, eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { ClubId } from "@annie/domain";
import type { ExternalBooking } from "../src/adapters/club-adapter";
import { ProviderError } from "../src/adapters/errors";
import { SESSION_COOKIE, issueSession } from "../src/auth/session";
import { createServer } from "../src/app";
import { createDatabase } from "../src/db/client";
import { bookingAttempts, bookings, clubs, courts, idempotencyKeys, userSessions } from "../src/db/schema";
import type { BookingClub } from "../src/services/booking";
import type { CancellationClub } from "../src/services/cancellation";

config({ path: fileURLToPath(new URL("../.env", import.meta.url)) });

const connectionString = process.env.TEST_DATABASE_URL;
const START = "2026-12-15T17:00:00Z";
const END = "2026-12-15T18:00:00Z";
const PAST_START = "2026-12-01T17:00:00Z";
const PAST_END = "2026-12-01T18:00:00Z";
const NOW = new Date("2026-12-10T18:00:00.000Z");

type CancelBehavior = {
  cancel?: (externalId: string) => Promise<void> | void;
  getBooking?: (externalId: string) => ExternalBooking | Promise<ExternalBooking>;
};

function remote(clubId: ClubId, externalId: string, status: "confirmed" | "cancelled"): ExternalBooking {
  return {
    clubId,
    externalId,
    courtId: clubId === "northside" ? "A-T1" : "2",
    reservationTypeId: clubId === "northside" ? "tennis" : "TN",
    memberId: "member",
    startsAt: START,
    endsAt: END,
    status,
  };
}

describe.skipIf(!connectionString)("cancellation and booking history", () => {
  const { db, pool } = createDatabase(connectionString ?? "");
  let cookie = "";
  let sessionId = "";

  beforeAll(async () => {
    await migrate(db, { migrationsFolder: "src/db/migrations" });
    for (const club of [
      {
        id: "northside" as const,
        name: "Northside Racquet Club",
        provider: "northside",
        timezone: "America/Denver",
        baseUrl: "https://northside.test",
      },
      {
        id: "riverside" as const,
        name: "Riverside Sports Center",
        provider: "riverside",
        timezone: "America/Denver",
        baseUrl: "https://riverside.test",
      },
    ]) {
      await db.insert(clubs).values(club).onConflictDoUpdate({
        target: clubs.id,
        set: { name: club.name },
      });
    }
    for (const court of [
      { clubId: "northside" as const, externalId: "A-T1", name: "Tennis Court 1" },
      { clubId: "riverside" as const, externalId: "2", name: "Court 2" },
    ]) {
      await db.insert(courts).values(court).onConflictDoUpdate({
        target: [courts.clubId, courts.externalId],
        set: { name: court.name, active: true },
      });
    }
  });

  beforeEach(async () => {
    await db.delete(bookingAttempts);
    await db.delete(idempotencyKeys);
    await db.delete(bookings);
    await db.delete(userSessions);
    const session = await issueSession(db);
    sessionId = session.id;
    cookie = `${SESSION_COOKIE}=${session.token}`;
  });

  afterAll(async () => {
    await pool.end();
  });

  function pair(behavior: Partial<Record<ClubId, CancelBehavior>> = {}) {
    const cancelled: string[] = [];
    const read: string[] = [];
    const build = (clubId: ClubId): BookingClub & CancellationClub => ({
      clubId,
      async getAvailability() {
        return [];
      },
      async createBooking() {
        throw new Error("create was not expected");
      },
      async searchMembers() {
        return [];
      },
      async listMembers() {
        return { members: [], page: 1, pageSize: 50, hasMore: false };
      },
      async getMember() {
        throw new Error("member read was not expected");
      },
      async createMember() {
        throw new Error("member create was not expected");
      },
      async cancelBooking(externalId) {
        cancelled.push(`${clubId}:${externalId}`);
        await behavior[clubId]?.cancel?.(externalId);
      },
      async getBooking(externalId) {
        read.push(`${clubId}:${externalId}`);
        const load = behavior[clubId]?.getBooking;
        if (!load) throw new Error(`${clubId} booking read was not expected`);
        return load(externalId);
      },
    });
    return { clubs: [build("northside"), build("riverside")], cancelled, read };
  }

  async function insertBooking(input: {
    ownerId?: string;
    clubId?: ClubId;
    status: string;
    externalBookingId?: string | null;
    startsAt?: string;
    endsAt?: string;
  }) {
    const clubId = input.clubId ?? "northside";
    const [court] = await db
      .select({ id: courts.id })
      .from(courts)
      .where(and(eq(courts.clubId, clubId), eq(courts.externalId, clubId === "northside" ? "A-T1" : "2")));
    const [row] = await db
      .insert(bookings)
      .values({
        sessionId: input.ownerId ?? sessionId,
        clubId,
        courtId: court?.id,
        sport: "tennis",
        startsAt: new Date(input.startsAt ?? START),
        endsAt: new Date(input.endsAt ?? END),
        status: input.status,
        externalBookingId: input.externalBookingId,
      })
      .returning({ id: bookings.id });
    if (!row) throw new Error("booking was not saved");
    return row.id;
  }

  async function cancel(clubs: BookingClub[], bookingId: string, headers?: Record<string, string>) {
    const app = createServer(db, { bookingClubs: clubs, now: () => NOW });
    return app.request(`/api/bookings/${bookingId}/cancel`, {
      method: "POST",
      headers: { cookie, ...headers },
    });
  }

  async function bodyOf(response: Response) {
    return response.json() as Promise<{
      bookings?: Array<{ id: string; status: string; clubName: string; courtName: string; activity: string | null }>;
      booking?: { id: string; status: string; clubName: string; courtName: string; sport: string; startsAt: string; endsAt: string };
      error?: { code: string; message: string };
    }>;
  }

  async function storedStatus(bookingId: string) {
    const [row] = await db.select({ status: bookings.status }).from(bookings).where(eq(bookings.id, bookingId));
    return row?.status;
  }

  it("lists only this session's upcoming and past bookings", async () => {
    const other = await issueSession(db);
    const pastId = await insertBooking({
      status: "confirmed",
      externalBookingId: "bk_past",
      startsAt: PAST_START,
      endsAt: PAST_END,
    });
    const upcomingId = await insertBooking({ status: "unknown", externalBookingId: "bk_next" });
    await insertBooking({ ownerId: other.id, status: "confirmed", externalBookingId: "bk_other" });
    const { clubs: pairClubs } = pair();
    const app = createServer(db, { bookingClubs: pairClubs });

    const response = await app.request("/api/bookings", { headers: { cookie } });
    const body = await bodyOf(response);

    expect(response.status).toBe(200);
    expect(body.bookings?.map((booking) => booking.id)).toEqual([pastId, upcomingId]);
    expect(body.bookings?.[0]).toMatchObject({
      status: "confirmed",
      clubName: "Northside Racquet Club",
      courtName: "Tennis Court 1",
    });
    expect(body.bookings?.[1]?.status).toBe("unknown");
  });

  it("explains a northside conflict that was booked at riverside", async () => {
    const bookingId = await insertBooking({
      clubId: "riverside",
      status: "confirmed",
      externalBookingId: "bk_river_activity",
    });
    await db.insert(bookingAttempts).values({
      bookingId,
      clubId: "northside",
      outcome: "slot_unavailable",
    });
    const { clubs: pairClubs } = pair();
    const app = createServer(db, { bookingClubs: pairClubs });
    const response = await app.request("/api/bookings", { headers: { cookie } });
    const body = await bodyOf(response);
    const booking = body.bookings?.find((item) => item.id === bookingId);

    expect(booking?.activity).toBe("Northside was taken, so this was booked at Riverside.");
  });

  it("returns one owned booking and hides another session's id", async () => {
    const bookingId = await insertBooking({ status: "confirmed", externalBookingId: "bk_one" });
    const other = await issueSession(db);
    const hiddenId = await insertBooking({
      ownerId: other.id,
      status: "confirmed",
      externalBookingId: "bk_hidden",
    });
    const { clubs: pairClubs } = pair();
    const app = createServer(db, { bookingClubs: pairClubs });

    const found = await app.request(`/api/bookings/${bookingId}`, { headers: { cookie } });
    const missing = await app.request(`/api/bookings/${hiddenId}`, { headers: { cookie } });
    const anonymous = await app.request(`/api/bookings/${bookingId}`);

    expect(found.status).toBe(200);
    expect((await bodyOf(found)).booking).toMatchObject({
      id: bookingId,
      status: "confirmed",
      clubName: "Northside Racquet Club",
      courtName: "Tennis Court 1",
      sport: "tennis",
      startsAt: START,
      endsAt: END,
    });
    expect(missing.status).toBe(404);
    expect(anonymous.status).toBe(401);
  });

  it("cancels a confirmed northside booking after HTTP 204 and keeps the attempt", async () => {
    const bookingId = await insertBooking({ status: "confirmed", externalBookingId: "bk_n" });
    await db.insert(bookingAttempts).values({ bookingId, clubId: "northside", outcome: "confirmed" });
    const { clubs: pairClubs, cancelled } = pair();

    const response = await cancel(pairClubs, bookingId);
    const body = await bodyOf(response);
    const attempts = await db.select().from(bookingAttempts);

    expect(response.status).toBe(200);
    expect(body.booking).toMatchObject({
      status: "cancelled",
      clubName: "Northside Racquet Club",
      courtName: "Tennis Court 1",
    });
    expect(cancelled).toEqual(["northside:bk_n"]);
    expect(attempts.map((attempt) => attempt.outcome).sort()).toEqual(["cancelled", "confirmed"]);
    expect(await storedStatus(bookingId)).toBe("cancelled");
  });

  it("cancels a confirmed riverside booking when the body is cancelled", async () => {
    const bookingId = await insertBooking({
      clubId: "riverside",
      status: "confirmed",
      externalBookingId: "42",
    });
    const { clubs: pairClubs, cancelled } = pair();

    const response = await cancel(pairClubs, bookingId);
    const body = await bodyOf(response);

    expect(response.status).toBe(200);
    expect(body.booking).toMatchObject({
      status: "cancelled",
      clubName: "Riverside Sports Center",
      courtName: "Court 2",
    });
    expect(cancelled).toEqual(["riverside:42"]);
  });

  it("leaves a riverside 403 confirmed", async () => {
    const bookingId = await insertBooking({
      clubId: "riverside",
      status: "confirmed",
      externalBookingId: "42",
    });
    const { clubs: pairClubs, cancelled } = pair({
      riverside: {
        cancel() {
          throw new ProviderError("UNKNOWN", "not allowed", { status: 403, providerCode: "forbidden" });
        },
      },
    });

    const response = await cancel(pairClubs, bookingId);
    const body = await bodyOf(response);

    expect(response.status).toBe(403);
    expect(body.booking?.status).toBe("confirmed");
    expect(body.error?.code).toBe("UNKNOWN");
    expect(await storedStatus(bookingId)).toBe("confirmed");
    expect(cancelled).toEqual(["riverside:42"]);
  });

  it("keeps a cancel timeout as unknown", async () => {
    const bookingId = await insertBooking({ status: "confirmed", externalBookingId: "bk_n" });
    const { clubs: pairClubs } = pair({
      northside: {
        cancel() {
          throw new ProviderError("PROVIDER_UNAVAILABLE", "timed out");
        },
      },
    });

    const response = await cancel(pairClubs, bookingId);
    const body = await bodyOf(response);
    const [attempt] = await db.select().from(bookingAttempts);

    expect(response.status).toBe(200);
    expect(body.booking?.status).toBe("unknown");
    expect(body.error?.code).toBe("PROVIDER_UNAVAILABLE");
    expect(await storedStatus(bookingId)).toBe("unknown");
    expect(attempt?.outcome).toBe("unknown");
  });

  it("returns an already cancelled booking without calling the club again", async () => {
    const bookingId = await insertBooking({ status: "cancelled", externalBookingId: "bk_n" });
    const { clubs: pairClubs, cancelled } = pair();

    const response = await cancel(pairClubs, bookingId);

    expect(response.status).toBe(200);
    expect((await bodyOf(response)).booking?.status).toBe("cancelled");
    expect(cancelled).toEqual([]);
    expect(await storedStatus(bookingId)).toBe("cancelled");
  });

  it("does not cancel a time that has already passed", async () => {
    const bookingId = await insertBooking({
      status: "confirmed",
      externalBookingId: "bk_done",
      startsAt: PAST_START,
      endsAt: PAST_END,
    });
    const { clubs: pairClubs, cancelled } = pair();
    const response = await cancel(pairClubs, bookingId);
    const body = await bodyOf(response);

    expect(response.status).toBe(409);
    expect(body.error).toEqual({
      code: "INVALID_REQUEST",
      message: "This time has already passed.",
    });
    expect(body.booking?.status).toBe("confirmed");
    expect(cancelled).toEqual([]);
    expect(await storedStatus(bookingId)).toBe("confirmed");
  });

  it("does not cancel a pending or in-flight booking", async () => {
    const pendingId = await insertBooking({ status: "pending" });
    const bookingId = await insertBooking({ status: "booking", externalBookingId: null });
    const { clubs: pairClubs, cancelled } = pair();

    const pending = await cancel(pairClubs, pendingId);
    const creating = await cancel(pairClubs, bookingId);

    expect(pending.status).toBe(409);
    expect(creating.status).toBe(409);
    expect(await storedStatus(pendingId)).toBe("pending");
    expect(await storedStatus(bookingId)).toBe("booking");
    expect(cancelled).toEqual([]);
  });

  it("calls the club once when two cancels arrive together", async () => {
    const bookingId = await insertBooking({ status: "confirmed", externalBookingId: "bk_n" });
    let release = () => {};
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    let calls = 0;
    const { clubs: pairClubs } = pair({
      northside: {
        async cancel() {
          calls += 1;
          await hold;
        },
      },
    });

    const first = cancel(pairClubs, bookingId);
    await waitFor(() => calls === 1);
    const second = cancel(pairClubs, bookingId);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(calls).toBe(1);
    release();
    const [left, right] = await Promise.all([first, second]);

    expect([left.status, right.status]).toEqual([200, 200]);
    expect(calls).toBe(1);
    expect(await storedStatus(bookingId)).toBe("cancelled");
  });

  it("does not report a provider 404 as cancelled", async () => {
    const bookingId = await insertBooking({ status: "confirmed", externalBookingId: "bk_missing" });
    const { clubs: pairClubs } = pair({
      northside: {
        cancel() {
          throw new ProviderError("UNKNOWN", "missing", { status: 404 });
        },
      },
    });

    const response = await cancel(pairClubs, bookingId);
    const body = await bodyOf(response);

    expect(response.status).toBe(422);
    expect(body.booking?.status).toBe("unknown");
    expect(body.error?.message).toBe("The club does not have this reservation.");
    expect(await storedStatus(bookingId)).toBe("unknown");
  });

  it("reconciles an unknown northside booking before cancelling again", async () => {
    const alreadyGone = await insertBooking({ status: "unknown", externalBookingId: "bk_gone" });
    const stillThere = await insertBooking({ status: "cancelling", externalBookingId: "bk_live" });
    const { clubs: pairClubs, cancelled, read } = pair({
      northside: {
        getBooking(externalId) {
          return remote("northside", externalId, externalId === "bk_gone" ? "cancelled" : "confirmed");
        },
      },
    });

    const gone = await cancel(pairClubs, alreadyGone);
    const live = await cancel(pairClubs, stillThere);

    expect(gone.status).toBe(200);
    expect((await bodyOf(gone)).booking?.status).toBe("cancelled");
    expect(live.status).toBe(200);
    expect((await bodyOf(live)).booking?.status).toBe("cancelled");
    expect(read).toEqual(["northside:bk_gone", "northside:bk_live"]);
    expect(cancelled).toEqual(["northside:bk_live"]);
  });

  it("leaves an unknown riverside booking unknown", async () => {
    const bookingId = await insertBooking({
      clubId: "riverside",
      status: "unknown",
      externalBookingId: "42",
    });
    const { clubs: pairClubs, cancelled, read } = pair({
      riverside: {
        getBooking() {
          throw new Error("riverside schedule cannot identify this reservation");
        },
        cancel() {
          throw new Error("riverside cancel was not allowed");
        },
      },
    });

    const response = await cancel(pairClubs, bookingId);
    const body = await bodyOf(response);

    expect(response.status).toBe(409);
    expect(body.booking?.status).toBe("unknown");
    expect(body.error?.code).toBe("UNKNOWN");
    expect(cancelled).toEqual([]);
    expect(read).toEqual([]);
    expect(await storedStatus(bookingId)).toBe("unknown");
  });
});

async function waitFor(predicate: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("timed out waiting");
}
