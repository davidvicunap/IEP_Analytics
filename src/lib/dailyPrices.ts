// The daily price store's rules, pure and tested: which market day's bar is final, when the stored
// series answers without asking the provider, how a refresh merges into what's stored (and notices
// that the provider restated past prices for a split), and how known splits apply on reading.
// Rows are never invented: a day the provider didn't give stays missing (no interpolation).
// The I/O is dailyPricesData.ts.
import { cryptoSettledDay, isCrypto } from "./crypto";
import { splitFactor, type Split } from "./splits";
import type { Candle } from "./types";

/** How far back a first fill goes. */
export const HISTORY_YEARS = 5;
/** A refresh asks again for the stored days from this many calendar days back, to compare them. */
export const OVERLAP_DAYS = 10;
/**
 * A market day's bar is final from 18:00 New York (the close is 16:00; providers publish the day's
 * bar after it). Before that, the latest bar a provider gives is the day in progress: not stored.
 */
export const SETTLE_MINUTES = 18 * 60;

export type PriceSourceName = "fmp" | "demo";

/** A stored day: the provider's bar and when we got it. */
export interface StoredDay extends Candle {
  fetchedAt: string;
}

export interface SeriesState {
  source: PriceSourceName;
  /** The last settled market day the provider was asked for (YYYY-MM-DD). */
  covers: string;
  refreshedAt: string;
}

const DAY = 86_400_000;
const isoDay = (t: number) => new Date(t).toISOString().slice(0, 10);

const NY = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** The New York calendar day of an instant (YYYY-MM-DD). */
export function nyDay(at: Date): string {
  const p = Object.fromEntries(NY.formatToParts(at).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

/**
 * The last market day (Monday–Friday, New York) whose daily bar is final at `now`. Exchange
 * holidays aren't listed: a refresh on one simply finds nothing new. A coin trades every day and
 * its day ends at midnight UTC (lib/crypto.ts).
 */
export function settledDay(now: Date, symbol?: string): string {
  if (symbol !== undefined && isCrypto(symbol)) return cryptoSettledDay(now);
  const p = Object.fromEntries(NY.formatToParts(now).map((x) => [x.type, x.value]));
  const minutes = Number(p.hour) * 60 + Number(p.minute);
  let t = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day)) - (minutes >= SETTLE_MINUTES ? 0 : DAY);
  while ([0, 6].includes(new Date(t).getUTCDay())) t -= DAY;
  return isoDay(t);
}

/** The stored series answers for `now` without asking the provider: at most one refresh per symbol per market day (calendar day for a coin). */
export function isCurrent(state: SeriesState | null, source: PriceSourceName, now: Date, symbol?: string): boolean {
  return state !== null && state.source === source && state.covers >= settledDay(now, symbol);
}

/** Where a first fill starts: HISTORY_YEARS before `now`'s day. */
export function fillStart(now: Date): string {
  const d = new Date(now);
  d.setUTCFullYear(d.getUTCFullYear() - HISTORY_YEARS);
  return isoDay(d.getTime());
}

/** Where a refresh starts: OVERLAP_DAYS before the last stored day, so stored days can be compared. */
export const refreshStart = (lastStored: string) => isoDay(Date.parse(lastStored) - OVERLAP_DAYS * DAY);

/** Final bars only, in date order, one per day: the provider's bar for a day still trading is left out. */
export function settledOnly(candles: readonly Candle[], settled: string): Candle[] {
  const byDay = new Map<string, Candle>();
  for (const c of candles) if (c.time <= settled && valid(c)) byDay.set(c.time, c);
  return [...byDay.values()].sort((a, b) => (a.time < b.time ? -1 : 1));
}

const valid = (c: Candle) => /^\d{4}-\d{2}-\d{2}$/.test(c.time) && [c.open, c.high, c.low, c.close].every((x) => Number.isFinite(x) && x > 0) && Number.isFinite(c.volume) && c.volume >= 0;

/** Two closes for the same day agree: within 0.05 % or a cent (providers round). */
const same = (a: number, b: number) => Math.abs(a - b) <= Math.max(0.0005 * Math.abs(b), 0.006);
/** How close a restated price must be to a clean split of the stored one. */
const RESTATED_SPLIT_TOLERANCE = 0.01;

export type Merge =
  /** Write `rows` (new days, and the compared ones again); first divide stored prices up to `through` by `factor` when the provider restated them for a split. */
  | { kind: "merge"; rows: Candle[]; rescale: { through: string; factor: number } | null }
  /** The provider changed past prices by something other than a split, or the days can't be compared: fill again. */
  | { kind: "restated" };

/**
 * Merges a refresh (`fresh`, settled bars from refreshStart on) into the stored days it overlaps
 * (`stored`, the same window). Stored days must agree with the provider's; when every compared
 * day up to some point is a clean split multiple of the provider's (the provider adjusted its
 * history for a split since we stored those days) and agrees after it, the stored days up to that
 * point are rescaled. Anything else is a restatement.
 */
export function mergeRefresh(stored: readonly Candle[], fresh: readonly Candle[]): Merge {
  if (!fresh.length) return { kind: "merge", rows: [], rescale: null };
  if (!stored.length) return { kind: "merge", rows: [...fresh], rescale: null };
  const mine = new Map(stored.map((c) => [c.time, c.close]));
  const common = fresh.filter((c) => mine.has(c.time));
  if (!common.length) return { kind: "restated" };
  // The first compared day from which every stored close agrees with the provider's.
  let j = common.length;
  while (j > 0 && same(mine.get(common[j - 1].time)!, common[j - 1].close)) j--;
  if (j === 0) return { kind: "merge", rows: [...fresh], rescale: null };
  const factor = splitFactor(mine.get(common[0].time)! / common[0].close, RESTATED_SPLIT_TOLERANCE);
  if (factor === null) return { kind: "restated" };
  for (let i = 0; i < j; i++) if (!same(mine.get(common[i].time)! / factor, common[i].close)) return { kind: "restated" };
  return { kind: "merge", rows: [...fresh], rescale: { through: common[j - 1].time, factor } };
}

/** Prices divided by `factor` (new shares per old one), volume multiplied: an old day in today's terms. */
export function rescaleDay<T extends Candle>(c: T, factor: number): T {
  return { ...c, open: c.open / factor, high: c.high / factor, low: c.low / factor, close: c.close / factor, volume: c.volume * factor };
}

/**
 * Stored days in today's terms, using the splits we know of. A split already in the stored prices
 * (the provider had adjusted for it when we fetched them) is left alone: across the split day the
 * close moves like any day's. One that isn't shows as a jump by the split's ratio there, or, when
 * no day from the split on is stored yet, the days were fetched before the split took effect.
 */
export function adjustForSplits(days: readonly StoredDay[], splits: readonly Split[]): Candle[] {
  const pending = splits.filter((s) => s.ratio > 0 && s.ratio !== 1 && notInPrices(days, s));
  return days.map(({ fetchedAt: _f, ...c }) => {
    const factor = pending.reduce((f, s) => (c.time < s.date ? f * s.ratio : f), 1);
    return factor === 1 ? c : rescaleDay(c, factor);
  });
}

function notInPrices(days: readonly StoredDay[], s: Split): boolean {
  const i = days.findIndex((d) => d.time >= s.date);
  const before = i === -1 ? days.at(-1) : i > 0 ? days[i - 1] : undefined;
  if (!before) return false; // no stored day before the split: nothing to adjust
  if (i === -1) return nyDay(new Date(before.fetchedAt)) < s.date;
  // Closer (in log terms) to the split's ratio than to an ordinary day's 1: the jump is there.
  const jump = Math.log(before.close / days[i].close);
  return Math.abs(jump - Math.log(s.ratio)) < Math.abs(jump);
}

/** The stored days after a merge: rescaled up to `through` when asked, the refreshed rows written over. */
export function applyMerge(days: readonly StoredDay[], merge: Extract<Merge, { kind: "merge" }>, fetchedAt: string): StoredDay[] {
  const { rescale } = merge;
  const byDay = new Map(days.map((d) => [d.time, rescale && d.time <= rescale.through ? rescaleDay(d, rescale.factor) : d]));
  for (const r of merge.rows) byDay.set(r.time, { ...r, fetchedAt });
  return [...byDay.values()].sort((a, b) => (a.time < b.time ? -1 : 1));
}

/** Calls kept for the next day's first views, whatever the after-close refresh would like to spend. */
export const REFRESH_RESERVE = 10;

/**
 * How many series the after-close refresh may renew: at most `cap`, and only from what is left of
 * the day's provider quota (it resets at midnight UTC, about half an hour after the run). Without a
 * count of today's calls, `cap` alone.
 */
export function refreshBudget(callsToday: number | null, limit: number, cap: number): number {
  if (callsToday === null) return Math.max(0, cap);
  return Math.max(0, Math.min(cap, limit - callsToday - REFRESH_RESERVE));
}
