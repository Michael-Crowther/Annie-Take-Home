import type { AvailableSlot, ClubId, Sport } from "@annie/domain";

export type PublicBooking = {
  id: string;
  status: string;
  clubName: string;
  courtName: string;
  sport: Sport;
  startsAt: string;
  endsAt: string;
  activity: string | null;
};

export type ClubSummary = {
  id: ClubId;
  name: string;
};

export type Configuration = {
  timezone: string;
  sports: Sport[];
  clubs: ClubSummary[];
  bookableRange: { start: string; end: string };
};

export type Availability = {
  date: string;
  sport: Sport;
  timezone: string;
  slots: AvailableSlot[];
  incomplete: Array<{ clubId: ClubId; error: string }>;
};

export type ApiFailure = {
  error?: { code?: string; message?: string };
  booking?: PublicBooking;
};

export class ApiRequestError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "ApiRequestError";
    this.status = status;
    this.code = code;
  }
}

type JsonResult<T> = { status: number; body: T };

async function readJson<T>(response: Response): Promise<T> {
  const text = await response.text();
  if (!text) return {} as T;
  return JSON.parse(text) as T;
}

export async function requestJson<T>(path: string, init?: RequestInit): Promise<JsonResult<T>> {
  const response = await fetch(path, {
    ...init,
    credentials: "same-origin",
    cache: "no-store",
    headers: {
      accept: "application/json",
      ...(init?.body ? { "content-type": "application/json" } : {}),
      ...init?.headers,
    },
  });
  return { status: response.status, body: await readJson<T>(response) };
}

export async function ensureSession(): Promise<void> {
  const current = await requestJson<{ authenticated: boolean }>("/api/session");
  if (current.status === 200 && current.body.authenticated) return;
  const created = await requestJson<{ authenticated: boolean }>("/api/session", { method: "POST" });
  if (!created.body.authenticated) {
    throw new ApiRequestError("A session is required.", created.status, "UNAUTHORIZED");
  }
}

export async function getJson<T>(path: string): Promise<T> {
  let result = await requestJson<T & ApiFailure>(path);
  if (result.status === 401) {
    await ensureSession();
    result = await requestJson<T & ApiFailure>(path);
  }
  if (result.status >= 400) {
    throw new ApiRequestError(
      result.body.error?.message ?? "The request failed.",
      result.status,
      result.body.error?.code,
    );
  }
  return result.body;
}
