import { beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "@/db/schema";
import type { Db } from "@/db/client";
import { SYNC_STALE_MS, dueForSync, syncTrackedInsiders, trackedSymbols } from "./insiderSync";

const HOUR = 3_600_000;
const now = Date.parse("2026-11-29T11:07:00Z");

describe("which companies the daily sync reads", () => {
  it("never read first, then unfinished, then the oldest; fresh ones wait", () => {
    const at = (h: number) => new Date(now - h * HOUR);
    const due = dueForSync(
      [
        { cik: 1, checkedAt: at(30), pending: 0 },
        { cik: 2, checkedAt: at(2), pending: 0 }, // fresh
        { cik: 3, checkedAt: null, pending: 0 },
        { cik: 4, checkedAt: at(1), pending: 5 },
        { cik: 5, checkedAt: at(13), pending: 0 },
      ],
      now,
    );
    expect(due).toEqual([3, 4, 1, 5]);
    expect(SYNC_STALE_MS).toBe(12 * HOUR);
  });
});

describe("syncing everyone's companies", () => {
  let db: Db;
  beforeAll(async () => {
    const pg = drizzle(new PGlite(), { schema });
    await migrate(pg, { migrationsFolder: "./drizzle" });
    db = pg as unknown as Db;
    const sec = (symbol: string, cik: number) => ({ symbol, cik, name: `${symbol} Inc.`, exchange: "NASDAQ" });
    await db.insert(schema.securities).values([sec("ORCL", 1341439), sec("MSFT", 789019), sec("KO", 21344), sec("NVDA", 1045810), sec("IBM", 51143)]);
    const t = new Date(now);
    await db.insert(schema.userPrefs).values([
      { owner: "ana", key: "watchlist", value: ["ORCL", "MSFT"], updatedAt: t },
      { owner: "luis", key: "watchlist", value: ["MSFT", "bad ticker!"], updatedAt: t },
      { owner: "ana", key: "screens", value: [{ name: "x" }], updatedAt: t }, // not a list of companies
    ]);
    await db.insert(schema.researchNotes).values({ owner: "ana", symbol: "KO", updatedAt: t });
    await db.insert(schema.trades).values({ id: "t1", owner: "luis", symbol: "NVDA", side: "buy", date: "2026-01-02", shares: 1, price: 100, fees: 0, createdAt: t });
    await db.insert(schema.insiderChecks).values({ issuerCik: 789019, checkedAt: new Date(now - HOUR), pending: 0 }); // MSFT is fresh
  });

  it("collects followed, researched and traded companies once each", async () => {
    expect((await trackedSymbols(db)).sort()).toEqual(["KO", "MSFT", "NVDA", "ORCL"]);
  });

  it("reads the due ones and stops when the SEC asks to slow down", async () => {
    const read: number[] = [];
    const r = await syncTrackedInsiders(db, {
      now,
      read: async (_db, cik) => {
        read.push(cik);
        if (read.length === 2) throw Object.assign(new Error("429"), { status: 429 });
        return { read: 0, failed: 0, pending: 0 };
      },
    });
    expect(r).toMatchObject({ tracked: 4, due: 3, synced: 1, failed: 1, left: 1 }); // MSFT skipped (fresh); one left for tomorrow
    expect(read.length).toBe(2);
    expect(read).not.toContain(789019);
  });
});
