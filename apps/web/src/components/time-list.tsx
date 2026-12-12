import type { AvailableSlot } from "@annie/domain";
import { formatDenverTime } from "@/lib/time";

export function uniqueSlots(slots: AvailableSlot[]): AvailableSlot[] {
  const seen = new Set<string>();
  return slots.filter((slot) => {
    const key = `${slot.sport}|${slot.startsAt}|${slot.endsAt}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function TimeList({
  slots,
  onBook,
}: {
  slots: AvailableSlot[];
  onBook: (slot: AvailableSlot) => void;
}) {
  const times = uniqueSlots(slots);
  return (
    <div className="mt-8 min-h-0 flex-1 contain-paint overflow-y-auto border-y border-border">
      <ul className="divide-y divide-border">
        {times.map((slot) => (
          <li key={`${slot.startsAt}|${slot.endsAt}`}>
            <button
              type="button"
              onClick={() => onBook(slot)}
              className="group flex w-full cursor-pointer items-center justify-between gap-4 px-4 py-4 text-left hover:bg-muted focus-visible:bg-muted sm:px-5"
            >
              <span className="sr-only">Book</span>
              <span>
                <span className="block font-mono text-[1.85rem] leading-none tracking-[-0.04em] tabular-nums sm:text-[2.5rem]">
                  {formatDenverTime(slot.startsAt)}
                </span>
                <span className="mt-1 block text-sm text-muted-foreground">{slot.durationMinutes} min</span>
              </span>
              <span
                aria-hidden="true"
                className="text-2xl leading-none text-muted-foreground transition-colors group-hover:text-primary group-focus-visible:text-primary"
              >
                ›
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function LoadingTimes() {
  return (
    <ul className="mt-8 space-y-3" aria-busy="true" aria-label="Loading times">
      {[0, 1, 2].map((row) => (
        <li key={row} className="h-16 animate-pulse rounded-[10px] bg-border" />
      ))}
    </ul>
  );
}
