import type { ClubId } from "@annie/domain";

const clubRank: Record<ClubId, number> = {
  northside: 0,
  riverside: 1,
};

export type RankedOption = {
  clubId: ClubId;
  courtId: string;
};

/**
 * Least-loaded club first. Equal load uses northside, then riverside, then court id.
 * The input order is not a preference.
 */
export function orderBookingOptions<T extends RankedOption>(
  options: readonly T[],
  loadByClub: (clubId: ClubId) => number,
): T[] {
  return [...options].sort((left, right) => {
    const byLoad = loadByClub(left.clubId) - loadByClub(right.clubId);
    if (byLoad !== 0) return byLoad;
    const byClub = clubRank[left.clubId] - clubRank[right.clubId];
    if (byClub !== 0) return byClub;
    return left.courtId.localeCompare(right.courtId);
  });
}
