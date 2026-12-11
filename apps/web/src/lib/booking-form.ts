import { normalizeUsPhone } from "@annie/domain";
import { z } from "zod";

export type BookingFormValues = {
  firstName: string;
  lastName: string;
  phone: string;
  externalMemberId: string;
};

export type BookingFormPayload = {
  firstName: string;
  lastName: string;
  phone: string;
  externalMemberId?: string;
};

const bookingFormSchema = z.object({
  firstName: z.string().trim().min(1, "Enter your first name."),
  lastName: z.string().trim().min(1, "Enter your last name."),
  phone: z.string().trim().refine((value) => normalizeUsPhone(value).ok, "Enter a US phone number."),
  externalMemberId: z.string().trim(),
});

export function parseBookingForm(
  values: BookingFormValues,
): { ok: true; value: BookingFormPayload } | { ok: false; errors: Partial<Record<keyof BookingFormValues, string>> } {
  const parsed = bookingFormSchema.safeParse(values);
  if (!parsed.success) {
    const errors: Partial<Record<keyof BookingFormValues, string>> = {};
    for (const issue of parsed.error.issues) {
      const field = issue.path[0];
      if (typeof field === "string" && !(field in errors)) {
        errors[field as keyof BookingFormValues] = issue.message;
      }
    }
    return { ok: false, errors };
  }

  const memberId = parsed.data.externalMemberId;
  return {
    ok: true,
    value: {
      firstName: parsed.data.firstName,
      lastName: parsed.data.lastName,
      phone: parsed.data.phone,
      externalMemberId: memberId || undefined,
    },
  };
}
