// The condition score's price line, kept apart from it: where today's multiple sits in the
// company's own 5-year history, 1 (its cheapest tenth) to 10 (its dearest). Reads the stock page's
// cached quote and the stored daily prices the price chart already loaded: no extra FMP calls.
import { priceScore } from "./condition";
import { getRatios } from "./ratiosData";
import type { Result } from "./types";
import { MULTIPLES, type MultipleKey } from "./valuation";
import { valuationKey } from "./verdict";
import { valuation } from "./verdictData";

export interface PricePositionPayload {
  /** 1 = the cheapest tenth of its own history, 10 = the dearest. */
  score: number;
  multiple: MultipleKey;
  current: number;
  median: number;
  min: number;
  max: number;
  /** Today's multiple's percentile within its own history, 0–100. */
  percentile: number;
  /** Month-end readings in the history, and the first one's date. */
  months: number;
  from: string;
}

export async function getPricePosition(symbol: string): Promise<Result<PricePositionPayload>> {
  const [ratios, val] = await Promise.all([getRatios(symbol), valuation(symbol)]);
  if (val.issue) return { ok: false, error: val.issue };
  const type = ratios.ok ? ratios.data.businessType : "general";
  const key = valuationKey(type, (k) => val.analyses.has(k));
  if (!key) return { ok: false, error: "not_found" };
  const a = val.analyses.get(key)!;
  const higherIsCheaper = MULTIPLES.find((m) => m.key === key)!.higherIsCheaper;
  return {
    ok: true,
    data: { score: priceScore(a.percentile, higherIsCheaper), multiple: key, current: a.current, median: a.median, min: a.min, max: a.max, percentile: a.percentile, months: a.n, from: a.from },
    fetchedAt: val.priceAt ?? new Date().toISOString(),
  };
}
