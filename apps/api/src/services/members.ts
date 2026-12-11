import { and, eq } from "drizzle-orm";
import { normalizeUsPhone, type ClubId, type MemberMatch } from "@annie/domain";
import type {
  CreateMemberInput,
  CreateMemberResult,
  ExternalMember,
  MemberSearch,
} from "../adapters/club-adapter";
import { isProviderError, ProviderError } from "../adapters/errors";
import type { AppDatabase } from "../db/client";
import { clubMembers, externalMemberships, memberSyncState, people } from "../db/schema";
import { syncRiversideMembers, type RiversideMemberSource } from "./riverside-sync";

/** Northside documents a 20-row search cap. A full page is not proof we saw everyone. */
export const NORTHSIDE_MEMBER_SEARCH_CAP = 20;
export const DIRECTORY_FRESHNESS_MS = 15 * 60 * 1000;

export type MemberIdentity = {
  firstName: string;
  lastName: string;
  phone: string;
};

export type FindMemberInput = MemberIdentity & {
  externalMemberId?: string;
  memberClubId?: ClubId;
};

export type ClubMemberClient = {
  clubId: ClubId;
  searchMembers?: (input: MemberSearch) => Promise<ExternalMember[]>;
  listMembers?: RiversideMemberSource["listMembers"];
  getMember: (externalId: string) => Promise<ExternalMember>;
  createMember: (input: CreateMemberInput) => Promise<CreateMemberResult>;
};

type NamedHit = {
  externalId: string;
  firstName: string;
  lastName: string;
};

/**
 * Zero hits can be created. One hit counts only when the full name matches.
 * Two hits stay unresolved, including two rows that share the phone and the name.
 * A Northside page at the search cap is unresolved because further rows may exist.
 */
export function classifyMemberHits(
  hits: NamedHit[],
  name: { firstName: string; lastName: string },
  options?: { cap?: number },
): { outcome: "verified"; externalId: string } | { outcome: "not_found" } | { outcome: "ambiguous" } {
  if (options?.cap !== undefined && hits.length >= options.cap) {
    return { outcome: "ambiguous" };
  }
  if (hits.length === 0) return { outcome: "not_found" };
  const [only] = hits;
  if (hits.length !== 1 || !only || !namesMatch(only, name)) {
    return { outcome: "ambiguous" };
  }
  return { outcome: "verified", externalId: only.externalId };
}

/**
 * Looks up a member and records a verified link. Does not create a club member.
 * A stale Riverside directory is refreshed first. If that refresh fails, the
 * result is `stale_directory`.
 */
export async function findClubMember(
  db: AppDatabase,
  client: ClubMemberClient,
  input: FindMemberInput,
  now = new Date(),
): Promise<MemberMatch> {
  const identity = parseIdentity(input);
  const supplied = await resolveSuppliedMember(db, client, identity, input, now);
  if (supplied) return supplied;
  if (client.clubId === "northside") return findNorthsideMember(db, client, identity, now);
  return findRiversideMember(db, client, identity, now);
}

/**
 * Finds a member, or creates one when the directory shows nobody with this phone.
 * Northside's duplicate-create 409 is loaded and reused when the name matches,
 * and that reuse is returned as `verified`.
 */
export async function ensureClubMember(
  db: AppDatabase,
  client: ClubMemberClient,
  input: FindMemberInput,
  now = new Date(),
): Promise<MemberMatch> {
  const found = await findClubMember(db, client, input, now);
  if (found.outcome !== "not_found") return found;
  return createMissingMember(db, client, parseIdentity(input), now);
}

async function findNorthsideMember(
  db: AppDatabase,
  client: ClubMemberClient,
  identity: ParsedIdentity,
  now: Date,
): Promise<MemberMatch> {
  if (!client.searchMembers) {
    throw new Error("Northside member search is not available");
  }
  const raw = await client.searchMembers({ phone: identity.phone });
  if (raw.length >= NORTHSIDE_MEMBER_SEARCH_CAP) {
    return { outcome: "ambiguous" };
  }
  const hits = raw.filter((member) => samePhone(member.phone, identity.phone));
  if (raw.length > 0 && hits.length === 0) return { outcome: "ambiguous" };
  const classified = classifyMemberHits(hits, identity);
  if (classified.outcome !== "verified") return classified;
  const linked = await linkVerifiedMember(db, client.clubId, classified.externalId, identity, now);
  return linked ? classified : { outcome: "ambiguous" };
}

async function findRiversideMember(
  db: AppDatabase,
  client: ClubMemberClient,
  identity: ParsedIdentity,
  now: Date,
): Promise<MemberMatch> {
  const fresh = await refreshRiversideDirectory(db, client, now);
  if (!fresh) return { outcome: "stale_directory" };
  const hits = await db
    .select({
      externalId: clubMembers.externalMemberId,
      firstName: clubMembers.firstName,
      lastName: clubMembers.lastName,
    })
    .from(clubMembers)
    .where(
      and(eq(clubMembers.clubId, "riverside"), eq(clubMembers.normalizedPhone, identity.phone)),
    );
  const classified = classifyMemberHits(hits, identity);
  if (classified.outcome !== "verified") return classified;
  const linked = await linkVerifiedMember(db, "riverside", classified.externalId, identity, now);
  return linked ? classified : { outcome: "ambiguous" };
}

async function createMissingMember(
  db: AppDatabase,
  client: ClubMemberClient,
  identity: ParsedIdentity,
  now: Date,
): Promise<MemberMatch> {
  const created = await client.createMember({
    firstName: identity.firstName,
    lastName: identity.lastName,
    phone: identity.phone,
  });
  if (created.outcome === "exists") {
    const existing = await client.getMember(created.externalId);
    const classified = classifyMemberHits([existing], identity);
    if (classified.outcome !== "verified") return { outcome: "ambiguous" };
    const linked = await linkVerifiedMember(db, client.clubId, classified.externalId, identity, now);
    return linked ? { outcome: "verified", externalId: classified.externalId } : { outcome: "ambiguous" };
  }

  if (client.clubId === "riverside") {
    await rememberRiversideMember(db, created.member, now);
  }
  const linked = await linkVerifiedMember(
    db,
    client.clubId,
    created.member.externalId,
    identity,
    now,
  );
  return linked
    ? { outcome: "created", externalId: created.member.externalId }
    : { outcome: "ambiguous" };
}

/**
 * Asks every club whether it issued this id. A club that returns the member and
 * agrees on the phone, or on the full name when the phone is empty, is an issuer.
 * One issuer is enough. An id that exists only for someone else stays unresolved.
 */
export async function inferIssuingClubs(
  clients: ClubMemberClient[],
  identityInput: MemberIdentity,
  externalMemberId: string,
): Promise<
  | { outcome: "verified"; clubIds: ClubId[] }
  | { outcome: "not_found" }
  | { outcome: "ambiguous" }
  | { outcome: "unavailable" }
> {
  const identity = parseIdentity(identityInput);
  const lookups = await Promise.all(
    clients.map(async (client) => {
      try {
        return { clubId: client.clubId, member: await client.getMember(externalMemberId) };
      } catch (error) {
        return { clubId: client.clubId, error };
      }
    }),
  );

  const clubIds: ClubId[] = [];
  let mismatches = 0;
  for (const lookup of lookups) {
    if ("error" in lookup) {
      if (isProviderError(lookup.error) && lookup.error.code === "MEMBER_NOT_FOUND") continue;
      return { outcome: "unavailable" };
    }
    if (suppliedMemberMatches(lookup.member, identity)) clubIds.push(lookup.clubId);
    else mismatches += 1;
  }
  if (clubIds.length > 0) return { outcome: "verified", clubIds };
  if (mismatches > 0) return { outcome: "ambiguous" };
  return { outcome: "not_found" };
}

/**
 * A supplied id is used only for the club that issued it. Phone agreement links
 * it. An empty provider phone falls back to the full name. A disagreement stops
 * the resolve so we do not create a second member.
 */
async function resolveSuppliedMember(
  db: AppDatabase,
  client: ClubMemberClient,
  identity: ParsedIdentity,
  input: FindMemberInput,
  now: Date,
): Promise<MemberMatch | undefined> {
  const externalMemberId = input.externalMemberId?.trim();
  if (!externalMemberId) return undefined;
  if (!input.memberClubId) {
    throw new ProviderError(
      "INVALID_REQUEST",
      "A member id has to include the club that issued it",
    );
  }
  if (input.memberClubId !== client.clubId) return undefined;

  let member: ExternalMember;
  try {
    member = await client.getMember(externalMemberId);
  } catch (error) {
    if (isProviderError(error) && error.code === "MEMBER_NOT_FOUND") {
      return { outcome: "ambiguous" };
    }
    throw error;
  }
  if (!suppliedMemberMatches(member, identity)) return { outcome: "ambiguous" };
  const linked = await linkVerifiedMember(db, client.clubId, member.externalId, identity, now);
  return linked ? { outcome: "verified", externalId: member.externalId } : { outcome: "ambiguous" };
}

function suppliedMemberMatches(member: ExternalMember, identity: ParsedIdentity): boolean {
  if (member.phone.trim() === "") return namesMatch(member, identity);
  return samePhone(member.phone, identity.phone);
}

async function refreshRiversideDirectory(
  db: AppDatabase,
  client: ClubMemberClient,
  now: Date,
): Promise<boolean> {
  const [state] = await db
    .select({ lastSuccessfulSyncAt: memberSyncState.lastSuccessfulSyncAt })
    .from(memberSyncState)
    .where(eq(memberSyncState.clubId, "riverside"));
  const syncedAt = state?.lastSuccessfulSyncAt;
  if (syncedAt && now.getTime() - syncedAt.getTime() <= DIRECTORY_FRESHNESS_MS) {
    return true;
  }
  if (!client.listMembers) {
    throw new Error("Riverside member directory is not available");
  }
  try {
    await syncRiversideMembers(
      db,
      { listMembers: (input) => client.listMembers!(input) },
      { now: () => now },
    );
  } catch (error) {
    console.info(JSON.stringify({
      clubId: "riverside",
      outcome: "directory_refresh_failed",
      error: error instanceof Error ? error.message : "directory refresh failed",
    }));
    return false;
  }
  return true;
}

async function rememberRiversideMember(
  db: AppDatabase,
  member: ExternalMember,
  now: Date,
): Promise<void> {
  const phone = normalizeUsPhone(member.phone);
  if (!phone.ok) return;
  await db
    .insert(clubMembers)
    .values({
      clubId: "riverside",
      externalMemberId: member.externalId,
      firstName: member.firstName,
      lastName: member.lastName,
      normalizedPhone: phone.e164,
      email: member.email,
      providerUpdatedAt: timestampOrNull(member.updatedAt),
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [clubMembers.clubId, clubMembers.externalMemberId],
      set: {
        firstName: member.firstName,
        lastName: member.lastName,
        normalizedPhone: phone.e164,
        email: member.email,
        updatedAt: now,
      },
    });
}

async function linkVerifiedMember(
  db: AppDatabase,
  clubId: ClubId,
  externalMemberId: string,
  identity: ParsedIdentity,
  now: Date,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(externalMemberships)
      .where(
        and(
          eq(externalMemberships.clubId, clubId),
          eq(externalMemberships.externalMemberId, externalMemberId),
        ),
      );
    if (existing) {
      const [owner] = await tx.select().from(people).where(eq(people.id, existing.personId));
      if (!owner || owner.normalizedPhone !== identity.phone || !namesMatch(owner, identity)) {
        return false;
      }
      await tx
        .update(externalMemberships)
        .set({ lastVerifiedAt: now, updatedAt: now })
        .where(eq(externalMemberships.id, existing.id));
      return true;
    }

    const owners = await tx
      .select()
      .from(people)
      .where(eq(people.normalizedPhone, identity.phone));
    const named = owners.filter((person) => namesMatch(person, identity));
    if (named.length > 1) return false;
    const personId =
      named[0]?.id ??
      (
        await tx
          .insert(people)
          .values({
            firstName: identity.firstName,
            lastName: identity.lastName,
            normalizedPhone: identity.phone,
            updatedAt: now,
          })
          .returning({ id: people.id })
      )[0]?.id;
    if (!personId) return false;

    await tx.insert(externalMemberships).values({
      personId,
      clubId,
      externalMemberId,
      lastVerifiedAt: now,
      updatedAt: now,
    });
    return true;
  });
}

type ParsedIdentity = MemberIdentity & { phone: string };

function parseIdentity(input: MemberIdentity): ParsedIdentity {
  const firstName = collapseWhitespace(input.firstName);
  const lastName = collapseWhitespace(input.lastName);
  const phone = normalizeUsPhone(input.phone);
  if (!firstName || !lastName || !phone.ok) {
    throw new ProviderError("INVALID_REQUEST", "Enter a first name, last name, and 10-digit US phone number.");
  }
  return { firstName, lastName, phone: phone.e164 };
}

function namesMatch(
  candidate: { firstName: string; lastName: string },
  expected: { firstName: string; lastName: string },
): boolean {
  return (
    collapseWhitespace(candidate.firstName).toLocaleLowerCase("en-US") ===
      expected.firstName.toLocaleLowerCase("en-US") &&
    collapseWhitespace(candidate.lastName).toLocaleLowerCase("en-US") ===
      expected.lastName.toLocaleLowerCase("en-US")
  );
}

function samePhone(candidate: string, expectedE164: string): boolean {
  const phone = normalizeUsPhone(candidate);
  return phone.ok && phone.e164 === expectedE164;
}

function collapseWhitespace(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

function timestampOrNull(value: string | null | undefined): Date | null {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}
