import { describe, expect, it } from "vitest";
import { daysBetween, movers, resultsWithin, worthChecking } from "./today";

describe("today's movers among your companies", () => {
  it("largest moves first, either way; unpriced left out; ties by symbol", () => {
    const rows = [
      { symbol: "KO", changePercent: -1.99 },
      { symbol: "MSFT", changePercent: 1.24 },
      { symbol: "NVDA", changePercent: -1.99 },
      { symbol: "JPM", changePercent: 0.08 },
      { symbol: "ORCL", changePercent: null },
    ];
    expect(movers(rows, 3).map((r) => r.symbol)).toEqual(["KO", "NVDA", "MSFT"]);
    expect(movers(rows).map((r) => r.symbol)).toEqual(["KO", "NVDA", "MSFT", "JPM"]);
  });
});

describe("results in the next two weeks", () => {
  it("from today to 14 days ahead, soonest first, with the days to go", () => {
    const out = resultsWithin(
      [
        { symbol: "ORCL", date: "2026-12-09", kind: "estimated" },
        { symbol: "KO", date: "2026-12-05", kind: "listed" },
        { symbol: "MSFT", date: "2026-12-20", kind: "listed" },
        { symbol: "JPM", date: "2026-12-04", kind: "listed" },
      ],
      "2026-12-05",
    );
    expect(out.map((r) => [r.symbol, r.days, r.kind])).toEqual([
      ["KO", 0, "listed"],
      ["ORCL", 4, "estimated"],
    ]);
    expect(resultsWithin([{ symbol: "MSFT", date: "2026-12-19", kind: "listed" }], "2026-12-05")).toHaveLength(1);
  });
  it("an SEC estimate up to three weeks out is checked against FMP's calendar", () => {
    expect(daysBetween("2026-12-05", "2026-12-26")).toBe(21);
    expect([worthChecking("2026-12-26", "2026-12-05"), worthChecking("2026-12-27", "2026-12-05"), worthChecking("2026-12-03", "2026-12-05"), worthChecking("2026-12-02", "2026-12-05")]).toEqual([true, false, true, false]);
  });
});
