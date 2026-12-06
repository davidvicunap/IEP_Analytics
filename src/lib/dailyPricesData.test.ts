import { beforeAll, describe, expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "@/db/schema";
import type { Db } from "@/db/client";
import { memoryDaily, postgresDaily, refreshInUse, storedHistory, symbolsInUse, type DailyStore, type HistoryDeps, type PriceSource } from "./dailyPricesData";
import type { Split } from "./splits";
import type { Candle, Result } from "./types";

let db: Db;
beforeAll(async () => {
  const pg = drizzle(new PGlite(), { schema });
  await migrate(pg, { migrationsFolder: "./drizzle" });
  db = pg as unknown as Db;
});

const bar = (time: string, close: number): Candle => ({ time, open: close, high: close + 1, low: close - 1, close, volume: 1000 });
const weekdays = (from: string, to: string) => {
  const out: string[] = [];
  for (let t = Date.parse(from); t <= Date.parse(to); t += 86_400_000) if (![0, 6].includes(new Date(t).getUTCDay())) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
};

// Tuesday 2026-11-24, 10:00 New York: Monday's bar is the latest final one.
const TUE_MORNING = new Date("2026-11-24T15:00:00Z");
const TUE_EVENING = new Date("2026-11-24T23:30:00Z");

/** A provider with a price per day (100 + day index), counting calls; `scale` restates history. */
function provider(name: PriceSource["name"] = "fmp", clock: { now: Date } = { now: TUE_MORNING }) {
  const days = weekdays("2021-11-01", "2026-11-27");
  const p = {
    calls: [] as { symbol: string; from: string }[],
    fail: false,
    scale: (_time: string) => 1,
    source: {
      name,
      history: async (symbol: string, from: string): Promise<Result<Candle[]>> => {
        p.calls.push({ symbol, from });
        if (p.fail) return { ok: false, error: "rate_limited" };
        // The provider also gives the day in progress, which the store must leave out.
        return { ok: true, data: days.filter((d) => d >= from).map((d) => bar(d, (100 + days.indexOf(d) * 0.01) / p.scale(d))), fetchedAt: clock.now.toISOString() };
      },
    } as PriceSource,
  };
  return p;
}


const stores: [string, () => DailyStore][] = [
  ["Postgres (real migration on PGlite)", () => postgresDaily(db)],
  ["memory (demo mode)", () => memoryDaily()],
];

describe.each(stores)("the daily price store: %s", (_name, makeStore) => {
  let n = 0;
  const setup = (splits: Split[] = []) => {
    const clock = { now: TUE_MORNING };
    const p = provider("fmp", clock);
    const symbol = `T${++n}`; // a fresh symbol per test (one shared database)
    const store = makeStore();
    const deps: HistoryDeps = { store, source: p.source, splits: async () => splits, now: () => clock.now };
    return { p, symbol, clock, store, deps };
  };

  it("fills 5 years on first use with one call, then answers from the store the same market day (0 calls)", async () => {
    const { p, symbol, deps } = setup();
    const first = await storedHistory(symbol, deps);
    expect(p.calls).toEqual([{ symbol, from: "2021-11-24" }]);
    expect(first.ok && first.data.at(-1)!.time).toBe("2026-11-23"); // Tuesday's bar in progress is left out
    expect(first.ok && first.data[0].time).toBe("2021-11-24");
    const again = await storedHistory(symbol, deps);
    expect(p.calls).toHaveLength(1);
    expect(again).toEqual(first);
  });

  it("after the next bar settles, asks only for the days since (10 days back to compare) and appends", async () => {
    const { p, symbol, clock, deps } = setup();
    await storedHistory(symbol, deps);
    clock.now = TUE_EVENING;
    const r = await storedHistory(symbol, deps);
    expect(p.calls.at(-1)).toEqual({ symbol, from: "2026-11-13" });
    expect(r.ok && r.data.at(-1)!.time).toBe("2026-11-24");
    expect(r.ok && r.data.length).toBe(weekdays("2021-11-24", "2026-11-24").length);
    await storedHistory(symbol, deps);
    expect(p.calls).toHaveLength(2); // once per market day
  });

  it("when the provider can't answer a refresh, serves the stored days with the time they were last renewed", async () => {
    const { p, symbol, clock, deps } = setup();
    const first = await storedHistory(symbol, deps);
    clock.now = TUE_EVENING;
    p.fail = true;
    const r = await storedHistory(symbol, deps);
    expect(r.ok).toBe(true);
    expect(r.ok && first.ok && r.fetchedAt).toBe(first.ok && first.fetchedAt);
    expect(r.ok && r.data.at(-1)!.time).toBe("2026-11-23");
  });

  it("a first fill that fails is shown as the provider's failure, never filled", async () => {
    const { p, symbol, deps } = setup();
    p.fail = true;
    expect(await storedHistory(symbol, deps)).toEqual({ ok: false, error: "rate_limited" });
  });

  it("the provider adjusted its history for a 2-for-1 split since we stored it: the stored days are rescaled, not fetched again", async () => {
    const { p, symbol, clock, deps, store } = setup();
    const before = await storedHistory(symbol, deps);
    p.scale = (d) => (d < "2026-11-24" ? 2 : 1); // split effective Tuesday; older days now at half
    clock.now = TUE_EVENING;
    const r = await storedHistory(symbol, deps);
    expect(p.calls).toHaveLength(2); // no second fill
    if (!r.ok || !before.ok) throw new Error("expected data");
    expect(r.data[0].close).toBeCloseTo(before.data[0].close / 2, 10);
    expect(r.data[0].volume).toBe(2000);
    expect(r.data.at(-1)).toMatchObject({ time: "2026-11-24" });
    expect((await store.days(symbol))[0].close).toBeCloseTo(before.data[0].close / 2, 10); // kept rescaled
  });

  it("past prices changed by something other than a split: filled again (a second call)", async () => {
    const { p, symbol, clock, deps } = setup();
    await storedHistory(symbol, deps);
    p.scale = (d) => (d < "2026-11-20" ? 1.03 : 1);
    clock.now = TUE_EVENING;
    const r = await storedHistory(symbol, deps);
    expect(p.calls.map((c) => c.from)).toEqual(["2021-11-24", "2026-11-13", "2021-11-24"]);
    expect(r.ok && r.data[0].close).toBeCloseTo(100 / 1.03 + weekdaysBefore("2021-11-24") * 0.01 / 1.03, 6);
  });

  it("a split we know of, not yet in the stored prices, applies on reading", async () => {
    // Stored on Tuesday; a 4-for-1 split takes effect Wednesday (and the quote has already shown it).
    const { symbol, deps } = setup([{ symbol: "X", ratio: 4, date: "2026-11-25" }]);
    const r = await storedHistory(symbol, deps);
    expect(r.ok && r.data.at(-1)!.close).toBeCloseTo((100 + weekdaysBefore("2026-11-23") * 0.01) / 4, 10);
  });

  it("asks once for simultaneous reads of the same symbol", async () => {
    const { p, symbol, deps } = setup();
    await Promise.all([storedHistory(symbol, deps), storedHistory(symbol, deps), storedHistory(symbol, deps)]);
    expect(p.calls).toHaveLength(1);
  });

  it("never serves demo days as real ones: a series from the other source is filled again", async () => {
    const { symbol, store, clock } = setup();
    const demo = provider("demo", clock);
    const real = provider("fmp", clock);
    await storedHistory(symbol, { store, source: demo.source, splits: async () => [], now: () => clock.now });
    await storedHistory(symbol, { store, source: real.source, splits: async () => [], now: () => clock.now });
    expect(real.calls).toEqual([{ symbol, from: "2021-11-24" }]);
    expect(await store.state(symbol)).toMatchObject({ source: "fmp" });
  });
});

const weekdaysBefore = (day: string) => weekdays("2021-11-01", day).length - 1;

describe("the after-close refresh", () => {
  it("renews symbols in use within the budget, counts the rest as deferred, and drops idle series", async () => {
    const store = memoryDaily();
    const clock = { now: new Date("2026-11-23T23:30:00Z") }; // Monday evening
    const p = provider("fmp", clock);
    const deps: HistoryDeps = { store, source: p.source, splits: async () => [], now: () => clock.now };
    // A series nobody uses, last asked for in September: dropped.
    await store.write("OLD", { source: "fmp", rows: [bar("2026-09-01", 10)], fetchedAt: "2026-09-01T23:00:00Z", covers: "2026-09-01", replace: true, rescale: null });
    await storedHistory("SPY", deps); // already current
    // 3 calls: room for two more series (a refresh can take two calls when the history was restated).
    const s = await refreshInUse(["SPY", "QQQ", "MSFT", "KO"], deps, 3);
    expect(s).toEqual({ inUse: 4, current: 1, refreshed: 2, failed: 0, deferred: 1, calls: 2, dropped: 1 });
    expect(await store.state("OLD")).toBeNull();
    expect(await store.state("KO")).toBeNull(); // deferred to the next run (or the first view)
  });

  it("counts a provider failure as failed, not renewed", async () => {
    const p = provider();
    p.fail = true;
    const deps: HistoryDeps = { store: memoryDaily(), source: p.source, splits: async () => [], now: () => new Date("2026-11-23T23:30:00Z") };
    expect(await refreshInUse(["SPY"], deps, 10)).toMatchObject({ refreshed: 0, failed: 1, calls: 1 });
  });

  it("symbols in use: benchmarks first, then notebooks, trades and followed lists, each once", async () => {
    await db.insert(schema.researchNotes).values({ owner: "ana", symbol: "MSFT", updatedAt: new Date() }).onConflictDoNothing();
    await db.insert(schema.trades).values({ id: "t1", owner: "ana", symbol: "KO", side: "buy", shares: 1, price: 60, date: "2026-01-02" });
    await db.insert(schema.userPrefs).values({ owner: "ben", key: "watchlist", value: ["MSFT", "JPM"], updatedAt: new Date() });
    expect(await symbolsInUse(db)).toEqual(["SPY", "QQQ", "MSFT", "KO", "JPM"]);
  });
});

describe("a database that can't be read", () => {
  it("asks the provider directly rather than failing", async () => {
    const p = provider();
    const broken = { ...memoryDaily(), state: vi.fn(async () => Promise.reject(new Error("down"))) };
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await storedHistory("ORCL", { store: broken, source: p.source, splits: async () => [], now: () => TUE_MORNING });
    expect(r.ok && r.data.at(-1)!.time).toBe("2026-11-23");
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});
