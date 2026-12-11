import { describe, expect, it } from "vitest";
import { ProviderError } from "../src/adapters/errors";
import { header, jsonBody, mockFetch } from "./mock-fetch";
import { NorthsideAdapter } from "../src/adapters/northside";

const member = {
  id: "mb_1",
  firstName: "Ada",
  lastName: "Lovelace",
  phone: "+13035550142",
  email: null,
  birthDate: null,
};

function adapter(
  handler: Parameters<typeof mockFetch>[0],
  timeoutMs?: number,
) {
  const mocked = mockFetch(handler);
  return {
    ...mocked,
    client: new NorthsideAdapter({
      apiKey: "test-key",
      baseUrl: "https://northside.test",
      fetch: mocked.fetchImpl,
      timeoutMs,
    }),
  };
}

describe("NorthsideAdapter", () => {
  it("sends the bearer token and discovers the reservation type id", async () => {
    const { client, calls } = adapter((url) => {
      if (url.pathname === "/reservation-types") {
        return {
          status: 200,
          body: {
            reservationTypes: [
              {
                id: "tennis-hour",
                name: "Tennis",
                durationMinutes: 60,
                sport: "tennis",
              },
            ],
          },
        };
      }
      return {
        status: 200,
        body: {
          date: "2026-12-15",
          typeId: url.searchParams.get("typeId"),
          slots: [
            {
              courtId: "A-T2",
              start: "2026-12-15T17:00:00Z",
              end: "2026-12-15T18:00:00Z",
            },
            {
              courtId: "A-T1",
              start: "2026-12-15T17:00:00Z",
              end: "2026-12-15T18:00:00Z",
            },
          ],
        },
      };
    });

    const slots = await client.getAvailability("2026-12-15", "tennis");

    expect(header(calls[0]!.init, "authorization")).toBe("Bearer test-key");
    expect(header(calls[0]!.init, "x-api-key")).toBeNull();
    expect(calls[1]?.url.searchParams.get("typeId")).toBe("tennis-hour");
    expect(slots).toHaveLength(1);
    expect(slots[0]?.options.map((option) => option.courtId)).toEqual([
      "A-T1",
      "A-T2",
    ]);
    expect(slots[0]?.options[0]?.reservationTypeId).toBe("tennis-hour");
  });

  it("rejects a response that does not match the court schema", async () => {
    const { client } = adapter(() => ({
      status: 200,
      body: { courts: [{ id: "A-T1" }] },
    }));

    await expect(client.getConfiguration()).rejects.toMatchObject({
      code: "UNKNOWN",
    });
  });

  it("throws when availability fails instead of reporting an empty day", async () => {
    const { client } = adapter((url) => {
      if (url.pathname === "/reservation-types") {
        return {
          status: 200,
          body: {
            reservationTypes: [
              { id: "tennis", name: "Tennis", durationMinutes: 60, sport: "tennis" },
            ],
          },
        };
      }
      return {
        status: 500,
        body: { error: { code: "internal", message: "down" } },
      };
    });

    await expect(client.getAvailability("2026-12-15", "tennis")).rejects.toMatchObject(
      { code: "PROVIDER_UNAVAILABLE" },
    );
  });

  it("does not call Northside when a member search has no phone or last name", async () => {
    const { client, calls } = adapter(() => {
      throw new Error("fetch should not be called");
    });

    await expect(client.searchMembers({ firstName: "Ada" })).rejects.toMatchObject({
      code: "INVALID_REQUEST",
    });
    expect(calls).toHaveLength(0);
  });

  it("reuses the member id from a duplicate-create response", async () => {
    const { client } = adapter(() => ({
      status: 409,
      body: {
        error: {
          code: "member_exists",
          message: "already there",
          memberId: "mb_existing",
        },
      },
    }));

    await expect(
      client.createMember({
        firstName: "Ada",
        lastName: "Lovelace",
        phone: "303-555-0142",
      }),
    ).resolves.toEqual({ outcome: "exists", externalId: "mb_existing" });
  });

  it("maps a slot conflict to SLOT_UNAVAILABLE", async () => {
    const { client } = adapter(() => ({
      status: 409,
      body: { error: { code: "slot_unavailable", message: "taken" } },
    }));

    await expect(
      client.createBooking({
        courtId: "A-T1",
        reservationTypeId: "tennis",
        startsAt: "2026-12-15T17:00:00Z",
        durationMinutes: 60,
        memberId: "mb_1",
      }),
    ).rejects.toMatchObject({ code: "SLOT_UNAVAILABLE" });
  });

  it("treats cancel 204 as success and cancel 404 as unknown", async () => {
    const cancelled = adapter(() => ({ status: 204 }));
    await expect(cancelled.client.cancelBooking("bk_1")).resolves.toBeUndefined();

    const missing = adapter(() => ({
      status: 404,
      body: { error: { code: "not_found", message: "missing" } },
    }));
    await expect(missing.client.cancelBooking("bk_missing")).rejects.toBeInstanceOf(
      ProviderError,
    );
    await expect(missing.client.cancelBooking("bk_missing")).rejects.toMatchObject({
      code: "UNKNOWN",
    });
  });

  it("maps a timed-out request to PROVIDER_UNAVAILABLE", async () => {
    const fetchImpl: typeof fetch = async () => {
      throw Object.assign(new Error("timed out"), { name: "TimeoutError" });
    };
    const client = new NorthsideAdapter({
      apiKey: "test-key",
      baseUrl: "https://northside.test",
      fetch: fetchImpl,
    });

    await expect(client.getMember("mb_1")).rejects.toMatchObject({
      code: "PROVIDER_UNAVAILABLE",
    });
  });

  it("loads a member", async () => {
    const { client } = adapter(() => ({ status: 200, body: member }));
    await expect(client.getMember("mb_1")).resolves.toMatchObject({
      clubId: "northside",
      externalId: "mb_1",
      phone: "+13035550142",
    });
  });

  it("sends a zoned start instant as UTC", async () => {
    const { client, calls } = adapter(() => ({
      status: 201,
      body: {
        id: "bk_1",
        courtId: "A-T1",
        typeId: "tennis",
        start: "2026-12-15T17:00:00Z",
        end: "2026-12-15T18:00:00Z",
        memberId: "mb_1",
        memberName: "Ada Lovelace",
        status: "confirmed",
      },
    }));

    await client.createBooking({
      courtId: "A-T1",
      reservationTypeId: "tennis",
      startsAt: "2026-12-15T10:00:00-07:00",
      durationMinutes: 60,
      memberId: "mb_1",
    });

    expect(jsonBody(calls[0]!.init)).toMatchObject({
      start: "2026-12-15T17:00:00Z",
    });
  });
});
