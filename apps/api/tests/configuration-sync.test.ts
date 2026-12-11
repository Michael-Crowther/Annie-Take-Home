import { config } from "dotenv";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ClubConfiguration } from "@annie/domain";
import type { ClubAdapter } from "../src/adapters/club-adapter";
import { createDatabase } from "../src/db/client";
import {
  bookingAttempts,
  bookings,
  clubMembers,
  clubs,
  courtSports,
  courts,
  externalMemberships,
  idempotencyKeys,
  memberSyncState,
  people,
  reservationTypes,
} from "../src/db/schema";
import { syncClubConfiguration } from "../src/services/configuration-sync";

config({ path: fileURLToPath(new URL("../.env", import.meta.url)) });

const connectionString = process.env.TEST_DATABASE_URL;

function adapter(configuration: ClubConfiguration): ClubAdapter {
  return {
    clubId: configuration.id,
    async getConfiguration() {
      return configuration;
    },
    async getAvailability() {
      return [];
    },
    async getMember() {
      throw new Error("not used");
    },
    async createMember() {
      throw new Error("not used");
    },
    async createBooking() {
      throw new Error("not used");
    },
    async cancelBooking() {
      throw new Error("not used");
    },
  };
}

const northside: ClubConfiguration = {
  id: "northside",
  name: "Northside Racquet Club",
  timezone: "America/Denver",
  courts: [
    { externalId: "A-T1", name: "Tennis Court 1", sports: ["tennis"] },
    { externalId: "A-P1", name: "Pickleball Court 1", sports: ["pickleball"] },
  ],
  reservationTypes: [
    { externalId: "tennis", name: "Tennis", sport: "tennis", durationMinutes: 60 },
    {
      externalId: "pickleball",
      name: "Pickleball",
      sport: "pickleball",
      durationMinutes: 45,
    },
  ],
};

describe.skipIf(!connectionString)("configuration sync", () => {
  const { db, pool } = createDatabase(connectionString ?? "");

  beforeAll(async () => {
    await migrate(db, { migrationsFolder: "src/db/migrations" });
  });

  beforeAll(async () => {
    await db.delete(bookingAttempts);
    await db.delete(idempotencyKeys);
    await db.delete(bookings);
    await db.delete(courtSports);
    await db.delete(reservationTypes);
    await db.delete(courts);
    await db.delete(externalMemberships);
    await db.delete(clubMembers);
    await db.delete(memberSyncState);
    await db.delete(people);
    await db.delete(clubs);
  });

  afterAll(async () => {
    await pool.end();
  });

  it("loads courts and types, then updates them without duplicating rows", async () => {
    await syncClubConfiguration(db, adapter(northside), "https://northside.test");
    await syncClubConfiguration(db, adapter({
      ...northside,
      reservationTypes: northside.reservationTypes.map((type) =>
        type.externalId === "tennis" ? { ...type, durationMinutes: 90 } : type,
      ),
      courts: northside.courts.slice(0, 1),
    }), "https://northside.test");

    const courtRows = await db.select().from(courts).where(eq(courts.clubId, "northside"));
    const typeRows = await db
      .select()
      .from(reservationTypes)
      .where(eq(reservationTypes.clubId, "northside"));
    const sports = await db.select().from(courtSports);
    const activeCourt = courtRows.find((court) => court.externalId === "A-T1");

    expect(courtRows).toHaveLength(2);
    expect(courtRows.find((court) => court.externalId === "A-P1")?.active).toBe(false);
    expect(activeCourt?.active).toBe(true);
    expect(typeRows).toHaveLength(2);
    expect(typeRows.find((type) => type.externalId === "tennis")?.durationMinutes).toBe(90);
    expect(sports.filter((sport) => sport.courtId === activeCourt?.id).map((sport) => sport.sport)).toEqual(["tennis"]);
  });

  it("keeps an earlier club when the next club fails before writing", async () => {
    await syncClubConfiguration(db, adapter(northside), "https://northside.test");
    const failing: ClubAdapter = {
      ...adapter({ ...northside, id: "riverside", name: "Riverside" }),
      async getConfiguration() {
        throw new Error("riverside unavailable");
      },
    };

    await expect(
      syncClubConfiguration(db, failing, "https://riverside.test"),
    ).rejects.toThrow("riverside unavailable");

    const names = await db.select({ id: clubs.id }).from(clubs);
    expect(names.map((club) => club.id)).toEqual(["northside"]);
  });

  it("rolls back a club when a row violates the sport check", async () => {
    const invalid = {
      id: "riverside",
      name: "Riverside Sports Center",
      timezone: "America/Denver",
      courts: [{ externalId: "9", name: "Court 9", sports: ["lacrosse"] }],
      reservationTypes: [],
    } as unknown as ClubConfiguration;

    await expect(
      syncClubConfiguration(db, adapter(invalid), "https://riverside.test"),
    ).rejects.toThrow();

    const rows = await db.select().from(courts).where(eq(courts.clubId, "riverside"));
    expect(rows).toHaveLength(0);
  });
});
