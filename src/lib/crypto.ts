// Crypto alongside stocks: the coins we follow, how their days work, and the figures a coin's page
// shows. Pure: no I/O. A coin is a symbol on FMP's free plan (quote and 5 years of daily prices:
// BTCUSD and ETHUSD are in its list) and opens on the stock page without the company tabs.
import { annualizedVolatility, fail, maxDrawdown, ok, simpleReturns, type Q } from "./quant";
import type { Candle } from "./types";

export interface Coin {
  /** FMP's symbol: the coin against the US dollar. */
  symbol: string;
  /** The coin's own code (BTC, ETH). Not used as a ticker: BTC is also an ETF's. */
  code: string;
  name: string;
  /** TradingView's symbol for the advanced chart. */
  tv: string;
  /** Words that find it in the search, besides its symbol and code. */
  words: string[];
}

export const COINS: readonly Coin[] = [
  { symbol: "BTCUSD", code: "BTC", name: "Bitcoin", tv: "BITSTAMP:BTCUSD", words: ["bitcoin"] },
  { symbol: "ETHUSD", code: "ETH", name: "Ether", tv: "BITSTAMP:ETHUSD", words: ["ether", "ethereum"] },
];

/** What the quote and the stock page call a coin's market. */
export const CRYPTO_EXCHANGE = "CRYPTO";
/** A coin trades every day: 365 daily returns make its year. */
export const CRYPTO_YEAR = 365;
export const MARKET_YEAR = 252;

export const coinOf = (symbol: string): Coin | null => COINS.find((c) => c.symbol === symbol) ?? null;
export const isCrypto = (symbol: string): boolean => coinOf(symbol) !== null;

/**
 * Daily returns in a year for a set of series on one calendar: 365 when every one is a coin (their
 * calendar has every day), 252 otherwise (the common days are market days).
 */
export const yearOf = (symbols: readonly string[]): number => (symbols.length > 0 && symbols.every(isCrypto) ? CRYPTO_YEAR : MARKET_YEAR);

/** Coins a search term names: their symbol, code or name, or "crypto" for all of them. */
export function coinMatches(term: string): Coin[] {
  const q = term.trim().toLowerCase();
  if (q.length < 2) return [];
  if (["crypto", "cripto", "cryptocurrency", "criptomoneda", "criptomonedas"].some((w) => w.startsWith(q) && q.length >= 4)) return [...COINS];
  return COINS.filter((c) => c.symbol.toLowerCase().startsWith(q) || c.code.toLowerCase() === q || c.words.some((w) => w.startsWith(q) && q.length >= 3));
}

/** A coin's day ends at midnight UTC; its daily bar is final this long after. */
export const CRYPTO_SETTLE_MINUTES = 60;

/** The last UTC day whose daily bar is final at `now`. */
export function cryptoSettledDay(now: Date): string {
  const t = now.getTime() - CRYPTO_SETTLE_MINUTES * 60_000;
  return new Date(t - 86_400_000).toISOString().slice(0, 10);
}

export interface CoinStats {
  /** The first and last days the figures use. */
  from: string;
  to: string;
  /** The close a year before the last one to the last. */
  oneYear: Q<number>;
  /** Daily returns over the last year, annualized with √365. */
  volatility: Q<number>;
  /** The worst fall from a peak over every stored day, with its days. */
  worstFall: Q<{ depth: number; peak: string; trough: string; recovery: string | null }>;
  /** The worst single day in the last year. */
  worstDay: Q<{ date: string; change: number }>;
}

/**
 * A coin's year and its whole stored history: the return over the last 365 days (the close on or
 * before that day), the volatility of the last year's daily returns, the worst fall and the worst day.
 */
export function coinStats(days: readonly Candle[]): CoinStats | null {
  const xs = days.filter((d) => Number.isFinite(d.close) && d.close > 0);
  if (xs.length < 2) return null;
  const last = xs[xs.length - 1];
  const yearAgo = new Date(Date.parse(last.time) - CRYPTO_YEAR * 86_400_000).toISOString().slice(0, 10);
  let k = -1;
  for (let i = xs.length - 1; i >= 0; i--)
    if (xs[i].time <= yearAgo) {
      k = i;
      break;
    }
  const year = k >= 0 ? xs.slice(k) : null;
  const rs = year ? simpleReturns(year.map((d) => d.close)) : null;
  let worstDay: CoinStats["worstDay"] = fail("too_short");
  if (year && rs?.ok) {
    let w = 0;
    rs.value.forEach((r, i) => {
      if (r < rs.value[w]) w = i;
    });
    worstDay = ok({ date: year[w + 1].time, change: rs.value[w] });
  }
  const fall = maxDrawdown(xs.map((d) => d.close));
  return {
    from: (year ?? xs)[0].time,
    to: last.time,
    oneYear: year ? ok(last.close / year[0].close - 1) : fail("too_short"),
    volatility: !rs ? fail("too_short") : rs.ok ? annualizedVolatility(rs.value, CRYPTO_YEAR) : rs,
    worstFall: fall.ok ? ok({ depth: fall.value.depth, peak: xs[fall.value.peak].time, trough: xs[fall.value.trough].time, recovery: fall.value.recovery === null ? null : xs[fall.value.recovery].time }) : fall,
    worstDay,
  };
}
