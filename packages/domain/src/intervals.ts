import { Temporal } from "@js-temporal/polyfill";

/** Half-open overlap: [start, end). Touching at a boundary does not overlap. */
export function intervalsOverlap(
  start: Temporal.Instant,
  end: Temporal.Instant,
  otherStart: Temporal.Instant,
  otherEnd: Temporal.Instant,
): boolean {
  return (
    Temporal.Instant.compare(start, otherEnd) < 0 &&
    Temporal.Instant.compare(end, otherStart) > 0
  );
}
