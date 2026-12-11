import { describe, expect, it } from "vitest";
import { northsideAdapterFromEnv } from "../src/adapters/northside";
import { riversideAdapterFromEnv } from "../src/adapters/riverside";

const live = process.env.RUN_LIVE_PROVIDER_TESTS === "1";

describe.skipIf(!live)("live provider reads", () => {
  it("reads Northside configuration and tennis availability", async () => {
    const client = northsideAdapterFromEnv();
    const configuration = await client.getConfiguration();
    const slots = await client.getAvailability("2026-12-16", "tennis");

    expect(configuration.id).toBe("northside");
    expect(configuration.courts.map((court) => court.externalId)).toEqual(
      expect.arrayContaining(["A-T1", "A-P1"]),
    );
    expect(configuration.reservationTypes.map((type) => type.externalId)).toEqual(
      expect.arrayContaining(["tennis", "pickleball"]),
    );
    expect(Array.isArray(slots)).toBe(true);
  });

  it("reads Riverside configuration and pickleball availability", async () => {
    const client = riversideAdapterFromEnv();
    const configuration = await client.getConfiguration();
    const slots = await client.getAvailability("2026-12-16", "pickleball");

    expect(configuration.timezone).toBe("America/Denver");
    expect(configuration.reservationTypes.map((type) => type.externalId)).toEqual(
      expect.arrayContaining(["TN", "PB", "PB90"]),
    );
    expect(slots.length).toBeGreaterThan(0);
    expect(slots.every((slot) => slot.sport === "pickleball")).toBe(true);
    expect(slots.map((slot) => slot.durationMinutes)).toEqual(
      expect.arrayContaining([45, 90]),
    );
  });
});
