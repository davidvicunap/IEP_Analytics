// Server-side: the stored daily prices for a backtest's companies, on one calendar, with SPY. The
// price store's series as they are (storedAsIs: no FMP call once stored, at most `fills` first
// fills per request); the test itself runs in the browser (quant/backtest.ts).
import { alignSeries, type BacktestPayload, type Daily, type Universe } from "./backtestLab";
import { storedAsIs, type HistoryDeps } from "./dailyPricesData";

export async function getBacktestPrices(input: { universe: Universe; symbols: readonly string[]; matched?: number }, deps: HistoryDeps, fills: number, source: string): Promise<BacktestPayload> {
  const wanted = [...new Set(input.symbols)];
  // SPY first: it's the comparison, and the after-close refresh keeps it stored (no fill).
  const read = await storedAsIs(["SPY", ...wanted], deps, fills);
  const series: { symbol: string; days: Daily[] }[] = [];
  const leftOut: BacktestPayload["leftOut"] = [];
  let pricesAt: string | null = null;
  for (const symbol of wanted) {
    const r = read.get(symbol)!;
    if (!r.ok) {
      leftOut.push({ symbol, reason: r.error });
      continue;
    }
    series.push({ symbol, days: r.data.map((d) => ({ time: d.time, open: d.open, close: d.close })) });
    if (pricesAt === null || r.fetchedAt < pricesAt) pricesAt = r.fetchedAt;
  }
  const spy = read.get("SPY")!;
  const aligned = alignSeries(series, spy.ok ? spy.data.map((d) => ({ time: d.time, open: d.open, close: d.close })) : null);
  return {
    universe: input.universe,
    ...aligned,
    leftOut: [...leftOut, ...aligned.leftOut],
    source,
    pricesAt,
    ...(input.matched !== undefined ? { matched: input.matched } : {}),
  };
}
