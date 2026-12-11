import { Temporal } from "@js-temporal/polyfill";

const localTimePattern = /^(\d{2}):(\d{2})$/;

export function parseInstant(value: string): Temporal.Instant {
  try {
    return Temporal.Instant.from(value);
  } catch {
    throw new Error(`Invalid instant: ${value}`);
  }
}

export function parseLocalTime(value: string): Temporal.PlainTime {
  const match = localTimePattern.exec(value);
  if (!match) {
    throw new Error(`Invalid local time: ${value}`);
  }
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) {
    throw new Error(`Invalid local time: ${value}`);
  }
  return new Temporal.PlainTime(hour, minute);
}

export function zonedDateTime(
  date: string,
  time: Temporal.PlainTime,
  timeZone: string,
): Temporal.ZonedDateTime {
  return Temporal.PlainDate.from(date)
    .toPlainDateTime(time)
    .toZonedDateTime(timeZone);
}

/** Next local 15-minute boundary at or after `value`. Exact minutes, so DST gaps are skipped. */
export function alignToQuarterHour(
  value: Temporal.ZonedDateTime,
): Temporal.ZonedDateTime {
  const minutesPastQuarter = value.minute % 15;
  const hasSubminute =
    value.second !== 0 ||
    value.millisecond !== 0 ||
    value.microsecond !== 0 ||
    value.nanosecond !== 0;

  if (minutesPastQuarter === 0 && !hasSubminute) {
    return value;
  }

  const minutesToAdd =
    minutesPastQuarter === 0 ? 15 : 15 - minutesPastQuarter;
  return value.add({ minutes: minutesToAdd }).with({
    second: 0,
    millisecond: 0,
    microsecond: 0,
    nanosecond: 0,
  });
}

export function instantKey(value: Temporal.Instant): string {
  return value.epochNanoseconds.toString();
}

export function toUtcTimestamp(value: Temporal.Instant): string {
  return value.toString({ fractionalSecondDigits: 0 });
}
