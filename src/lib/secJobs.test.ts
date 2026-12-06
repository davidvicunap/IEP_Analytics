import { beforeEach, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "@/db/schema";
import type { Db } from "@/db/client";
import { runSectorJobs } from "./secJobs";

let db: Db;
let calls: (number | undefined)[];
const refresh = async (_db: Db, _now?: Date, _f?: unknown, onlyYear?: number) => {
  calls.push(onlyYear);
  return { year: onlyYear ?? 2025, companies: 1 };
};
const store = (year: number, inputs: Record<string, number>, updatedAt = new Date()) => db.insert(schema.companyMetrics).values({ cik: 1, year, inputs, updatedAt });

beforeEach(async () => {
  const pg = drizzle(new PGlite(), { schema });
  await migrate(pg, { migrationsFolder: "./drizzle" });
  db = pg as unknown as Db;
  calls = [];
});

describe("the weekly SEC figures", () => {
  it("are stored when there are none", async () => {
    expect((await runSectorJobs(db, 0, refresh)).metrics).toEqual({ year: 2025, companies: 1 });
    expect(calls).toEqual([undefined]);
  });

  it("are refreshed when a week old or missing the screener's figures", async () => {
    await store(2025, { netIncome: 1, currentAssets: 2 }, new Date(Date.now() - 8 * 86_400_000));
    await runSectorJobs(db, 0, refresh);
    await db.delete(schema.companyMetrics);
    await store(2025, { netIncome: 1 });
    await runSectorJobs(db, 0, refresh);
    expect(calls).toEqual([undefined, undefined]);
  });

  it("add the year before once, on a run with nothing else to refresh", async () => {
    await store(2025, { netIncome: 1, currentAssets: 2 });
    expect(await runSectorJobs(db, 0, refresh)).toMatchObject({ metrics: { fresh: true, year: 2025 }, priorYear: { year: 2024 } });
    expect(calls).toEqual([2024]);
    await store(2024, { netIncome: 1, currentAssets: 2 });
    await runSectorJobs(db, 0, refresh);
    expect(calls).toEqual([2024]);
  });
});
