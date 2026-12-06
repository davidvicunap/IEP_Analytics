// The daily price store's I/O: Postgres (memory in demo mode), the provider behind it, and the
// read that fills a series on first use, renews it at most once per market day, and applies known
// splits. The rules are dailyPrices.ts.
import { and, asc, eq, inArray, lte, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { dailyPrices, priceSeries, researchNotes, trades, userPrefs } from "@/db/schema";
import {
  adjustForSplits,
  applyMerge,
  fillStart,
  isCurrent,
  mergeRefresh,
  refreshStart,
  settledDay,
  settledOnly,
  type Merge,
  type PriceSourceName,
  type SeriesState,
  type StoredDay,
} from "./dailyPrices";
import { BENCHMARKS } from "./dashboard";
import type { Split } from "./splits";
import type { Candle, DataIssue, Result } from "./types";

/** Where days come from: FMP, or the deterministic demo series. */
export interface PriceSource {
  name: PriceSourceName;
  history(symbol: string, from: string): Promise<Result<Candle[]>>;
}

export interface SeriesWrite {
  source: PriceSourceName;
  rows: Candle[];
  fetchedAt: string;
  covers: string;
  /** Drop every stored day first (a first fill, or the provider restated the history). */
  replace: boolean;
  rescale: Extract<Merge, { kind: "merge" }>["rescale"];
}

export interface DailyStore {
  state(symbol: string): Promise<SeriesState | null>;
  /** Every stored day, oldest first. */
  days(symbol: string): Promise<StoredDay[]>;
  write(symbol: string, w: SeriesWrite): Promise<void>;
  /** The symbols with a series, and the last day each was asked for. */
  series(): Promise<{ symbol: string; covers: string }[]>;
  /** Removes these symbols' series. */
  drop(symbols: string[]): Promise<void>;
}

const CHUNK = 500; // rows per insert: 9 parameters each, well under Postgres's 65,535

export function postgresDaily(db: Db): DailyStore {
  return {
    async state(symbol) {
      const [r] = await db.select().from(priceSeries).where(eq(priceSeries.symbol, symbol)).limit(1);
      return r ? { source: r.source as PriceSourceName, covers: r.covers, refreshedAt: r.refreshedAt.toISOString() } : null;
    },
    async days(symbol) {
      const rows = await db.select().from(dailyPrices).where(eq(dailyPrices.symbol, symbol)).orderBy(asc(dailyPrices.date));
      return rows.map((r) => ({ time: r.date, open: r.open, high: r.high, low: r.low, close: r.close, volume: r.volume, fetchedAt: r.fetchedAt.toISOString() }));
    },
    async write(symbol, w) {
      // No transaction over Neon's HTTP driver: the series row goes last, so a write that stops
      // halfway is asked for again on the next read rather than taken as done.
      if (w.replace) await db.delete(dailyPrices).where(eq(dailyPrices.symbol, symbol));
      else if (w.rescale) {
        const f = w.rescale.factor;
        await db
          .update(dailyPrices)
          .set({ open: sql`${dailyPrices.open} / ${f}`, high: sql`${dailyPrices.high} / ${f}`, low: sql`${dailyPrices.low} / ${f}`, close: sql`${dailyPrices.close} / ${f}`, volume: sql`${dailyPrices.volume} * ${f}` })
          .where(and(eq(dailyPrices.symbol, symbol), lte(dailyPrices.date, w.rescale.through)));
      }
      const at = new Date(w.fetchedAt);
      for (let i = 0; i < w.rows.length; i += CHUNK) {
        const values = w.rows.slice(i, i + CHUNK).map((c) => ({ symbol, date: c.time, open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume, source: w.source, fetchedAt: at }));
        await db
          .insert(dailyPrices)
          .values(values)
          .onConflictDoUpdate({
            target: [dailyPrices.symbol, dailyPrices.date],
            set: { open: sql`excluded.open`, high: sql`excluded.high`, low: sql`excluded.low`, close: sql`excluded.close`, volume: sql`excluded.volume`, source: sql`excluded.source`, fetchedAt: sql`excluded.fetched_at` },
          });
      }
      await db
        .insert(priceSeries)
        .values({ symbol, source: w.source, covers: w.covers, refreshedAt: at })
        .onConflictDoUpdate({ target: priceSeries.symbol, set: { source: w.source, covers: w.covers, refreshedAt: at } });
    },
    async series() {
      return db.select({ symbol: priceSeries.symbol, covers: priceSeries.covers }).from(priceSeries);
    },
    async drop(symbols) {
      if (!symbols.length) return;
      await db.delete(dailyPrices).where(inArray(dailyPrices.symbol, symbols));
      await db.delete(priceSeries).where(inArray(priceSeries.symbol, symbols));
    },
  };
}

export function memoryDaily(): DailyStore {
  const states = new Map<string, SeriesState>();
  const rows = new Map<string, StoredDay[]>();
  return {
    async state(symbol) {
      const s = states.get(symbol);
      return s ? { ...s } : null;
    },
    async days(symbol) {
      return (rows.get(symbol) ?? []).map((d) => ({ ...d }));
    },
    async write(symbol, w) {
      const before = w.replace ? [] : (rows.get(symbol) ?? []);
      rows.set(symbol, applyMerge(before, { kind: "merge", rows: w.rows, rescale: w.replace ? null : w.rescale }, w.fetchedAt));
      states.set(symbol, { source: w.source, covers: w.covers, refreshedAt: w.fetchedAt });
    },
    async series() {
      return [...states].map(([symbol, s]) => ({ symbol, covers: s.covers }));
    },
    async drop(symbols) {
      for (const s of symbols) {
        states.delete(s);
        rows.delete(s);
      }
    },
  };
}

export interface HistoryDeps {
  store: DailyStore;
  source: PriceSource;
  splits(symbol: string): Promise<Split[]>;
  now?: () => Date;
}

const log = (event: string, fields: Record<string, unknown>) => console.info(JSON.stringify({ event, ...fields }));
const logError = (event: string, e: unknown, fields: Record<string, unknown> = {}) =>
  console.error(JSON.stringify({ event, ...fields, message: e instanceof Error ? e.message : String(e) }));

const inflight = new Map<string, Promise<Result<Candle[]>>>();

/**
 * A symbol's daily bars for up to 5 years, oldest first, in today's terms. The first read fills
 * the series from the provider (one call); later reads the same market day use none; the first
 * read after the next day's bar settles asks only for the days since. When the provider can't
 * answer, the stored days are served with the time they were last renewed.
 */
export function storedHistory(symbol: string, deps: HistoryDeps): Promise<Result<Candle[]>> {
  const key = `${deps.source.name}:${symbol}`;
  const running = inflight.get(key);
  if (running) return running;
  const p = read(symbol, deps).finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

async function read(symbol: string, { store, source, splits, now: clock }: HistoryDeps): Promise<Result<Candle[]>> {
  const now = clock?.() ?? new Date();
  const settled = settledDay(now, symbol);
  let state: SeriesState | null;
  let days: StoredDay[];
  try {
    [state, days] = await Promise.all([store.state(symbol), store.days(symbol)]);
  } catch (e) {
    logError("price_store_error", e, { op: "read" });
    const direct = await source.history(symbol, fillStart(now));
    return direct.ok ? { ...direct, data: settledOnly(direct.data, settled) } : direct;
  }
  // A series from the other source (demo days in a real store, say) is never served: filled again.
  if (state && state.source !== source.name) [state, days] = [null, []];
  const known = await splits(symbol).catch((e) => (logError("price_store_error", e, { op: "splits" }), [] as Split[]));
  const answer = (d: StoredDay[], fetchedAt: string): Result<Candle[]> => ({ ok: true, data: adjustForSplits(d, known), fetchedAt });

  if (state && isCurrent(state, source.name, now, symbol)) return answer(days, state.refreshedAt);

  const save = async (w: Omit<SeriesWrite, "source" | "covers">) => {
    try {
      await store.write(symbol, { ...w, source: source.name, covers: settled });
    } catch (e) {
      logError("price_store_error", e, { op: "write" });
    }
  };

  if (state && days.length) {
    const from = refreshStart(days[days.length - 1].time);
    const res = await source.history(symbol, from);
    if (!res.ok) return answer(days, state.refreshedAt); // served with the time it was last renewed
    const merge = mergeRefresh(
      days.filter((d) => d.time >= from),
      settledOnly(res.data, settled),
    );
    if (merge.kind === "merge") {
      if (merge.rescale) log("price_series_rescaled", { symbol, ...merge.rescale });
      await save({ rows: merge.rows, fetchedAt: res.fetchedAt, replace: false, rescale: merge.rescale });
      return answer(applyMerge(days, merge, res.fetchedAt), res.fetchedAt);
    }
    log("price_series_restated", { symbol });
  }

  const res = await source.history(symbol, fillStart(now));
  if (!res.ok) return state && days.length ? answer(days, state.refreshedAt) : res;
  const rows = settledOnly(res.data, settled);
  await save({ rows, fetchedAt: res.fetchedAt, replace: true, rescale: null });
  return answer(
    rows.map((c) => ({ ...c, fetchedAt: res.fetchedAt })),
    res.fetchedAt,
  );
}

export type StoredRead = { ok: true; data: Candle[]; fetchedAt: string } | { ok: false; error: DataIssue | "not_stored" };

/**
 * Each symbol's stored series as it is, for views that read many at once (the hub's 3-month lines,
 * portfolio risk): the after-close refresh renews the symbols in use, so this costs no FMP call. A
 * symbol never stored is filled on first use, at most `fills` per call (one call each); the rest
 * answer `not_stored` and wait for the refresh.
 */
export async function storedAsIs(symbols: readonly string[], deps: HistoryDeps, fills: number): Promise<Map<string, StoredRead>> {
  let left = fills;
  const one = async (symbol: string): Promise<StoredRead> => {
    try {
      const [state, days] = await Promise.all([deps.store.state(symbol), deps.store.days(symbol)]);
      if (state && state.source === deps.source.name && days.length) {
        const known = await deps.splits(symbol).catch(() => []);
        return { ok: true, data: adjustForSplits(days, known), fetchedAt: state.refreshedAt };
      }
    } catch (e) {
      logError("price_store_error", e, { op: "stored_as_is" });
      return { ok: false, error: "upstream" };
    }
    if (left <= 0) return { ok: false, error: "not_stored" };
    left -= 1;
    return storedHistory(symbol, deps);
  };
  // One at a time: the store answers in milliseconds, and the fill count stays exact.
  const out = new Map<string, StoredRead>();
  for (const s of symbols) if (!out.has(s)) out.set(s, await one(s));
  return out;
}

// ---- The after-close refresh --------------------------------------------------------------------

/** Benchmarks the quant tools compare against (the hub's summary), kept current whoever follows them. */
export { BENCHMARKS };

/** Symbols someone uses, benchmarks first, then notebooks and trades, then followed lists. */
export async function symbolsInUse(db: Db): Promise<string[]> {
  const [notes, held, lists] = await Promise.all([
    db.selectDistinct({ symbol: researchNotes.symbol }).from(researchNotes),
    db.selectDistinct({ symbol: trades.symbol }).from(trades),
    db.select({ value: userPrefs.value }).from(userPrefs).where(eq(userPrefs.key, "watchlist")),
  ]);
  const followed = lists.flatMap((r) => (Array.isArray(r.value) ? r.value.filter((s): s is string => typeof s === "string") : []));
  return [...new Set([...BENCHMARKS, ...notes.map((r) => r.symbol), ...held.map((r) => r.symbol), ...followed])];
}

/** A series nobody uses and nobody has read for this long is removed. */
export const IDLE_DAYS = 60;

export interface RefreshSummary {
  inUse: number;
  current: number;
  refreshed: number;
  failed: number;
  /** In use but not renewed: the day's quota (or the cap) ran out first. */
  deferred: number;
  /** Provider calls made. */
  calls: number;
  dropped: number;
}

/**
 * Renews the series of symbols in use whose latest settled day isn't stored yet, up to `budget`
 * provider calls and until `until` (epoch ms; the rest wait for the next run or their first
 * view), and removes series that are idle (not in use, not read for IDLE_DAYS).
 */
export async function refreshInUse(symbols: string[], deps: HistoryDeps, budget: number, until = Infinity): Promise<RefreshSummary> {
  const now = deps.now?.() ?? new Date();
  let calls = 0;
  const counted: PriceSource = {
    name: deps.source.name,
    history: (s, from) => {
      calls++;
      return deps.source.history(s, from);
    },
  };
  const summary: RefreshSummary = { inUse: symbols.length, current: 0, refreshed: 0, failed: 0, deferred: 0, calls: 0, dropped: 0 };
  for (const symbol of symbols) {
    if (isCurrent(await deps.store.state(symbol), deps.source.name, now, symbol)) {
      summary.current++;
      continue;
    }
    // A refresh is one call, a restated history two: stop while one more series still fits.
    if (calls + 2 > budget || Date.now() > until) {
      summary.deferred++;
      continue;
    }
    const r = await storedHistory(symbol, { ...deps, source: counted });
    const renewed = r.ok && isCurrent(await deps.store.state(symbol), deps.source.name, now, symbol);
    if (renewed) summary.refreshed++;
    else summary.failed++;
  }
  summary.calls = calls;
  const idleBefore = new Date(now.getTime() - IDLE_DAYS * 86_400_000).toISOString().slice(0, 10);
  const used = new Set(symbols);
  const idle = (await deps.store.series()).filter((s) => !used.has(s.symbol) && s.covers < idleBefore).map((s) => s.symbol);
  await deps.store.drop(idle);
  summary.dropped = idle.length;
  return summary;
}
