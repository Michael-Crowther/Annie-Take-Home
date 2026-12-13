"use client";

import { useEffect, useRef, useState } from "react";
import { addDays, dayNumber, fullDateLabel, weekdayShort } from "@/lib/time";

type Direction = "earlier" | "later";

type Slide = {
  from: string[];
  to: string[];
  direction: Direction;
};

export function DateStrip({
  dates,
  selected,
  onSelect,
  onEarlier,
  onLater,
  earlierDisabled,
  laterDisabled,
}: {
  dates: string[];
  selected: string;
  onSelect: (date: string) => void;
  onEarlier: () => void;
  onLater: () => void;
  earlierDisabled: boolean;
  laterDisabled: boolean;
}) {
  const [slide, setSlide] = useState<Slide | null>(null);
  const trackRef = useRef<HTMLDivElement>(null);

  function move(direction: Direction) {
    if (slide) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      if (direction === "later") onLater();
      else onEarlier();
      return;
    }
    const next = dates.map((date) => addDays(date, direction === "later" ? 7 : -7));
    setSlide({ from: dates, to: next, direction });
    if (direction === "later") onLater();
    else onEarlier();
  }

  useEffect(() => {
    const track = trackRef.current;
    if (!slide || !track) return;
    const from = slide.direction === "later" ? "translateX(0%)" : "translateX(-50%)";
    const to = slide.direction === "later" ? "translateX(-50%)" : "translateX(0%)";
    const animation = track.animate([{ transform: from }, { transform: to }], {
      duration: 320,
      easing: "cubic-bezier(0.22, 1, 0.36, 1)",
      fill: "forwards",
    });
    const finish = () => setSlide(null);
    animation.addEventListener("finish", finish);
    return () => {
      animation.removeEventListener("finish", finish);
      animation.cancel();
    };
  }, [slide]);

  const transform = slide?.direction === "later" ? "translateX(0%)" : "translateX(-50%)";

  return (
    <div className="mt-6">
      <div className="flex items-center gap-2">
        <button
          type="button"
          aria-label="Earlier days"
          disabled={earlierDisabled}
          onClick={() => move("earlier")}
          className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-full border border-border text-muted-foreground transition-colors hover:bg-border hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-muted-foreground sm:size-10"
        >
          ‹
        </button>
        <div className="min-w-0 flex-1 overflow-hidden">
          {slide ? (
            <div
              ref={trackRef}
              className="pointer-events-none flex w-[200%]"
              style={{ transform: slide ? transform : undefined }}
            >
              {slide.direction === "later" ? (
                <>
                  <DayPage dates={slide.from} selected={selected} onSelect={onSelect} half />
                  <DayPage dates={slide.to} selected={selected} onSelect={onSelect} half />
                </>
              ) : (
                <>
                  <DayPage dates={slide.to} selected={selected} onSelect={onSelect} half />
                  <DayPage dates={slide.from} selected={selected} onSelect={onSelect} half />
                </>
              )}
            </div>
          ) : (
            <DayPage dates={dates} selected={selected} onSelect={onSelect} />
          )}
        </div>
        <button
          type="button"
          aria-label="Later days"
          disabled={laterDisabled}
          onClick={() => move("later")}
          className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-full border border-border text-muted-foreground transition-colors hover:bg-border hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-muted-foreground sm:size-10"
        >
          ›
        </button>
      </div>
      <p className="mt-3 text-center text-sm text-muted-foreground">{fullDateLabel(selected)}</p>
    </div>
  );
}

function DayPage({
  dates,
  selected,
  onSelect,
  half = false,
}: {
  dates: string[];
  selected: string;
  onSelect: (date: string) => void;
  half?: boolean;
}) {
  return (
    <div className={`grid grid-cols-7 text-center ${half ? "w-1/2 shrink-0" : "w-full"}`}>
      {dates.map((date) => {
        const isSelected = date === selected;
        return (
          <button
            key={date}
            type="button"
            aria-pressed={isSelected}
            onClick={() => onSelect(date)}
            className={
              isSelected
                ? "cursor-pointer rounded-[10px] bg-selection py-2 text-selection-foreground"
                : "cursor-pointer rounded-[10px] py-2 text-muted-foreground transition-colors hover:bg-border hover:text-foreground focus-visible:bg-border focus-visible:text-foreground"
            }
          >
            <span className="block text-[11px] uppercase tracking-[0.08em]">{weekdayShort(date)}</span>
            <span className="mt-1 block font-mono text-[15px]">{dayNumber(date)}</span>
          </button>
        );
      })}
    </div>
  );
}
