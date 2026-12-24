import { describe, expect, it } from "vitest";
import { createScanDetector, isEditable } from "./use-barcode-scanner";

const feed = (keys: string[], gap: number, start = 1_000) => {
  const d = createScanDetector();
  let out: string | null = null;
  keys.forEach((k, i) => {
    out = d.key(k, start + i * gap) ?? out;
  });
  return out;
};

describe("barcode scanner detection", () => {
  it("reads a fast burst ending in Enter as a scan", () => {
    expect(feed([..."8901234567890", "Enter"], 10)).toBe("8901234567890");
  });

  it("ignores normal typing speed", () => {
    expect(feed([..."8901234", "Enter"], 150)).toBeNull();
  });

  it("ignores short bursts (a person hitting keys fast)", () => {
    expect(feed([..."123", "Enter"], 5)).toBeNull();
  });

  it("starts over after a pause, so stray keys don't prefix the code", () => {
    const d = createScanDetector();
    d.key("x", 0);
    let out: string | null = null;
    [..."4006381333931", "Enter"].forEach((k, i) => (out = d.key(k, 500 + i * 8) ?? out));
    expect(out).toBe("4006381333931");
  });

  it("leaves text fields alone but treats buttons as scan targets", () => {
    const input = document.createElement("input");
    const button = document.createElement("button");
    const checkbox = Object.assign(document.createElement("input"), { type: "checkbox" });
    expect(isEditable(input)).toBe(true);
    expect(isEditable(document.createElement("textarea"))).toBe(true);
    expect(isEditable(button)).toBe(false);
    expect(isEditable(checkbox)).toBe(false);
    expect(isEditable(null)).toBe(false);
  });
});
