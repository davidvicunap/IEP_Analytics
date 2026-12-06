/** Why a piece of data is missing. Every kind has its own message in the UI. */
export type DataIssue =
  | "not_configured" // no data provider configured on the server
  | "not_found" // the provider has no data for this symbol
  | "plan_restricted" // not included in the current data plan
  | "rate_limited" // provider quota or rate limit reached
  | "unauthorized" // provider rejected the API key
  | "upstream" // provider error, timeout or malformed response
  | "not_in_sample" // demo mode: not part of the recorded SEC sample
  | "demo_prices"; // demo mode: needs real market prices, and the demo's are simulated

/** HTTP status for a failed `Result` (the body is trusted either way; this is for logs and caches). */
export function issueStatus(issue: DataIssue): number {
  if (issue === "not_found" || issue === "not_in_sample") return 404;
  if (issue === "not_configured" || issue === "demo_prices") return 503;
  return 502;
}

export type Result<T> = { ok: true; data: T; fetchedAt: string } | { ok: false; error: DataIssue };

/** Where the numbers come from. DEMO is simulated data, never served in production by default. */
export type DataSource = "FMP" | "DEMO";

export interface Quote {
  symbol: string;
  name: string;
  price: number;
  change: number;
  changePercent: number;
  dayLow?: number;
  dayHigh?: number;
  yearLow?: number;
  yearHigh?: number;
  marketCap?: number;
  volume?: number;
  open?: number;
  previousClose?: number;
  exchange?: string;
  asOf?: string; // ISO time of the last trade reported by the provider
  /**
   * Set when this isn't a live answer from the provider:
   * - "stored": the last quote we saved (FMP couldn't answer now);
   * - "close": built from the last daily close in the price history.
   */
  basis?: "stored" | "close";
}

export interface QuoteEntry {
  symbol: string;
  quote?: Quote;
  fetchedAt?: string;
  error?: DataIssue;
}

/** /api/quotes response: provenance travels with the numbers. */
export interface QuotesResponse {
  source: DataSource;
  limit: number;
  quotes: (Quote & { fetchedAt?: string })[];
  missing: { symbol: string; error: DataIssue }[];
  skipped: string[]; // over the per-request limit: ask again for these
}

export interface Profile {
  symbol: string;
  companyName: string;
  sector?: string;
  industry?: string;
  description?: string;
  website?: string;
  image?: string;
  ceo?: string;
  employees?: number;
  country?: string;
}

export interface Fundamentals {
  pe?: number;
  ps?: number;
  pb?: number;
  netMargin?: number; // fraction, 0.25 = 25%
  grossMargin?: number;
  roe?: number;
  debtToEquity?: number;
  currentRatio?: number;
  dividendYield?: number;
}


/** A stock's stored daily bars (the price store) and whether they are real or simulated. */
export interface PriceHistory {
  source: DataSource;
  days: Candle[];
}

export interface Candle {
  time: string; // YYYY-MM-DD
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface SearchResult {
  symbol: string;
  name: string;
  exchange?: string;
}

