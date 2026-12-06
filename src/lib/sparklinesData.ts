// Server-side: the hub's 3-month lines from the price store. A stored series is served as it is
// (the after-close refresh renews the symbols in use, so no FMP call); a symbol never stored is
// filled on first use, at most `fills` per request, and the rest wait for the refresh.
import { storedAsIs, type HistoryDeps } from "./dailyPricesData";
import { lastMonths, type SparkBatch, type SparkItem } from "./sparklines";
import type { DataSource } from "./types";

export async function getSparklines(symbols: string[], deps: HistoryDeps, opts: { fills: number; source: DataSource }): Promise<SparkBatch> {
  const read = await storedAsIs(symbols, deps, opts.fills);
  const items: Record<string, SparkItem> = {};
  for (const s of symbols) {
    const r = read.get(s)!;
    items[s] = r.ok ? { ok: true, data: { points: lastMonths(r.data), source: opts.source }, fetchedAt: r.fetchedAt } : r;
  }
  return { items };
}
