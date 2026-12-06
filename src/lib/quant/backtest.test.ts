import { describe, expect, it } from "vitest";
import { metrics, priorExtreme, simulate, strategyOf, walkForward, type Costs, type Market, type Rule, type Run, type Strategy } from "./backtest";
import { seeded } from "./montecarlo";
import type { Q } from "./result";
import { yearsBetween } from "./returns";

const NO_COSTS: Costs = { fixed: 0, bps: 0, slippageBps: 0 };
const NO_EXITS = { stopLoss: null, takeProfit: null };
const dates = (n: number) => Array.from({ length: n }, (_, i) => new Date(Date.UTC(2024, 0, 2 + i)).toISOString().slice(0, 10));
const market = (symbols: string[], open: (number | null)[][], close: (number | null)[][]): Market => ({ dates: dates(close[0].length), symbols, open, close });
/** Opens at the previous close (the first at its own close): fills are easy to follow. */
const gapless = (close: number[]) => close.map((_, i) => close[Math.max(0, i - 1)]);
const value = <T>(q: Q<T>): T => {
  if (!q.ok) throw new Error(q.reason);
  return q.value;
};

describe("a trade worked by hand", () => {
  // Buy half the money at the close of day 0, sell everything at the close of day 2: the orders
  // fill at the next opens, with a $1 + 10 bp commission and 20 bp of slippage.
  const m = market(["KO"], [[100, 100, 104, 110]], [[100, 102, 105, 108]]);
  const plan: Strategy = (v) => (v.t === 0 ? [{ company: 0, weight: 0.5, reason: "signal" }] : v.t === 2 ? [{ company: 0, weight: 0, reason: "signal" }] : []);
  const r = value(simulate(m, plan, { capital: 10_000, costs: { fixed: 1, bps: 10, slippageBps: 20 }, exits: NO_EXITS, from: 0, to: 3 }));

  it("fills at the next open, with slippage and commission", () => {
    // Day 1: buy $5,000 at 100 × 1.002 = 100.2 → 49.9002 shares; commission 1 + 0.001 × 5,000 = 6.
    // Cash 10,000 − 5,006 = 4,994. Day 3: sell at 110 × 0.998 = 109.78 → 5,478.0439, less
    // 1 + 0.001 × 5,478.0439 = 6.4780 of commission.
    expect(r.equity[0]).toBe(10_000);
    expect(r.equity[1]).toBeCloseTo(4_994 + (5_000 / 100.2) * 102, 9); // 10,083.8204
    expect(r.equity[2]).toBeCloseTo(10_233.520958083831, 9);
    expect(r.equity[3]).toBeCloseTo(10_465.565868263475, 9);
    expect(r.exposure[3]).toBe(0);
    expect(r.fees).toBeCloseTo(12.47804391217565, 9);
    expect(r.traded).toBeCloseTo(10_478.04391217565, 9);
  });

  it("records the round trip: money out, money back and why", () => {
    expect(r.trips).toHaveLength(1);
    const [trip] = r.trips;
    expect(trip).toMatchObject({ symbol: "KO", entryDate: m.dates[1], exitDate: m.dates[3], reason: "signal" });
    expect(trip.entryPrice).toBeCloseTo(100.2, 12);
    expect(trip.exitPrice).toBeCloseTo(109.78, 12);
    expect(trip.invested).toBeCloseTo(5_006, 9);
    expect(trip.pnl).toBeCloseTo(465.565868263473, 9);
    expect(trip.ret).toBeCloseTo(0.09300157176657471, 12);
  });
});

describe("the highest and lowest of the days before", () => {
  it("match a plain scan, without today's value", () => {
    const rand = seeded(2);
    const xs = Array.from({ length: 200 }, () => Math.round(rand() * 50));
    for (const n of [1, 3, 20]) {
      const hi = priorExtreme(xs, n, 1);
      const lo = priorExtreme(xs, n, -1);
      for (let i = 0; i < xs.length; i++) {
        const before = xs.slice(Math.max(0, i - n), i);
        expect(hi[i]).toBe(i >= n ? Math.max(...before) : null);
        expect(lo[i]).toBe(i >= n ? Math.min(...before) : null);
      }
    }
  });
});

describe("no look-ahead", () => {
  it("fails a rule that asks for tomorrow (the canary)", () => {
    const m = market(["MSFT"], [gapless([10, 11, 12, 13])], [[10, 11, 12, 13]]);
    // Buy today if tomorrow closes higher: a perfect forecast, if the engine let it see tomorrow.
    const peek: Strategy = (v) => ((v.close(0, -1) ?? 0) > (v.close(0) ?? 0) ? [{ company: 0, weight: 1, reason: "signal" }] : []);
    expect(simulate(m, peek, { capital: 1_000, costs: NO_COSTS, exits: NO_EXITS, from: 0, to: 3 })).toEqual({ ok: false, reason: "look_ahead" });
  });

  it("gives the same results up to any day whether or not later days exist", () => {
    // Three random walks; every rule. A result that changed when the future was cut off would
    // mean some calculation used it.
    const rand = seeded(11);
    const walk = () => {
      let p = 50;
      return Array.from({ length: 320 }, () => (p *= 1 + (rand() - 0.5) * 0.06));
    };
    const close = [walk(), walk(), walk()];
    const full = market(["MSFT", "NVDA", "KO"], close.map(gapless), close);
    const rules: Rule[] = [
      { kind: "ma", fast: 10, slow: 40 },
      { kind: "rsi", period: 14, below: 35, above: 60 },
      { kind: "breakout", entry: 20, exit: 10 },
      { kind: "momentum", lookback: 60, top: 1, every: 21 },
    ];
    const o = { capital: 10_000, costs: { fixed: 1, bps: 5, slippageBps: 5 }, exits: { stopLoss: 0.08, takeProfit: 0.25 } };
    for (const rule of rules) {
      const whole = value(simulate(full, rule, { ...o, from: 0, to: 319 }));
      for (const k of [120, 200, 260]) {
        const cut: Market = { ...full, dates: full.dates.slice(0, k + 1), open: full.open.map((r) => r.slice(0, k + 1)), close: full.close.map((r) => r.slice(0, k + 1)) };
        const part = value(simulate(cut, rule, { ...o, from: 0, to: k }));
        expect(part.equity, `${rule.kind} at ${k}`).toEqual(whole.equity.slice(0, k + 1));
      }
      expect(whole.trips.length, `${rule.kind} trades`).toBeGreaterThan(0);
    }
  });
});

describe("the rules", () => {
  const one = { capital: 1_000, costs: NO_COSTS, exits: NO_EXITS };

  it("moving-average cross: the signal at a close trades at the next open", () => {
    const close = [10, 9, 8, 9, 11, 12, 11, 9, 8];
    const open = close.map((_, i) => (i === 0 ? 10 : close[i - 1] + 0.5));
    // 2-day average over the 3-day one: 10 > 9.33 at day 4's close, 10 < 10.67 at day 7's.
    const r = value(simulate(market(["KO"], [open], [close]), { kind: "ma", fast: 2, slow: 3 }, { ...one, from: 0, to: 8 }));
    expect(r.trips).toHaveLength(1);
    expect(r.trips[0]).toMatchObject({ entryDate: dates(9)[5], entryPrice: 11.5, exitDate: dates(9)[8], exitPrice: 9.5, reason: "signal" });
    expect(r.trips[0].ret).toBeCloseTo(9.5 / 11.5 - 1, 12);
    expect(r.equity[8]).toBeCloseTo((1_000 / 11.5) * 9.5, 9);
  });

  it("a stop sells at the next open, and the rule waits for its signal to go away before buying again", () => {
    // Close over its 3-day average, with a 5 % stop: in at day 3's open (11), stopped at day 4's
    // close (10.4 ≤ 11 × 0.95), out at day 5's open. Day 5's signal is still on: no buy. It goes
    // off on day 6 and back on on day 7: in again at day 8's open.
    const close = [10, 10, 11, 12, 10.4, 13, 11, 12.5, 12.6];
    const open = [10, 10, 10.5, 11, 11.8, 10.5, 12.8, 11.2, 12.4];
    const r = value(simulate(market(["JPM"], [open], [close]), { kind: "ma", fast: 1, slow: 3 }, { ...one, exits: { stopLoss: 0.05, takeProfit: null }, from: 0, to: 8 }));
    const d = dates(9);
    expect(r.trips.map((x) => [x.entryDate, x.entryPrice, x.exitDate, x.exitPrice, x.reason])).toEqual([
      [d[3], 11, d[5], 10.5, "stop"],
      [d[8], 12.4, null, null, null],
    ]);
    // The open trip is valued at the last close, without a sale.
    expect(r.trips[1].ret).toBeCloseTo(12.6 / 12.4 - 1, 12);
  });

  it("a take-profit sells once a close is that far above the average fill", () => {
    const close = [10, 10, 11, 12, 13, 12];
    const plan: Strategy = (v) => (v.t === 0 ? [{ company: 0, weight: 1, reason: "signal" }] : []);
    const r = value(simulate(market(["ORCL"], [gapless(close)], [close]), plan, { ...one, exits: { stopLoss: null, takeProfit: 0.2 }, from: 0, to: 5 }));
    // In at 10; 12 ≥ 10 × 1.2 at day 3's close; out at day 4's open, 12.
    expect(r.trips[0]).toMatchObject({ exitDate: dates(6)[4], exitPrice: 12, reason: "target" });
  });

  it("RSI: buys below the low line and sells above the high one", () => {
    // Wilder's 2-day RSI: day 2 falls twice (RSI 0 < 30), so buy at day 3's open; it rises twice,
    // RSI 100 > 70 at day 4's close, so sell at day 5's open.
    const close = [10, 9, 8, 9, 10, 11];
    const r = value(simulate(market(["NVDA"], [gapless(close)], [close]), { kind: "rsi", period: 2, below: 30, above: 70 }, { ...one, from: 0, to: 5 }));
    expect(r.trips.map((x) => [x.entryPrice, x.exitPrice])).toEqual([[8, 10]]);
  });

  it("breakout: buys over the highest close before it, sells under the lowest", () => {
    // Over the 3 closes before it: day 4 (12 > 11), in at day 5's open (12). Under the 2 before
    // it: day 6 (11 < 12), out at day 7's open (11).
    const close = [10, 11, 10, 11, 12, 13, 11, 9, 9];
    const r = value(simulate(market(["MSFT"], [gapless(close)], [close]), { kind: "breakout", entry: 3, exit: 2 }, { ...one, from: 0, to: 8 }));
    expect(r.trips.map((x) => [x.entryDate, x.entryPrice, x.exitDate, x.exitPrice])).toEqual([[dates(9)[5], 12, dates(9)[7], 11]]);
  });

  it("momentum: holds the best return, sells before it buys at each rebalance", () => {
    const close = [
      [10, 11, 12, 13, 13, 13, 13],
      [10, 10, 10, 12, 14, 16, 18],
      [10, 9, 8, 7, 6, 5, 4],
    ];
    const m = market(["MSFT", "NVDA", "KO"], close.map(gapless), close);
    // Day 2: MSFT +20 % over 2 days leads → bought at day 3's open (12). Day 4: NVDA +40 % leads →
    // MSFT sold at day 5's open (13) and NVDA bought with the proceeds at 14.
    const r = value(simulate(m, { kind: "momentum", lookback: 2, top: 1, every: 2 }, { ...one, from: 0, to: 6 }));
    expect(r.trips.map((x) => [x.symbol, x.entryPrice, x.exitPrice, x.reason])).toEqual([
      ["MSFT", 12, 13, "rebalance"],
      ["NVDA", 14, null, null],
    ]);
    expect(r.equity[6]).toBeCloseTo(((1_000 / 12) * 13 * 18) / 14, 9);
  });

  it("splits the money in equal shares across companies for the per-company rules", () => {
    const close = [10, 9, 8, 9, 11, 12, 11, 9, 8];
    const m = market(["KO", "JPM"], [gapless(close), gapless(close)], [close, close]);
    const r = value(simulate(m, { kind: "ma", fast: 2, slow: 3 }, { ...one, from: 0, to: 8 }));
    expect(r.trips.map((x) => x.invested)).toEqual([500, 500]);
  });

  it("skips a company on a day it has no bar, and fills its order on its next one", () => {
    const m = market(["KO"], [[10, null, 12, 13]], [[10, null, 12, 13]]);
    const plan: Strategy = (v) => (v.t === 0 ? [{ company: 0, weight: 1, reason: "signal" }] : []);
    const r = value(simulate(m, plan, { ...one, from: 0, to: 3 }));
    expect(r.trips[0]).toMatchObject({ entryDate: dates(4)[2], entryPrice: 12 });
    // Day 1 has no bar: its value is the last close.
    expect(r.equity[1]).toBe(1_000);
  });

  it("refuses settings it can't run", () => {
    const m = market(["KO"], [[1, 1]], [[1, 1]]);
    const rule: Rule = { kind: "ma", fast: 2, slow: 3 };
    expect(simulate(m, rule, { ...one, from: 1, to: 1 })).toEqual({ ok: false, reason: "invalid_input" });
    expect(simulate(m, rule, { ...one, capital: 0, from: 0, to: 1 })).toEqual({ ok: false, reason: "invalid_input" });
    expect(simulate(m, rule, { ...one, costs: { ...NO_COSTS, bps: -1 }, from: 0, to: 1 })).toEqual({ ok: false, reason: "invalid_input" });
    expect(simulate({ ...m, close: [[1]] }, rule, { ...one, from: 0, to: 1 })).toEqual({ ok: false, reason: "length_mismatch" });
    expect(strategyOf(rule)).toBeTypeOf("function");
  });
});

describe("the figures", () => {
  it("reads a run: return, drawdown, trips, exposure and turnover", () => {
    const run: Run = {
      dates: ["2024-01-02", "2024-07-02", "2025-01-02", "2026-01-02"],
      equity: [100, 110, 99, 121],
      exposure: [0, 1, 0.5, 0.5],
      trips: [
        { symbol: "KO", entryDate: "2024-01-03", entryPrice: 1, exitDate: "2024-03-01", exitPrice: 1, invested: 50, pnl: 10, ret: 0.2, reason: "signal" },
        { symbol: "KO", entryDate: "2024-04-01", entryPrice: 1, exitDate: "2024-05-01", exitPrice: 1, invested: 50, pnl: -5, ret: -0.1, reason: "stop" },
        { symbol: "KO", entryDate: "2024-06-03", entryPrice: 1, exitDate: "2024-08-01", exitPrice: 1, invested: 50, pnl: 20, ret: 0.4, reason: "signal" },
        { symbol: "JPM", entryDate: "2025-06-02", entryPrice: 1, exitDate: null, exitPrice: null, invested: 50, pnl: 3, ret: 0.06, reason: null },
      ],
      traded: 430.5,
      fees: 2,
    };
    const f = metrics(run);
    expect(f.totalReturn).toBeCloseTo(0.21, 12);
    // 731 days (2024 is a leap year) ÷ 365.25: 1.21^(1 ÷ 2.0014) − 1 ≈ 9.99 % a year.
    const years = yearsBetween(run.dates[0], run.dates[3]);
    expect(years).toBeCloseTo(731 / 365.25, 12);
    expect(value(f.cagr)).toBeCloseTo(1.21 ** (1 / years) - 1, 12);
    expect(value(f.maxDrawdown).depth).toBeCloseTo(0.1, 12);
    expect(value(f.winRate)).toBeCloseTo(2 / 3, 12);
    expect(value(f.avgWin)).toBeCloseTo(0.3, 12);
    expect(value(f.avgLoss)).toBeCloseTo(-0.1, 12);
    expect(f.exposure).toBe(0.5);
    // Half of 430.5 traded ÷ 107.5 on average ÷ the years.
    expect(value(f.turnover)).toBeCloseTo(430.5 / 2 / 107.5 / years, 12);
    expect([f.closedTrips, f.openTrips]).toEqual([3, 1]);
  });
});

describe("walk-forward", () => {
  const rand = seeded(5);
  const walk = (drift: number) => {
    let p = 40;
    return Array.from({ length: 300 }, () => (p *= 1 + drift + (rand() - 0.5) * 0.05));
  };
  const close = [walk(0.001), walk(0), walk(-0.0005)];
  const m = market(["MSFT", "NVDA", "KO"], close.map(gapless), close);
  const grid: Rule[] = [
    { kind: "ma", fast: 5, slow: 20 },
    { kind: "ma", fast: 10, slow: 50 },
    { kind: "ma", fast: 20, slow: 60 },
  ];
  const o = { capital: 10_000, costs: { fixed: 1, bps: 5, slippageBps: 5 }, exits: NO_EXITS, inSample: 100, outOfSample: 50 };
  const wf = value(walkForward(m, grid, o));

  it("rolls in-sample and out-of-sample windows forward", () => {
    expect(wf.windows.map((w) => [w.inFrom, w.inTo, w.outFrom, w.outTo])).toEqual(
      [0, 50, 100, 150].map((s) => [m.dates[s], m.dates[s + 99], m.dates[s + 100], m.dates[s + 149]]),
    );
    // The result covers the out-of-sample days only (from the close before the first one).
    expect(wf.run.dates[0]).toBe(m.dates[99]);
    expect(wf.run.dates.at(-1)).toBe(m.dates[299]);
  });

  it("chooses each window's settings by their in-sample Sharpe ratio alone", () => {
    for (const [k, w] of wf.windows.entries()) {
      const from = k * 50;
      const scores = grid.map((rule) => {
        const s = metrics(value(simulate(m, rule, { ...o, from, to: from + 99 }))).sharpe;
        return s.ok ? s.value : -Infinity;
      });
      expect(w.chosen).toBe(grid[scores.indexOf(Math.max(...scores))]);
    }
  });

  it("doesn't let later days change an earlier window's choice", () => {
    // Replace everything after day 149 (the end of the second in-sample window).
    const other = seeded(99);
    const changed: Market = { ...m, close: m.close.map((r) => r.map((x, i) => (i > 149 ? x! * (0.5 + other()) : x))) };
    changed.open = changed.close.map((r) => gapless(r as number[]));
    const again = value(walkForward(changed, grid, o));
    expect(again.windows.slice(0, 2).map((w) => w.chosen)).toEqual(wf.windows.slice(0, 2).map((w) => w.chosen));
  });

  it("chains the windows' out-of-sample returns into the whole", () => {
    const chained = wf.windows.reduce((g, w) => g * (1 + w.outReturn), 1) - 1;
    expect(chained).toBeCloseTo(wf.run.equity.at(-1)! / wf.run.equity[0] - 1, 10);
  });

  it("needs room for one window", () => {
    expect(walkForward(m, grid, { ...o, inSample: 280 })).toEqual({ ok: false, reason: "too_short" });
    expect(walkForward(m, [], o)).toEqual({ ok: false, reason: "empty" });
  });
});
