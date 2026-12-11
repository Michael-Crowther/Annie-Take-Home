"use client";

import type { AvailableSlot, Sport } from "@annie/domain";
import { toast } from "@annie/ui/components/sonner";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { Availability, Configuration, PublicBooking } from "@/lib/api";
import { ensureSession, getJson } from "@/lib/api";
import { ClubWarning } from "@/components/club-warning";
import { Attention, Confirmation } from "@/components/confirmation";
import { DateStrip } from "@/components/date-strip";
import { EmptyDay } from "@/components/empty-day";
import { BookingSheet } from "@/components/booking-sheet";
import { Shell } from "@/components/shell";
import { SportControl } from "@/components/sport-control";
import { LoadingTimes, TimeList } from "@/components/time-list";
import { addDays, clampDate, formatDenverTime, fullDateLabel, otherSportLabel, visibleDates } from "@/lib/time";

const FALLBACK_CLUBS = [
  { id: "northside" as const, name: "Northside Racquet Club" },
  { id: "riverside" as const, name: "Riverside Sports Center" },
];

export function CourtFinder() {
  const queryClient = useQueryClient();
  const configuration = useQuery({
    queryKey: ["configuration"],
    queryFn: () => getJson<Configuration>("/api/configuration"),
  });
  useQuery({
    queryKey: ["session"],
    queryFn: async () => {
      await ensureSession();
      return { authenticated: true };
    },
    staleTime: Infinity,
  });

  const range = configuration.data?.bookableRange;
  const [sport, setSport] = useState<Sport>("tennis");
  const [date, setDate] = useState<string | null>(null);
  const [windowStart, setWindowStart] = useState<string | null>(null);
  const [selected, setSelected] = useState<AvailableSlot | null>(null);
  const [confirmed, setConfirmed] = useState<PublicBooking | null>(null);
  const [attention, setAttention] = useState<{ booking: PublicBooking; message: string } | null>(null);
  const [taken, setTaken] = useState(false);

  const activeDate = date ?? range?.start ?? null;
  const stripStart = windowStart ?? range?.start ?? null;
  const dates = stripStart && range ? visibleDates(stripStart, range.end) : [];

  const availability = useQuery({
    queryKey: ["availability", activeDate, sport],
    enabled: Boolean(activeDate),
    queryFn: () => getJson<Availability>(`/api/availability?date=${activeDate}&sport=${sport}`),
  });

  function chooseSport(next: Sport) {
    setSport(next);
    setSelected(null);
    setTaken(false);
  }

  function chooseDate(next: string) {
    setDate(next);
    setSelected(null);
    setTaken(false);
  }

  function shiftWindow(days: number) {
    if (!stripStart || !range) return;
    const lastStart = addDays(range.end, -6);
    setWindowStart(clampDate(addDays(stripStart, days), range.start, lastStart < range.start ? range.start : lastStart));
  }

  function resetBrowse() {
    setConfirmed(null);
    setAttention(null);
    setSelected(null);
    void queryClient.invalidateQueries({ queryKey: ["availability"] });
  }

  return (
    <Shell title="Book a court" href="/bookings" linkLabel="My bookings">
      {confirmed ? (
        <Confirmation booking={confirmed} onBookAnother={resetBrowse} />
      ) : attention ? (
        <Attention booking={attention.booking} message={attention.message} onBack={resetBrowse} />
      ) : (
        <main className="flex min-h-0 flex-1 flex-col">
          <p className="mt-2 text-[15px] text-muted-foreground">Pick a sport and a day. A court is chosen for you.</p>
          <SportControl sport={sport} onChange={chooseSport} />
          {activeDate && dates.length > 0 && range ? (
            <DateStrip
              dates={dates}
              selected={activeDate}
              onSelect={chooseDate}
              onEarlier={() => shiftWindow(-7)}
              onLater={() => shiftWindow(7)}
              earlierDisabled={stripStart === range.start}
              laterDisabled={!stripStart || addDays(stripStart, 7) > range.end}
            />
          ) : null}
          {taken ? <p className="mt-8 text-[15px] leading-relaxed text-destructive">That time is no longer open.</p> : null}
          {availability.data ? (
            <ClubWarning incomplete={availability.data.incomplete} clubs={configuration.data?.clubs ?? FALLBACK_CLUBS} />
          ) : null}
          {configuration.isLoading || availability.isLoading ? <LoadingTimes /> : null}
          {availability.isError ? (
            <div className="mt-12 border-y border-border py-12">
              <p className="text-[1.35rem] font-medium tracking-[-0.03em]">Availability is unavailable.</p>
              <p className="mt-2 text-[15px] text-muted-foreground">Try again in a moment.</p>
            </div>
          ) : null}
          {availability.data && availability.data.slots.length > 0 ? (
            <TimeList slots={availability.data.slots} onBook={setSelected} />
          ) : null}
          {availability.data && availability.data.slots.length === 0 && activeDate ? (
            <EmptyDay dateLabel={fullDateLabel(activeDate)} otherSport={otherSportLabel(sport)} />
          ) : null}
        </main>
      )}
      {selected && activeDate ? (
        <BookingSheet
          slot={selected}
          date={activeDate}
          onClose={() => setSelected(null)}
          onConfirmed={(booking) => {
            toast.success("Court booked", {
              description: `${formatDenverTime(booking.startsAt)} · ${booking.clubName} · ${booking.courtName}`,
              duration: 6000,
            });
            setSelected(null);
            setConfirmed(booking);
            void queryClient.invalidateQueries({ queryKey: ["bookings"] });
            void queryClient.invalidateQueries({ queryKey: ["availability"] });
          }}
          onAttention={(booking, message) => {
            setSelected(null);
            setAttention({ booking, message });
            void queryClient.invalidateQueries({ queryKey: ["bookings"] });
          }}
          onSlotTaken={() => {
            setSelected(null);
            setTaken(true);
            void queryClient.invalidateQueries({ queryKey: ["availability"] });
          }}
        />
      ) : null}
    </Shell>
  );
}
