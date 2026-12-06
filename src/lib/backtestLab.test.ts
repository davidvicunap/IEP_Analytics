import { describe, expect, it } from "vitest";
import { alignSeries, benchmarkOver, DEFAULTS, gridOf, parseSettings, ruleOf, settingsProblem, STALE_DAYS, underwater, warmup, writeSettings, type Daily } from "./backtestLab";
import { yearsBetween } from "./quant";

const days = (n: number, from = 0, price = (i: number) => 10 + i): Daily[] =>
  Array.from({ length: n }, (_, i) => ({ time: new Date(Date.UTC(2024, 0, 1 + from + i)).toISOString().slice(0, 10), open: price(from + i), close: price(from + i) + 0.5 }));

describe("settings in the address", () => {
  it("keeps only what differs from the defaults, and reads it back", () => {
    expect(writeSettings(DEFAULTS)).toBe("");
    const s = { ...DEFAULTS, universe: "screen" as const, screen: "Quality", rule: "momentum" as const, look: 126 as const, top: 3, stop: 8, fee: 0, slip: 10 };
    const q = writeSettings(s);
    expect(q).toBe("u=screen&sc=Quality&r=momentum&look=126&top=3&stop=8&fee=0&slip=10");
    expect(parseSettings(new URLSearchParams(q))).toEqual(s);
  });

  it("leaves out the settings of other rules", () => {
    expect(writeSettings({ ...DEFAULTS, rule: "rsi", fast: 10, below: 25 })).toBe("r=rsi&below=25");
  });

  it("ignores what's out of range or unknown", () => {
    const s = parseSettings(new URLSearchParams("u=crypto&r=magic&fast=1&slow=301&period=2.5&stop=0&capital=500&top=7&take=40"));
    expect(s).toEqual({ ...DEFAULTS, top: 7, take: 40 });
  });

  it("names a pair that can't go together", () => {
    expect(settingsProblem({ ...DEFAULTS, fast: 200, slow: 200 })).toBe("fastSlow");
    expect(settingsProblem({ ...DEFAULTS, rule: "rsi", below: 70, above: 30 })).toBe("belowAbove");
    expect(settingsProblem(DEFAULTS)).toBeNull();
  });
});

describe("rules and their settings", () => {
  it("turns settings into the engine's rule", () => {
    expect(ruleOf(DEFAULTS, 10)).toEqual({ kind: "ma", fast: 50, slow: 200 });
    // Holding the top 5 of 3 companies is holding all 3.
    expect(ruleOf({ ...DEFAULTS, rule: "momentum" }, 3)).toEqual({ kind: "momentum", lookback: 252, top: 3, every: 21 });
    expect(warmup({ kind: "breakout", entry: 20, exit: 55 })).toBe(55);
    expect(warmup({ kind: "rsi", period: 14, below: 30, above: 70 })).toBe(15);
  });

  it("gives walk-forward a small grid of each kind", () => {
    expect(gridOf("ma", 10)).toHaveLength(6);
    expect(gridOf("rsi", 10)).toHaveLength(9);
    expect(gridOf("breakout", 10)).toHaveLength(5);
    // Top 1, 3 and 5 of 6 companies, over 6 and 12 months.
    expect(gridOf("momentum", 6).map((r) => (r.kind === "momentum" ? [r.lookback, r.top] : null))).toEqual([
      [126, 1],
      [126, 3],
      [126, 5],
      [252, 1],
      [252, 3],
      [252, 5],
    ]);
    expect(gridOf("ma", 10).every((r) => r.kind === "ma" && r.fast < r.slow)).toBe(true);
  });
});

describe("prices on one calendar", () => {
  it("lines companies up, with gaps where one has no bar, and SPY's closes", () => {
    const a = days(5);
    const b = days(5).filter((_, i) => i !== 2);
    const out = alignSeries(
      [
        { symbol: "KO", days: a },
        { symbol: "JPM", days: b },
      ],
      days(5, 0, () => 400.123456),
    );
    expect(out.dates).toEqual(a.map((d) => d.time));
    expect(out.companies[1].close).toEqual([10.5, 11.5, null, 13.5, 14.5]);
    expect(out.spy).toEqual(new Array(5).fill(400.6235)); // rounded to 4 decimals
    expect(out.leftOut).toEqual([]);
  });

  it("ends on the last day every company has, and leaves out one that stopped long before", () => {
    const fresh = days(100);
    const shorter = days(97);
    const stale = days(100 - STALE_DAYS - 2);
    const out = alignSeries(
      [
        { symbol: "MSFT", days: fresh },
        { symbol: "NVDA", days: shorter },
        { symbol: "ORCL", days: stale },
      ],
      null,
    );
    expect(out.companies.map((c) => c.symbol)).toEqual(["MSFT", "NVDA"]);
    expect(out.dates.at(-1)).toBe(shorter.at(-1)!.time);
    expect(out.leftOut).toEqual([{ symbol: "ORCL", reason: "stale", through: stale.at(-1)!.time }]);
    expect(out.spy).toBeNull();
  });

  it("starts with the first company that has prices", () => {
    const out = alignSeries([{ symbol: "KO", days: days(3, 5) }, { symbol: "JPM", days: [] }], null);
    expect(out.dates[0]).toBe(days(1, 5)[0].time);
    expect(out.companies).toHaveLength(1);
  });
});

describe("SPY over the same days", () => {
  const dates = ["2024-01-02", "2024-01-03", "2024-01-04", "2025-01-02"];
  it("buys at the first close and holds, carrying the last close over a missing day", () => {
    const b = benchmarkOver(dates, [400, 440, null, 484], 0, 3, 1_000)!;
    expect(b.equity).toEqual([1_000, 1_100, 1_100, 1_210]);
    expect(b.totalReturn).toBeCloseTo(0.21, 12);
    expect(b.cagr.ok && b.cagr.value).toBeCloseTo(1.21 ** (1 / yearsBetween(dates[0], dates[3])) - 1, 12);
    expect(b.maxDrawdown.ok && b.maxDrawdown.value.depth).toBe(0);
  });

  it("starts from the last close before the first day when SPY has none that day", () => {
    expect(benchmarkOver(dates, [400, null, 420, 440], 1, 3, 100)!.equity).toEqual([100, 105, 110]);
    expect(benchmarkOver(dates, [null, null, 420, 440], 1, 3, 100)).toBeNull();
  });

  it("measures how far below its peak each value is", () => {
    expect(underwater([100, 120, 90, 120, 130])).toEqual([0, 0, -0.25, 0, 0]);
  });
});
