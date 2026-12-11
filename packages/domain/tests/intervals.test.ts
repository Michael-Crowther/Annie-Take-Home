import { Temporal } from "@js-temporal/polyfill";
import { describe, expect, it } from "vitest";
import { intervalsOverlap } from "../src/intervals";

const at = (value: string) => Temporal.Instant.from(value);

describe("intervalsOverlap", () => {
  it("treats a reservation that ends when the next one starts as free", () => {
    expect(
      intervalsOverlap(
        at("2026-12-15T17:00:00Z"),
        at("2026-12-15T18:00:00Z"),
        at("2026-12-15T16:00:00Z"),
        at("2026-12-15T17:00:00Z"),
      ),
    ).toBe(false);
  });

  it("detects a partial overlap", () => {
    expect(
      intervalsOverlap(
        at("2026-12-15T17:00:00Z"),
        at("2026-12-15T18:00:00Z"),
        at("2026-12-15T17:30:00Z"),
        at("2026-12-15T18:30:00Z"),
      ),
    ).toBe(true);
  });

  it("detects one interval contained by another", () => {
    expect(
      intervalsOverlap(
        at("2026-12-15T17:15:00Z"),
        at("2026-12-15T17:45:00Z"),
        at("2026-12-15T17:00:00Z"),
        at("2026-12-15T18:00:00Z"),
      ),
    ).toBe(true);
  });
});
