// Server-side: the hub's 3-month lines from the price store. A stored series is served as it is
// (the after-close refresh renews the symbols in use, so no FMP call); a symbol never stored is
// filled on first use, at most `fills` per request, and the rest wait for the refresh.
import { adjustForSplits } from "./dailyPrices";
import { storedHistory, type HistoryDeps } from "./dailyPricesData";
import { lastMonths, type SparkBatch, type SparkItem } from "./sparklines";
import type { DataSource } from "./types";

export async function getSparklines(symbols: string[], deps: HistoryDeps, opts: { fills: number; source: DataSource }): Promise<SparkBatch> {
  let fills = opts.fills;
  const one = async (symbol: string): Promise<SparkItem> => {
    try {
      const [state, days] = await Promise.all([deps.store.state(symbol), deps.store.days(symbol)]);
      if (state && state.source === deps.source.name && days.length) {
        const known = await deps.splits(symbol).catch(() => []);
        return { ok: true, data: { points: lastMonths(adjustForSplits(days, known)), source: opts.source }, fetchedAt: state.refreshedAt };
      }
    } catch (e) {
      console.error(JSON.stringify({ event: "price_store_error", op: "sparklines", message: e instanceof Error ? e.message : String(e) }));
      return { ok: false, error: "upstream" };
    }
    if (fills <= 0) return { ok: false, error: "not_stored" };
    fills -= 1;
    const r = await storedHistory(symbol, deps);
    return r.ok ? { ok: true, data: { points: lastMonths(r.data), source: opts.source }, fetchedAt: r.fetchedAt } : r;
  };
  // One at a time: the store answers in milliseconds, and the fill count stays exact.
  const items: Record<string, SparkItem> = {};
  for (const s of symbols) items[s] = await one(s);
  return { items };
}
