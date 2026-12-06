import { describe, expect, it } from "vitest";
import { changeDirection, fmtAsOf, fmtFixed, fmtNum, fmtPct, fmtPrice, fmtSignedPct, rangePosition, titleCase } from "./format";

describe("fmtAsOf", () => {
  it("shows New York market time whatever the viewer's zone", () => {
    // 2026-11-06 21:00 UTC is 16:00 in New York (EST, UTC-5, after the 1 Nov DST change).
    expect(fmtAsOf("2026-11-06T21:00:00Z", "es")).toMatch(/16:00 ET$/);
    expect(fmtAsOf("2026-11-06T21:00:00Z", "en")).toMatch(/16:00 ET$/);
    // During daylight time New York is UTC-4.
    expect(fmtAsOf("2026-07-01T20:00:00Z", "en")).toMatch(/16:00 ET$/);
  });

  it("handles missing or invalid input", () => {
    expect(fmtAsOf(undefined, "es")).toBe("—");
    expect(fmtAsOf("not a date", "es")).toBe("—");
  });
});

describe("rangePosition", () => {
  it("places the price between the low and the high", () => {
    expect(rangePosition(100, 200, 150)).toBe(50);
    expect(rangePosition(100, 200, 100)).toBe(0);
    expect(rangePosition(100, 200, 200)).toBe(100);
  });
  it("clamps a price outside a stale range and centres an empty one", () => {
    expect(rangePosition(100, 200, 250)).toBe(100);
    expect(rangePosition(100, 200, 50)).toBe(0);
    expect(rangePosition(100, 100, 100)).toBe(50);
  });
});

describe("changeDirection", () => {
  it("reads the direction from the value as shown, to two decimals", () => {
    expect(changeDirection(1.24)).toBe("up");
    expect(changeDirection(-0.72)).toBe("down");
    expect(changeDirection(0)).toBe("flat");
    expect(changeDirection(0.004)).toBe("flat");
    expect(changeDirection(-0.004)).toBe("flat");
    expect(changeDirection(0.005)).toBe("up");
    expect(changeDirection(-0.006)).toBe("down");
  });

  it("counts a dollar move that the percentage rounds away", () => {
    expect(changeDirection(0.003, 20)).toBe("up");
    expect(changeDirection(-0.003, -20)).toBe("down");
    expect(changeDirection(0, 0.004)).toBe("flat");
    expect(changeDirection(0, -0.004)).toBe("flat");
  });
});

describe("fmtPct", () => {
  it("never signs a change that rounds to zero", () => {
    expect(fmtPct(0, "en", { sign: true })).toBe("0.00%");
    expect(fmtPct(0.004, "en", { sign: true })).toBe("0.00%");
    expect(fmtPct(-0.004, "en", { sign: true })).toBe("0.00%");
    expect(fmtPct(2.14, "en", { sign: true })).toBe("+2.14%");
    expect(fmtPct(-0.3, "en", { sign: true })).toBe("-0.30%");
  });
});

describe("fmtSignedPct", () => {
  it("signs gains and losses", () => {
    expect(fmtSignedPct(0.077, "en")).toBe("+7.7%");
    expect(fmtSignedPct(-0.094, "en")).toBe("−9.4%");
    // Spanish is es-US here: a decimal point, as US filings print it.
    expect(fmtSignedPct(0.123, "es")).toBe("+12.3%");
  });

  it("a change that rounds to zero has no sign", () => {
    expect(fmtSignedPct(-0.0004, "en")).toBe("0%");
    expect(fmtSignedPct(0.0004, "en")).toBe("0%");
    expect(fmtSignedPct(0, "en")).toBe("0%");
    expect(fmtSignedPct(-0.0004, "en", 2)).toBe("−0.04%");
  });
});

describe("fmtFixed", () => {
  it("keeps the decimals, with a true minus", () => {
    expect(fmtFixed(18, "en")).toBe("18.0");
    expect(fmtFixed(18.64, "en")).toBe("18.6");
    expect(fmtFixed(-0.024, "en", 2)).toBe("−0.02");
    expect(fmtFixed(1234.5, "es", 1)).toBe("1,234.5");
  });

  it("a value that rounds to zero is unsigned; gains are signed only when asked", () => {
    expect(fmtFixed(-0.04, "en", 1)).toBe("0.0");
    expect(fmtFixed(0.04, "en", 1, true)).toBe("0.0");
    expect(fmtFixed(0.25, "en", 1, true)).toBe("+0.3");
    expect(fmtFixed(-7.75, "en", 1, true)).toBe("−7.8");
  });
});

describe("reused formatters", () => {
  it("keep each locale and option apart", () => {
    expect([fmtNum(1234.567, "en", 1), fmtNum(1234.567, "en", 2), fmtNum(1234.567, "es", 2), fmtNum(1234.567, "en", 1)]).toEqual(["1,234.6", "1,234.57", "1,234.57", "1,234.6"]);
    expect(fmtPrice(5, "en")).toBe("$5.00");
    expect(fmtPrice(5, "en")).toBe(fmtPrice(5, "en"));
  });
});

describe("titleCase", () => {
  it("SEC names filed in capitals read as names", () => {
    expect(titleCase("SERVICES-PREPACKAGED SOFTWARE")).toBe("Services-Prepackaged Software");
    expect(titleCase("BOTTLED & CANNED SOFT DRINKS & CARBONATED WATERS")).toBe("Bottled & Canned Soft Drinks & Carbonated Waters");
    expect([titleCase(null), titleCase(undefined), titleCase("")]).toEqual(["", "", ""]);
  });
});
