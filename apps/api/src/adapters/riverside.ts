import { Temporal } from "@js-temporal/polyfill";
import {
  generateRiversideAvailability,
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
  MemberPage,
} from "./club-adapter";
import { ProviderError } from "./errors";
import {
  DEFAULT_TIMEOUT_MS,
  parseBody,
  requestJson,
  trimBaseUrl,
  type AdapterHttpOptions,
} from "./http";

export const RIVERSIDE_BASE_URL = "https://club-b-production.up.railway.app";

/** Codes observed from GET /v1/activities. An unknown code fails closed. */
const ACTIVITY_SPORT = {
  TN: "tennis",
  PB: "pickleball",
  PB90: "pickleball",
} as const satisfies Record<string, Sport>;

const WEEKDAYS = [
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
] as const;

const errorSchema = z.object({
  status: z.literal("error"),
  reason: z.string(),
  detail: z.string(),
});

const facilitySchema = z.object({
  name: z.string().min(1),
  timezone: z.string().min(1),
  courts: z.array(
    z.object({
      courtNumber: z.number().int(),
      surface: z.string(),
      lines: z.array(z.string()),
    }),
  ),
  hours: z.record(
    z.string(),
    z.object({
      open: z.string(),
      close: z.string(),
    }),
  ),
});

const activitySchema = z.object({
  code: z.string().min(1),
  label: z.string().min(1),
  length: z.number().int().positive(),
});

const reservationSchema = z.object({
  reservationId: z.number().int(),
  courtNumber: z.number().int(),
  activity: z.string(),
  start: z.string(),
  length: z.number().int().positive(),
  status: z.string(),
  memberNumber: z.number().int().optional(),
});

const memberSchema = z.object({
  memberNumber: z.number().int(),
  firstName: z.string(),
  lastName: z.string(),
  phone: z.string(),
  email: z.string().nullable(),
  dateOfBirth: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

type Facility = z.infer<typeof facilitySchema>;

export class RiversideAdapter {
  readonly clubId = "riverside" as const;
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly now: () => Date;

  constructor(
    options: AdapterHttpOptions & { apiKey: string; now?: () => Date },
  ) {
    this.baseUrl = trimBaseUrl(options.baseUrl);
    this.apiKey = options.apiKey;
    this.fetchImpl = options.fetch ?? fetch;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.now = options.now ?? (() => new Date());
  }

  async getConfiguration(): Promise<ClubConfiguration> {
    const [facility, activities] = await Promise.all([
      this.getFacility(),
      this.getActivities(),
    ]);
    return {
      id: this.clubId,
      name: facility.name,
      timezone: facility.timezone,
      courts: facility.courts.map((court) => ({
        externalId: String(court.courtNumber),
        name: `Court ${court.courtNumber}`,
        sports: sportsFromLines(court.lines),
      })),
      reservationTypes: activities.map((activity) => ({
        externalId: activity.code,
        name: activity.label,
        sport: sportFromActivity(activity.code),
        durationMinutes: activity.length,
      })),
    };
  }

  async getAvailability(date: string, sport: Sport): Promise<AvailableSlot[]> {
    const [facility, activities, schedule] = await Promise.all([
      this.getFacility(),
      this.getActivities(),
      this.getSchedule(date),
    ]);
    const hours = hoursForDate(facility, date);
    const courts = facility.courts.map((court) => ({
      externalId: String(court.courtNumber),
      sports: sportsFromLines(court.lines),
    }));
    const reservations = schedule.map((reservation) => ({
      courtId: String(reservation.courtNumber),
      startsAt: utcTimestamp(reservation.start),
      endsAt: utcTimestamp(
        Temporal.Instant.from(reservation.start)
          .add({ minutes: reservation.length })
          .toString(),
      ),
      status: reservation.status,
      sport: sportFromActivityOrUndefined(reservation.activity),
    }));
    const matching = activities.filter(
      (activity) => sportFromActivity(activity.code) === sport,
    );
    if (matching.length === 0) {
      throw new ProviderError(
        "UNKNOWN",
        `Riverside has no activity for ${sport}`,
      );
    }

    return groupSlots(
      matching.flatMap((activity) =>
        generateRiversideAvailability({
          clubId: this.clubId,
          date,
          sport,
          timeZone: facility.timezone,
          hours,
          durationMinutes: activity.length,
          reservationTypeId: activity.code,
          courts,
          reservations,
          now: this.now().toISOString(),
        }),
      ),
    );
  }

  async listMembers(input: {
    page?: number;
    pageSize?: number;
    updatedSince?: string;
  } = {}): Promise<MemberPage> {
    const body = await this.send("GET", "/v1/members", {
      query: {
        page: String(input.page ?? 1),
        pageSize: String(input.pageSize ?? 50),
        updatedSince: input.updatedSince,
      },
    });
    const parsed = parseBody(
      z.object({
        members: z.array(memberSchema),
        page: z.number().int(),
        pageSize: z.number().int(),
        hasMore: z.boolean(),
      }),
      body,
    );
    return {
      members: parsed.members.map((member) => this.toMember(member)),
      page: parsed.page,
      pageSize: parsed.pageSize,
      hasMore: parsed.hasMore,
    };
  }

  async getMember(externalId: string): Promise<ExternalMember> {
    const memberNumber = integerId(externalId, "Riverside member number");
    const body = await this.send("GET", `/v1/members/${memberNumber}`, {
      notFound: "member",
    });
    return this.toMember(parseBody(memberSchema, body));
  }

  async createMember(input: CreateMemberInput): Promise<CreateMemberResult> {
    const body = await this.send("POST", "/v1/members", {
      body: {
        firstName: input.firstName,
        lastName: input.lastName,
        phone: input.phone,
      },
      success: [201],
    });
    return {
      outcome: "created",
      member: this.toMember(parseBody(memberSchema, body)),
    };
  }

  async createBooking(input: CreateBookingInput): Promise<ExternalBooking> {
    const facility = await this.getFacility();
    const body = await this.send("POST", "/v1/reservations", {
      body: {
        courtNumber: integerId(input.courtId, "Riverside court"),
        activity: input.reservationTypeId,
        start: offsetTimestamp(input.startsAt, facility.timezone),
        length: input.durationMinutes,
        memberNumber: integerId(input.memberId, "Riverside member number"),
      },
      success: [201],
    });
    return this.toBooking(parseBody(reservationSchema, body), input.memberId);
  }

  async cancelBooking(externalId: string): Promise<void> {
    const reservationId = integerId(externalId, "Riverside reservation");
    const body = await this.send(
      "POST",
      `/v1/reservations/${reservationId}/cancel`,
      { success: [200] },
    );
    const reservation = parseBody(reservationSchema, body);
    if (reservation.status !== "cancelled") {
      throw new ProviderError(
        "UNKNOWN",
        "Riverside cancel response was not cancelled",
        { status: 200, providerCode: reservation.status },
      );
    }
  }

  private async getFacility() {
    const body = await this.send("GET", "/v1/facility");
    return parseBody(facilitySchema, body);
  }

  private async getActivities() {
    const body = await this.send("GET", "/v1/activities");
    return parseBody(
      z.object({ activities: z.array(activitySchema) }),
      body,
    ).activities;
  }

  private async getSchedule(date: string) {
    const body = await this.send("GET", "/v1/schedule", { query: { date } });
    return parseBody(
      z.object({
        date: z.string(),
        reservations: z.array(reservationSchema),
      }),
      body,
    ).reservations;
  }

  private async send(
    method: "GET" | "POST",
    path: string,
    options?: {
      query?: Record<string, string | undefined>;
      body?: unknown;
      success?: number[];
      notFound?: "member";
    },
  ): Promise<unknown> {
    const url = new URL(path, `${this.baseUrl}/`);
    for (const [key, value] of Object.entries(options?.query ?? {})) {
      if (value !== undefined) url.searchParams.set(key, value);
    }
    const result = await requestJson({
      fetchImpl: this.fetchImpl,
      url,
      method,
      headers: { "X-Api-Key": this.apiKey },
      body: options?.body,
      timeoutMs: this.timeoutMs,
    });
    const success = options?.success ?? [200];
    if (!success.includes(result.status)) {
      throw mapRiversideError(result.status, result.body, options?.notFound);
    }
    return result.body;
  }

  private toMember(member: z.infer<typeof memberSchema>): ExternalMember {
    return {
      clubId: this.clubId,
      externalId: String(member.memberNumber),
      firstName: member.firstName,
      lastName: member.lastName,
      phone: member.phone,
      email: member.email,
      updatedAt: member.updatedAt,
    };
  }

  private toBooking(
    reservation: z.infer<typeof reservationSchema>,
    memberId: string,
  ): ExternalBooking {
    const status =
      reservation.status === "booked"
        ? "confirmed"
        : reservation.status === "cancelled"
          ? "cancelled"
          : undefined;
    if (!status) {
      throw new ProviderError(
        "UNKNOWN",
        `Unexpected Riverside reservation status ${reservation.status}`,
      );
    }
    return {
      clubId: this.clubId,
      externalId: String(reservation.reservationId),
      courtId: String(reservation.courtNumber),
      reservationTypeId: reservation.activity,
      memberId: reservation.memberNumber
        ? String(reservation.memberNumber)
        : memberId,
      startsAt: utcTimestamp(reservation.start),
      endsAt: utcTimestamp(
        Temporal.Instant.from(reservation.start)
          .add({ minutes: reservation.length })
          .toString(),
      ),
      status,
    };
  }
}

function sportsFromLines(lines: string[]): Sport[] {
  const sports = lines.filter(
    (line): line is Sport => line === "tennis" || line === "pickleball",
  );
  if (sports.length === 0) {
    throw new ProviderError(
      "UNKNOWN",
      "Riverside court did not list tennis or pickleball",
    );
  }
  return sports;
}

function sportFromActivity(code: string): Sport {
  const sport = sportFromActivityOrUndefined(code);
  if (!sport) {
    throw new ProviderError("UNKNOWN", `Unmapped Riverside activity ${code}`);
  }
  return sport;
}

function sportFromActivityOrUndefined(code: string): Sport | undefined {
  return ACTIVITY_SPORT[code as keyof typeof ACTIVITY_SPORT];
}

function hoursForDate(facility: Facility, date: string) {
  const weekday = WEEKDAYS[Temporal.PlainDate.from(date).dayOfWeek - 1];
  const hours = weekday ? facility.hours[weekday] : undefined;
  if (!hours) {
    throw new ProviderError(
      "UNKNOWN",
      `Riverside has no opening hours for ${weekday ?? date}`,
    );
  }
  return hours;
}

function integerId(value: string, label: string): number {
  if (!/^\d+$/.test(value)) {
    throw new ProviderError("INVALID_REQUEST", `${label} must be an integer`);
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) {
    throw new ProviderError("INVALID_REQUEST", `${label} must be an integer`);
  }
  return parsed;
}

function mapRiversideError(
  status: number,
  body: unknown,
  notFound?: "member",
): ProviderError {
  const parsed = errorSchema.safeParse(body);
  const providerCode = parsed.success ? parsed.data.reason : undefined;
  const message = parsed.success ? parsed.data.detail : "Riverside request failed";

  if (status === 404 && notFound === "member") {
    return new ProviderError("MEMBER_NOT_FOUND", message, { status, providerCode });
  }
  if (status === 400 || status === 422) {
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

function offsetTimestamp(instant: string, timeZone: string): string {
  return Temporal.Instant.from(instant)
    .toZonedDateTimeISO(timeZone)
    .toString({ fractionalSecondDigits: 0, timeZoneName: "never" });
}

export function riversideAdapterFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): RiversideAdapter {
  const apiKey = env.COURT_API_KEY;
  if (!apiKey) {
    throw new Error("COURT_API_KEY is required");
  }
  return new RiversideAdapter({
    apiKey,
    baseUrl: env.RIVERSIDE_BASE_URL || RIVERSIDE_BASE_URL,
  });
}
