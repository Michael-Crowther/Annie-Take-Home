import { Temporal } from "@js-temporal/polyfill";
import {
  DENVER_TIMEZONE,
  groupSlots,
  type AvailableSlot,
  type ClubConfiguration,
  type Sport,
} from "@annie/domain";
import { z } from "zod";
import type {
  CreateBookingInput,
  CreateMemberInput,
  CreateMemberResult,
  ExternalBooking,
  ExternalMember,
  MemberSearch,
} from "./club-adapter";
import { ProviderError } from "./errors";
import {
  DEFAULT_TIMEOUT_MS,
  parseBody,
  requestJson,
  trimBaseUrl,
  type AdapterHttpOptions,
} from "./http";

export const NORTHSIDE_BASE_URL = "https://club-a-production.up.railway.app";

const errorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    memberId: z.string().optional(),
  }),
});

const courtSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  sport: z.enum(["tennis", "pickleball"]),
});

const reservationTypeSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  durationMinutes: z.number().int().positive(),
  sport: z.enum(["tennis", "pickleball"]),
});

const slotSchema = z.object({
  courtId: z.string().min(1),
  start: z.string().min(1),
  end: z.string().min(1),
});

const memberSchema = z.object({
  id: z.string().min(1),
  firstName: z.string(),
  lastName: z.string(),
  phone: z.string(),
  email: z.string().nullable(),
  birthDate: z.string().nullable(),
});

const bookingSchema = z.object({
  id: z.string().min(1),
  courtId: z.string().min(1),
  typeId: z.string().min(1),
  start: z.string().min(1),
  end: z.string().min(1),
  memberId: z.string().min(1),
  memberName: z.string(),
  status: z.enum(["confirmed", "cancelled"]),
});

export class NorthsideAdapter {
  readonly clubId = "northside" as const;
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: AdapterHttpOptions & { apiKey: string }) {
    this.baseUrl = trimBaseUrl(options.baseUrl);
    this.apiKey = options.apiKey;
    this.fetchImpl = options.fetch ?? fetch;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  async getConfiguration(): Promise<ClubConfiguration> {
    const [courts, reservationTypes] = await Promise.all([
      this.getCourts(),
      this.getReservationTypes(),
    ]);
    return {
      id: this.clubId,
      name: "Northside Racquet Club",
      timezone: DENVER_TIMEZONE,
      courts: courts.map((court) => ({
        externalId: court.id,
        name: court.name,
        sports: [court.sport],
      })),
      reservationTypes: reservationTypes.map((type) => ({
        externalId: type.id,
        name: type.name,
        sport: type.sport,
        durationMinutes: type.durationMinutes,
      })),
    };
  }

  async getAvailability(date: string, sport: Sport): Promise<AvailableSlot[]> {
    const types = (await this.getReservationTypes()).filter(
      (type) => type.sport === sport,
    );
    if (types.length === 0) {
      throw new ProviderError(
        "UNKNOWN",
        `Northside has no reservation type for ${sport}`,
      );
    }

    const slots = await Promise.all(
      types.map(async (type) => {
        const body = await this.send("GET", "/availability", {
          query: { date, typeId: type.id },
        });
        const parsed = parseBody(
          z.object({
            date: z.string(),
            typeId: z.string(),
            slots: z.array(slotSchema),
          }),
          body,
        );
        return parsed.slots.map((slot) => ({
          sport,
          startsAt: utcTimestamp(slot.start),
          endsAt: utcTimestamp(slot.end),
          durationMinutes: type.durationMinutes,
          options: [
            {
              clubId: this.clubId,
              courtId: slot.courtId,
              reservationTypeId: type.id,
            },
          ],
        }));
      }),
    );
    return groupSlots(slots.flat());
  }

  async searchMembers(input: MemberSearch): Promise<ExternalMember[]> {
    if (!input.phone && !input.lastName) {
      throw new ProviderError(
        "INVALID_REQUEST",
        "Northside member search needs a phone number or last name",
      );
    }
    const body = await this.send("GET", "/members", {
      query: {
        phone: input.phone,
        firstName: input.firstName,
        lastName: input.lastName,
      },
    });
    const parsed = parseBody(
      z.object({ members: z.array(memberSchema) }),
      body,
    );
    return parsed.members.map((member) => this.toMember(member));
  }

  async getMember(externalId: string): Promise<ExternalMember> {
    const body = await this.send(
      "GET",
      `/members/${encodeURIComponent(externalId)}`,
      { notFound: "member" },
    );
    return this.toMember(parseBody(memberSchema, body));
  }

  async createMember(input: CreateMemberInput): Promise<CreateMemberResult> {
    const result = await this.sendRaw("POST", "/members", {
      body: {
        firstName: input.firstName,
        lastName: input.lastName,
        phone: input.phone,
      },
    });
    if (result.status === 409) {
      const error = errorSchema.safeParse(result.body);
      const memberId = error.success ? error.data.error.memberId : undefined;
      if (error.success && error.data.error.code === "member_exists" && memberId) {
        return { outcome: "exists", externalId: memberId };
      }
    }
    this.assertSuccess(result.status, result.body, [201]);
    return {
      outcome: "created",
      member: this.toMember(parseBody(memberSchema, result.body)),
    };
  }

  async createBooking(input: CreateBookingInput): Promise<ExternalBooking> {
    const body = await this.send("POST", "/bookings", {
      body: {
        courtId: input.courtId,
        typeId: input.reservationTypeId,
        start: utcTimestamp(input.startsAt),
        memberId: input.memberId,
      },
    });
    return this.toBooking(parseBody(bookingSchema, body));
  }

  async getBooking(externalId: string): Promise<ExternalBooking> {
    const body = await this.send(
      "GET",
      `/bookings/${encodeURIComponent(externalId)}`,
    );
    return this.toBooking(parseBody(bookingSchema, body));
  }

  async cancelBooking(externalId: string): Promise<void> {
    await this.send("DELETE", `/bookings/${encodeURIComponent(externalId)}`);
  }

  private async getCourts() {
    const body = await this.send("GET", "/courts");
    return parseBody(z.object({ courts: z.array(courtSchema) }), body).courts;
  }

  private async getReservationTypes() {
    const body = await this.send("GET", "/reservation-types");
    return parseBody(
      z.object({ reservationTypes: z.array(reservationTypeSchema) }),
      body,
    ).reservationTypes;
  }

  private async send(
    method: "GET" | "POST" | "DELETE",
    path: string,
    options?: { query?: Query; body?: unknown; notFound?: "member" },
  ): Promise<unknown> {
    const result = await this.sendRaw(method, path, options);
    const success = method === "DELETE" ? [204] : [200, 201];
    this.assertSuccess(result.status, result.body, success, options?.notFound);
    return result.body;
  }

  private sendRaw(
    method: "GET" | "POST" | "DELETE",
    path: string,
    options?: { query?: Query; body?: unknown },
  ) {
    const url = new URL(path, `${this.baseUrl}/`);
    for (const [key, value] of Object.entries(options?.query ?? {})) {
      if (value !== undefined) url.searchParams.set(key, value);
    }
    return requestJson({
      fetchImpl: this.fetchImpl,
      url,
      method,
      headers: { Authorization: `Bearer ${this.apiKey}` },
      body: options?.body,
      timeoutMs: this.timeoutMs,
    });
  }

  private assertSuccess(
    status: number,
    body: unknown,
    success: number[],
    notFound?: "member",
  ) {
    if (success.includes(status)) return;
    throw mapNorthsideError(status, body, notFound);
  }

  private toMember(member: z.infer<typeof memberSchema>): ExternalMember {
    return {
      clubId: this.clubId,
      externalId: member.id,
      firstName: member.firstName,
      lastName: member.lastName,
      phone: member.phone,
      email: member.email,
    };
  }

  private toBooking(booking: z.infer<typeof bookingSchema>): ExternalBooking {
    return {
      clubId: this.clubId,
      externalId: booking.id,
      courtId: booking.courtId,
      reservationTypeId: booking.typeId,
      memberId: booking.memberId,
      startsAt: utcTimestamp(booking.start),
      endsAt: utcTimestamp(booking.end),
      status: booking.status,
    };
  }
}

type Query = Record<string, string | undefined>;

function mapNorthsideError(
  status: number,
  body: unknown,
  notFound?: "member",
): ProviderError {
  const parsed = errorSchema.safeParse(body);
  const providerCode = parsed.success ? parsed.data.error.code : undefined;
  const message = parsed.success
    ? parsed.data.error.message
    : "Northside request failed";

  if (status === 409 && providerCode === "slot_unavailable") {
    return new ProviderError("SLOT_UNAVAILABLE", message, {
      status,
      providerCode,
    });
  }
  if (status === 404 && notFound === "member") {
    return new ProviderError("MEMBER_NOT_FOUND", message, {
      status,
      providerCode,
    });
  }
  return mappedStatus(status, message, providerCode);
}

function mappedStatus(
  status: number,
  message: string,
  providerCode?: string,
): ProviderError {
  if (status === 400) {
    return new ProviderError("INVALID_REQUEST", message, { status, providerCode });
  }
  if (status === 401) {
    return new ProviderError("UNAUTHORIZED", message, { status, providerCode });
  }
  if (status === 429) {
    return new ProviderError("RATE_LIMITED", message, { status, providerCode });
  }
  if (status >= 500) {
    return new ProviderError("PROVIDER_UNAVAILABLE", message, {
      status,
      providerCode,
    });
  }
  return new ProviderError("UNKNOWN", message, { status, providerCode });
}

function utcTimestamp(value: string): string {
  return Temporal.Instant.from(value).toString({ fractionalSecondDigits: 0 });
}

export function northsideAdapterFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): NorthsideAdapter {
  const apiKey = env.COURT_API_KEY;
  if (!apiKey) {
    throw new Error("COURT_API_KEY is required");
  }
  return new NorthsideAdapter({
    apiKey,
    baseUrl: env.NORTHSIDE_BASE_URL || NORTHSIDE_BASE_URL,
  });
}
