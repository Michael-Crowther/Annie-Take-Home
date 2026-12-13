"use client";

import type { PublicBooking } from "@/lib/api";
import { denverPlainDate, durationMinutes, formatDenverTime, fullDateLabel, sportLabel } from "@/lib/time";

export function Confirmation({
  booking,
  onBookAnother,
}: {
  booking: PublicBooking;
  onBookAnother: () => void;
}) {
  return (
    <article className="mt-8 w-full rounded-[16px] border border-border bg-card p-6 shadow-[0_16px_40px_rgba(28,25,22,0.08)] sm:p-8 dark:shadow-[0_24px_48px_rgba(0,0,0,0.35)]">
      <p className="text-[0.75rem] uppercase tracking-[0.08em] text-court">Confirmed</p>
      <p className="mt-3 font-mono text-[2.6rem] leading-none tracking-[-0.04em] tabular-nums sm:text-[3.25rem]">
        {formatDenverTime(booking.startsAt)}
      </p>
      <p className="mt-3 text-[15px] text-muted-foreground">
        {sportLabel(booking.sport)} · {durationMinutes(booking.startsAt, booking.endsAt)} min · {fullDateLabel(denverPlainDate(booking.startsAt))}
      </p>
      <dl className="mt-8 border-t border-border">
        <div className="border-b border-border py-4">
          <dt className="text-[0.75rem] uppercase tracking-[0.08em] text-muted-foreground">Club</dt>
          <dd className="mt-1 text-[1.35rem] font-semibold tracking-[-0.03em]">{booking.clubName}</dd>
        </div>
        <div className="border-b border-border py-4">
          <dt className="text-[0.75rem] uppercase tracking-[0.08em] text-muted-foreground">Court</dt>
          <dd className="mt-1 text-[1.2rem] tracking-[-0.02em]">{booking.courtName}</dd>
        </div>
      </dl>
      <button
        type="button"
        onClick={onBookAnother}
        className="mt-6 h-12 w-full cursor-pointer rounded-[10px] bg-primary text-[15px] font-medium text-primary-foreground"
      >
        Book another time
      </button>
    </article>
  );
}

export function Attention({
  booking,
  message,
  onBack,
}: {
  booking: PublicBooking;
  message: string;
  onBack: () => void;
}) {
  return (
    <div className="pt-16">
      <p className="text-[0.75rem] uppercase tracking-[0.08em] text-destructive">Needs attention</p>
      <h1 className="mt-4 font-mono text-[2.6rem] leading-none tracking-[-0.04em] tabular-nums sm:text-[3.25rem]">
        {formatDenverTime(booking.startsAt)}
      </h1>
      <p className="mt-6 max-w-sm text-[15px] leading-relaxed text-destructive">{message}</p>
      <p className="mt-3 max-w-sm text-[15px] leading-relaxed text-muted-foreground">
        This reservation may have been booked. Check My bookings before trying again.
      </p>
      <button
        type="button"
        onClick={onBack}
        className="mt-10 inline-flex h-12 cursor-pointer items-center rounded-[10px] border border-border px-5 text-[15px] font-medium"
      >
        Back to times
      </button>
    </div>
  );
}
