import type { Availability } from "@snapdine/types";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { apiParams, filtersFrom, filtersToParams } from "@/lib/marketplace/filters";
import { availabilityLabel, formatDistance, formatTime, priceLabel } from "@/lib/marketplace/format";
import { AvailabilityDot, RatingBadge } from "./bits";
import { RatingBars, tabFromHash } from "./profile";

const avail = (over: Partial<Availability>): Availability => ({
  availableTables: 0,
  totalTables: 8,
  state: "FULL",
  openNow: true,
  closesAt: "23:00",
  opensAt: null,
  ...over,
});

describe("availability at a glance", () => {
  it("uses the floor's green for free tables, and always says it in words", () => {
    const { container } = render(<AvailabilityDot availability={avail({ state: "AVAILABLE", availableTables: 3 })} />);
    expect(screen.getByText("3 tables available now")).toBeInTheDocument();
    expect(container.querySelector(".bg-tone-success")).not.toBeNull();
  });

  it.each([
    [avail({ state: "FULL" }), "Currently full", "neutral"],
    [avail({ state: "AVAILABLE", availableTables: 1 }), "1 table available now", "success"],
    [avail({ state: "CLOSED", openNow: false, opensAt: { time: "18:00", dayOfWeek: 3, today: true } }), "Closed · opens 6 pm", "neutral"],
    [avail({ state: "CLOSED", openNow: false, opensAt: { time: "11:30", dayOfWeek: 1, today: false } }), "Closed · opens Monday 11:30 am", "neutral"],
    [avail({ state: "NO_TABLES", totalTables: 0 }), "Open · until 11 pm", "neutral"],
  ])("%#: %o → %s", (a, text, tone) => {
    expect(availabilityLabel(a)).toMatchObject({ text, tone });
  });
});

describe("formatting", () => {
  it("formats distance, time and price levels", () => {
    expect(formatDistance(0.34)).toBe("350 m");
    expect(formatDistance(1.24)).toBe("1.2 km");
    expect(formatDistance(23.6)).toBe("24 km");
    expect(formatDistance(null)).toBeNull();
    expect(formatTime("00:00")).toBe("12 am");
    expect(formatTime("13:05")).toBe("1:05 pm");
    expect(priceLabel(2, "INR")).toBe("₹₹");
    expect(priceLabel(3, "USD")).toBe("$$$");
    expect(priceLabel(null, "INR")).toBeNull();
  });

  it("shows New until there are enough reviews", () => {
    const { rerender } = render(<RatingBadge rating={null} />);
    expect(screen.getByText("New")).toBeInTheDocument();
    rerender(<RatingBadge rating={{ average: 4.6, count: 120 }} />);
    expect(screen.getByLabelText("Rated 4.6 out of 5 from 120 reviews")).toBeInTheDocument();
  });
});

describe("explore filters live in the URL", () => {
  it("round-trips through the query string", () => {
    const params = new URLSearchParams("q=dosa&cuisine=South Indian,Italian&rating=4.5&price=1,2&open=1&available=1&sort=rating");
    const filters = filtersFrom(params);
    expect(filters).toEqual({
      q: "dosa",
      cuisine: ["South Indian", "Italian"],
      rating: 4.5,
      price: [1, 2],
      open: true,
      available: true,
      sort: "rating",
    });
    expect(filtersFrom(filtersToParams(filters))).toEqual(filters);
  });

  it("drops junk and maps to the API's names", () => {
    const filters = filtersFrom(new URLSearchParams("rating=9&price=7,2&sort=cheapest"));
    expect(filters).toMatchObject({ rating: null, price: [2], sort: "relevance" });
    const api = apiParams({ ...filters, q: "pizza", open: true, sort: "distance" }, null);
    // Distance sort falls back to relevance until the visitor shares a location.
    expect(api.toString()).toBe("query=pizza&price=2&openNow=true&sort=relevance");
    expect(apiParams({ ...filters, sort: "distance" }, { lat: 19.07601, lng: 72.87765 }).toString()).toBe(
      "price=2&lat=19.07601&lng=72.87765&sort=distance",
    );
  });
});

describe("restaurant profile", () => {
  it("selects the tab from the URL hash", () => {
    expect(tabFromHash("#reviews")).toBe("reviews");
    expect(tabFromHash("#info")).toBe("info");
    expect(tabFromHash("#nope")).toBe("menu");
    expect(tabFromHash("")).toBe("menu");
  });

  it("shows the ratings breakdown as bars, with a table view", () => {
    render(<RatingBars distribution={[0, 0, 3, 0, 9]} />);
    expect(screen.getByRole("list", { name: "Ratings breakdown" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Table/ }));
    const rows = screen.getAllByRole("row").map((r) => r.textContent);
    expect(rows).toEqual(["StarsReviewsShare", "5 ★975%", "4 ★00%", "3 ★325%", "2 ★00%", "1 ★00%"]);
  });
});
