import { describe, expect, it } from "vitest";
import { header, jsonBody, mockFetch } from "./mock-fetch";
import { RiversideAdapter } from "../src/adapters/riverside";

const facility = {
  name: "Riverside Sports Center",
  timezone: "America/Denver",
  courts: [1, 2, 3].map((courtNumber) => ({
    courtNumber,
    surface: "hard",
    lines: ["tennis", "pickleball"],
  })),
  hours: {
    tuesday: { open: "07:00", close: "22:00" },
  },
};

const activities = {
  activities: [
    { code: "TN", label: "Tennis Court Rental", length: 60 },
    { code: "PB", label: "Pickleball (45 min)", length: 45 },
    { code: "PB90", label: "Pickleball Double Session", length: 90 },
  ],
};

function adapter(
  handler: Parameters<typeof mockFetch>[0],
  now = () => new Date("2026-12-15T12:00:00Z"),
) {
  const mocked = mockFetch(handler);
  return {
    ...mocked,
    client: new RiversideAdapter({
      apiKey: "test-key",
      baseUrl: "https://riverside.test",
      fetch: mocked.fetchImpl,
      now,
    }),
  };
}

describe("RiversideAdapter", () => {
  it("sends the API key header", async () => {
    const { client, calls } = adapter(() => ({
      status: 200,
      body: facility,
    }));

    await client.getConfiguration().catch(() => undefined);
    expect(header(calls[0]!.init, "x-api-key")).toBe("test-key");
    expect(header(calls[0]!.init, "authorization")).toBeNull();
  });

  it("keeps both pickleball durations and ignores a cancelled reservation", async () => {
    const { client } = adapter((url) => {
      if (url.pathname === "/v1/facility") return { status: 200, body: facility };
      if (url.pathname === "/v1/activities") return { status: 200, body: activities };
      return {
        status: 200,
        body: {
          date: "2026-12-15",
          reservations: [
            {
              reservationId: 1,
              courtNumber: 1,
              activity: "PB",
              start: "2026-12-15T10:00:00-07:00",
              length: 45,
              status: "cancelled",
            },
            {
              reservationId: 2,
              courtNumber: 1,
              activity: "TN",
              start: "2026-12-15T11:00:00-07:00",
              length: 60,
              status: "booked",
            },
          ],
        },
      };
    });

    const slots = await client.getAvailability("2026-12-15", "pickleball");
    const atTen = slots.filter((slot) => slot.startsAt === "2026-12-15T17:00:00Z");
    const fortyFive = atTen.find((slot) => slot.durationMinutes === 45);
    const ninety = atTen.find((slot) => slot.durationMinutes === 90);

    expect(fortyFive?.options.map((option) => option.courtId)).toEqual([
      "1",
      "2",
      "3",
    ]);
    expect(ninety?.options.map((option) => option.courtId)).toEqual(["2", "3"]);
    expect(fortyFive?.options[0]?.reservationTypeId).toBe("PB");
    expect(ninety?.options[0]?.reservationTypeId).toBe("PB90");
  });

  it("does not turn an availability failure into an empty slot list", async () => {
    const { client } = adapter((url) => {
      if (url.pathname === "/v1/facility") return { status: 200, body: facility };
      if (url.pathname === "/v1/activities") return { status: 200, body: activities };
      return { status: 500, body: { status: "error", reason: "down", detail: "down" } };
    });

    await expect(client.getAvailability("2026-12-15", "tennis")).rejects.toMatchObject(
      { code: "PROVIDER_UNAVAILABLE" },
    );
  });

  it("returns hasMore from a member page and forwards updatedSince", async () => {
    const { client, calls } = adapter(() => ({
      status: 200,
      body: {
        members: [
          {
            memberNumber: 20001,
            firstName: "Ada",
            lastName: "Lovelace",
            phone: "303-555-0142",
            email: null,
            dateOfBirth: null,
            createdAt: "2026-01-01T00:00:00-07:00",
            updatedAt: "2026-01-01T00:00:00-07:00",
          },
        ],
        page: 2,
        pageSize: 50,
        hasMore: true,
      },
    }));

    const page = await client.listMembers({
      page: 2,
      updatedSince: "2026-12-01T00:00:00-07:00",
    });

    expect(page.hasMore).toBe(true);
    expect(page.members[0]?.externalId).toBe("20001");
    expect(calls[0]?.url.searchParams.get("page")).toBe("2");
    expect(calls[0]?.url.searchParams.get("updatedSince")).toBe(
      "2026-12-01T00:00:00-07:00",
    );
  });

  it("maps an activity-length mismatch to INVALID_REQUEST", async () => {
    const { client } = adapter((url) => {
      if (url.pathname === "/v1/facility") return { status: 200, body: facility };
      return {
        status: 422,
        body: {
          status: "error",
          reason: "length_mismatch",
          detail: "length does not match the activity",
        },
      };
    });

    await expect(
      client.createBooking({
        courtId: "1",
        reservationTypeId: "PB",
        startsAt: "2026-12-15T17:00:00Z",
        durationMinutes: 60,
        memberId: "20001",
      }),
    ).rejects.toMatchObject({ code: "INVALID_REQUEST", providerCode: "length_mismatch" });
  });

  it("sends a Denver offset on create and confirms cancel", async () => {
    const created = adapter((url) => {
      if (url.pathname === "/v1/facility") return { status: 200, body: facility };
      return {
        status: 201,
        body: {
          reservationId: 42,
          courtNumber: 2,
          activity: "PB",
          start: "2026-12-15T10:00:00-07:00",
          length: 45,
          status: "booked",
          memberNumber: 20001,
        },
      };
    });

    const booking = await created.client.createBooking({
      courtId: "2",
      reservationTypeId: "PB",
      startsAt: "2026-12-15T17:00:00Z",
      durationMinutes: 45,
      memberId: "20001",
    });
    const post = created.calls.find((call) => call.url.pathname === "/v1/reservations");

    expect(jsonBody(post!.init)).toEqual({
      courtNumber: 2,
      activity: "PB",
      start: "2026-12-15T10:00:00-07:00",
      length: 45,
      memberNumber: 20001,
    });
    expect(booking).toMatchObject({
      externalId: "42",
      status: "confirmed",
      startsAt: "2026-12-15T17:00:00Z",
    });

    const cancelled = adapter(() => ({
      status: 200,
      body: {
        reservationId: 42,
        courtNumber: 2,
        activity: "PB",
        start: "2026-12-15T10:00:00-07:00",
        length: 45,
        status: "cancelled",
      },
    }));
    await expect(cancelled.client.cancelBooking("42")).resolves.toBeUndefined();
  });

  it("rejects an unknown activity code", async () => {
    const { client } = adapter((url) => {
      if (url.pathname === "/v1/facility") return { status: 200, body: facility };
      return {
        status: 200,
        body: { activities: [{ code: "CLINIC", label: "Clinic", length: 60 }] },
      };
    });

    await expect(client.getConfiguration()).rejects.toMatchObject({ code: "UNKNOWN" });
  });
});
