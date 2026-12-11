import { Temporal } from "@js-temporal/polyfill";
import { describe, expect, it } from "vitest";
import {
  generateRiversideAvailability,
  type RiversideAvailabilityInput,
} from "../src/riverside-availability";
import { DENVER_TIMEZONE } from "../src/types";

const sharedCourts = [
  { externalId: "1", sports: ["tennis", "pickleball"] as const },
  { externalId: "2", sports: ["tennis", "pickleball"] as const },
];

function input(
  overrides: Partial<RiversideAvailabilityInput> = {},
): RiversideAvailabilityInput {
  return {
    clubId: "riverside",
    date: "2026-12-15",
    sport: "pickleball",
    timeZone: DENVER_TIMEZONE,
    hours: { open: "07:00", close: "12:00" },
    durationMinutes: 60,
    reservationTypeId: "PB",
    courts: sharedCourts.map((court) => ({
      externalId: court.externalId,
      sports: [...court.sports],
    })),
    reservations: [],
    ...overrides,
  };
}

function localHour(timestamp: string): number {
  return Temporal.Instant.from(timestamp).toZonedDateTimeISO(DENVER_TIMEZONE)
    .hour;
}

function localStart(timestamp: string): string {
  return Temporal.Instant.from(timestamp)
    .toZonedDateTimeISO(DENVER_TIMEZONE)
    .toString({ fractionalSecondDigits: 0, timeZoneName: "never" });
}

describe("generateRiversideAvailability", () => {
  it("starts at open, ends at close, and uses 15-minute boundaries", () => {
    const slots = generateRiversideAvailability(
      input({ hours: { open: "07:00", close: "10:00" }, durationMinutes: 60 }),
    );

    expect(slots.map((slot) => slot.startsAt)).toEqual([
      "2026-12-15T14:00:00Z",
      "2026-12-15T14:15:00Z",
      "2026-12-15T14:30:00Z",
      "2026-12-15T14:45:00Z",
      "2026-12-15T15:00:00Z",
      "2026-12-15T15:15:00Z",
      "2026-12-15T15:30:00Z",
      "2026-12-15T15:45:00Z",
      "2026-12-15T16:00:00Z",
    ]);
    expect(slots.at(-1)?.endsAt).toBe("2026-12-15T17:00:00Z");
    expect(slots.every((slot) => slot.durationMinutes === 60)).toBe(true);
  });

  it("snaps an off-grid open forward and refuses a start that would pass close", () => {
    const slots = generateRiversideAvailability(
      input({
        hours: { open: "07:07", close: "10:10" },
        durationMinutes: 60,
        courts: [{ externalId: "1", sports: ["pickleball"] }],
      }),
    );

    expect(slots[0]?.startsAt).toBe("2026-12-15T14:15:00Z");
    expect(slots.at(-1)?.startsAt).toBe("2026-12-15T16:00:00Z");
    expect(slots.at(-1)?.endsAt).toBe("2026-12-15T17:00:00Z");
  });

  it("offers every free court as options on one slot", () => {
    const [slot] = generateRiversideAvailability(
      input({ hours: { open: "10:00", close: "11:00" } }),
    );

    expect(slot?.options.map((option) => option.courtId)).toEqual(["1", "2"]);
  });

  it("lets the next slot start when a reservation ends", () => {
    const slots = generateRiversideAvailability(
      input({
        hours: { open: "10:00", close: "12:00" },
        courts: [{ externalId: "1", sports: ["pickleball"] }],
        reservations: [
          {
            courtId: "1",
            startsAt: "2026-12-15T17:00:00Z",
            endsAt: "2026-12-15T18:00:00Z",
            status: "booked",
          },
        ],
      }),
    );

    expect(slots.map((slot) => slot.startsAt)).toEqual(["2026-12-15T18:00:00Z"]);
  });

  it("blocks a candidate that overlaps an existing reservation", () => {
    const slots = generateRiversideAvailability(
      input({
        hours: { open: "10:00", close: "13:00" },
        courts: [{ externalId: "1", sports: ["pickleball"] }],
        reservations: [
          {
            courtId: "1",
            startsAt: "2026-12-15T17:30:00Z",
            endsAt: "2026-12-15T18:30:00Z",
            status: "booked",
          },
        ],
      }),
    );

    expect(slots.map((slot) => slot.startsAt)).not.toContain(
      "2026-12-15T17:00:00Z",
    );
    expect(slots.map((slot) => slot.startsAt)).not.toContain(
      "2026-12-15T18:00:00Z",
    );
    expect(slots.map((slot) => slot.startsAt)).toContain("2026-12-15T18:30:00Z");
  });

  it("lets a tennis reservation block pickleball on the same court", () => {
    const slots = generateRiversideAvailability(
      input({
        sport: "pickleball",
        hours: { open: "10:00", close: "11:00" },
        reservations: [
          {
            courtId: "1",
            sport: "tennis",
            startsAt: "2026-12-15T17:00:00Z",
            endsAt: "2026-12-15T18:00:00Z",
            status: "booked",
          },
        ],
      }),
    );

    expect(slots).toHaveLength(1);
    expect(slots[0]?.options.map((option) => option.courtId)).toEqual(["2"]);
  });

  it("ignores a cancelled reservation and blocks an unknown status", () => {
    const cancelled = generateRiversideAvailability(
      input({
        hours: { open: "10:00", close: "11:00" },
        courts: [{ externalId: "1", sports: ["pickleball"] }],
        reservations: [
          {
            courtId: "1",
            startsAt: "2026-12-15T17:00:00Z",
            endsAt: "2026-12-15T18:00:00Z",
            status: "cancelled",
          },
        ],
      }),
    );
    const unknown = generateRiversideAvailability(
      input({
        hours: { open: "10:00", close: "11:00" },
        courts: [{ externalId: "1", sports: ["pickleball"] }],
        reservations: [
          {
            courtId: "1",
            startsAt: "2026-12-15T17:00:00Z",
            endsAt: "2026-12-15T18:00:00Z",
            status: "hold",
          },
        ],
      }),
    );

    expect(cancelled).toHaveLength(1);
    expect(unknown).toHaveLength(0);
  });

  it("drops a slot that started one minute ago and keeps a later one", () => {
    const slots = generateRiversideAvailability(
      input({
        hours: { open: "08:00", close: "11:00" },
        courts: [{ externalId: "1", sports: ["pickleball"] }],
        now: "2026-12-15T15:01:00Z",
      }),
    );

    expect(slots.map((slot) => slot.startsAt)).toEqual([
      "2026-12-15T15:15:00Z",
      "2026-12-15T15:30:00Z",
      "2026-12-15T15:45:00Z",
      "2026-12-15T16:00:00Z",
      "2026-12-15T16:15:00Z",
      "2026-12-15T16:30:00Z",
      "2026-12-15T16:45:00Z",
      "2026-12-15T17:00:00Z",
    ]);
  });

  it("skips the local hour that does not exist on a spring-forward morning", () => {
    const slots = generateRiversideAvailability(
      input({
        date: "2026-03-08",
        hours: { open: "01:00", close: "04:00" },
        durationMinutes: 15,
        courts: [{ externalId: "1", sports: ["pickleball"] }],
      }),
    );

    expect(slots.map((slot) => localHour(slot.startsAt))).toEqual([
      1, 1, 1, 1, 3, 3, 3, 3,
    ]);
    expect(localStart(slots[3]!.endsAt)).toBe("2026-03-08T03:00:00-06:00");
  });

  it("keeps both instants that share a local label on a fall-back morning", () => {
    const slots = generateRiversideAvailability(
      input({
        date: "2026-11-01",
        hours: { open: "01:00", close: "02:30" },
        durationMinutes: 15,
        courts: [{ externalId: "1", sports: ["pickleball"] }],
        reservations: [
          {
            courtId: "1",
            startsAt: "2026-11-01T01:00:00-06:00",
            endsAt: "2026-11-01T01:15:00-06:00",
            status: "booked",
          },
        ],
      }),
    );

    const labels = slots.map((slot) => localStart(slot.startsAt));
    expect(labels).not.toContain("2026-11-01T01:00:00-06:00");
    expect(labels).toContain("2026-11-01T01:00:00-07:00");
    expect(labels.filter((label) => label.includes("T01:15:00"))).toEqual([
      "2026-11-01T01:15:00-06:00",
      "2026-11-01T01:15:00-07:00",
    ]);
  });

  it("returns nothing when the day's close is not after open", () => {
    expect(
      generateRiversideAvailability(
        input({ hours: { open: "22:00", close: "07:00" } }),
      ),
    ).toEqual([]);
  });
});
