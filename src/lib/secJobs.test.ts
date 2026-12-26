import { beforeEach, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "@/db/schema";
import type { Db } from "@/db/client";
import { runSectorJobs } from "./secJobs";

let db: Db;
let calls: (number | undefined)[];
let quarterRuns: number;
let snapshots: number;
let quartersFresh: boolean;
const refresh = async (_db: Db, _now?: Date, _f?: unknown, onlyYear?: number) => {
  calls.push(onlyYear);
  return { year: onlyYear ?? 2025, companies: 1 };
};
const quarters = async () => {
  quarterRuns++;
  return quartersFresh ? { fresh: true, quarters: "CY2025Q3" } : { quarters: [{ quarter: "CY2025Q3", companies: 1 }] };
};
const snapshot = async () => {
  snapshots++;
  return { scored: 1, recorded: 1 };
};
const BEFORE_AUGUST = new Date("2026-07-01T07:41:00Z");
/** Whether the newest years', then the past years', net incomes have been read. */
let read: { newest: boolean; past: boolean };
let netIncomeRuns: (number | null)[];
const netIncomes = async (_db: Db, _budget: number, since: number | null = null) => {
  netIncomeRuns.push(since);
  return (since === null ? read.past : read.newest) ? { fresh: true as const } : { companies: 1, left: 0 };
};
const run = (now = BEFORE_AUGUST, budget = 0) => runSectorJobs(db, budget, refresh, quarters, snapshot, now, netIncomes);
const complete = { netIncome: 1, currentAssets: 2, stockComp: 1, shortTermInvestments: 1 };
const sources = { netIncome: { c: "NetIncomeLoss", a: "0000000001-26-000001", e: "2025-12-31" } };
const store = (year: number, inputs: Record<string, number>, updatedAt = BEFORE_AUGUST, withSources = true, periodEnd: string | null = `${year}-12-31`) =>
  db.insert(schema.companyMetrics).values({ cik: 1, year, inputs, sources: withSources ? sources : null, periodEnd, updatedAt });

beforeEach(async () => {
  const pg = drizzle(new PGlite(), { schema });
  await migrate(pg, { migrationsFolder: "./drizzle" });
  db = pg as unknown as Db;
  calls = [];
  quarterRuns = 0;
  snapshots = 0;
  quartersFresh = false;
  read = { newest: true, past: true };
  netIncomeRuns = [];
});

describe("the weekly SEC figures", () => {
  it("are stored when there are none", async () => {
    expect((await run()).metrics).toEqual({ year: 2025, companies: 1 });
    expect(calls).toEqual([undefined]);
  });

  it("are refreshed when a week old, or missing the last figure added (short-term investments), the filing sources or the year end", async () => {
    await store(2025, complete, new Date(BEFORE_AUGUST.getTime() - 8 * 86_400_000));
    await run();
    await db.delete(schema.companyMetrics);
    await store(2025, { netIncome: 1, currentAssets: 2, stockComp: 1 });
    await run();
    await db.delete(schema.companyMetrics);
    await store(2025, complete, BEFORE_AUGUST, false);
    await run();
    await db.delete(schema.companyMetrics);
    await store(2025, complete, BEFORE_AUGUST, true, null); // balances not matched to the year end yet
    await run();
    expect(calls).toEqual([undefined, undefined, undefined, undefined]);
    expect(quarterRuns).toBe(0);
  });

  it("add the year before once, on a run with nothing else to refresh", async () => {
    await store(2025, complete);
    expect(await run()).toMatchObject({ metrics: { fresh: true, year: 2025 }, priorYear: { year: 2024 } });
    expect(calls).toEqual([2024]);
    await store(2024, complete);
    await run();
    expect(calls).toEqual([2024]);
  });

  it("from August, read every day the year some companies have already reported", async () => {
    const august = new Date("2026-08-20T07:41:00Z");
    await store(2025, complete, august);
    await db.insert(schema.companyMetrics).values({ cik: 2, year: 2025, inputs: complete, sources, periodEnd: "2025-12-31", updatedAt: august }); // hasn't reported 2026
    expect(await run(august)).toMatchObject({ newerYear: { year: 2026 } });
    await store(2026, complete, august);
    await run(august);
    expect(calls).toEqual([2026, 2024]); // read today already: on to the year before
  });

  it("do several steps in one run while there is time", async () => {
    await store(2025, complete);
    await store(2024, complete);
    quartersFresh = true;
    const fill = async (_db: Db, now?: Date, _f?: unknown, onlyYear?: number) => {
      calls.push(onlyYear);
      await store(onlyYear!, complete, now);
      return { year: onlyYear!, companies: 1 };
    };
    await runSectorJobs(db, 60_000, fill, quarters, snapshot, BEFORE_AUGUST, netIncomes);
    expect(calls).toEqual([2023, 2022, 2021, 2020, 2019, 2018]);
    expect(snapshots).toBe(1);
  });

  it("then fill the quarters, and once they're fresh one past year per run", async () => {
    await store(2025, complete);
    await store(2024, complete);
    expect(await run()).toMatchObject({ quarters: { quarters: [{ quarter: "CY2025Q3", companies: 1 }] } });
    expect(calls).toEqual([]);
    quartersFresh = true;
    expect(await run()).toMatchObject({ pastYear: { year: 2023 } });
    await store(2023, complete);
    await run();
    expect(calls).toEqual([2023, 2022]);
    expect(quarterRuns).toBe(3);
  });

  it("read the newest years' net incomes from the annual reports before the quarters, and the past years' last", async () => {
    for (let y = 2025; y >= 2018; y--) await store(y, complete);
    read = { newest: false, past: false };
    quartersFresh = true;
    expect(await run()).toMatchObject({ netIncome: { companies: 1 } });
    expect(quarterRuns).toBe(0);
    read.newest = true;
    expect(await run()).toMatchObject({ quarters: { fresh: true }, netIncome: { companies: 1 } });
    expect(netIncomeRuns).toEqual([2024, 2024, null]);
  });

  it("record the condition scores on every run, even when the figures failed", async () => {
    const failing = async () => {
      throw new Error("sec down");
    };
    const out = await runSectorJobs(db, 0, failing, quarters, snapshot, undefined, netIncomes);
    expect(out).toMatchObject({ metricsError: "sec down", conditions: { scored: 1, recorded: 1 } });
    expect(snapshots).toBe(1);
  });
});
