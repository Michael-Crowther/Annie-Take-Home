import { Temporal } from "@js-temporal/polyfill";
import { DENVER_TIMEZONE, type Sport } from "@annie/domain";

export function denverToday(now = new Date()): string {
  return Temporal.Instant.fromEpochMilliseconds(now.getTime())
    .toZonedDateTimeISO(DENVER_TIMEZONE)
    .toPlainDate()
    .toString();
}

export function addDays(isoDate: string, days: number): string {
  return Temporal.PlainDate.from(isoDate).add({ days }).toString();
}

export function clampDate(value: string, start: string, end: string): string {
  if (value < start) return start;
  if (value > end) return end;
  return value;
}

export function visibleDates(windowStart: string, rangeEnd: string): string[] {
  const dates: string[] = [];
  let cursor = Temporal.PlainDate.from(windowStart);
  const end = Temporal.PlainDate.from(rangeEnd);
  for (let index = 0; index < 7; index += 1) {
    if (Temporal.PlainDate.compare(cursor, end) > 0) break;
    dates.push(cursor.toString());
    cursor = cursor.add({ days: 1 });
  }
  return dates;
}

export function weekdayShort(isoDate: string): string {
  return Temporal.PlainDate.from(isoDate).toLocaleString("en-US", { weekday: "short" });
}

export function dayNumber(isoDate: string): string {
  return String(Temporal.PlainDate.from(isoDate).day);
}

export function fullDateLabel(isoDate: string): string {
  return Temporal.PlainDate.from(isoDate).toLocaleString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
  });
}

export function shortDateLabel(iso: string): string {
  return Temporal.Instant.from(iso).toZonedDateTimeISO(DENVER_TIMEZONE).toLocaleString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

export function denverPlainDate(iso: string): string {
  return Temporal.Instant.from(iso).toZonedDateTimeISO(DENVER_TIMEZONE).toPlainDate().toString();
}

export function durationMinutes(startsAt: string, endsAt: string): number {
  const start = Temporal.Instant.from(startsAt);
  const end = Temporal.Instant.from(endsAt);
  return Math.round((end.epochMilliseconds - start.epochMilliseconds) / 60000);
}

export function formatDenverTime(iso: string): string {
  const zoned = Temporal.Instant.from(iso).toZonedDateTimeISO(DENVER_TIMEZONE);
  const hour = zoned.hour % 12 || 12;
  const minute = String(zoned.minute).padStart(2, "0");
  const suffix = zoned.hour < 12 ? "AM" : "PM";
  return `${hour}:${minute} ${suffix}`;
}

export function isUpcoming(endsAt: string, now = new Date()): boolean {
  return Temporal.Instant.from(endsAt).epochMilliseconds > now.getTime();
}

export function sportLabel(sport: Sport): string {
  return sport === "pickleball" ? "Pickleball" : "Tennis";
}

export function otherSportLabel(sport: Sport): string {
  return sport === "pickleball" ? "tennis" : "pickleball";
}
