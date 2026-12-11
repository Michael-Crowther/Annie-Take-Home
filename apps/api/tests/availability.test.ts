import { describe, expect, it } from "vitest";
import type { AppDatabase } from "../src/db/client";
import { ProviderError } from "../src/adapters/errors";
import { createServer } from "../src/app";
import {
  loadAvailability,
  publicConfiguration,
  type AvailabilitySource,
} from "../src/services/availability";
import type { AvailableSlot } from "@annie/domain";

/** 2026-12-11 06:30Z is still 2026-12-10 in Denver. */
const DENVER_EVENING = new Date("2026-12-11T06:30:00.000Z");

function slot(
  clubId: AvailableSlot["options"][number]["clubId"],
  courtId: string,
  overrides?: Partial<AvailableSlot>,
): AvailableSlot {
  return {
    sport: "tennis",
    startsAt: "2026-12-15T17:00:00Z",
    endsAt: "2026-12-15T18:00:00Z",
    durationMinutes: 60,
    options: [{ clubId, courtId, reservationTypeId: "tennis" }],
    ...overrides,
  };
}

function source(
  clubId: AvailabilitySource["clubId"],
  getAvailability: AvailabilitySource["getAvailability"],
): AvailabilitySource {
  return { clubId, getAvailability };
}

function appFor(sources: AvailabilitySource[], now = () => DENVER_EVENING) {
  return createServer({} as AppDatabase, { availability: sources, now });
}

describe("availability service", () => {
  it("merges the same interval into one slot with both club options", async () => {
    const merged = await loadAvailability(
      [
        source("northside", async () => [slot("northside", "A-T1")]),
        source("riverside", async () => [
          slot("riverside", "2", {
            startsAt: "2026-12-15T10:00:00-07:00",
            endsAt: "2026-12-15T11:00:00-07:00",
          }),
        ]),
      ],
      { date: "2026-12-15", sport: "tennis" },
    );

    expect(merged).toMatchObject({ ok: true, incomplete: [] });
    if (!merged.ok) return;
    expect(merged.slots).toHaveLength(1);
    expect(merged.slots[0]?.options).toEqual([
      { clubId: "northside", courtId: "A-T1", reservationTypeId: "tennis" },
      { clubId: "riverside", courtId: "2", reservationTypeId: "tennis" },
    ]);
  });

  it("returns the other club and names the failure when one club throws", async () => {
    const merged = await loadAvailability(
      [
        source("northside", async () => [slot("northside", "A-T1")]),
        source("riverside", async () => {
          throw new ProviderError("RATE_LIMITED", "slow down");
        }),
      ],
      { date: "2026-12-15", sport: "tennis" },
    );

    expect(merged).toMatchObject({
      ok: true,
      incomplete: [{ clubId: "riverside", error: "RATE_LIMITED" }],
    });
    if (!merged.ok) return;
    expect(merged.slots).toHaveLength(1);
  });

  it("is an error when both clubs fail", async () => {
    await expect(
      loadAvailability(
        [
          source("northside", async () => {
            throw new Error("down");
          }),
          source("riverside", async () => {
            throw new ProviderError("PROVIDER_UNAVAILABLE", "down");
          }),
        ],
        { date: "2026-12-15", sport: "tennis" },
      ),
    ).resolves.toEqual({ ok: false, error: "PROVIDER_UNAVAILABLE" });
  });

  it("queries both clubs together", async () => {
    let started = 0;
    let release: () => void = () => {};
    const bothStarted = new Promise<void>((resolve) => {
      release = resolve;
    });
    const gate = async () => {
      started += 1;
      if (started === 2) release();
      await bothStarted;
      return [] as AvailableSlot[];
    };

    const result = await Promise.race([
      loadAvailability(
        [source("northside", gate), source("riverside", gate)],
        { date: "2026-12-15", sport: "tennis" },
      ),
      new Promise<never>((_, reject) => {
        setTimeout(() => reject(new Error("clubs were queried one after another")), 200);
      }),
    ]);

    expect(result).toEqual({ ok: true, slots: [], incomplete: [] });
  });

  it("drops a slot for the wrong sport and duplicate options for the same court", async () => {
    const tennis = slot("northside", "A-T1");
    const merged = await loadAvailability(
      [
        source("northside", async () => [
          tennis,
          { ...tennis, options: [...tennis.options, ...tennis.options] },
          slot("northside", "A-P1", {
            sport: "pickleball",
            endsAt: "2026-12-15T17:45:00Z",
            durationMinutes: 45,
          }),
          slot("riverside", "9"),
        ]),
        source("riverside", async () => []),
      ],
      { date: "2026-12-15", sport: "tennis" },
    );

    expect(merged.ok).toBe(true);
    if (!merged.ok) return;
    expect(merged.slots).toHaveLength(1);
    expect(merged.slots[0]?.options).toEqual([
      { clubId: "northside", courtId: "A-T1", reservationTypeId: "tennis" },
    ]);
  });
});

describe("availability routes", () => {
  const sources = [
    source("northside", async () => [slot("northside", "A-T1")]),
    source("riverside", async () => []),
  ];

  it("uses the Denver date when UTC is already the next day", async () => {
    const app = appFor(sources);
    const configuration = await app.request("/api/configuration");
    const body = (await configuration.json()) as {
      bookableRange: { start: string; end: string };
    };

    expect(configuration.status).toBe(200);
    expect(body).toEqual({
      timezone: "America/Denver",
      sports: ["tennis", "pickleball"],
      clubs: [
        { id: "northside", name: "Northside Racquet Club" },
        { id: "riverside", name: "Riverside Sports Center" },
      ],
      bookableRange: { start: "2026-12-10", end: "2027-03-10" },
    });
    expect(body).not.toHaveProperty("courts");
    expect(publicConfiguration(DENVER_EVENING).bookableRange).toEqual(body.bookableRange);

    const today = await app.request("/api/availability?date=2026-12-10&sport=tennis");
    const lastDay = await app.request("/api/availability?date=2027-03-10&sport=pickleball");
    const yesterday = await app.request("/api/availability?date=2026-12-09&sport=tennis");
    const pastWindow = await app.request("/api/availability?date=2027-03-11&sport=tennis");

    expect(today.status).toBe(200);
    expect(lastDay.status).toBe(200);
    expect(yesterday.status).toBe(400);
    expect(pastWindow.status).toBe(400);
    expect(await yesterday.json()).toEqual({
      error: {
        code: "INVALID_REQUEST",
        message: "Choose a date from 2026-12-10 through 2027-03-10.",
      },
    });
  });

  it("rejects a bad date and a bad sport", async () => {
    const app = appFor(sources);
    const badDate = await app.request("/api/availability?date=2026-02-31&sport=tennis");
    const badSport = await app.request("/api/availability?date=2026-12-15&sport=soccer");
    const missing = await app.request("/api/availability");

    expect(badDate.status).toBe(400);
    expect(await badDate.json()).toEqual({
      error: { code: "INVALID_REQUEST", message: "Enter a real calendar date." },
    });
    expect(badSport.status).toBe(400);
    expect(await badSport.json()).toEqual({
      error: { code: "INVALID_REQUEST", message: "Sport must be tennis or pickleball." },
    });
    expect(missing.status).toBe(400);
  });

  it("returns one merged slot, keeps a partial failure, and answers 503 when both clubs fail", async () => {
    const merged = appFor([
      source("northside", async () => [slot("northside", "A-T1")]),
      source("riverside", async () => [
        slot("riverside", "2", {
          startsAt: "2026-12-15T10:00:00-07:00",
          endsAt: "2026-12-15T11:00:00-07:00",
        }),
      ]),
    ]);
    const ok = await merged.request("/api/availability?date=2026-12-15&sport=tennis");
    const okBody = (await ok.json()) as {
      slots: Array<{ options: unknown[] }>;
      incomplete: unknown[];
    };
    expect(ok.status).toBe(200);
    expect(okBody.slots).toHaveLength(1);
    expect(okBody.slots[0]?.options).toHaveLength(2);
    expect(okBody.incomplete).toEqual([]);
    expect(okBody).toMatchObject({
      date: "2026-12-15",
      sport: "tennis",
      timezone: "America/Denver",
    });

    const partial = appFor([
      source("northside", async () => [slot("northside", "A-T1")]),
      source("riverside", async () => {
        throw new Error("timeout");
      }),
    ]);
    const partialResponse = await partial.request("/api/availability?date=2026-12-15&sport=tennis");
    expect(partialResponse.status).toBe(200);
    expect(await partialResponse.json()).toMatchObject({
      slots: [{ options: [{ clubId: "northside", courtId: "A-T1" }] }],
      incomplete: [{ clubId: "riverside", error: "PROVIDER_UNAVAILABLE" }],
    });

    const down = appFor([
      source("northside", async () => {
        throw new Error("down");
      }),
      source("riverside", async () => {
        throw new Error("down");
      }),
    ]);
    const failed = await down.request("/api/availability?date=2026-12-15&sport=tennis");
    const failedBody = (await failed.json()) as { slots?: unknown };
    expect(failed.status).toBe(503);
    expect(failedBody).toEqual({
      error: { code: "PROVIDER_UNAVAILABLE", message: "Availability is unavailable." },
    });
    expect(failedBody).not.toHaveProperty("slots");
  });
});
