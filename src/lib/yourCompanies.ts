// The screener's value and momentum, for your companies only: both need a share price, and the
// price store keeps daily closes for the companies someone follows, holds or researches, not for
// every listed company (free price data, D1). Pure: yourCompaniesData.ts reads the figures.
//
//  - Earnings yield: net income ÷ market value; free cash flow yield: (operating cash flow −
//    capital spending) ÷ market value. SEC figures for the screener's year; market value is SEC
//    shares × the last stored close (marketCap.ts, as in comps).
//  - Momentum: the return from a year ago to a month ago (quant/returns.ts `momentum`).
import type { Factor } from "./factors";
import { marketCapFrom, type CoverShares, type MarketCap } from "./marketCap";
import { momentum } from "./quant/returns";
import { businessType, type RatioInputs } from "./ratios";

/** Most companies the section lists (the hub's own list can be longer). */
export const MAX_YOURS = 40;

export type YourMissing = "not_in_sec" | "no_price" | "no_shares" | "no_figure" | "not_applicable" | "short_history";

export interface YourRow {
  symbol: string;
  name: string | null;
  /** The screener's factor scores, when the company is among its SEC figures. */
  factors: Record<Factor, number | null> | null;
  earningsYield: number | null;
  fcfYield: number | null;
  momentum: number | null;
  /** Why each empty figure is empty. */
  why: { earningsYield?: YourMissing; fcfYield?: YourMissing; momentum?: YourMissing };
  /** What the yields rest on: the share count, its source and date, and the close and its day. */
  marketCap: MarketCap | null;
}

export interface YoursPayload {
  /** The SEC figures' calendar year, and when they were stored. */
  year: number;
  secUpdatedAt: string;
  /** Who the closes come from, and the oldest renewal among them. */
  priceSource: string;
  pricesAt: string | null;
  rows: YourRow[];
}

export interface YourInputs {
  symbol: string;
  /** The company in the screener's universe, or null when it isn't among the SEC figures. */
  sec: { name: string; sic: number | null; factors: Record<Factor, number | null>; inputs: RatioInputs | null } | null;
  /** Daily closes, oldest first, with the last one's day; null when none are stored. */
  closes: { time: string; close: number }[] | null;
  cover: CoverShares | null;
}

const num = (v: number | undefined): v is number => typeof v === "number" && Number.isFinite(v);

/** One company's value and momentum, or why each is missing. */
export function yourRow(i: YourInputs, year: number, now: Date): YourRow {
  const why: YourRow["why"] = {};
  const closes = i.closes?.filter((c) => c.close > 0) ?? [];
  const last = closes.at(-1) ?? null;

  let mom: number | null = null;
  if (!closes.length) why.momentum = "no_price";
  else {
    const m = momentum(closes.map((c) => c.close));
    if (m.ok) mom = m.value;
    else why.momentum = "short_history";
  }

  const out = (earningsYield: number | null, fcfYield: number | null, marketCap: MarketCap | null): YourRow => ({
    symbol: i.symbol,
    name: i.sec?.name ?? null,
    factors: i.sec?.factors ?? null,
    earningsYield,
    fcfYield,
    momentum: mom,
    why,
    marketCap,
  });
  if (!i.sec || !i.sec.inputs) {
    why.earningsYield = why.fcfYield = "not_in_sec";
    return out(null, null, null);
  }
  if (!last) {
    why.earningsYield = why.fcfYield = "no_price";
    return out(null, null, null);
  }
  const inputs = i.sec.inputs;
  const cap = marketCapFrom(last.close, last.time, i.cover, inputs, year, now);
  if (!cap || !(cap.value > 0)) {
    why.earningsYield = why.fcfYield = "no_shares";
    return out(null, null, null);
  }
  let ey: number | null = null;
  if (num(inputs.netIncome)) ey = inputs.netIncome / cap.value;
  else why.earningsYield = "no_figure";
  // Free cash flow means little for banks and insurers (deposits and float move through it).
  const type = businessType(i.sec.sic);
  let fy: number | null = null;
  if (type === "bank" || type === "insurance") why.fcfYield = "not_applicable";
  else if (num(inputs.ocf) && num(inputs.capex)) fy = (inputs.ocf - inputs.capex) / cap.value;
  else why.fcfYield = "no_figure";
  return out(ey, fy, cap);
}
