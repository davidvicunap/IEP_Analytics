import { beforeEach, describe, expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";

vi.mock("next/cache", () => ({ unstable_cache: (f: (...a: unknown[]) => unknown) => f }));
vi.mock("./secSample", async (original) => ({ ...(await original<typeof import("./secSample")>()), usingSample: () => false }));

import type { Db } from "@/db/client";
import * as schema from "@/db/schema";
import { kpiReportsOf } from "./companyKpisData";
import type { Filing } from "./filingsShared";
import { readPass, RETRY_MS } from "./reportPass";
import type { StatementSet } from "./secFinancials";

const KO = 21344;
const now = new Date("2026-11-01T00:00:00Z");
const reports = ["c", "b", "a"].map((accn) => ({ accn }));
let db: Db;
beforeEach(async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const pg = drizzle(new PGlite(), { schema });
  await migrate(pg, { migrationsFolder: "./drizzle" });
  db = pg as unknown as Db;
  await db.insert(schema.securities).values([{ symbol: "KO", cik: KO, name: "Coca-Cola", sic: 2080, sicDescription: "BEVERAGES", rank: 1 }]);
});
type Got = { v: number; accn: string };
const run = (read: (accn: string) => Promise<Got>, over: { deadline?: number; now?: Date; keep?: boolean; version?: number } = {}) =>
  readPass<Got, { accn: string }>(db, "kpis", KO, reports, { deadline: Date.now() + 5_000, now, keep: true, version: 1, atATime: 1, ...over, read: (r) => read(r.accn) });
const good = async (accn: string): Promise<Got> => ({ v: 1, accn });
const status = (code: number) => Object.assign(new Error(`HTTP ${code}`), { status: code });

describe("reading a run of past reports", () => {
  it("reads each once, newest first, and starts from what it kept", async () => {
    const order: string[] = [];
    const first = await run(async (a) => (order.push(a), good(a)));
    expect(order).toEqual(["c", "b", "a"]);
    expect(first).toMatchObject({ pending: 0, failed: 0 });
    const read = vi.fn(good);
    expect((await run(read)).got.size).toBe(3);
    expect(read).not.toHaveBeenCalled();
    // Kept by older rules: read again.
    expect((await run(async (a) => ({ v: 2, accn: a }), { version: 2 })).got.get("a")).toEqual({ v: 2, accn: "a" });
  });

  it("answers at the deadline with what it has, and says how many are left", async () => {
    let clock = 0;
    const pass = await run(async (a) => {
      clock++;
      if (clock === 1) await new Promise((r) => setTimeout(r, 60));
      return good(a);
    }, { deadline: Date.now() + 40 });
    expect(pass.got.size).toBe(1);
    expect(pass.pending).toBe(2);
  });

  it("a report that fails is counted, and tried again after a while, not on every visit", async () => {
    const read = vi.fn(async (a: string) => {
      if (a === "b") throw status(500);
      return good(a);
    });
    expect(await run(read)).toMatchObject({ pending: 0, failed: 1 });
    expect(await run(read)).toMatchObject({ pending: 0, failed: 1 });
    expect(read).toHaveBeenCalledTimes(3);
    expect(await run(good, { now: new Date(now.getTime() + RETRY_MS + 1) })).toMatchObject({ pending: 0, failed: 0 });
  });

  it("stops when the SEC asks to slow down: the rest are still to read, not failed", async () => {
    const pass = await run(async (a) => {
      if (a === "b") throw status(429);
      return good(a);
    });
    expect(pass).toMatchObject({ pending: 2, failed: 0 });
    await expect(readPass<Got, { accn: string }>(db, "kpis", 1, [{ accn: "z" }], { deadline: Date.now() + 5_000, keep: false, version: 1, atATime: 1, read: async () => { throw status(429); } })).rejects.toThrow("429");
  });

  it("keeps nothing for a company nobody uses", async () => {
    await run(good, { keep: undefined });
    expect(await db.select().from(schema.kpiReports)).toEqual([]);
  });
});

it("reads five years of 10-Ks and 10-Qs, and the press release that closes each year", () => {
  const f = (form: string, accn: string, filed: string, over: Partial<Filing> = {}): Filing => ({ accn, form, filed, reportDate: null, primaryDocument: "x.htm", description: "", items: [], inlineXbrl: false, ...over });
  const set = (p: [string, string][]) => ({ periods: p.map(([accn, end]) => ({ accn, end, label: "" })), lines: {} }) as unknown as StatementSet;
  const list = [f("10-Q", "q1", "2026-10-28"), f("8-K", "news-q1", "2026-10-27", { items: ["2.02", "9.01"] }), f("10-K", "k", "2026-07-29"), f("8-K", "news", "2026-07-28", { items: ["2.02", "9.01"] }), f("8-K", "older", "2026-04-28", { items: ["2.02", "9.01"] }), f("4", "x", "2026-04-01")];
  const got = kpiReportsOf({ annual: set([["k", "2026-06-30"]]), quarterly: set([["q1", "2026-09-30"]]) }, list);
  expect(got.map((r) => [r.accn, r.form, r.reportDate])).toEqual([["q1", "10-Q", "2026-09-30"], ["k", "10-K", "2026-06-30"], ["news", "8-K", "2026-06-30"]]);
});
