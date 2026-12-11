import { describe, expect, it } from "vitest";
import { normalizeUsPhone, usPhoneSchema } from "../src/phone";

describe("normalizeUsPhone", () => {
  it.each([
    ["(303) 555-0142", "+13035550142"],
    ["303.555.0142", "+13035550142"],
    ["303-555-0142", "+13035550142"],
    ["3035550142", "+13035550142"],
    ["1-303-555-0142", "+13035550142"],
    ["+1 303 555 0142", "+13035550142"],
  ])("normalizes %s", (input, expected) => {
    expect(normalizeUsPhone(input)).toEqual({ ok: true, e164: expected });
  });

  it.each(["", "555-0142", "+44 20 7946 0958", "3035550142 home", "call me"])(
    "rejects %s",
    (input) => {
      expect(normalizeUsPhone(input)).toEqual({ ok: false });
    },
  );

  it("parses a formatted number through the zod schema", () => {
    expect(usPhoneSchema.parse("(303) 555-0142")).toBe("+13035550142");
  });
});
