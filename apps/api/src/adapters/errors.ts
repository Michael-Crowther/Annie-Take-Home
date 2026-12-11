import type { BookingError } from "@annie/domain";

export class ProviderError extends Error {
  readonly code: BookingError;
  readonly status?: number;
  readonly providerCode?: string;

  constructor(
    code: BookingError,
    message: string,
    options?: { status?: number; providerCode?: string; cause?: unknown },
  ) {
    super(message, options?.cause === undefined ? undefined : { cause: options.cause });
    this.name = "ProviderError";
    this.code = code;
    this.status = options?.status;
    this.providerCode = options?.providerCode;
  }
}

export function isProviderError(error: unknown): error is ProviderError {
  return error instanceof ProviderError;
}
