"use client";

import type { AvailableSlot } from "@annie/domain";
import { CircleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import type { ApiFailure, PublicBooking } from "@/lib/api";
import { ensureSession, requestJson } from "@/lib/api";
import { parseBookingForm, type BookingFormValues } from "@/lib/booking-form";
import { formatDenverTime, fullDateLabel, sportLabel } from "@/lib/time";

export function BookingSheet({
  slot,
  date,
  onClose,
  onConfirmed,
  onAttention,
  onSlotTaken,
}: {
  slot: AvailableSlot;
  date: string;
  onClose: () => void;
  onConfirmed: (booking: PublicBooking) => void;
  onAttention: (booking: PublicBooking, message: string) => void;
  onSlotTaken: () => void;
}) {
  const form = useForm<BookingFormValues>({
    defaultValues: {
      firstName: "",
      lastName: "",
      phone: "",
      externalMemberId: "",
    },
  });
  const [serverMessage, setServerMessage] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const payloadKey = useRef("");
  const idempotencyKey = useRef("");
  const firstField = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    firstField.current?.focus();
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function onSubmit(values: BookingFormValues) {
    const parsed = parseBookingForm(values);
    form.clearErrors();
    if (!parsed.ok) {
      for (const [field, message] of Object.entries(parsed.errors) as Array<
        [keyof BookingFormValues, string | undefined]
      >) {
        if (message) form.setError(field, { message });
      }
      return;
    }

    const body = {
      ...parsed.value,
      sport: slot.sport,
      startsAt: slot.startsAt,
      endsAt: slot.endsAt,
    };
    const serialized = JSON.stringify(body);
    if (payloadKey.current !== serialized) {
      payloadKey.current = serialized;
      idempotencyKey.current = crypto.randomUUID();
    }

    setPending(true);
    setServerMessage(null);
    try {
      await ensureSession();
      const result = await requestJson<
        ApiFailure & { booking?: PublicBooking }
      >("/api/bookings", {
        method: "POST",
        headers: { "idempotency-key": idempotencyKey.current },
        body: serialized,
      });
      const booking = result.body.booking;
      if (booking?.status === "confirmed") {
        onConfirmed(booking);
        return;
      }
      if (booking?.status === "unknown") {
        onAttention(
          booking,
          result.body.error?.message ??
            "The club did not confirm this reservation.",
        );
        return;
      }
      if (result.body.error?.code === "SLOT_UNAVAILABLE") {
        onSlotTaken();
        return;
      }
      payloadKey.current = "";
      if (result.status === 409) {
        setServerMessage(
          result.body.error?.message ?? "Submit this time again.",
        );
        return;
      }
      if (result.body.error?.code === "AMBIGUOUS_MEMBER") {
        setServerMessage(
          "More than one member matches. Check the name and phone number.",
        );
        return;
      }
      setServerMessage(
        result.body.error?.message ?? "The reservation was not created.",
      );
    } catch {
      payloadKey.current = "";
      setServerMessage("The reservation was not created.");
    } finally {
      setPending(false);
    }
  }

  const time = formatDenverTime(slot.startsAt);
  return (
    <div
      className="fixed inset-0 z-20 flex items-end justify-center bg-black/70 p-4 sm:items-center"
      onClick={onClose}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="booking-sheet-time"
        onClick={(event) => event.stopPropagation()}
        className="max-h-[90dvh] w-full max-w-[28rem] overflow-y-auto rounded-[16px] bg-card p-6 shadow-[0_24px_60px_rgba(0,0,0,0.45)] sm:p-8"
      >
        <p className="text-[0.75rem] uppercase tracking-[0.08em] text-muted-foreground">
          {sportLabel(slot.sport)} · {slot.durationMinutes} min ·{" "}
          {fullDateLabel(date)}
        </p>
        <h2
          id="booking-sheet-time"
          className="mt-3 font-mono text-[2.4rem] leading-none tracking-[-0.04em] tabular-nums sm:text-[3.25rem]"
        >
          {time}
        </h2>
        <form
          className="mt-8"
          onSubmit={form.handleSubmit(onSubmit)}
          noValidate
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="First name"
              error={form.formState.errors.firstName?.message}
            >
              <input
                {...form.register("firstName")}
                ref={(element) => {
                  form.register("firstName").ref(element);
                  firstField.current = element;
                }}
                className={inputClass(Boolean(form.formState.errors.firstName))}
                autoComplete="given-name"
              />
            </Field>
            <Field
              label="Last name"
              error={form.formState.errors.lastName?.message}
            >
              <input
                {...form.register("lastName")}
                className={inputClass(Boolean(form.formState.errors.lastName))}
                autoComplete="family-name"
              />
            </Field>
          </div>
          <div className="mt-4">
            <Field label="Phone" error={form.formState.errors.phone?.message}>
              <input
                {...form.register("phone")}
                className={inputClass(Boolean(form.formState.errors.phone))}
                inputMode="tel"
                autoComplete="tel"
              />
            </Field>
          </div>
          <p className="mt-8 text-[15px] font-medium">Already a member?</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Enter your member ID to associate this booking with your club
            membership. Leave blank to look up your membership using your phone
            number.
          </p>
          <div className="mt-4">
            <Field
              label="Member id"
              error={form.formState.errors.externalMemberId?.message}
            >
              <input
                {...form.register("externalMemberId")}
                className={inputClass(false)}
              />
            </Field>
          </div>
          {serverMessage ? (
            <div
              role="alert"
              className="mt-6 flex items-center gap-3 rounded-[12px] border border-destructive/40 bg-destructive/12 px-4 py-3"
            >
              <CircleAlert className="size-4 shrink-0 text-destructive" aria-hidden="true" />
              <p className="text-[15px] leading-relaxed text-destructive">{serverMessage}</p>
            </div>
          ) : null}
          <button
            type="submit"
            disabled={pending}
            className="mt-6 h-12 w-full cursor-pointer rounded-[10px] bg-primary text-[15px] font-medium text-primary-foreground disabled:cursor-not-allowed disabled:opacity-60"
          >
            {pending ? "Booking…" : `Book ${time}`}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="mt-3 h-12 w-full cursor-pointer rounded-[10px] border border-border bg-transparent text-[15px] font-medium"
          >
            Keep looking
          </button>
        </form>
      </section>
    </div>
  );
}

function Field({
  label,
  error,
  children,
}: {
  label: string;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="text-[0.75rem] uppercase tracking-[0.08em] text-muted-foreground">
        {label}
      </span>
      {children}
      {error ? (
        <span className="mt-2 block text-sm text-destructive">{error}</span>
      ) : null}
    </label>
  );
}

function inputClass(invalid: boolean): string {
  return `mt-2 h-12 w-full rounded-[10px] border bg-background px-3 text-[15px] text-foreground outline-none ${
    invalid ? "border-destructive" : "border-border"
  }`;
}
