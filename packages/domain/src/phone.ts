import { z } from "zod";

export type PhoneNormalization = { ok: true; e164: string } | { ok: false };

/**
 * Accepts a 10-digit US number, or an 11-digit number whose first digit is 1.
 * Formatting characters are ignored. Any letter rejects the value.
 */
export function normalizeUsPhone(input: string): PhoneNormalization {
  const trimmed = input.trim();
  if (trimmed.length === 0 || /[a-z]/i.test(trimmed)) {
    return { ok: false };
  }

  let digits = trimmed.replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("1")) {
    digits = digits.slice(1);
  }
  if (digits.length !== 10) {
    return { ok: false };
  }

  return { ok: true, e164: `+1${digits}` };
}

export const usPhoneSchema = z.string().transform((value, context) => {
  const normalized = normalizeUsPhone(value);
  if (!normalized.ok) {
    context.addIssue({
      code: "custom",
      message: "Enter a 10-digit US phone number.",
    });
    return z.NEVER;
  }
  return normalized.e164;
});
