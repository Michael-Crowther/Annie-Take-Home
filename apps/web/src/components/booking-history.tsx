"use client";

import { toast } from "@annie/ui/components/sonner";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { ApiFailure, PublicBooking } from "@/lib/api";
import { ensureSession, getJson, requestJson } from "@/lib/api";
import { Shell } from "@/components/shell";
import { formatDenverTime, isUpcoming, shortDateLabel, sportLabel } from "@/lib/time";

export function BookingHistory() {
  const queryClient = useQueryClient();
  const bookings = useQuery({
    queryKey: ["bookings"],
    queryFn: async () => {
      await ensureSession();
      return getJson<{ bookings: PublicBooking[] }>("/api/bookings");
    },
  });
  const [cancelId, setCancelId] = useState<string | null>(null);
  const [cancelMessage, setCancelMessage] = useState<string | null>(null);
  const target = bookings.data?.bookings.find((booking) => booking.id === cancelId) ?? null;

  const cancel = useMutation({
    mutationFn: (id: string) =>
      requestJson<ApiFailure & { booking?: PublicBooking }>(`/api/bookings/${id}/cancel`, { method: "POST" }),
    onSuccess: async (result) => {
      await queryClient.invalidateQueries({ queryKey: ["bookings"] });
      const cancelled = result.body.booking;
      if (cancelled?.status === "cancelled") {
        toast.success("Booking cancelled", {
          description: `${formatDenverTime(cancelled.startsAt)} · ${cancelled.clubName} · ${cancelled.courtName}`,
          duration: 6000,
        });
        setCancelId(null);
        setCancelMessage(null);
        return;
      }
      if (result.body.error?.message) {
        setCancelMessage(result.body.error.message);
        return;
      }
      setCancelId(null);
    },
  });

  const rows = bookings.data?.bookings ?? [];
  const upcoming = rows.filter((booking) => isUpcoming(booking.endsAt));
  const past = rows.filter((booking) => !isUpcoming(booking.endsAt));

  return (
    <Shell title="My bookings" href="/" linkLabel="Book a court">
      <main className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        {bookings.isLoading ? <p className="mt-8 text-[15px] text-muted-foreground">Loading bookings…</p> : null}
        {bookings.isError ? (
          <p className="mt-8 text-[15px] text-destructive">Bookings are unavailable.</p>
        ) : null}
        {bookings.data && rows.length === 0 ? (
          <p className="mt-8 text-[1.35rem] font-medium tracking-[-0.03em]">You have no bookings yet.</p>
        ) : null}
        <BookingGroup title="Upcoming" bookings={upcoming} onCancel={setCancelId} />
        <BookingGroup title="Past" bookings={past} onCancel={setCancelId} />
      </main>
      {target ? (
        <div
          className="fixed inset-0 z-20 flex items-end justify-center bg-black/70 p-4 sm:items-center"
          onClick={() => {
            if (!cancel.isPending) setCancelId(null);
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="cancel-title"
            onClick={(event) => event.stopPropagation()}
            className="w-full max-w-[26rem] rounded-[16px] bg-card p-6 shadow-[0_24px_60px_rgba(0,0,0,0.45)] sm:p-8"
          >
            <h2 id="cancel-title" className="text-[1.35rem] font-semibold tracking-[-0.03em]">
              Cancel this time?
            </h2>
            <p className="mt-3 text-[15px] leading-relaxed text-muted-foreground">
              {formatDenverTime(target.startsAt)} · {shortDateLabel(target.startsAt)}
              <br />
              {target.clubName} · {target.courtName}
            </p>
            {cancelMessage ? <p className="mt-4 text-sm text-destructive">{cancelMessage}</p> : null}
            <button
              type="button"
              disabled={cancel.isPending}
              onClick={() => {
                setCancelId(null);
                setCancelMessage(null);
              }}
              className="mt-6 h-12 w-full cursor-pointer rounded-[10px] border border-border text-[15px] font-medium disabled:cursor-not-allowed"
            >
              Keep it
            </button>
            <button
              type="button"
              disabled={cancel.isPending}
              onClick={() => cancel.mutate(target.id)}
              className="mt-3 h-12 w-full cursor-pointer rounded-[10px] text-[15px] font-medium text-destructive disabled:cursor-not-allowed disabled:opacity-60"
            >
              {cancel.isPending ? "Cancelling…" : "Cancel booking"}
            </button>
          </section>
        </div>
      ) : null}
    </Shell>
  );
}

function BookingGroup({
  title,
  bookings,
  onCancel,
}: {
  title: string;
  bookings: PublicBooking[];
  onCancel: (id: string) => void;
}) {
  if (bookings.length === 0) return null;
  return (
    <section>
      <h2 className="mt-8 text-[0.75rem] uppercase tracking-[0.08em] text-muted-foreground">{title}</h2>
      <ul className="mt-2 divide-y divide-border border-y border-border">
        {bookings.map((booking) => (
          <li key={booking.id} className="py-5">
            <div className="flex items-baseline justify-between gap-4">
              <p className={`font-mono text-[1.85rem] leading-none tracking-[-0.04em] tabular-nums sm:text-[2.5rem] ${booking.status === "cancelled" ? "text-muted-foreground" : ""}`}>
                {formatDenverTime(booking.startsAt)}
              </p>
              <Status status={booking.status} />
            </div>
            {booking.status === "unknown" ? <p className="mt-2 text-sm text-destructive">Needs attention</p> : null}
            <p className="mt-2 text-sm text-muted-foreground">
              {shortDateLabel(booking.startsAt)} · {sportLabel(booking.sport)} · {minutesBetween(booking)} min
            </p>
            <p className="mt-1 text-[15px]">{booking.clubName} · {booking.courtName}</p>
            {booking.activity ? <p className="mt-2 text-sm text-muted-foreground">{booking.activity}</p> : null}
            {booking.status === "confirmed" ? (
              <button type="button" onClick={() => onCancel(booking.id)} className="mt-3 cursor-pointer text-[15px] font-medium text-destructive">
                Cancel
              </button>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Status({ status }: { status: string }) {
  if (status === "confirmed") return <p className="text-sm font-medium text-court">Confirmed</p>;
  if (status === "unknown") return <p className="text-sm font-medium text-destructive">Unknown</p>;
  if (status === "cancelled") return <p className="text-sm text-muted-foreground">Cancelled</p>;
  return <p className="text-sm capitalize text-muted-foreground">{status}</p>;
}

function minutesBetween(booking: PublicBooking): number {
  const start = Date.parse(booking.startsAt);
  const end = Date.parse(booking.endsAt);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 0;
  return Math.round((end - start) / 60000);
}
