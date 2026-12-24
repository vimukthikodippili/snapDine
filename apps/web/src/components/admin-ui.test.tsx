import { DataTable, PriceInput, type ColumnDef } from "@snapdine/ui";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { settingsSchema, toPayload, type SettingsValues } from "@/app/(staff)/admin/settings/settings-schema";

describe("PriceInput", () => {
  function Harness() {
    const [value, setValue] = useState("");
    return (
      <>
        <PriceInput aria-label="Price" value={value} onChange={setValue} currency="INR" />
        <output data-testid="value">{value}</output>
      </>
    );
  }

  it("only accepts money-shaped input and normalises to 2 decimals on blur", () => {
    render(<Harness />);
    const input = screen.getByLabelText("Price");
    fireEvent.change(input, { target: { value: "249.5" } });
    fireEvent.change(input, { target: { value: "249.555" } }); // 3 decimals: ignored
    fireEvent.change(input, { target: { value: "24a" } }); // letters: ignored
    expect(screen.getByTestId("value").textContent).toBe("249.5");
    fireEvent.blur(input);
    expect(screen.getByTestId("value").textContent).toBe("249.50");
  });
});

describe("DataTable", () => {
  type Row = { id: string; name: string; seats: number };
  const columns: ColumnDef<Row, unknown>[] = [
    { id: "name", header: "Name", accessorFn: (r) => r.name },
    { id: "seats", header: "Seats", accessorFn: (r) => r.seats },
  ];
  const data: Row[] = [
    { id: "1", name: "Patio", seats: 2 },
    { id: "2", name: "Bar", seats: 8 },
    { id: "3", name: "Window", seats: 4 },
  ];
  const firstColumn = () =>
    screen
      .getAllByRole("row")
      .slice(1)
      .map((row) => within(row).getAllByRole("cell")[0].textContent);

  it("sorts by a column header and reports aria-sort", () => {
    render(<DataTable columns={columns} data={data} getRowId={(r) => r.id} />);
    fireEvent.click(screen.getByRole("button", { name: /Seats/ }));
    expect(firstColumn()).toEqual(["Patio", "Window", "Bar"]);
    expect(screen.getByRole("columnheader", { name: /Seats/ })).toHaveAttribute("aria-sort", "ascending");
  });

  it("searches across columns", () => {
    render(<DataTable columns={columns} data={data} getRowId={(r) => r.id} searchPlaceholder="Search tables" />);
    fireEvent.change(screen.getByLabelText("Search tables"), { target: { value: "win" } });
    expect(firstColumn()).toEqual(["Window"]);
  });
});

describe("settings schema", () => {
  const week = (closesAt: string): SettingsValues["openingHours"] =>
    Array.from({ length: 7 }, (_, day) => ({ dayOfWeek: day, opensAt: "18:00", closesAt, isClosed: false }));
  const base: SettingsValues = {
    name: "Bistro",
    description: "",
    logoKey: null,
    cuisineTags: [],
    phone: "",
    addressLine1: "1 Street",
    addressLine2: "",
    city: "City",
    state: "",
    postalCode: "",
    country: "IN",
    timezone: "Asia/Kolkata",
    currency: "INR",
    taxRatePercent: "5",
    serviceChargePercent: "0",
    tippingEnabled: true,
    hasWaiterService: true,
    openingHours: week("23:00"),
    coverKey: null,
    latitude: null,
    longitude: null,
    marketplaceListed: true,
        soldOutDisplay: "SHOW" as const,
        lowPortionsThreshold: "5",
  };

  it("flags a closing time before opening on the exact day field", () => {
    const hours = week("23:00");
    hours[3] = { ...hours[3], closesAt: "09:00" };
    const result = settingsSchema.safeParse({ ...base, openingHours: hours });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0].path).toEqual(["openingHours", 3, "closesAt"]);
  });

  it("treats a 00:00 close as midnight and sends it as 24:00", () => {
    const values = { ...base, openingHours: week("00:00") };
    expect(settingsSchema.safeParse(values).success).toBe(true);
    expect(toPayload(values).openingHours[0].closesAt).toBe("24:00");
  });

  it("caps charges", () => {
    expect(settingsSchema.safeParse({ ...base, taxRatePercent: "31" }).success).toBe(false);
    expect(settingsSchema.safeParse({ ...base, serviceChargePercent: "12.5" }).success).toBe(true);
  });
});
