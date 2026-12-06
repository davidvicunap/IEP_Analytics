import { describe, expect, it } from "vitest";
import { closeOn, flowsOf, groupWeights, summarize, topSlices } from "./dashboard";
import { book, type Trade } from "./trades";

const trade = (t: Partial<Trade> & Pick<Trade, "symbol" | "side" | "date" | "shares" | "price">): Trade => ({ id: `${t.symbol}${t.date}${t.side}`, fees: 0, stop: null, note: "", createdAt: `${t.date}T15:00:00Z`, ...t });

describe("money in and out", () => {
  it("a buy puts in what it cost with fees; a sale takes out its proceeds after fees", () => {
    expect(flowsOf([trade({ symbol: "KO", side: "buy", date: "2026-01-05", shares: 10, price: 60, fees: 1 }), trade({ symbol: "KO", side: "sell", date: "2026-03-02", shares: 4, price: 70, fees: 1 })])).toEqual([
      { date: "2026-01-05", amount: 601 },
      { date: "2026-03-02", amount: -279 },
    ]);
  });
  it("a benchmark's close on a date, or the last one before it", () => {
    const at = closeOn([{ time: "2026-01-02", close: 10 }, { time: "2026-01-05", close: 11 }, { time: "2026-01-06", close: 12 }]);
    expect([at("2026-01-01"), at("2026-01-02"), at("2026-01-04"), at("2026-01-06"), at("2026-02-01")]).toEqual([null, 10, 10, 12, 12]);
  });
});

describe("the summary", () => {
  const trades = [
    trade({ symbol: "KO", side: "buy", date: "2026-01-05", shares: 10, price: 60, fees: 1 }),
    trade({ symbol: "MSFT", side: "buy", date: "2026-02-02", shares: 2, price: 400 }),
    trade({ symbol: "KO", side: "sell", date: "2026-03-02", shares: 4, price: 70, fees: 1 }),
    trade({ symbol: "MSFT", side: "buy", date: "2026-12-04", shares: 1, price: 410 }), // today
  ];
  const b = book(trades);
  const prices: Record<string, { price: number; change: number }> = { KO: { price: 68, change: 2 }, MSFT: { price: 420, change: -5 } };

  it("value, the day's move (today's buy from its price), the result since the first trade, the weights", () => {
    const s = summarize({ lots: b.open, trades, oversold: false, price: (x) => prices[x] ?? null, today: "2026-12-04" });
    // KO 6 × 68 = 408; MSFT 3 × 420 = 1,260; total 1,668.
    expect(s.value).toBeCloseTo(1668, 9);
    // KO 6 × 2 = 12; MSFT 2 × −5 = −10 and 1 × (420 − 410) = 10: +12 on a base of 6 × 66 + 2 × 425 + 410 = 1,656.
    expect(s.day!.change).toBeCloseTo(12, 9);
    expect(s.day!.pct).toBeCloseTo(12 / 1656, 12);
    // In 601 + 800 + 410 = 1,811; out 279; result 1,668 + 279 − 1,811 = 136.
    expect(s.result).toMatchObject({ invested: 1811, withdrawn: 279 });
    expect(s.result!.result).toBeCloseTo(136, 9);
    expect(s.result!.ret).toBeCloseTo(136 / 1811, 12);
    expect(s.since).toBe("2026-01-05");
    expect(s.positions.map((p) => [p.key, +p.weight.toFixed(4)])).toEqual([["MSFT", 0.7554], ["KO", 0.2446]]);
  });

  it("a holding without a price is named and left out; no result is claimed then, nor for a record that sells what it never bought", () => {
    const s = summarize({ lots: b.open, trades, oversold: false, price: (x) => (x === "KO" ? prices.KO : null), today: "2026-12-04" });
    expect(s.unpriced).toEqual(["MSFT"]);
    expect(s.value).toBeCloseTo(408, 9);
    expect(s.result).toBeNull();
    expect(summarize({ lots: b.open, trades, oversold: true, price: (x) => prices[x], today: "2026-12-04" }).result).toBeNull();
    expect(summarize({ lots: [], trades: [], oversold: false, price: () => null, today: "2026-12-04" })).toMatchObject({ value: 0, day: null, result: null, since: null, positions: [] });
  });
});

describe("allocation", () => {
  const positions = [
    { key: "MSFT", value: 500, weight: 0.5 },
    { key: "ORCL", value: 200, weight: 0.2 },
    { key: "KO", value: 200, weight: 0.2 },
    { key: "ZZZ", value: 100, weight: 0.1 },
  ];
  it("by industry: summed, largest first, the unknown last", () => {
    const sic: Record<string, string> = { MSFT: "7372", ORCL: "7372", KO: "2086" };
    expect(groupWeights(positions, (s) => sic[s] ?? null)).toEqual([
      { key: "7372", value: 700, weight: 0.7 },
      { key: "2086", value: 200, weight: 0.2 },
      { key: "", value: 100, weight: 0.1 },
    ]);
  });
  it("at most n slices, the rest as one", () => {
    expect(topSlices(positions, 3).map((w) => [w.key, w.value])).toEqual([["MSFT", 500], ["ORCL", 200], [null, 300]]);
    expect(topSlices(positions, 4)).toHaveLength(4);
  });
});
