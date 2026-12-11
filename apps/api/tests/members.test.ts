import { config } from "dotenv";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { ClubId } from "@annie/domain";
import type { ExternalMember } from "../src/adapters/club-adapter";
import { ProviderError } from "../src/adapters/errors";
import { createDatabase } from "../src/db/client";
import {
  bookingAttempts,
  bookings,
  clubMembers,
  clubs,
  externalMemberships,
  idempotencyKeys,
  memberSyncState,
  people,
} from "../src/db/schema";
import {
  classifyMemberHits,
  DIRECTORY_FRESHNESS_MS,
  ensureClubMember,
  findClubMember,
  inferIssuingClubs,
  type ClubMemberClient,
} from "../src/services/members";
import { DIRECTORY_PAGE_SIZE, syncRiversideMembers } from "../src/services/riverside-sync";

config({ path: fileURLToPath(new URL("../.env", import.meta.url)) });

const connectionString = process.env.TEST_DATABASE_URL;
const ada = { firstName: "Ada", lastName: "Lovelace", phone: "(303) 555-0142" };
const adaPhone = "+13035550142";

function member(
  clubId: ClubId,
  externalId: string,
  phone = adaPhone,
  name: { firstName: string; lastName: string } = ada,
): ExternalMember {
  return {
    clubId,
    externalId,
    firstName: name.firstName,
    lastName: name.lastName,
    phone,
    email: null,
    updatedAt: "2026-06-01T18:00:00.000Z",
  };
}

describe("member hit classification", () => {
  it("verifies one matching name and stops on every unsure result", () => {
    expect(classifyMemberHits([], ada)).toEqual({ outcome: "not_found" });
    expect(
      classifyMemberHits([{ externalId: "1", firstName: " ADA ", lastName: "lovelace" }], ada),
    ).toEqual({ outcome: "verified", externalId: "1" });
    expect(
      classifyMemberHits([{ externalId: "1", firstName: "Ada", lastName: "Byron" }], ada),
    ).toEqual({ outcome: "ambiguous" });
    expect(
      classifyMemberHits(
        [
          { externalId: "1", firstName: "Ada", lastName: "Lovelace" },
          { externalId: "2", firstName: "Ada", lastName: "Lovelace" },
        ],
        ada,
      ),
    ).toEqual({ outcome: "ambiguous" });
    const capped = Array.from({ length: 20 }, (_, index) => ({
      externalId: String(index),
      firstName: "Ada",
      lastName: "Lovelace",
    }));
    expect(classifyMemberHits(capped, ada, { cap: 20 })).toEqual({ outcome: "ambiguous" });
  });
});

describe.skipIf(!connectionString)("member identity", () => {
  const { db, pool } = createDatabase(connectionString ?? "");

  beforeAll(async () => {
    await migrate(db, { migrationsFolder: "src/db/migrations" });
    await db
      .insert(clubs)
      .values([
        {
          id: "northside",
          name: "Northside Racquet Club",
          provider: "northside",
          timezone: "America/Denver",
          baseUrl: "https://northside.test",
        },
        {
          id: "riverside",
          name: "Riverside Sports Center",
          provider: "riverside",
          timezone: "America/Denver",
          baseUrl: "https://riverside.test",
        },
      ])
      .onConflictDoNothing();
  });

  beforeEach(async () => {
    await db.delete(bookingAttempts);
    await db.delete(idempotencyKeys);
    await db.delete(bookings);
    await db.delete(externalMemberships);
    await db.delete(clubMembers);
    await db.delete(memberSyncState);
    await db.delete(people);
  });

  afterAll(async () => {
    await pool.end();
  });

  it("searches Northside by phone alone so a first name cannot hide the member", async () => {
    const searches: Array<Record<string, string | undefined>> = [];
    const client: ClubMemberClient = {
      clubId: "northside",
      async searchMembers(input) {
        searches.push(input);
        if (input.firstName || input.lastName) return [];
        return [member("northside", "mb_1", "(303) 555-0142")];
      },
      async getMember() {
        throw new Error("not used");
      },
      async createMember() {
        throw new Error("not used");
      },
    };

    const result = await ensureClubMember(db, client, ada);

    expect(result).toEqual({ outcome: "verified", externalId: "mb_1" });
    expect(searches).toEqual([{ phone: adaPhone }]);
    const [person] = await db.select().from(people);
    expect(person?.normalizedPhone).toBe(adaPhone);
    const [link] = await db.select().from(externalMemberships);
    expect(link?.externalMemberId).toBe("mb_1");
    expect(link?.personId).toBe(person?.id);
  });

  it("returns not_found without creating when lookup is all the caller asked for", async () => {
    let created = 0;
    const client: ClubMemberClient = {
      clubId: "northside",
      async searchMembers() {
        return [];
      },
      async getMember() {
        throw new Error("not used");
      },
      async createMember() {
        created += 1;
        throw new Error("not used");
      },
    };

    await expect(findClubMember(db, client, ada)).resolves.toEqual({ outcome: "not_found" });
    expect(created).toBe(0);
    expect(await db.select().from(people)).toHaveLength(0);
  });

  it("creates a Northside member when the phone search is empty", async () => {
    const createdWith: Array<{ phone: string }> = [];
    const client: ClubMemberClient = {
      clubId: "northside",
      async searchMembers() {
        return [];
      },
      async getMember() {
        throw new Error("not used");
      },
      async createMember(input) {
        createdWith.push(input);
        return { outcome: "created", member: member("northside", "mb_new", input.phone) };
      },
    };

    await expect(ensureClubMember(db, client, ada)).resolves.toEqual({
      outcome: "created",
      externalId: "mb_new",
    });
    expect(createdWith).toEqual([{ firstName: "Ada", lastName: "Lovelace", phone: adaPhone }]);
  });

  it("reuses the member id from a Northside duplicate response when the name matches", async () => {
    const client: ClubMemberClient = {
      clubId: "northside",
      async searchMembers() {
        return [];
      },
      async getMember(externalId) {
        return member("northside", externalId, "303.555.0142");
      },
      async createMember() {
        return { outcome: "exists", externalId: "mb_existing" };
      },
    };

    await expect(ensureClubMember(db, client, ada)).resolves.toEqual({
      outcome: "verified",
      externalId: "mb_existing",
    });
    const [link] = await db.select().from(externalMemberships);
    expect(link?.externalMemberId).toBe("mb_existing");
  });

  it("stops when the duplicate Northside member has a different name", async () => {
    const client: ClubMemberClient = {
      clubId: "northside",
      async searchMembers() {
        return [];
      },
      async getMember(externalId) {
        return member("northside", externalId, adaPhone, { firstName: "Ada", lastName: "Byron" });
      },
      async createMember() {
        return { outcome: "exists", externalId: "mb_existing" };
      },
    };

    await expect(ensureClubMember(db, client, ada)).resolves.toEqual({ outcome: "ambiguous" });
    expect(await db.select().from(people)).toHaveLength(0);
  });

  it("stops on two Northside phone hits, one different name, or a full search page", async () => {
    const cases: ExternalMember[][] = [
      [member("northside", "mb_1"), member("northside", "mb_2", adaPhone, { firstName: "Grace", lastName: "Hopper" })],
      [member("northside", "mb_1", adaPhone, { firstName: "Ada", lastName: "Byron" })],
      Array.from({ length: 20 }, (_, index) => member("northside", `mb_${index}`)),
    ];
    for (const hits of cases) {
      let created = 0;
      const client: ClubMemberClient = {
        clubId: "northside",
        async searchMembers() {
          return hits;
        },
        async getMember() {
          throw new Error("not used");
        },
        async createMember() {
          created += 1;
          throw new Error("not used");
        },
      };
      await expect(ensureClubMember(db, client, ada)).resolves.toEqual({ outcome: "ambiguous" });
      expect(created).toBe(0);
    }
  });

  it("does not link a supplied member id whose phone disagrees with the form", async () => {
    let searched = 0;
    const client: ClubMemberClient = {
      clubId: "northside",
      async searchMembers() {
        searched += 1;
        return [member("northside", "mb_real")];
      },
      async getMember() {
        return member("northside", "mb_other", "+19995550100");
      },
      async createMember() {
        throw new Error("not used");
      },
    };

    await expect(
      ensureClubMember(db, client, { ...ada, externalMemberId: "mb_other", memberClubId: "northside" }),
    ).resolves.toEqual({ outcome: "ambiguous" });
    expect(searched).toBe(0);
    expect(await db.select().from(externalMemberships)).toHaveLength(0);
  });

  it("links a supplied member id when the phone matches, or the phone is empty and the name matches", async () => {
    const byPhone: ClubMemberClient = {
      clubId: "northside",
      async searchMembers() {
        throw new Error("not used");
      },
      async getMember() {
        return member("northside", "mb_phone", "(303) 555-0142", { firstName: "Someone", lastName: "Else" });
      },
      async createMember() {
        throw new Error("not used");
      },
    };
    await expect(
      ensureClubMember(db, byPhone, { ...ada, externalMemberId: "mb_phone", memberClubId: "northside" }),
    ).resolves.toEqual({ outcome: "verified", externalId: "mb_phone" });

    await db.delete(externalMemberships);
    await db.delete(people);

    const byName: ClubMemberClient = {
      clubId: "northside",
      async searchMembers() {
        throw new Error("not used");
      },
      async getMember() {
        return member("northside", "mb_name", "", { firstName: "ada", lastName: "LOVELACE" });
      },
      async createMember() {
        throw new Error("not used");
      },
    };
    await expect(
      ensureClubMember(db, byName, { ...ada, externalMemberId: "mb_name", memberClubId: "northside" }),
    ).resolves.toEqual({ outcome: "verified", externalId: "mb_name" });
  });

  it("infers which club issued a member id by checking both", async () => {
    function client(clubId: ClubId, getMember: ClubMemberClient["getMember"]): ClubMemberClient {
      return {
        clubId,
        getMember,
        async createMember() {
          throw new Error("not used");
        },
      };
    }
    const missing = (clubId: ClubId) =>
      client(clubId, async () => {
        throw new ProviderError("MEMBER_NOT_FOUND", "missing");
      });

    await expect(
      inferIssuingClubs(
        [missing("northside"), client("riverside", async () => member("riverside", "99"))],
        ada,
        "99",
      ),
    ).resolves.toEqual({ outcome: "verified", clubIds: ["riverside"] });

    await expect(
      inferIssuingClubs(
        [
          client("northside", async () => member("northside", "99")),
          client("riverside", async () => member("riverside", "99")),
        ],
        ada,
        "99",
      ),
    ).resolves.toEqual({ outcome: "verified", clubIds: ["northside", "riverside"] });

    await expect(
      inferIssuingClubs(
        [client("northside", async () => member("northside", "99", "+19995550100")), missing("riverside")],
        ada,
        "99",
      ),
    ).resolves.toEqual({ outcome: "ambiguous" });

    await expect(inferIssuingClubs([missing("northside"), missing("riverside")], ada, "99")).resolves.toEqual({
      outcome: "not_found",
    });
  });

  it("rejects a supplied member id that does not name its club", async () => {
    const client: ClubMemberClient = {
      clubId: "northside",
      async getMember() {
        throw new Error("not used");
      },
      async createMember() {
        throw new Error("not used");
      },
    };
    await expect(
      ensureClubMember(db, client, { ...ada, externalMemberId: "mb_1" }),
    ).rejects.toMatchObject({ code: "INVALID_REQUEST" });
  });

  it("rejects a phone number that is not a US number", async () => {
    const client: ClubMemberClient = {
      clubId: "northside",
      async getMember() {
        throw new Error("not used");
      },
      async createMember() {
        throw new Error("not used");
      },
    };
    await expect(ensureClubMember(db, client, { ...ada, phone: "555-0142" })).rejects.toBeInstanceOf(
      ProviderError,
    );
  });

  it("pages the Riverside directory and stores normalized phones before moving the watermark", async () => {
    const pages: number[] = [];
    await syncRiversideMembers(db, {
      async listMembers(input) {
        pages.push(input?.page ?? 0);
        expect(input?.pageSize).toBe(DIRECTORY_PAGE_SIZE);
        expect(input?.updatedSince).toBeUndefined();
        if (input?.page === 1) {
          return {
            members: [member("riverside", "1", "(303) 555-0142")],
            page: 1,
            pageSize: DIRECTORY_PAGE_SIZE,
            hasMore: true,
          };
        }
        return {
          members: [member("riverside", "2", "3035550199")],
          page: 2,
          pageSize: DIRECTORY_PAGE_SIZE,
          hasMore: false,
        };
      },
    });

    const rows = await db.select().from(clubMembers);
    expect(pages).toEqual([1, 2]);
    expect(rows.map((row) => [row.externalMemberId, row.normalizedPhone]).sort()).toEqual([
      ["1", adaPhone],
      ["2", "+13035550199"],
    ]);
    expect(rows.find((row) => row.externalMemberId === "1")?.providerUpdatedAt?.toISOString()).toBe(
      "2026-06-01T18:00:00.000Z",
    );
    const [state] = await db.select().from(memberSyncState);
    expect(state?.lastSuccessfulSyncAt).toBeInstanceOf(Date);
    expect(await db.select().from(people)).toHaveLength(0);
  });

  it("keeps the previous watermark when a later Riverside page fails", async () => {
    await expect(
      syncRiversideMembers(db, {
        async listMembers(input) {
          if (input?.page === 1) {
            return {
              members: [member("riverside", "1")],
              page: 1,
              pageSize: DIRECTORY_PAGE_SIZE,
              hasMore: true,
            };
          }
          throw new Error("page 2 failed");
        },
      }),
    ).rejects.toThrow("page 2 failed");

    expect(await db.select().from(memberSyncState)).toHaveLength(0);
    expect(await db.select({ id: clubMembers.externalMemberId }).from(clubMembers)).toEqual([
      { id: "1" },
    ]);
  });

  it("requests an incremental Riverside page with a one-minute overlap", async () => {
    await syncRiversideMembers(db, {
      async listMembers() {
        return {
          members: [member("riverside", "1", "(303) 555-0142")],
          page: 1,
          pageSize: DIRECTORY_PAGE_SIZE,
          hasMore: false,
        };
      },
    });
    const [before] = await db.select().from(memberSyncState);
    const watermark = before?.lastSuccessfulSyncAt;
    if (!watermark) throw new Error("watermark missing");
    let updatedSince: string | undefined;
    await syncRiversideMembers(db, {
      async listMembers(input) {
        updatedSince = input?.updatedSince;
        return {
          members: [member("riverside", "1", "303-555-0142", { firstName: "Augusta", lastName: "Lovelace" })],
          page: 1,
          pageSize: DIRECTORY_PAGE_SIZE,
          hasMore: false,
        };
      },
    });

    expect(updatedSince).toBe(new Date(watermark.getTime() - 60_000).toISOString());
    const [row] = await db.select().from(clubMembers).where(eq(clubMembers.externalMemberId, "1"));
    expect(row?.firstName).toBe("Augusta");
    expect(row?.normalizedPhone).toBe(adaPhone);
  });

  it("keeps the Riverside adapter as the receiver while refreshing the directory", async () => {
    class Directory implements ClubMemberClient {
      clubId = "riverside" as const;
      marker = "live";
      async listMembers() {
        if (this.marker !== "live") throw new Error("lost receiver");
        return { members: [], page: 1, pageSize: DIRECTORY_PAGE_SIZE, hasMore: false };
      }
      async getMember() {
        throw new Error("not used");
      }
      async createMember(input: { firstName: string; lastName: string; phone: string }) {
        return { outcome: "created" as const, member: member("riverside", "45", input.phone) };
      }
    }

    await expect(ensureClubMember(db, new Directory(), ada)).resolves.toEqual({
      outcome: "created",
      externalId: "45",
    });
  });

  it("refreshes a stale Riverside directory, then creates when the phone is absent", async () => {
    const staleAt = new Date(Date.now() - DIRECTORY_FRESHNESS_MS - 1_000);
    await db.insert(memberSyncState).values({
      clubId: "riverside",
      lastSuccessfulSyncAt: staleAt,
      updatedAt: staleAt,
    });
    let created = 0;
    const down: ClubMemberClient = {
      clubId: "riverside",
      async listMembers() {
        throw new Error("directory down");
      },
      async getMember() {
        throw new Error("not used");
      },
      async createMember() {
        created += 1;
        throw new Error("not used");
      },
    };
    await expect(ensureClubMember(db, down, ada)).resolves.toEqual({ outcome: "stale_directory" });
    expect(created).toBe(0);
    const [unchanged] = await db.select().from(memberSyncState);
    expect(unchanged?.lastSuccessfulSyncAt?.getTime()).toBe(staleAt.getTime());

    const recovered: ClubMemberClient = {
      clubId: "riverside",
      async listMembers() {
        return { members: [], page: 1, pageSize: DIRECTORY_PAGE_SIZE, hasMore: false };
      },
      async getMember() {
        throw new Error("not used");
      },
      async createMember(input) {
        created += 1;
        return { outcome: "created", member: member("riverside", "44", input.phone) };
      },
    };
    await expect(ensureClubMember(db, recovered, ada)).resolves.toEqual({
      outcome: "created",
      externalId: "44",
    });
    expect(created).toBe(1);
    const [cached] = await db.select().from(clubMembers);
    expect(cached?.externalMemberId).toBe("44");
    expect(cached?.normalizedPhone).toBe(adaPhone);
  });

  it("matches a fresh Riverside directory row and stays ambiguous when two member numbers share it", async () => {
    const freshAt = new Date();
    await db.insert(memberSyncState).values({
      clubId: "riverside",
      lastSuccessfulSyncAt: freshAt,
      updatedAt: freshAt,
    });
    await db.insert(clubMembers).values({
      clubId: "riverside",
      externalMemberId: "7",
      firstName: "Ada",
      lastName: "Lovelace",
      normalizedPhone: adaPhone,
    });
    let listed = 0;
    const client: ClubMemberClient = {
      clubId: "riverside",
      async listMembers() {
        listed += 1;
        throw new Error("directory should stay cached");
      },
      async getMember() {
        throw new Error("not used");
      },
      async createMember() {
        throw new Error("not used");
      },
    };
    await expect(ensureClubMember(db, client, { ...ada, phone: "303.555.0142" })).resolves.toEqual({
      outcome: "verified",
      externalId: "7",
    });
    expect(listed).toBe(0);

    await db.insert(clubMembers).values({
      clubId: "riverside",
      externalMemberId: "8",
      firstName: "Ada",
      lastName: "Lovelace",
      normalizedPhone: adaPhone,
    });
    await expect(ensureClubMember(db, client, ada)).resolves.toEqual({ outcome: "ambiguous" });
  });

  it("ignores a supplied member id from the other club and links one person to both clubs", async () => {
    const northside: ClubMemberClient = {
      clubId: "northside",
      async searchMembers() {
        return [];
      },
      async getMember() {
        throw new Error("northside id should not be loaded while resolving riverside");
      },
      async createMember() {
        return { outcome: "created", member: member("northside", "mb_1", adaPhone) };
      },
    };
    await ensureClubMember(db, northside, ada);

    const freshAt = new Date();
    await db.insert(memberSyncState).values({
      clubId: "riverside",
      lastSuccessfulSyncAt: freshAt,
      updatedAt: freshAt,
    });
    await db.insert(clubMembers).values({
      clubId: "riverside",
      externalMemberId: "9",
      firstName: "Ada",
      lastName: "Lovelace",
      normalizedPhone: adaPhone,
    });
    const riverside: ClubMemberClient = {
      clubId: "riverside",
      async listMembers() {
        throw new Error("directory should stay cached");
      },
      async getMember() {
        throw new Error("northside id should not be loaded while resolving riverside");
      },
      async createMember() {
        throw new Error("not used");
      },
    };

    await expect(
      ensureClubMember(db, riverside, {
        ...ada,
        externalMemberId: "mb_1",
        memberClubId: "northside",
      }),
    ).resolves.toEqual({ outcome: "verified", externalId: "9" });

    const links = await db.select().from(externalMemberships);
    const [person] = await db.select().from(people);
    expect(links.map((link) => link.personId)).toEqual([person?.id, person?.id]);
    expect(links.map((link) => `${link.clubId}:${link.externalMemberId}`).sort()).toEqual([
      "northside:mb_1",
      "riverside:9",
    ]);
  });
});
