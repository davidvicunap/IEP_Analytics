import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "@/db/schema";
import type { Db } from "@/db/client";
import { eq } from "drizzle-orm";
import { buildInsiders, filingIndexUrl, refreshInsiders } from "./insiders";

const SALE = readFileSync("src/lib/__fixtures__/form4/aapl-sale-10b5-1.xml", "utf8");
const MIXED = readFileSync("src/lib/__fixtures__/form4/aapl-exercise-sale-gift.xml", "utf8");
// A purchase, made from the sale fixture (test only).
const BUY = SALE.replace("<transactionCode>S</transactionCode>", "<transactionCode>P</transactionCode>")
  .replace("<value>D</value>\n                </transactionAcquiredDisposedCode>", "<value>A</value>\n                </transactionAcquiredDisposedCode>")
  .replace("<aff10b5One>true</aff10b5One>", "<aff10b5One>false</aff10b5One>")
  .replace(/<footnote id="F1">[^<]*<\/footnote>/, '<footnote id="F1">Open market purchase.</footnote>');

const submissions = {
  filings: {
    recent: {
      form: ["4", "4", "4/A", "4", "4", "8-K", "4"],
      filingDate: ["2026-11-05", "2026-10-29", "2026-10-28", "2026-10-22", "2026-06-01", "2026-05-01", "2024-01-10"],
      accessionNumber: ["acc-sale", "acc-mixed", "acc-amend", "acc-missing", "acc-buy", "acc-8k", "acc-old"],
      primaryDocument: ["xslF345X06/form4.xml", "xslF345X06/form4.xml", "xslF345X06/form4.xml", "xslF345X06/form4.xml", "xslF345X06/form4.xml", "a.htm", "xslF345X06/form4.xml"],
    },
  },
};

let db: Db;
const fetched: string[] = [];
const fetchJson = async () => submissions;
const docs: Record<string, string | number> = { accsale: SALE, accmixed: MIXED, accbuy: BUY, accmissing: 404 };
const fetchText = async (url: string) => {
  fetched.push(url);
  const key = url.split("/").at(-2)!.replace(/-/g, "");
  const doc = docs[key];
  if (typeof doc === "number") throw Object.assign(new Error(String(doc)), { status: doc });
  if (doc === undefined) throw Object.assign(new Error("unexpected"), { status: 500 });
  return doc;
};

beforeAll(async () => {
  const pg = drizzle(new PGlite(), { schema });
  await migrate(pg, { migrationsFolder: "./drizzle" });
  db = pg as unknown as Db;
});

describe("refreshInsiders", () => {
  it("reads new Form 4s in the window, skips amendments and records missing documents", async () => {
    const r = await refreshInsiders(db, 320193, { today: "2026-11-07", fetchJson, fetchText });
    expect(r).toEqual({ read: 3, failed: 1, pending: 0 });
    expect(fetched.map((u) => u.split("/").at(-2))).toEqual(["accsale", "accmixed", "accmissing", "accbuy"]); // newest first, no 4/A, no 2024
    const filings = await db.select().from(schema.insiderFilings);
    expect(filings.find((f) => f.accn === "acc-missing")?.status).toBe("error");
  });

  it("downloads nothing again on the next check", async () => {
    fetched.length = 0;
    expect(await refreshInsiders(db, 320193, { today: "2026-11-07", fetchJson, fetchText })).toEqual({ read: 0, failed: 0, pending: 0 });
    expect(fetched).toEqual([]);
  });

  it("stops on a rate limit and leaves the rest pending", async () => {
    const other = { filings: { recent: { ...submissions.filings.recent, accessionNumber: submissions.filings.recent.accessionNumber.map((a) => `x-${a}`) } } };
    const limited = async () => {
      throw Object.assign(new Error("429"), { status: 429 });
    };
    const r = await refreshInsiders(db, 999, { today: "2026-11-07", fetchJson: async () => other, fetchText: limited });
    expect(r).toEqual({ read: 0, failed: 0, pending: 4 });
  });
});

describe("buildInsiders", () => {
  it("summarizes 12 months and lists purchases and sales with links to EDGAR", async () => {
    const r = await buildInsiders(db, "AAPL", 320193, { today: "2026-11-07", fetchJson, fetchText });
    if (!r.ok) throw new Error(r.error);
    const { summary, recent, pending } = r.data;
    expect(pending).toBe(0);
    expect(summary.purchases).toMatchObject({ count: 1, insiders: 1, shares: 2399 });
    expect(summary.plannedSales.count).toBe(5); // 1 + 4 sales, all under 10b5-1 plans
    expect(summary.sales.count).toBe(0);
    expect(summary.otherCount).toBe(3); // exercise, withholding, gift
    expect(recent[0]).toMatchObject({ accn: "acc-sale", code: "S", url: filingIndexUrl(320193, "acc-sale") });
    expect(recent.every((t) => t.code === "S" || t.code === "P")).toBe(true);
  });

  it("a stale company answers from what's stored at once and finishes reading after the response", async () => {
    await db.update(schema.insiderChecks).set({ checkedAt: new Date(Date.now() - 7 * 3_600_000) }).where(eq(schema.insiderChecks.issuerCik, 320193));
    let lists = 0;
    const countingJson = async () => (lists++, submissions);
    const later: (() => Promise<unknown>)[] = [];
    const r = await buildInsiders(db, "AAPL", 320193, { today: "2026-11-07", fetchJson: countingJson, fetchText, background: (w) => later.push(w) });
    expect(r.ok && r.data.summary.purchases.count).toBe(1); // the stored data
    expect([lists, later.length]).toEqual([0, 1]); // nothing asked of the SEC yet; one read scheduled
    // Asked again before it ran: no second read for the same company.
    await buildInsiders(db, "AAPL", 320193, { today: "2026-11-07", fetchJson: countingJson, fetchText, background: (w) => later.push(w) });
    expect(later.length).toBe(1);
    await later[0]();
    expect(lists).toBe(1);
    const [check] = await db.select().from(schema.insiderChecks).where(eq(schema.insiderChecks.issuerCik, 320193));
    expect(Date.now() - check.checkedAt.getTime()).toBeLessThan(60_000); // fresh again
  });

  it("a company never read answers after a short first read, marked partial, and the rest is read after the response", async () => {
    const recent = { form: ["4", "4", "4"], filingDate: ["2026-11-05", "2026-11-04", "2026-11-03"], accessionNumber: ["b-1", "b-2", "b-3"], primaryDocument: ["f.xml", "f.xml", "f.xml"] };
    const slowJson = async () => ({ filings: { recent } });
    const slowText = async () => {
      await new Promise((r) => setTimeout(r, 40));
      return SALE;
    };
    const later: (() => Promise<unknown>)[] = [];
    const r = await buildInsiders(db, "BUSY", 777, { today: "2026-11-07", fetchJson: slowJson, fetchText: slowText, firstReadMs: 50, background: (w) => later.push(w) });
    if (!r.ok) throw new Error(r.error);
    expect(r.data.pending).toBeGreaterThan(0); // answered before everything was read
    expect(later.length).toBe(1); // and the rest is on its way
    await later[0]();
    const done = await buildInsiders(db, "BUSY", 777, { today: "2026-11-07", fetchJson: slowJson, fetchText: slowText, background: (w) => later.push(w) });
    expect(done.ok && done.data.pending).toBe(0);
    expect(later.length).toBe(1); // fresh and complete: nothing more to do
  });

  it("reports an error when the issuer has never been read and the SEC fails", async () => {
    const down = async () => {
      throw Object.assign(new Error("503"), { status: 503 });
    };
    expect(await buildInsiders(db, "NEW", 4242, { today: "2026-11-07", fetchJson: down, fetchText })).toEqual({ ok: false, error: "upstream" });
  });
});
