import { describe, expect, it } from "vitest";
import { fmtMeasure } from "./conditionFormat";

describe("the condition measures' formats", () => {
  it("writes shares, signed changes, points, multiples and counts", () => {
    expect(fmtMeasure("roic", 0.2381, "en")).toBe("23.8%");
    expect(fmtMeasure("revenueGrowth", 0.16, "en")).toBe("+16.0%");
    expect(fmtMeasure("fcfGrowth", -0.033, "en")).toBe("−3.3%");
    expect(fmtMeasure("marginTrend", 0.011, "en")).toBe("+1.1 pp");
    expect(fmtMeasure("debtToEquity", 3.341, "en")).toBe("3.34×");
    expect(fmtMeasure("altmanZ", 4.664, "en")).toBe("4.66");
    expect(fmtMeasure("piotroski", 8, "en")).toBe("8");
    expect(fmtMeasure("operatingMargin", 0.456, "es")).toBe("45.6%"); // es-US, as everywhere in the app
  });

  it("writes a dash when there's no figure", () => {
    expect(fmtMeasure("roic", null, "en")).toBe("—");
    expect(fmtMeasure("roic", Number.NaN, "en")).toBe("—");
  });
});
