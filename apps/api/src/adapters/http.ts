import type { z } from "zod";
import { ProviderError } from "./errors";

export type FetchLike = typeof fetch;

export type AdapterHttpOptions = {
  baseUrl: string;
  fetch?: FetchLike;
  timeoutMs?: number;
};

export const DEFAULT_TIMEOUT_MS = 10_000;

type RequestInput = {
  fetchImpl: FetchLike;
  url: URL;
  method: "GET" | "POST" | "DELETE";
  headers: Record<string, string>;
  body?: unknown;
  timeoutMs: number;
};

export function trimBaseUrl(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, "");
}

export async function requestJson(input: RequestInput): Promise<{
  status: number;
  body: unknown;
}> {
  try {
    const response = await input.fetchImpl(input.url, {
      method: input.method,
      headers: {
        Accept: "application/json",
        ...input.headers,
        ...(input.body === undefined
          ? {}
          : { "Content-Type": "application/json" }),
      },
      body: input.body === undefined ? undefined : JSON.stringify(input.body),
      signal: AbortSignal.timeout(input.timeoutMs),
    });
    const text = await response.text();
    if (text.length === 0) {
      return { status: response.status, body: null };
    }
    try {
      return { status: response.status, body: JSON.parse(text) as unknown };
    } catch (cause) {
      throw new ProviderError("UNKNOWN", "Provider returned a non-JSON body", {
        status: response.status,
        cause,
      });
    }
  } catch (error) {
    if (error instanceof ProviderError) throw error;
    if (isTimeout(error)) {
      throw new ProviderError("PROVIDER_UNAVAILABLE", "Provider request timed out", {
        cause: error,
      });
    }
    throw new ProviderError("PROVIDER_UNAVAILABLE", "Provider request failed", {
      cause: error,
    });
  }
}

export function parseBody<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new ProviderError(
      "UNKNOWN",
      "Provider response did not match the expected shape",
    );
  }
  return parsed.data;
}

function isTimeout(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return error.name === "TimeoutError" || error.name === "AbortError";
}
