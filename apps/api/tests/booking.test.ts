import { config } from "dotenv";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { AvailableSlot, ClubId } from "@annie/domain";
import type { ExternalBooking, ExternalMember } from "../src/adapters/club-adapter";
import { ProviderError } from "../src/adapters/errors";
import { SESSION_COOKIE, issueSession } from "../src/auth/session";
import { createServer } from "../src/app";
import { createDatabase } from "../src/db/client";
import {
  bookingAttempts,
  bookings,
  clubMembers,
  clubs,
  courts,
  externalMemberships,
  idempotencyKeys,
  memberSyncState,
  people,
  reservationTypes,
  userSessions,
} from "../src/db/schema";
import { bookCourt, type BookingClub } from "../src/services/booking";
import { orderBookingOptions } from "../src/services/selection-policy";

config({ path: fileURLToPath(new URL("../.env", import.meta.url)) });

const connectionString = process.env.TEST_DATABASE_URL;
const START = "2026-12-15T17:00:00Z";
const END = "2026-12-15T18:00:00Z";
const NOW = new Date("2026-12-10T18:00:00.000Z");
const requestBody = {
  firstName: "Ada",
  lastName: "Lovelace",
  phone: "(303) 555-0142",
  sport: "tennis",
  startsAt: START,
  endsAt: END,
};

function slot(clubId: ClubId): AvailableSlot {
  const courtId = clubId === "northside" ? "A-T1" : "2";
  const reservationTypeId = clubId === "northside" ? "tennis" : "TN";
  return {
    sport: "tennis",
    startsAt: START,
    endsAt: END,
    durationMinutes: 60,
    options: [{ clubId, courtId, reservationTypeId }],
  };
}

function member(clubId: ClubId, externalId: string): ExternalMember {
  return {
    clubId,
    externalId,
    firstName: "Ada",
    lastName: "Lovelace",
    phone: "(303) 555-0142",
    email: null,
  };
}

function reserved(clubId: ClubId, externalId: string, memberId: string): ExternalBooking {
  const courtId = clubId === "northside" ? "A-T1" : "2";
  const reservationTypeId = clubId === "northside" ? "tennis" : "TN";
  return {
    clubId,
    externalId,
    courtId,
    reservationTypeId,
    memberId,
    startsAt: START,
    endsAt: END,
    status: "confirmed",
  };
}

describe("selection policy", () => {
  const northA = { clubId: "northside" as const, courtId: "A-T1" };
  const northB = { clubId: "northside" as const, courtId: "A-T2" };
  const river = { clubId: "riverside" as const, courtId: "2" };

  it("picks the lighter club, then northside, then court id", () => {
    expect(orderBookingOptions([river, northB], () => 0).map((option) => option.clubId)).toEqual([
      "northside",
      "riverside",
    ]);
    expect(orderBookingOptions([northA, river], (clubId) => (clubId === "northside" ? 2 : 0))[0]).toEqual(river);
    expect(orderBookingOptions([northB, northA], () => 0).map((option) => option.courtId)).toEqual([
      "A-T1",
      "A-T2",
    ]);
  });
});

describe.skipIf(!connectionString)("booking orchestration", () => {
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
    for (const type of [
      {
        clubId: "northside" as const,
        externalId: "tennis",
        name: "Tennis",
        sport: "tennis",
        durationMinutes: 60,
      },
      {
        clubId: "riverside" as const,
        externalId: "TN",
        name: "Tennis Court Rental",
        sport: "tennis",
        durationMinutes: 60,
      },
    ]) {
      await db.insert(reservationTypes).values(type).onConflictDoUpdate({
        target: [reservationTypes.clubId, reservationTypes.externalId],
        set: { name: type.name, durationMinutes: type.durationMinutes, active: true },
      });
    }
  });

  beforeEach(async () => {
    await db.delete(bookingAttempts);
    await db.delete(idempotencyKeys);
    await db.delete(bookings);
    await db.delete(externalMemberships);
    await db.delete(clubMembers);
    await db.delete(memberSyncState);
    await db.delete(people);
    await db.delete(userSessions);
    const session = await issueSession(db);
    sessionId = session.id;
    cookie = `${SESSION_COOKIE}=${session.token}`;
  });

  afterAll(async () => {
    await pool.end();
  });

  function fakeClubs(behavior?: {
    northsideAvailability?: () => AvailableSlot[];
    riversideAvailability?: () => AvailableSlot[];
    northsideCreate?: () => ExternalBooking | Promise<ExternalBooking>;
    riversideCreate?: () => ExternalBooking | Promise<ExternalBooking>;
    getMember?: (clubId: ClubId) => ExternalMember | Promise<ExternalMember>;
    onSearch?: (phone: string | undefined) => void;
  }) {
    const created: ClubId[] = [];
    const build = (clubId: ClubId): BookingClub => ({
      clubId,
      async getAvailability() {
        if (clubId === "northside") return behavior?.northsideAvailability?.() ?? [slot("northside")];
        return behavior?.riversideAvailability?.() ?? [slot("riverside")];
      },
      async createBooking() {
        created.push(clubId);
        if (clubId === "northside" && behavior?.northsideCreate) return behavior.northsideCreate();
        if (clubId === "riverside" && behavior?.riversideCreate) return behavior.riversideCreate();
        return reserved(clubId, clubId === "northside" ? "bk_n" : "bk_r", "member");
      },
      async searchMembers(input) {
        behavior?.onSearch?.(input.phone);
        return [member(clubId, clubId === "northside" ? "mb_1" : "42")];
      },
      async listMembers() {
        return {
          members: [member(clubId, "42")],
          page: 1,
          pageSize: 50,
          hasMore: false,
        };
      },
      async getMember() {
        if (behavior?.getMember) return behavior.getMember(clubId);
        return member(clubId, "mb_1");
      },
      async createMember() {
        throw new Error("member create was not expected");
      },
    });
    return { clubs: [build("northside"), build("riverside")], created };
  }

  async function payload(response: Response) {
    return response.json() as Promise<{
      booking: {
        id: string;
        status: string;
        clubName: string;
        courtName: string;
        sport: string;
        startsAt: string;
        endsAt: string;
      };
      error: { code: string; message: string };
    }>;
  }

  async function submit(
    bookingClubs: BookingClub[],
    body: Record<string, unknown> = requestBody,
    key = "booking-1",
    headers?: Record<string, string>,
  ) {
    const app = createServer(db, { bookingClubs, now: () => NOW });
    return app.request("/api/bookings", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie,
        "idempotency-key": key,
        ...headers,
      },
      body: JSON.stringify(body),
    });
  }

  it("books the least-loaded court and returns its name and interval", async () => {
    await db.insert(bookings).values({
      clubId: "northside",
      sport: "tennis",
      startsAt: new Date(START),
      endsAt: new Date(END),
      status: "confirmed",
    });
    const { clubs: pair, created } = fakeClubs();
    const response = await submit(pair);
    const body = await payload(response);

    expect(response.status).toBe(201);
    expect(body.booking).toMatchObject({
      status: "confirmed",
      clubName: "Riverside Sports Center",
      courtName: "Court 2",
      sport: "tennis",
      startsAt: START,
      endsAt: END,
    });
    expect(created).toEqual(["riverside"]);
  });

  it("keeps a boundary-touching booking from counting and chooses northside", async () => {
    await db.insert(bookings).values({
      clubId: "northside",
      sport: "tennis",
      startsAt: new Date("2026-12-15T16:00:00Z"),
      endsAt: new Date(START),
      status: "confirmed",
    });
    const { clubs: pair } = fakeClubs();
    const response = await submit(pair);
    const body = await payload(response);
    expect(body.booking.clubName).toBe("Northside Racquet Club");
    expect(body.booking.courtName).toBe("Tennis Court 1");
  });

  it("refuses a second court for a time this guest already holds", async () => {
    await db.insert(bookings).values({
      sessionId,
      clubId: "riverside",
      sport: "tennis",
      startsAt: new Date(START),
      endsAt: new Date(END),
      status: "confirmed",
    });
    const { clubs: pair, created } = fakeClubs();
    const response = await submit(pair, requestBody, "second-court");
    const body = await payload(response);

    expect(response.status).toBe(409);
    expect(body.error).toEqual({
      code: "ALREADY_BOOKED",
      message: "You've already booked a court at this time!",
    });
    expect(created).toEqual([]);

    await db.delete(bookings);
    await db.insert(bookings).values({
      sessionId,
      clubId: "riverside",
      sport: "tennis",
      startsAt: new Date("2026-12-15T17:30:00Z"),
      endsAt: new Date("2026-12-15T18:30:00Z"),
      status: "unknown",
    });
    const overlap = await submit(pair, requestBody, "overlap");
    expect(overlap.status).toBe(409);
    expect((await payload(overlap)).error.code).toBe("ALREADY_BOOKED");
  });

  it("allows a cancelled booking and a time that only touches the boundary", async () => {
    await db.insert(bookings).values({
      sessionId,
      clubId: "riverside",
      sport: "tennis",
      startsAt: new Date(START),
      endsAt: new Date(END),
      status: "cancelled",
    });
    const { clubs: pair, created } = fakeClubs();
    const again = await submit(pair, requestBody, "after-cancel");
    expect(again.status).toBe(201);
    expect(created).toEqual(["northside"]);

    await db.delete(idempotencyKeys);
    await db.delete(bookingAttempts);
    await db.delete(bookings);
    await db.insert(bookings).values({
      sessionId,
      clubId: "northside",
      sport: "tennis",
      startsAt: new Date("2026-12-15T16:00:00Z"),
      endsAt: new Date(START),
      status: "confirmed",
    });
    const next = await submit(pair, requestBody, "boundary");
    expect(next.status).toBe(201);
  });

  it("tries riverside after a northside slot conflict and keeps both attempts", async () => {
    const { clubs: pair, created } = fakeClubs({
      northsideCreate: () => {
        throw new ProviderError("SLOT_UNAVAILABLE", "taken", { status: 409, providerCode: "slot_unavailable" });
      },
    });
    const response = await submit(pair);
    const body = await payload(response);
    const attempts = await db.select().from(bookingAttempts);

    expect(response.status).toBe(201);
    expect(body.booking.clubName).toBe("Riverside Sports Center");
    expect(created).toEqual(["northside", "riverside"]);
    expect(attempts.map((attempt) => `${attempt.clubId}:${attempt.outcome}`).sort()).toEqual([
      "northside:slot_unavailable",
      "riverside:confirmed",
    ]);
  });

  it("returns slot unavailable when every documented conflict fails", async () => {
    const { clubs: pair, created } = fakeClubs({
      northsideCreate: () => {
        throw new ProviderError("SLOT_UNAVAILABLE", "taken");
      },
      riversideCreate: () => {
        throw new ProviderError("SLOT_UNAVAILABLE", "taken");
      },
    });
    const response = await submit(pair);
    const body = await payload(response);
    expect(response.status).toBe(409);
    expect(body.error.code).toBe("SLOT_UNAVAILABLE");
    expect(body.booking.status).toBe("failed");
    expect(created).toEqual(["northside", "riverside"]);
  });

  it("does not try another club after a riverside outside_hours rejection", async () => {
    await db.insert(bookings).values({
      clubId: "northside",
      sport: "tennis",
      startsAt: new Date(START),
      endsAt: new Date(END),
      status: "confirmed",
    });
    const { clubs: pair, created } = fakeClubs({
      riversideCreate: () => {
        throw new ProviderError("INVALID_REQUEST", "outside hours", {
          status: 400,
          providerCode: "outside_hours",
        });
      },
    });
    const response = await submit(pair);
    const body = await payload(response);
    expect(response.status).toBe(422);
    expect(body.error.code).toBe("INVALID_REQUEST");
    expect(created).toEqual(["riverside"]);
  });

  it("stops after a provider 401, a timeout, or a lost response", async () => {
    for (const code of ["UNAUTHORIZED", "PROVIDER_UNAVAILABLE", "UNKNOWN"] as const) {
      const { clubs: pair, created } = fakeClubs({
        northsideCreate: () => {
          throw new ProviderError(code, code === "PROVIDER_UNAVAILABLE" ? "timed out" : "lost");
        },
      });
      const response = await submit(pair, requestBody, `provider-${code}`);
      const body = await payload(response);
      expect(created).toEqual(["northside"]);
      expect(body.error.code).toBe(code);
      expect(body.booking.status).toBe(code === "UNAUTHORIZED" ? "failed" : "unknown");
      await db.delete(bookingAttempts);
      await db.delete(idempotencyKeys);
      await db.delete(bookings);
    }
  });

  it("keeps the external id when the local confirmation write fails", async () => {
    const { clubs: pair, created } = fakeClubs();
    const result = await bookCourt(db, pair, {
      ...requestBody,
      sessionId,
      idempotencyKey: "confirm-fails",
    }, {
      now: NOW,
      writeConfirmation: async () => {
        throw new Error("disk");
      },
    });
    const [row] = await db.select().from(bookings);
    expect(result.status).toBe(200);
    expect(result.body.booking?.status).toBe("unknown");
    expect(row?.status).toBe("unknown");
    expect(row?.externalBookingId).toBe("bk_n");
    expect(created).toEqual(["northside"]);
  });

  it("books the next court when the first choice disappears on recheck", async () => {
    let reads = 0;
    const { clubs: pair, created } = fakeClubs({
      northsideAvailability: () => {
        reads += 1;
        return reads === 1 ? [slot("northside")] : [];
      },
    });
    const response = await submit(pair);
    const body = await payload(response);
    expect(response.status).toBe(201);
    expect(body.booking.clubName).toBe("Riverside Sports Center");
    expect(created).toEqual(["riverside"]);
  });

  it("checks both clubs for a member id and uses it only where that person is a member", async () => {
    const lookups: ClubId[] = [];
    let searched = 0;
    const { clubs: pair } = fakeClubs({
      riversideAvailability: () => [],
      onSearch: () => {
        searched += 1;
      },
      getMember: (clubId) => {
        lookups.push(clubId);
        if (clubId === "riverside") return member("riverside", "99");
        throw new ProviderError("MEMBER_NOT_FOUND", "missing");
      },
    });
    const response = await submit(pair, {
      ...requestBody,
      externalMemberId: "99",
    });
    expect(response.status).toBe(201);
    expect(lookups.sort()).toEqual(["northside", "riverside"]);
    expect(searched).toBeGreaterThan(0);
  });

  it("rejects a member id that neither club issued", async () => {
    const { clubs: pair, created } = fakeClubs({
      getMember: () => {
        throw new ProviderError("MEMBER_NOT_FOUND", "missing");
      },
    });
    const response = await submit(pair, { ...requestBody, externalMemberId: "missing" });
    expect(response.status).toBe(422);
    expect((await payload(response)).error.message).toBe("That member id was not found.");
    expect(created).toEqual([]);
  });

  it("replays the same idempotency key and rejects a different body", async () => {
    const { clubs: pair, created } = fakeClubs({ riversideAvailability: () => [] });
    const first = await submit(pair, requestBody, "same-key");
    const firstBody = await payload(first);
    const second = await submit(pair, requestBody, "same-key");
    const secondBody = await payload(second);
    const mismatched = await submit(pair, { ...requestBody, phone: "3035550199" }, "same-key");

    expect(second.status).toBe(201);
    expect(secondBody.booking.id).toBe(firstBody.booking.id);
    expect(created).toEqual(["northside"]);
    expect(mismatched.status).toBe(409);
    expect((await payload(mismatched)).error.message).toMatch(/different request/);
  });

  it("lets one of two in-process callers book the same option", async () => {
    let open = true;
    const { clubs: pair, created } = fakeClubs({
      riversideAvailability: () => [],
      northsideAvailability: () => (open ? [slot("northside")] : []),
      northsideCreate: () => {
        open = false;
        return reserved("northside", "bk_race", "mb_1");
      },
    });
    const [left, right] = await Promise.all([
      submit(pair, requestBody, "race-a"),
      submit(pair, requestBody, "race-b"),
    ]);
    const statuses = [left.status, right.status].sort();
    expect(statuses).toEqual([201, 409]);
    expect(created).toEqual(["northside"]);
  });

  it("rejects a missing session and an invalid body", async () => {
    const { clubs: pair, created } = fakeClubs();
    const app = createServer(db, { bookingClubs: pair, now: () => NOW });
    const anonymous = await app.request("/api/bookings", {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": "anon" },
      body: JSON.stringify(requestBody),
    });
    const badSport = await submit(pair, { ...requestBody, sport: "soccer" });
    const missingKey = await app.request("/api/bookings", {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify(requestBody),
    });

    expect(anonymous.status).toBe(401);
    expect(badSport.status).toBe(400);
    expect(missingKey.status).toBe(400);
    expect(created).toEqual([]);
    expect(await db.select().from(bookings)).toHaveLength(0);
  });
});
