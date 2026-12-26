import { beforeEach, describe, expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";

vi.mock("next/cache", () => ({ unstable_cache: (f: (...a: unknown[]) => unknown) => f }));
vi.mock("./secSample", async (original) => ({ ...(await original<typeof import("./secSample")>()), usingSample: () => false }));

import type { Db } from "@/db/client";
import * as schema from "@/db/schema";
import { tenK } from "./__fixtures__/tenK";
import { DOC_VERSION } from "./filingDoc";
import { buildDoc } from "./filingDocBuild";
import { forgetDocs, inUse, loadDoc, pack, prepareDocs, readReport, RETRY_MS, unpack } from "./filingDocData";
import type { Filing } from "./filingsShared";

const KO = 21344;
const MSFT = 789019;
const at = new Date("2026-11-01T00:00:00Z");
const f = (form: string, accn: string, over: Partial<Filing> = {}): Filing => ({ accn, form, filed: "2026-10-28", reportDate: null, primaryDocument: `${form.toLowerCase()}.htm`, description: "", items: [], inlineXbrl: false, ...over });
const doc = buildDoc([{ name: "acme.htm", type: "10-K", html: tenK() }], "10-K");

let db: Db;
beforeEach(async () => {
  forgetDocs();
  vi.spyOn(console, "error").mockImplementation(() => {});
  const pg = drizzle(new PGlite(), { schema });
  await migrate(pg, { migrationsFolder: "./drizzle" });
  db = pg as unknown as Db;
  await db.insert(schema.securities).values([
    { symbol: "KO", cik: KO, name: "Coca-Cola", sic: 2080, sicDescription: "BEVERAGES", rank: 1 },
    { symbol: "MSFT", cik: MSFT, name: "Microsoft", sic: 7372, sicDescription: "SOFTWARE", rank: 2 },
  ]);
  await db.insert(schema.userPrefs).values({ owner: "ana", key: "watchlist", value: ["KO"], updatedAt: at });
});
const stored = async () => (await db.select().from(schema.filingDocs)).map((r) => [r.cik, r.accn, r.status]);

describe("a report, read once", () => {
  it("packs and unpacks whole", () => {
    expect(unpack(pack(doc))).toEqual(doc);
  });

  it("is kept for a company someone follows, and read again only from there", async () => {
    const read = vi.fn(async () => doc);
    expect(await inUse(db, KO)).toBe(true);
    await loadDoc(db, KO, f("10-K", "a"), { read });
    forgetDocs();
    expect(await loadDoc(db, KO, f("10-K", "a"), { read })).toEqual(doc);
    expect(read).toHaveBeenCalledTimes(1);
    expect(await stored()).toEqual([[KO, "a", "ok"]]);
  });

  it("isn't stored for a company nobody uses", async () => {
    expect(await inUse(db, MSFT)).toBe(false);
    vi.stubGlobal("fetch", async () => new Response(tenK()));
    await loadDoc(db, MSFT, f("10-K", "m"));
    expect(await stored()).toEqual([]);
    vi.unstubAllGlobals();
  });

  it("a failed read is remembered and tried again after a while, not on every visit", async () => {
    const read = vi.fn(async (): Promise<typeof doc> => {
      throw new Error("HTTP 503");
    });
    const load = (now: number) => {
      forgetDocs();
      return loadDoc(db, KO, f("10-K", "a"), { read, now: new Date(now) });
    };
    await expect(load(at.getTime())).rejects.toThrow("503");
    await expect(load(at.getTime() + 60_000)).rejects.toThrow("the last read failed");
    expect(read).toHaveBeenCalledTimes(1);
    read.mockResolvedValue(doc);
    expect(await load(at.getTime() + RETRY_MS + 1)).toEqual(doc);
    expect(await stored()).toEqual([[KO, "a", "ok"]]);
  });

  it("one made by an older parser is read again", async () => {
    await db.insert(schema.filingDocs).values({ cik: KO, accn: "a", form: "10-K", filed: "2026-10-28", version: DOC_VERSION - 1, status: "ok", body: pack({ ...doc, blocks: [] }), checkedAt: at });
    expect((await loadDoc(db, KO, f("10-K", "a"), { read: async () => doc })).blocks.length).toBe(doc.blocks.length);
  });
});

describe("which files make a report", () => {
  const index = (rows: [string, string][]) => `<table summary="Document Format Files">${rows.map(([n, t]) => `<tr><td>1</td><td>x</td><td><a href="/a/${n}">${n}</a></td><td>${t}</td></tr>`).join("")}</table>`;

  it("a 10-K is one request; an 8-K also reads its index and its press release", async () => {
    const asked: string[] = [];
    const text = async (url: string) => {
      asked.push(url.split("/").pop()!);
      if (url.endsWith("-index.htm")) return index([["8-k.htm", "8-K"], ["pr.htm", "EX-99.1"]]);
      return url.endsWith("pr.htm") ? "<p><b>Record quarter</b></p><p>Revenue grew.</p>" : url.endsWith("8-k.htm") ? "<p>Item 2.02. Results of Operations</p>" : tenK();
    };
    await readReport(KO, f("8-K", "0000000001-26-000001"), text);
    expect(asked).toEqual(["0000000001-26-000001-index.htm", "pr.htm", "8-k.htm"]);
  });
});

describe("reports kept ready", () => {
  it("reads each company's newest ones once, press releases first, and drops companies nobody uses", async () => {
    await db.insert(schema.filingDocs).values({ cik: MSFT, accn: "old", form: "10-K", filed: "2025-07-30", version: DOC_VERSION, status: "ok", body: pack(doc), checkedAt: at });
    const list = [f("4", "x"), f("10-Q", "q2"), f("8-K", "r2", { items: ["2.02"] }), f("10-Q", "q1"), f("10-K", "k1")];
    const read = vi.fn(async () => doc);
    const filings = (async () => ({ ok: true, fetchedAt: "", data: { symbol: "KO", cik: KO, name: "Coca-Cola", filings: list, older: { available: false, loaded: false } } })) as never;
    const run = () => prepareDocs(db, ["KO"], { deadline: Date.now() + 60_000, now: at, read, filings });
    expect(await run()).toEqual({ read: 3, failed: 0, dropped: 1 });
    expect((read.mock.calls as unknown as [number, Filing][]).map((c) => c[1].accn)).toEqual(["r2", "q2", "k1"]);
    expect(await run()).toEqual({ read: 0, failed: 0, dropped: 0 });
    // With no list to go by, nothing is dropped; out of time, nothing is read.
    expect(await prepareDocs(db, [], { deadline: Date.now() + 1000 })).toEqual({ read: 0, failed: 0, dropped: 0 });
    expect((await stored()).length).toBe(3);
  });
});
