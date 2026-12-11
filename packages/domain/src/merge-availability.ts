import { groupSlots } from "./group-slots";
import type { ClubAvailabilityResult, MergedAvailability } from "./types";

/**
 * One failed club still returns the other club's slots and records the failure.
 * Every club failing is an error, because an empty list would look like a full day.
 */
export function mergeAvailability(
  results: ClubAvailabilityResult[],
): MergedAvailability {
  const successes = results.filter((result) => result.ok);
  if (successes.length === 0) {
    return { ok: false, error: "PROVIDER_UNAVAILABLE" };
  }

  return {
    ok: true,
    slots: groupSlots(successes.flatMap((result) => result.slots)),
    incomplete: results
      .filter((result) => !result.ok)
      .map((result) => ({ clubId: result.clubId, error: result.error })),
  };
}
