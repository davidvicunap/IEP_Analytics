import { describe, expect, it } from "vitest";
import ref from "./__fixtures__/quant-reference.json";
import { buildRisk, yearsBefore, type Close, type RiskInput, type RiskReport } from "./portfolioRisk";
import type { Trade } from "./trades";

// Market days (weekdays) from Monday 5 January 2026, one per reference price.
function marketDays(n: number, from = "2026-01-05"): string[] {
  const out: string[] = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); out.length < n; t += 86_400_000) {
    const d = new Date(t);
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) out.push(d.toISOString().slice(0, 10));
  }
  return out;
}
const { asset, benchmark } = ref.series;
const third = ref.portfolio.third;
const DAYS = marketDays(asset.length);
const series = (closes: readonly number[], from = 0): Close[] => closes.slice(from).map((close, i) => ({ time: DAYS[i + from], close }));
const qqq = benchmark.map((c, i) => c * (1 + 0.0004 * Math.sin(i)));
const base = new Map<string, readonly Close[]>([
  ["MSFT", series(asset)],
  ["KO", series(benchmark)],
  ["JPM", series(third)],
  ["SPY", series(benchmark)],
  ["QQQ", series(qqq)],
]);
const report = (input: Partial<RiskInput>): RiskReport => {
  const a = buildRisk({ basis: "holdings", years: 1, positions: [], series: base, ...input });
  if (a.kind !== "report") throw new Error(`no report: ${JSON.stringify(a)}`);
  return a.report;
};
const must = <T>(q: { ok: true; value: T } | { ok: false; reason: string }): T => {
  if (!q.ok) throw new Error(q.reason);
  return q.value;
};

describe("portfolio risk against the reference portfolio (scripts/reference/quant_reference.py)", () => {
  // Shares that make the weights at the last close 50 %, 20 % and 30 %, as in the reference.
  const K = 100_000;
  const last = (s: readonly number[]) => s[s.length - 1];
  const positions = [
    { symbol: "MSFT", shares: (0.5 * K) / last(asset) },
    { symbol: "KO", shares: (0.2 * K) / last(benchmark) },
    { symbol: "JPM", shares: (0.3 * K) / last(third) },
  ];
  const r = report({ positions });
  const P = ref.portfolio;

  it("weights by value at the last close, largest first", () => {
    expect(r.holdings.map((h) => h.symbol)).toEqual(["MSFT", "JPM", "KO"]);
    expect(r.holdings.map((h) => h.weight)).toEqual([expect.closeTo(0.5, 12), expect.closeTo(0.3, 12), expect.closeTo(0.2, 12)]);
    expect(r.value).toBeCloseTo(K, 6);
    expect(r.window).toEqual({ from: DAYS[0], to: DAYS.at(-1), returns: 160, requestedFrom: yearsBefore(DAYS.at(-1)!, 1) });
  });

  it("volatility, beta against SPY, share of risk, 10-day losses and drawdown match", () => {
    expect(must(r.volatility)).toBeCloseTo(P.volatility, 11);
    expect(must(r.beta)).toBeCloseTo(P.betaToBenchmark, 10);
    const byName = Object.fromEntries(r.holdings.map((h) => [h.symbol, h.riskShare]));
    expect([byName.MSFT, byName.KO, byName.JPM]).toEqual(P.riskShares.map((s) => expect.closeTo(s, 10)));
    const ten = r.losses.find((l) => l.horizon === 10)!;
    expect(must(ten.historical).var).toBeCloseTo(P.h10.historicalVaR95, 12);
    expect(must(ten.historical).cvar).toBeCloseTo(P.h10.historicalCVaR95, 12);
    const dd = must(r.drawdown);
    expect(dd.depth).toBeCloseTo(P.maxDrawdown.depth, 11);
    expect([dd.peak, dd.trough, dd.recovery]).toEqual([DAYS[P.maxDrawdown.peak], DAYS[P.maxDrawdown.trough], DAYS[P.maxDrawdown.recovery!]]);
  });

  it("a holding's own beta: the SPY-shaped one is 1", () => {
    expect(r.holdings.find((h) => h.symbol === "KO")!.beta).toBeCloseTo(1, 12);
  });

  it("a correlation matrix in the holdings' order, 1 on the diagonal", () => {
    expect(r.correlation!.symbols).toEqual(["MSFT", "JPM", "KO"]);
    r.correlation!.matrix.forEach((row, i) => expect(row[i]).toBeCloseTo(1, 12));
    expect(r.correlation!.matrix[0][2]).toBeCloseTo(r.correlation!.matrix[2][0]!, 14);
  });

  it("a year of bootstrap paths, read every month", () => {
    const mc = must(r.monteCarlo);
    expect(mc.paths).toBe(5000);
    expect(mc.bands.map((b) => b.step).at(-1)).toBe(252);
    expect(mc.lossChances.map((l) => l.loss)).toEqual([0, 0.1, 0.2, 0.3]);
  });
});

describe("coins trade every day", () => {
  // The reference closes on consecutive calendar days, weekends included.
  const calendar = asset.map((_, i) => new Date(Date.parse("2026-01-05T00:00:00Z") + i * 86_400_000).toISOString().slice(0, 10));
  const coinSeries = (closes: readonly number[]): Close[] => closes.map((close, i) => ({ time: calendar[i], close }));
  const coins = new Map<string, readonly Close[]>([...base, ["BTCUSD", coinSeries(asset)], ["ETHUSD", coinSeries(third)]]);
  const stockVol = must(report({ basis: "followed", positions: [{ symbol: "MSFT", shares: null }] }).volatility);

  it("annualizes over 365 days and reads the year ahead in months of 30 days when every holding is a coin", () => {
    const r = report({ basis: "followed", positions: [{ symbol: "BTCUSD", shares: null }], series: coins });
    expect(r.calendar).toEqual({ year: 365, month: 30 });
    // The same daily returns as MSFT's, so only the year changes.
    expect(must(r.volatility)).toBeCloseTo(stockVol * Math.sqrt(365 / 252), 12);
    const mc = must(r.monteCarlo);
    expect(mc.bands.map((b) => b.step)).toEqual(Array.from({ length: 12 }, (_, i) => 30 * (i + 1)));
  });

  it("measures a coin's beta on the market's days: its weekend counts in the move from Friday to Monday", () => {
    // On market days the coin closes where SPY does; on weekends it wanders and comes back.
    const days: Close[] = [];
    const spy = new Map(base.get("SPY")!.map((d) => [d.time, d.close]));
    let friday = benchmark[0];
    for (let t = Date.parse(`${DAYS[0]}T00:00:00Z`); t <= Date.parse(`${DAYS.at(-1)}T00:00:00Z`); t += 86_400_000) {
      const time = new Date(t).toISOString().slice(0, 10);
      const dow = new Date(t).getUTCDay();
      if (spy.has(time)) friday = spy.get(time)!;
      days.push({ time, close: dow === 6 ? friday * 1.05 : dow === 0 ? friday * 0.97 : spy.get(time)! });
    }
    const r = report({ basis: "followed", positions: [{ symbol: "BTCUSD", shares: null }], series: new Map([...base, ["BTCUSD", days]]) });
    expect(r.calendar.year).toBe(365);
    expect(must(r.beta)).toBeCloseTo(1, 12);
    expect(r.holdings[0].beta).toBeCloseTo(1, 12);
    // The weekend's wander is still in its volatility.
    expect(must(r.volatility)).toBeGreaterThan(stockVol);
  });

  it("keeps the market's year when coins and stocks share the market days", () => {
    const r = report({ basis: "followed", positions: [{ symbol: "BTCUSD", shares: null }, { symbol: "KO", shares: null }], series: coins });
    expect(r.calendar).toEqual({ year: 252, month: 21 });
    // Only the days both have: the weekdays among the coin's days.
    expect(r.window.from).toBe("2026-01-05");
    expect(must(r.monteCarlo).bands.at(-1)!.step).toBe(252);
  });
});

describe("the time-weighted return of your record", () => {
  const trades: Trade[] = (ref.timeWeighted.trades as [number, string, "buy" | "sell", number, number, number][]).map(([day, sym, side, shares, price, fees], i) => ({
    id: String(i),
    symbol: sym === "A" ? "MSFT" : "JPM",
    side,
    date: DAYS[day],
    shares,
    price,
    fees,
    stop: null,
    note: "",
    createdAt: `2026-01-01T00:00:${String(i).padStart(2, "0")}Z`,
  }));

  it("agrees with the reference, and sets SPY and QQQ against the same days", () => {
    // Still holding something at the end isn't needed: the reference sells out on day 150.
    const r = report({ positions: [{ symbol: "KO", shares: 1 }], record: { trades, splits: [] } });
    const twr = must(r.timeWeighted!);
    expect(twr.portfolio).toBeCloseTo(ref.timeWeighted.total, 12);
    expect(twr.from).toBe(DAYS[0]);
    expect(twr.annualized).toBeNull(); // under a year
    expect(twr.compare[0]).toEqual({ symbol: "SPY", ret: expect.closeTo(benchmark.at(-1)! / benchmark[0] - 1, 14), annualized: null });
    expect(twr.compare[1].symbol).toBe("QQQ");
  });

  it("is the same when the shares were bought before a split", () => {
    // A 2-for-1 split on day 50: the stored closes are in today's terms, the trades in the old ones.
    const before = trades.filter((t) => t.date < DAYS[50]).map((t) => (t.symbol === "MSFT" ? { ...t, shares: t.shares / 2, price: t.price * 2 } : t));
    const after = trades.filter((t) => t.date >= DAYS[50]);
    const split = report({ positions: [{ symbol: "KO", shares: 1 }], record: { trades: [...before, ...after], splits: [{ symbol: "MSFT", ratio: 2, date: DAYS[50] }] } });
    expect(must(split.timeWeighted!).portfolio).toBeCloseTo(ref.timeWeighted.total, 12);
  });

  it("counts what you held at the look-back's start as money put in that day", () => {
    // A buy long before the window, nothing after: the return is the price change inside it.
    const long = marketDays(400, "2025-01-06");
    const closes = long.map((_, i) => 100 * (1 + 0.001) ** i);
    const s = new Map<string, readonly Close[]>([
      ["MSFT", long.map((time, i) => ({ time, close: closes[i] }))],
      ["SPY", long.map((time) => ({ time, close: 500 }))],
      ["QQQ", long.map((time) => ({ time, close: 400 }))],
    ]);
    const buy: Trade = { id: "1", symbol: "MSFT", side: "buy", date: long[0], shares: 3, price: 100, fees: 0, stop: null, note: "", createdAt: "x" };
    const a = buildRisk({ basis: "holdings", years: 1, positions: [{ symbol: "MSFT", shares: 3 }], series: s, record: { trades: [buy], splits: [] } });
    if (a.kind !== "report") throw new Error(a.kind);
    const twr = must(a.report.timeWeighted!);
    const from = a.report.window.requestedFrom;
    const i0 = long.findIndex((d) => d >= from);
    expect(twr.from).toBe(long[i0]);
    expect(twr.portfolio).toBeCloseTo(closes.at(-1)! / closes[i0 - 1] - 1, 12);
    expect(twr.compare[0].ret).toBe(0);
  });

  it("refuses a record that sells shares it never bought", () => {
    const bad: Trade = { ...trades[0], id: "x", side: "sell", shares: 999, date: DAYS[5] };
    const r = report({ positions: [{ symbol: "KO", shares: 1 }], record: { trades: [trades[0], bad], splits: [] } });
    expect(r.timeWeighted).toEqual({ ok: false, reason: "invalid_input" });
  });

  it("an equal-weight list has none", () => {
    expect(report({ basis: "followed", positions: [{ symbol: "KO", shares: null }, { symbol: "JPM", shares: null }] }).timeWeighted).toBeNull();
  });
});

describe("what a report rests on", () => {
  it("a list at equal weights", () => {
    const r = report({ basis: "followed", positions: ["MSFT", "KO", "JPM", "MSFT"].map((symbol) => ({ symbol, shares: null })) });
    expect(r.holdings.map((h) => h.weight)).toEqual([1 / 3, 1 / 3, 1 / 3]);
    expect(r.value).toBeNull();
  });

  it("a short history cuts every figure to its days, and is named", () => {
    const s = new Map(base);
    s.set("NVDA", series(asset.map((x) => x * 1.1), 100));
    const r = report({ positions: [{ symbol: "MSFT", shares: 10 }, { symbol: "NVDA", shares: 10 }], series: s });
    expect(r.window.from).toBe(DAYS[100]); // the window starts where the newest history does
    expect(r.window.returns).toBe(60);
    expect(r.holdings.find((h) => h.symbol === "NVDA")).toMatchObject({ short: true, since: DAYS[100] });
    // The fixture's 161 days are under a year, so MSFT's history is short of a 1-year look-back too.
    expect(r.holdings.find((h) => h.symbol === "MSFT")!.short).toBe(true);
  });

  it("too few shared days: says which history is the newest", () => {
    const s = new Map(base);
    s.set("NVDA", series(asset, 120));
    expect(buildRisk({ basis: "holdings", years: 1, positions: [{ symbol: "MSFT", shares: 1 }, { symbol: "NVDA", shares: 1 }], series: s })).toEqual({
      kind: "too_short",
      returns: 40,
      newest: { symbol: "NVDA", since: DAYS[120] },
      leftOut: [],
    });
  });

  it("a holding without prices is left out and named; the rest still count", () => {
    const r = report({ positions: [{ symbol: "MSFT", shares: 1 }, { symbol: "ORCL", shares: 5 }], leftOut: [{ symbol: "ORCL", reason: "not_stored" }] });
    expect(r.holdings.map((h) => h.symbol)).toEqual(["MSFT"]);
    expect(r.leftOut).toEqual([{ symbol: "ORCL", reason: "not_stored" }]);
    expect(r.correlation).toBeNull(); // one holding
    expect(r.holdings[0].riskShare).toBeCloseTo(1, 14);
  });

  it("nothing to analyse", () => {
    expect(buildRisk({ basis: "holdings", years: 1, positions: [], series: base })).toEqual({ kind: "none", why: "empty", leftOut: [] });
    expect(buildRisk({ basis: "holdings", years: 1, positions: [{ symbol: "ORCL", shares: 1 }], series: base })).toEqual({ kind: "none", why: "no_prices", leftOut: [{ symbol: "ORCL", reason: "no_history" }] });
  });

  it("without SPY's closes the betas say so and the rest stands", () => {
    const s = new Map(base);
    s.delete("SPY");
    const a = buildRisk({ basis: "holdings", years: 1, positions: [{ symbol: "MSFT", shares: 1 }, { symbol: "KO", shares: 1 }], series: s });
    if (a.kind !== "report") throw new Error(a.kind);
    expect(a.report.beta).toEqual({ ok: false, reason: "missing_price" });
    expect(a.report.holdings.every((h) => h.beta === null)).toBe(true);
    expect(a.report.volatility.ok).toBe(true);
  });

  it("a year back from a leap day is the 28th", () => {
    expect(yearsBefore("2028-02-29", 1)).toBe("2027-02-28");
    expect(yearsBefore("2026-12-04", 3)).toBe("2023-12-04");
  });
});
