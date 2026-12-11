import { describe, expect, it } from "vitest";
import { groupSlots } from "../src/group-slots";
import { mergeAvailability } from "../src/merge-availability";
import type { AvailableSlot } from "../src/types";

function slot(
  overrides: Partial<AvailableSlot> & Pick<AvailableSlot, "startsAt" | "endsAt">,
): AvailableSlot {
  return {
    sport: "tennis",
    durationMinutes: 60,
    options: [
      {
        clubId: "northside",
        courtId: "A-T1",
        reservationTypeId: "tennis",
      },
    ],
    ...overrides,
  };
}

describe("groupSlots", () => {
  it("collapses the same instant from both clubs into one slot with both options", () => {
    const grouped = groupSlots([
      slot({
        startsAt: "2026-12-15T17:00:00Z",
        endsAt: "2026-12-15T18:00:00Z",
        options: [
          { clubId: "riverside", courtId: "2", reservationTypeId: "TEN" },
        ],
      }),
      slot({
        startsAt: "2026-12-15T10:00:00-07:00",
        endsAt: "2026-12-15T11:00:00-07:00",
        options: [
          { clubId: "northside", courtId: "A-T1", reservationTypeId: "tennis" },
        ],
      }),
    ]);

    expect(grouped).toHaveLength(1);
    expect(grouped[0]?.options).toEqual([
      { clubId: "northside", courtId: "A-T1", reservationTypeId: "tennis" },
      { clubId: "riverside", courtId: "2", reservationTypeId: "TEN" },
    ]);
  });

  it("keeps a 45-minute slot separate from a 60-minute slot with the same start", () => {
    const grouped = groupSlots([
      slot({
        startsAt: "2026-12-15T17:00:00Z",
        endsAt: "2026-12-15T17:45:00Z",
        durationMinutes: 45,
      }),
      slot({
        startsAt: "2026-12-15T17:00:00Z",
        endsAt: "2026-12-15T18:00:00Z",
        durationMinutes: 60,
      }),
    ]);

    expect(grouped.map((entry) => entry.durationMinutes)).toEqual([45, 60]);
  });

  it("sorts by start and then by end", () => {
    const grouped = groupSlots([
      slot({
        startsAt: "2026-12-15T18:00:00Z",
        endsAt: "2026-12-15T19:00:00Z",
      }),
      slot({
        startsAt: "2026-12-15T17:00:00Z",
        endsAt: "2026-12-15T18:00:00Z",
      }),
      slot({
        startsAt: "2026-12-15T17:00:00Z",
        endsAt: "2026-12-15T17:45:00Z",
        durationMinutes: 45,
      }),
    ]);

    expect(grouped.map((entry) => [entry.startsAt, entry.endsAt])).toEqual([
      ["2026-12-15T17:00:00Z", "2026-12-15T17:45:00Z"],
      ["2026-12-15T17:00:00Z", "2026-12-15T18:00:00Z"],
      ["2026-12-15T18:00:00Z", "2026-12-15T19:00:00Z"],
    ]);
  });
});

describe("mergeAvailability", () => {
  it("returns the successful club when the other club fails", () => {
    const merged = mergeAvailability([
      {
        clubId: "northside",
        ok: true,
        slots: [
          slot({
            startsAt: "2026-12-15T17:00:00Z",
            endsAt: "2026-12-15T18:00:00Z",
          }),
        ],
      },
      { clubId: "riverside", ok: false, error: "PROVIDER_UNAVAILABLE" },
    ]);

    expect(merged).toMatchObject({
      ok: true,
      incomplete: [{ clubId: "riverside", error: "PROVIDER_UNAVAILABLE" }],
    });
    if (merged.ok) {
      expect(merged.slots).toHaveLength(1);
    }
  });

  it("returns an error when every club fails", () => {
    expect(
      mergeAvailability([
        { clubId: "northside", ok: false, error: "PROVIDER_UNAVAILABLE" },
        { clubId: "riverside", ok: false, error: "RATE_LIMITED" },
      ]),
    ).toEqual({ ok: false, error: "PROVIDER_UNAVAILABLE" });
  });

  it("returns an empty day when both clubs succeed with no slots", () => {
    expect(
      mergeAvailability([
        { clubId: "northside", ok: true, slots: [] },
        { clubId: "riverside", ok: true, slots: [] },
      ]),
    ).toEqual({ ok: true, slots: [], incomplete: [] });
  });

  it("keeps an empty successful result distinct from a failed club", () => {
    const merged = mergeAvailability([
      { clubId: "northside", ok: true, slots: [] },
      { clubId: "riverside", ok: false, error: "PROVIDER_UNAVAILABLE" },
    ]);

    expect(merged).toEqual({
      ok: true,
      slots: [],
      incomplete: [{ clubId: "riverside", error: "PROVIDER_UNAVAILABLE" }],
    });
  });
});
