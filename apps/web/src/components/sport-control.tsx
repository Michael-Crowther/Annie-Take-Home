"use client";

import type { Sport } from "@annie/domain";
import { sportLabel } from "@/lib/time";

const SPORTS: Sport[] = ["tennis", "pickleball"];

export function SportControl({
  sport,
  onChange,
}: {
  sport: Sport;
  onChange: (sport: Sport) => void;
}) {
  return (
    <div className="mt-8 grid grid-cols-2 overflow-hidden rounded-[10px] border border-border">
      {SPORTS.map((option) => {
        const selected = option === sport;
        return (
          <button
            key={option}
            type="button"
            aria-pressed={selected}
            onClick={() => onChange(option)}
            className={
              selected
                ? "h-12 cursor-pointer bg-selection text-[15px] font-medium text-selection-foreground"
                : "h-12 cursor-pointer bg-transparent text-[15px] font-medium text-foreground"
            }
          >
            {sportLabel(option)}
          </button>
        );
      })}
    </div>
  );
}
