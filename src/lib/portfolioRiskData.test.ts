import { describe, expect, it } from "vitest";
import { memoryDaily, type HistoryDeps, type PriceSource } from "./dailyPricesData";
import { getPortfolioRisk } from "./portfolioRiskData";
import type { Split } from "./splits";
import type { Candle } from "./types";
import type { Trade } from "./trades";

// 120 weekdays of closes that wiggle, so every figure has something to measure.
const DAYS: string[] = [];
for (let t = Date.parse("2026-06-01T00:00:00Z"); DAYS.length < 120; t += 86_400_000) {
  const d = new Date(t);
  if (d.getUTCDay() % 6 !== 0) DAYS.push(d.toISOString().slice(0, 10));
}
const wiggle = (base: number, k: number) => DAYS.map((time, i): Candle => {
  const close = base * (1 + 0.01 * Math.sin(i * k) + 0.0005 * i);
  return { time, open: close, high: close, low: close, close, volume: 1 };
});
const write = (d: HistoryDeps, symbol: string, rows: Candle[]) =>
  d.store.write(symbol, { source: "demo", rows, fetchedAt: "2026-11-20T23:00:00Z", covers: DAYS.at(-1)!, replace: true, rescale: null });

function deps(calls: string[], splits: Split[] = []): HistoryDeps {
  const source: PriceSource = {
    name: "demo",
    history: async (symbol) => {
      calls.push(symbol);
      return { ok: true, data: wiggle(80, 0.7), fetchedAt: "2026-11-21T23:00:00Z" };
    },
  };
  return { store: memoryDaily(), source, splits: async (s) => splits.filter((x) => x.symbol === s), now: () => new Date(`${DAYS.at(-1)}T23:00:00Z`) };
}
const trade = (symbol: string, side: "buy" | "sell", date: string, shares: number, price: number): Trade => ({ id: `${symbol}${date}${side}`, symbol, side, date, shares, price, fees: 0, stop: null, note: "", createdAt: date });

describe("portfolio risk's reads", () => {
  it("holdings from your record; stored series cost nothing; a first fill goes to holdings before the funds", async () => {
    const calls: string[] = [];
    const d = deps(calls);
    for (const [s, k] of [["MSFT", 0.3], ["SPY", 0.2], ["QQQ", 0.25]] as const) await write(d, s, wiggle(100, k));
    const trades = [trade("MSFT", "buy", DAYS[0], 10, 100), trade("KO", "buy", DAYS[3], 20, 60), trade("JPM", "buy", DAYS[5], 5, 200), trade("JPM", "sell", DAYS[9], 5, 205)];
    const { answer, asOf } = await getPortfolioRisk({ basis: "holdings", years: 1, trades }, d, 1);
    // KO has no stored series and takes the one first fill; JPM is sold, so it isn't a holding.
    expect(calls).toEqual(["KO"]);
    expect(answer.kind).toBe("report");
    if (answer.kind !== "report") return;
    expect(answer.report.holdings.map((h) => h.symbol).sort()).toEqual(["KO", "MSFT"]);
    expect(answer.report.leftOut).toEqual([]);
    // JPM, sold, has no series and no fill left: the record's return says it can't value it.
    expect(answer.report.timeWeighted).toEqual({ ok: false, reason: "missing_price" });
    expect(asOf).toBe("2026-11-20T23:00:00Z");
  });

  it("a holding without a stored series and no fill left is named, not guessed", async () => {
    const d = deps([]);
    await write(d, "MSFT", wiggle(100, 0.3));
    await write(d, "SPY", wiggle(100, 0.2));
    const { answer } = await getPortfolioRisk({ basis: "holdings", years: 1, trades: [trade("MSFT", "buy", DAYS[0], 1, 100), trade("ORCL", "buy", DAYS[0], 1, 150)] }, d, 0);
    expect(answer.kind === "report" && answer.report.leftOut).toEqual([{ symbol: "ORCL", reason: "not_stored" }]);
  });

  it("shares in today's terms after a split", async () => {
    const d = deps([], [{ symbol: "NVDA", ratio: 10, date: DAYS[50] }]);
    await write(d, "NVDA", wiggle(100, 0.3));
    await write(d, "SPY", wiggle(100, 0.2));
    const { answer } = await getPortfolioRisk({ basis: "holdings", years: 1, trades: [trade("NVDA", "buy", DAYS[0], 3, 1000)] }, d, 0);
    expect(answer.kind === "report" && answer.report.holdings[0].shares).toBe(30);
  });

  it("a list at equal weights; nothing held is an empty answer", async () => {
    const d = deps([]);
    for (const [s, k] of [["MSFT", 0.3], ["KO", 0.9], ["SPY", 0.2]] as const) await write(d, s, wiggle(100, k));
    const list = await getPortfolioRisk({ basis: "followed", years: 1, list: ["MSFT", "KO", "MSFT"] }, d, 0);
    expect(list.answer.kind === "report" && list.answer.report.holdings.map((h) => h.weight)).toEqual([0.5, 0.5]);
    expect((await getPortfolioRisk({ basis: "holdings", years: 1, trades: [] }, d, 0)).answer).toEqual({ kind: "none", why: "empty", leftOut: [] });
  });
});
