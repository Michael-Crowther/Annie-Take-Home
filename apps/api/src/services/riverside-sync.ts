import { eq } from "drizzle-orm";
import { normalizeUsPhone } from "@annie/domain";
import type { ExternalMember, MemberPage } from "../adapters/club-adapter";
import type { AppDatabase } from "../db/client";
import { clubMembers, clubs, memberSyncState } from "../db/schema";

export const DIRECTORY_OVERLAP_MS = 60_000;
export const DIRECTORY_PAGE_SIZE = 100;

export type RiversideMemberSource = {
  listMembers(input?: {
    page?: number;
    pageSize?: number;
    updatedSince?: string;
  }): Promise<MemberPage>;
};

/**
 * Copies the Riverside directory into `club_members`. The watermark moves
 * only after the last page succeeds, so a failed later page is retried with
 * the same `updatedSince` window.
 */
export async function syncRiversideMembers(
  db: AppDatabase,
  source: RiversideMemberSource,
  options?: { now?: () => Date },
): Promise<void> {
  const [club] = await db.select({ id: clubs.id }).from(clubs).where(eq(clubs.id, "riverside"));
  if (!club) {
    throw new Error("Riverside club configuration is not loaded");
  }

  const [state] = await db
    .select({ lastSuccessfulSyncAt: memberSyncState.lastSuccessfulSyncAt })
    .from(memberSyncState)
    .where(eq(memberSyncState.clubId, "riverside"));
  const updatedSince = state?.lastSuccessfulSyncAt
    ? new Date(state.lastSuccessfulSyncAt.getTime() - DIRECTORY_OVERLAP_MS).toISOString()
    : undefined;

  let page = 1;
  for (;;) {
    const result = await source.listMembers({
      page,
      pageSize: DIRECTORY_PAGE_SIZE,
      updatedSince,
    });
    await upsertMemberPage(db, result.members, options?.now?.() ?? new Date());
    if (!result.hasMore) break;
    page += 1;
    if (page > 1000) {
      throw new Error("Riverside member sync exceeded 1000 pages");
    }
  }

  const finishedAt = options?.now?.() ?? new Date();
  await db
    .insert(memberSyncState)
    .values({
      clubId: "riverside",
      lastSuccessfulSyncAt: finishedAt,
      updatedAt: finishedAt,
    })
    .onConflictDoUpdate({
      target: memberSyncState.clubId,
      set: { lastSuccessfulSyncAt: finishedAt, updatedAt: finishedAt },
    });
}

async function upsertMemberPage(
  db: AppDatabase,
  members: ExternalMember[],
  now: Date,
): Promise<void> {
  const rows = members.flatMap((member) => {
    const phone = normalizeUsPhone(member.phone);
    if (!phone.ok) return [];
    const providerUpdatedAt = parseTimestamp(member.updatedAt);
    return [
      {
        clubId: "riverside" as const,
        externalMemberId: member.externalId,
        firstName: member.firstName,
        lastName: member.lastName,
        normalizedPhone: phone.e164,
        email: member.email,
        providerUpdatedAt,
        updatedAt: now,
      },
    ];
  });
  if (rows.length === 0) return;

  await db.transaction(async (tx) => {
    for (const row of rows) {
      await tx
        .insert(clubMembers)
        .values(row)
        .onConflictDoUpdate({
          target: [clubMembers.clubId, clubMembers.externalMemberId],
          set: {
            firstName: row.firstName,
            lastName: row.lastName,
            normalizedPhone: row.normalizedPhone,
            email: row.email,
            providerUpdatedAt: row.providerUpdatedAt,
            updatedAt: row.updatedAt,
          },
        });
    }
  });
}

function parseTimestamp(value: string | null | undefined): Date | null {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}
