import type { AvailableSlot } from "@annie/domain";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ClubWarning } from "../src/components/club-warning";
import { Confirmation } from "../src/components/confirmation";
import { EmptyDay } from "../src/components/empty-day";
import { TimeList } from "../src/components/time-list";
import type { PublicBooking } from "../src/lib/api";
import { partialFailureMessage } from "../src/lib/availability-copy";
import { parseBookingForm } from "../src/lib/booking-form";

const clubs = [
  { id: "northside", name: "Northside Racquet Club" },
  { id: "riverside", name: "Riverside Sports Center" },
];

function slot(startsAt: string): AvailableSlot {
  return {
    sport: "tennis",
    startsAt,
    endsAt: "2026-12-15T18:00:00Z",
    durationMinutes: 60,
    options: [
      { clubId: "northside", courtId: "A-T1", reservationTypeId: "tennis" },
      { clubId: "riverside", courtId: "2", reservationTypeId: "TN" },
    ],
  };
}

describe("booking UI", () => {
  it("renders a duplicated time once and keeps the club off the list", () => {
    const html = renderToStaticMarkup(
      <TimeList slots={[slot("2026-12-15T17:00:00Z"), slot("2026-12-15T17:00:00Z")]} onBook={() => undefined} />,
    );
    expect(html.match(/10:00 AM/g)).toHaveLength(1);
    expect(html).not.toContain("Northside");
    expect(html).not.toContain("Riverside");
    expect(html).toContain("60 min");
  });

  it("shows an empty day", () => {
    const html = renderToStaticMarkup(<EmptyDay dateLabel="Tuesday, December 15" otherSport="pickleball" />);
    expect(html).toContain("Nothing open on Tuesday, December 15.");
    expect(html).toContain("switch to pickleball");
  });

  it("names the club that could not be checked and keeps the other club's times", () => {
    expect(partialFailureMessage([{ clubId: "riverside" }], clubs)).toBe(
      "Riverside Sports Center could not be checked. These times are from Northside Racquet Club only.",
    );
    const html = renderToStaticMarkup(<ClubWarning incomplete={[{ clubId: "riverside" }]} clubs={clubs} />);
    expect(html).toContain("Riverside Sports Center could not be checked");
    expect(html).toContain("Northside Racquet Club only");
  });

  it("names the club and court on confirmation", () => {
    const booking: PublicBooking = {
      id: "booking-1",
      status: "confirmed",
      clubName: "Northside Racquet Club",
      courtName: "Tennis Court 1",
      sport: "tennis",
      startsAt: "2026-12-15T17:00:00Z",
      endsAt: "2026-12-15T18:00:00Z",
      activity: null,
    };
    const html = renderToStaticMarkup(<Confirmation booking={booking} onBookAnother={() => undefined} />);
    expect(html).toContain("Confirmed");
    expect(html).toContain("10:00 AM");
    expect(html).toContain("Northside Racquet Club");
    expect(html).toContain("Tennis Court 1");
  });

  it("requires a name and a US phone before a booking can be submitted", () => {
    const empty = parseBookingForm({
      firstName: " ",
      lastName: "",
      phone: "555",
      externalMemberId: "",
    });
    expect(empty.ok).toBe(false);
    if (!empty.ok) {
      expect(empty.errors.firstName).toBe("Enter your first name.");
      expect(empty.errors.lastName).toBe("Enter your last name.");
      expect(empty.errors.phone).toBe("Enter a US phone number.");
    }

    const ready = parseBookingForm({
      firstName: "Ada",
      lastName: "Lovelace",
      phone: "(303) 555-0142",
      externalMemberId: "",
    });
    expect(ready.ok).toBe(true);
    if (ready.ok) expect(ready.value.externalMemberId).toBeUndefined();
  });
});
