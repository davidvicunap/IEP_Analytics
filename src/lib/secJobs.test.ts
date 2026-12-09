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
const run = () => runSectorJobs(db, 0, refresh, quarters, snapshot);
const complete = { netIncome: 1, currentAssets: 2, stockComp: 1 };
const sources = { netIncome: { c: "NetIncomeLoss", a: "0000000001-26-000001", e: "2025-12-31" } };
const store = (year: number, inputs: Record<string, number>, updatedAt = new Date(), withSources = true) =>
  db.insert(schema.companyMetrics).values({ cik: 1, year, inputs, sources: withSources ? sources : null, updatedAt });

beforeEach(async () => {
  const pg = drizzle(new PGlite(), { schema });
  await migrate(pg, { migrationsFolder: "./drizzle" });
  db = pg as unknown as Db;
  calls = [];
  quarterRuns = 0;
  snapshots = 0;
  quartersFresh = false;
});

describe("the weekly SEC figures", () => {
  it("are stored when there are none", async () => {
    expect((await run()).metrics).toEqual({ year: 2025, companies: 1 });
    expect(calls).toEqual([undefined]);
  });

  it("are refreshed when a week old, or missing stock pay or the filing sources", async () => {
    await store(2025, complete, new Date(Date.now() - 8 * 86_400_000));
    await run();
    await db.delete(schema.companyMetrics);
    await store(2025, { netIncome: 1, currentAssets: 2 });
    await run();
    await db.delete(schema.companyMetrics);
    await store(2025, complete, new Date(), false);
    await run();
    expect(calls).toEqual([undefined, undefined, undefined]);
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

  it("record the condition scores on every run, even when the figures failed", async () => {
    const failing = async () => {
      throw new Error("sec down");
    };
    const out = await runSectorJobs(db, 0, failing, quarters, snapshot);
    expect(out).toMatchObject({ metricsError: "sec down", conditions: { scored: 1, recorded: 1 } });
    expect(snapshots).toBe(1);
  });
});
