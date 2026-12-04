// Server-side: Piotroski F, Altman Z and Beneish M for a ticker, from its SEC annual statements.
// The original Altman Z (manufacturers only) also needs the market value at each fiscal year end:
// FMP's 5-year daily history (one call an hour, shared with Valuation) × SEC cover-page shares,
// so this is served behind the beta gate. Demo mode has no real prices: that score says so
// instead of using simulated ones. Everything else here is public SEC data.
import { getQuote, isDemo } from "./data";
import { getFinancials } from "./financials";
import { fmpHistory } from "./fmp";
import { forensicScores, isManufacturer, yearEndValues, type ForensicScores, type YearEndValue } from "./forensic";
import { ensureSic } from "./peers";
import { businessType, type BusinessType } from "./ratios";
import { secDb } from "./secSample";
import type { DataIssue, Result } from "./types";
import { sharesConsistency } from "./valuation";

/** Why the original Z has no market values. */
export type PriceIssue = DataIssue | "noShares" | "sharesMismatch";

export interface ScoresPayload {
  symbol: string;
  cik: number;
  businessType: BusinessType;
  sic: number | null;
  sicDescription: string | null;
  scores: ForensicScores;
  /**
   * The original Z's year-end market values (the close, its date and the share count), or why
   * there are none. Null when no score needs a price (Z″, or not applicable).
   */
  prices: { values: YearEndValue[]; fetchedAt: string } | { issue: PriceIssue } | null;
}

/** SEC share count vs the quote's: beyond 10 % (several share classes, say) the market value would be wrong. */
const SHARES_TOLERANCE = 0.1;

async function yearEndPrices(symbol: string, fin: { shares: Parameters<typeof yearEndValues>[1] }, ends: string[]): Promise<NonNullable<ScoresPayload["prices"]>> {
  if (isDemo()) return { issue: "demo_prices" }; // never mix simulated prices with real filings
  if (fin.shares.points.length === 0) return { issue: "noShares" };
  // The quote is the one the stock page already shows (cached), used only to check the share count.
  const [history, quote] = await Promise.all([fmpHistory(symbol), getQuote(symbol)]);
  if (!history.ok) return { issue: history.error };
  if (quote.ok) {
    const { price, marketCap } = quote.data;
    const ratio = marketCap ? sharesConsistency(fin.shares, marketCap, price) : null;
    if (ratio !== null && Math.abs(ratio - 1) > SHARES_TOLERANCE) return { issue: "sharesMismatch" };
  }
  return { values: yearEndValues(history.data, fin.shares, ends), fetchedAt: history.fetchedAt };
}

export async function getScores(symbol: string): Promise<Result<ScoresPayload>> {
  const fin = await getFinancials(symbol);
  if (!fin.ok) return fin;
  const { cik, annual } = fin.data;

  let sicInfo: { sic: number | null; sicDescription: string | null } = { sic: null, sicDescription: null };
  try {
    const db = await secDb();
    if (db) sicInfo = await ensureSic(db, cik);
  } catch (e) {
    console.error(JSON.stringify({ event: "scores_sic_error", symbol, message: e instanceof Error ? e.message : String(e) }));
  }
  const type = businessType(sicInfo.sic);

  // Prices only when the original Z applies to at least one year.
  const first = forensicScores(annual, type, sicInfo.sic);
  let prices: ScoresPayload["prices"] = null;
  let scores = first;
  if (first.altman.applies && first.altman.model === "z" && isManufacturer(sicInfo.sic)) {
    prices = await yearEndPrices(fin.data.symbol, fin.data, first.altman.years.map((y) => y.end));
    if ("values" in prices) {
      const byEnd = new Map(prices.values.map((v) => [v.end, v.value]));
      scores = forensicScores(annual, type, sicInfo.sic, (end) => byEnd.get(end) ?? null);
    }
  }
  return {
    ok: true,
    data: { symbol: fin.data.symbol, cik, businessType: type, ...sicInfo, scores, prices },
    fetchedAt: fin.fetchedAt,
  };
}
