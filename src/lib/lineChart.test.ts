import { describe, expect, it } from "vitest";
import { nearestPoint, niceScale, runsOf, spanOf, spread, stopsOf, within } from "./lineChart";
import { fmtLine, fmtTick, fmtUnit, isChange } from "./metricFormat";
import type { SeriesPoint } from "./metricSeries";

const pts = (...xs: [string, number | null][]): SeriesPoint[] => xs.map(([end, value], i) => ({ end, value, label: end.slice(0, 4), accn: null, derived: false, back: xs.length - 1 - i }));
const day = (s: string) => Date.parse(s);

describe("a chart's scale", () => {
  it("covers the values in round steps, amounts from zero", () => {
    expect(niceScale([96, 331], "usd").ticks).toEqual([0, 100, 200, 300, 400]);
    expect(niceScale([-3, 8], "usd")).toMatchObject({ min: -5, max: 10 });
    expect(niceScale([200], "usd")).toMatchObject({ min: 0, max: 200 });
  });
  it("starts ratios near their values only when they sit far from zero", () => {
    expect(niceScale([0.29, 0.45], "pct").ticks).toEqual([0.25, 0.3, 0.35, 0.4, 0.45]);
    expect(niceScale([0.1, 0.45], "pct").min).toBe(0);
    expect(niceScale([], "pct")).toEqual({ min: 0, max: 1, ticks: [0, 1] });
  });
});

describe("where a line is drawn", () => {
  const points = pts(["2021-12-31", 1], ["2022-12-31", 2], ["2023-12-31", null], ["2024-12-31", 4], ["2025-12-31", 5]);
  it("stops at a missing figure and at a break: never a joined line", () => {
    expect(runsOf({ points, breaks: [] }).map((r) => r.map((p) => p.value))).toEqual([[1, 2], [4, 5]]);
    expect(runsOf({ points, breaks: [{ i: 4, accn: "x", why: "renamed", from: "A", to: "B" }] }).map((r) => r.map((p) => p.value))).toEqual([[1, 2], [4], [5]]);
  });
  it("reads companies that close their books on different days as one period, and goes on where only one has it", () => {
    const june = pts(["2024-06-30", 1], ["2025-06-30", 2]);
    const dec = pts(["2023-12-31", 1], ["2024-12-31", 2], ["2025-12-31", 3]);
    expect(within("annual")).toBeGreaterThan(within("quarterly"));
    expect(stopsOf([{ points: june }, { points: dec }], within("annual")).map((t) => new Date(t).toISOString().slice(0, 10))).toEqual(["2024-06-30", "2025-06-30", "2025-12-31"]);
    expect(nearestPoint(dec, day("2024-06-30"), 183)?.end).toBe("2023-12-31");
    expect(nearestPoint(dec, day("2020-06-30"), 183)).toBeNull();
    // The width covers every line's own dates, so none runs over the axis.
    expect(spanOf([{ points: june }, { points: dec }])).toEqual([day("2023-12-31"), day("2025-12-31")]);
    expect(spanOf([])).toEqual([0, 1]);
  });
  it("moves the names at the ends apart, inside the chart", () => {
    expect(spread([10, 12, 50], 8)).toEqual([10, 18, 50]);
    expect(spread([98, 99], 8)).toEqual([92, 100]);
  });
});

describe("how a figure reads", () => {
  it("by its unit, in either language", () => {
    expect([fmtUnit(331_840_000_000, "usd", "en"), fmtUnit(-3.456, "perShare", "en"), fmtUnit(0.2593, "pct", "en"), fmtUnit(1.024, "x", "en"), fmtUnit(null, "usd", "en")]).toEqual(["$331.84B", "−$3.46", "25.9%", "1.02×", "—"]);
  });
  it("changes carry their sign, and a report's whole percentage stays whole", () => {
    expect(fmtLine("kpi:azure-revenue", 0.41, "pct", "values", "en")).toBe("+41%");
    expect(fmtLine("kpi:cases", 0.015, "pct", "values", "en")).toBe("+1.5%");
    expect(fmtLine("revenueGrowth", 0.12, "pct", "values", "en")).toBe("+12.0%");
    expect(fmtLine("operatingMargin", 0.12, "pct", "values", "en")).toBe("12.0%");
    expect([isChange("revenue", "pct", "growth"), isChange("revenue", "pct", "common"), isChange("roic", "pct", "growth")]).toEqual([true, false, false]);
  });
  it("ticks show no more digits than their step needs", () => {
    expect([fmtTick(4e11, "usd", "en", 1e11), fmtTick(2.5e9, "usd", "en", 2.5e9), fmtTick(0, "usd", "en", 1), fmtTick(0.25, "pct", "en", 0.05), fmtTick(1.5, "x", "en", 0.5)]).toEqual(["$400B", "$2.5B", "$0", "25%", "1.5×"]);
  });
});
