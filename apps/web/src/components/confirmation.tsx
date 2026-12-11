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
    <div className="pt-16">
      <p className="text-[0.75rem] uppercase tracking-[0.08em] text-court">Confirmed</p>
      <h1 className="mt-4 font-mono text-[2.6rem] leading-none tracking-[-0.04em] tabular-nums sm:text-[3.25rem]">
        {formatDenverTime(booking.startsAt)}
      </h1>
      <p className="mt-6 text-[1.75rem] font-semibold tracking-[-0.03em]">{booking.clubName}</p>
      <p className="mt-1 text-[1.35rem] tracking-[-0.02em]">{booking.courtName}</p>
      <p className="mt-6 text-[15px] text-muted-foreground">
        {sportLabel(booking.sport)} · {durationMinutes(booking.startsAt, booking.endsAt)} min · {fullDateLabel(denverPlainDate(booking.startsAt))}
      </p>
      <p className="mt-8 max-w-sm text-[15px] leading-relaxed text-muted-foreground">
        The court was chosen for you. This is the first time the club and court are named.
      </p>
      <button
        type="button"
        onClick={onBookAnother}
        className="mt-10 inline-flex h-12 cursor-pointer items-center rounded-[10px] bg-primary px-5 text-[15px] font-medium text-primary-foreground"
      >
        Book another time
      </button>
    </div>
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
