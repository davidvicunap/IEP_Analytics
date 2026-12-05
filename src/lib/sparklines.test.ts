import { describe, expect, it } from "vitest";
import { lastMonths, sparklinesUrl, sparkPath, sparkSummary } from "./sparklines";

describe("3-month lines", () => {
  it("keeps the last 92 calendar days, oldest first", () => {
    const days = ["2026-08-01", "2026-09-03", "2026-09-04", "2026-12-04"].map((time, i) => ({ time, close: 10 + i, open: 0 }));
    // 92 days before Dec 4 is Sep 3.
    expect(lastMonths(days)).toEqual([
      { time: "2026-09-03", close: 11 },
      { time: "2026-09-04", close: 12 },
      { time: "2026-12-04", close: 13 },
    ]);
    expect(lastMonths([])).toEqual([]);
  });

  it("the first and last close and the change between them", () => {
    const s = sparkSummary([{ time: "a", close: 80 }, { time: "b", close: 70 }, { time: "c", close: 100 }]);
    expect(s).toMatchObject({ first: { close: 80 }, last: { close: 100 } });
    expect(s!.change).toBeCloseTo(0.25, 12);
    expect(sparkSummary([{ time: "a", close: 80 }])).toBeNull();
  });

  it("draws lowest at the bottom and highest at the top, inside the stroke's inset", () => {
    expect(sparkPath([{ time: "a", close: 10 }, { time: "b", close: 20 }, { time: "c", close: 15 }], 64, 20, 2)).toBe("M2 18 L32 2 L62 10");
    expect(sparkPath([{ time: "a", close: 5 }, { time: "b", close: 5 }], 10, 20, 1)).toBe("M1 10 L9 10");
    expect(sparkPath([{ time: "a", close: 5 }], 10, 20)).toBeNull();
  });

  it("one address per list, whatever its order", () => {
    expect(sparklinesUrl(["MSFT", "KO"])).toBe(sparklinesUrl(["KO", "MSFT"]));
    expect(sparklinesUrl(["KO", "MSFT"])).toBe("/api/sparklines?s=KO,MSFT");
  });
});
