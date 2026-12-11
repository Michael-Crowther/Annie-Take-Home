import { Temporal } from "@js-temporal/polyfill";
import { instantKey, parseInstant } from "./time";
import type { AvailableSlot, ClubId, SlotOption } from "./types";

const clubOrder: Record<ClubId, number> = {
  northside: 0,
  riverside: 1,
};

function optionKey(option: SlotOption): string {
  return `${option.clubId}|${option.courtId}|${option.reservationTypeId}`;
}

function compareOptions(left: SlotOption, right: SlotOption): number {
  const byClub = clubOrder[left.clubId] - clubOrder[right.clubId];
  if (byClub !== 0) return byClub;
  const byCourt = left.courtId.localeCompare(right.courtId);
  if (byCourt !== 0) return byCourt;
  return left.reservationTypeId.localeCompare(right.reservationTypeId);
}

/**
 * Groups slots that represent the same sport and the same UTC interval.
 * Timestamp strings are parsed before comparison, so an offset and a `Z`
 * instant for the same moment collapse together.
 */
export function groupSlots(slots: AvailableSlot[]): AvailableSlot[] {
  const groups = new Map<
    string,
    {
      sport: AvailableSlot["sport"];
      start: Temporal.Instant;
      end: Temporal.Instant;
      options: SlotOption[];
    }
  >();

  for (const slot of slots) {
    const start = parseInstant(slot.startsAt);
    const end = parseInstant(slot.endsAt);
    if (Temporal.Instant.compare(end, start) <= 0) {
      throw new Error("Slot end must be after its start");
    }

    const key = `${slot.sport}|${instantKey(start)}|${instantKey(end)}`;
    const existing = groups.get(key);
    if (existing) {
      existing.options.push(...slot.options);
      continue;
    }

    groups.set(key, {
      sport: slot.sport,
      start,
      end,
      options: [...slot.options],
    });
  }

  return [...groups.values()]
    .map((group) => {
      const unique = new Map<string, SlotOption>();
      for (const option of group.options) {
        unique.set(optionKey(option), option);
      }
      const durationMinutes = group.start
        .until(group.end)
        .total({ unit: "minute" });

      return {
        sport: group.sport,
        startsAt: group.start.toString({ fractionalSecondDigits: 0 }),
        endsAt: group.end.toString({ fractionalSecondDigits: 0 }),
        durationMinutes,
        options: [...unique.values()].sort(compareOptions),
      };
    })
    .sort((left, right) => {
      const byStart = left.startsAt.localeCompare(right.startsAt);
      if (byStart !== 0) return byStart;
      return left.endsAt.localeCompare(right.endsAt);
    });
}
