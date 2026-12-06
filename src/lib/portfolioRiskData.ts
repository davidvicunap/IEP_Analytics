// Server-side: the inputs for a portfolio-risk report. Your record (trades, with the splits of
// what you traded) gives the shares you hold now; the price store gives each series as it is
// (storedAsIs: no FMP call once the after-close refresh has stored them, at most `fills` first
// fills). The report itself is pure: portfolioRisk.ts.
import { storedAsIs, type HistoryDeps } from "./dailyPricesData";
import { buildRisk, COMPARE, type Close, type Lookback, type RiskAnswer, type RiskBasis } from "./portfolioRisk";
import type { Split } from "./splits";
import { book, positions, type Trade } from "./trades";

/** Most companies an equal-weight list may hold (the followed list's own limit is higher). */
export const MAX_RISK_LIST = 40;

export interface RiskPayload {
  answer: RiskAnswer;
  /** The oldest renewal among the series the report rests on. */
  asOf: string | null;
}

export async function getPortfolioRisk(
  input: { basis: RiskBasis; years: Lookback; trades?: readonly Trade[]; list?: readonly string[] },
  deps: HistoryDeps,
  fills: number,
): Promise<RiskPayload> {
  let held: { symbol: string; shares: number | null }[];
  let record: { trades: Trade[]; splits: Split[] } | undefined;
  let traded: string[] = [];
  if (input.basis === "holdings") {
    const trades = [...(input.trades ?? [])];
    traded = [...new Set(trades.map((t) => t.symbol))];
    const splits = (await Promise.all(traded.map((s) => deps.splits(s).catch(() => [] as Split[])))).flat();
    held = positions(book(trades, splits).open).map((p) => ({ symbol: p.symbol, shares: p.shares }));
    record = trades.length ? { trades, splits } : undefined;
  } else {
    held = [...new Set(input.list ?? [])].slice(0, MAX_RISK_LIST).map((symbol) => ({ symbol, shares: null }));
  }
  // Holdings first, so a first fill goes to them before the funds and what you've sold.
  const wanted = [...held.map((h) => h.symbol), ...COMPARE, ...traded];
  const read = held.length ? await storedAsIs(wanted, deps, fills) : new Map();
  const series = new Map<string, Close[]>();
  const leftOut: { symbol: string; reason: string }[] = [];
  let asOf: string | null = null;
  for (const [symbol, r] of read) {
    if (r.ok) {
      series.set(
        symbol,
        r.data.map((d: { time: string; close: number }) => ({ time: d.time, close: d.close })),
      );
      if (held.some((h) => h.symbol === symbol) || symbol === COMPARE[0]) asOf = asOf === null || r.fetchedAt < asOf ? r.fetchedAt : asOf;
    } else if (held.some((h) => h.symbol === symbol)) leftOut.push({ symbol, reason: r.error });
  }
  const answer = buildRisk({ basis: input.basis, years: input.years, positions: held, series, leftOut, record });
  return { answer, asOf };
}
