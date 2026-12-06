import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/client";
import * as schema from "@/db/schema";
import { COVERPAGE, H, INFOTABLE, row, SUBMISSION } from "./__fixtures__/thirteenF";
import { writeZip } from "./__fixtures__/zipWriter";
import { LISTING_13F, LISTING_FAILS, readInstitutions, refreshInstitutions, type InstitutionsReport, type ThirteenFSource } from "./institutionsData";

const SEC = "https://www.sec.gov";
const JUN = "/files/structureddata/data/form-13f-data-sets/01jun2026-31aug2026_form13f.zip";
const MAR = "/files/structureddata/data/form-13f-data-sets/01mar2026-31may2026_form13f.zip";
const SEP = "/files/structureddata/data/form-13f-data-sets/01sep2026-30nov2026_form13f.zip";
const FAILS = "/files/data/fails-deliver-data/cnsfails202611a.zip";

// The quarter before: fund 101 held 40 MSFT, 606 held 10 and has gone since; nobody held NVDA or JPM.
const MARCH = writeZip([
  { name: "COVERPAGE.tsv", data: "ACCESSION_NUMBER\tISAMENDMENT\tAMENDMENTTYPE\tFILINGMANAGER_NAME\tREPORTTYPE\nQ1\tN\t\tFund One\t13F HOLDINGS REPORT\nQ6\tN\t\tFund Six\t13F HOLDINGS REPORT" },
  { name: "INFOTABLE.tsv", data: [H, row("Q1", "594918104", 7600, 40), row("Q6", "594918104", 1000, 10)].join("\n") },
  { name: "SUBMISSION.tsv", data: "ACCESSION_NUMBER\tFILING_DATE\tSUBMISSIONTYPE\tCIK\tPERIODOFREPORT\nQ1\t01-MAY-2026\t13F-HR\t101\t31-MAR-2026\nQ6\t02-MAY-2026\t13F-HR\t606\t31-MAR-2026" },
]);
const JUNE = writeZip([
  { name: "COVERPAGE.tsv", data: COVERPAGE },
  { name: "INFOTABLE.tsv", data: INFOTABLE },
  { name: "SUBMISSION.tsv", data: SUBMISSION },
]);
const FAILS_ZIP = writeZip([
  { name: "cnsfails202611a.txt", data: "SETTLEMENT DATE|CUSIP|SYMBOL|QUANTITY (FAILS)|DESCRIPTION|PRICE\n20261103|594918104|MSFT|5|MICROSOFT CORP|400\n20261103|67066G104|NVDA|5|NVIDIA CORP|150\n20261104|46625H100|JPM|9|JPMORGAN CHASE|300\n" },
]);

function source(files: Map<string, Uint8Array>, listed: string[]) {
  const asked: string[] = [];
  const src: ThirteenFSource = {
    async page(url) {
      asked.push(url);
      if (url === LISTING_13F) return listed.map((p) => `<a href="${p}">set</a>`).join("\n");
      if (url === LISTING_FAILS) return `<a href="${FAILS}">fails</a>`;
      throw new Error(`no page ${url}`);
    },
    async range(url, start, end) {
      asked.push(url);
      const f = files.get(url);
      if (!f) throw new Error(`sec: HTTP 404 for ${url}`);
      const s = start < 0 ? Math.max(0, f.length + start) : start;
      return { bytes: f.subarray(s, (end ?? f.length - 1) + 1), size: f.length, modified: "2026-09-14T16:43:16.000Z" };
    },
    async stream(url, start, end) {
      asked.push(url);
      const f = files.get(url)!.subarray(start, end + 1);
      // In small pieces, as a download arrives.
      return (async function* () {
        for (let i = 0; i < f.length; i += 7) yield f.subarray(i, i + 7);
      })();
    },
  };
  return { src, asked };
}

let db: Db;
const follow = (symbols: string[]) =>
  db.insert(schema.userPrefs).values({ owner: "t", key: "watchlist", value: symbols, updatedAt: new Date() }).onConflictDoUpdate({ target: [schema.userPrefs.owner, schema.userPrefs.key], set: { value: symbols } });
const DAY = new Date("2026-12-06T09:29:00Z");

beforeEach(async () => {
  const pg = drizzle(new PGlite(), { schema });
  await migrate(pg, { migrationsFolder: "./drizzle" });
  db = pg as unknown as Db;
  await follow(["MSFT", "NVDA", "KO", "BTCUSD"]);
});

const files = () =>
  new Map([
    [SEC + JUN, JUNE],
    [SEC + MAR, MARCH],
    [SEC + FAILS, FAILS_ZIP],
  ]);

describe("the daily 13F job", () => {
  it("finds the CUSIPs in use, then loads the latest quarter and the one before, one a run", async () => {
    const { src } = source(files(), [JUN, MAR]);
    const one = await refreshInstitutions(db, src, DAY);
    // SPY and QQQ ride along with the followed list; the coin doesn't; KO, SPY and QQQ have no fails here.
    expect(one).toMatchObject({ inUse: 5, cusips: 2, looked: 5, found: 2, failed: null });
    expect(one.read).toMatchObject({ file: "01jun2026-31aug2026_form13f.zip", period: "2026-06-30", cusips: 2, positions: 4, lines: 13 });
    const two = await refreshInstitutions(db, src, DAY);
    expect(two).toMatchObject({ looked: 0, read: { period: "2026-03-31", positions: 2 } });
    const three = await refreshInstitutions(db, src, DAY);
    expect(three.read).toBeNull();
    const q = await db.select().from(schema.instQuarters);
    expect(q.map((r) => [r.period, r.status, r.managers])).toEqual([
      ["2026-06-30", "ok", 3],
      ["2026-03-31", "ok", 2],
    ]);
  });

  it("reads a quarter again only for a company newly in use", async () => {
    const { src } = source(files(), [JUN, MAR]);
    for (let i = 0; i < 3; i++) await refreshInstitutions(db, src, DAY);
    await follow(["MSFT", "NVDA", "KO", "JPM"]);
    const four = await refreshInstitutions(db, src, DAY);
    expect(four).toMatchObject({ looked: 1, found: 1, read: { period: "2026-06-30", cusips: 1, positions: 1 } });
    await refreshInstitutions(db, src, DAY);
    const jpm = (await readInstitutions(db, "JPM")) as InstitutionsReport;
    expect(jpm.ownership).toMatchObject({ holders: 1, shares: 7, previous: { holders: 0, shares: 0 }, started: 1 });
    // MSFT's rows were left as they were.
    expect((await db.select().from(schema.instPositions).where(eq(schema.instPositions.cusip, "594918104"))).length).toBe(5);
  });

  it("stores a set it can't read as failed, and still loads the others", async () => {
    const f = files();
    f.set(SEC + SEP, new Uint8Array(500)); // not a zip
    const { src } = source(f, [SEP, JUN, MAR]);
    const one = await refreshInstitutions(db, src, DAY);
    expect(one.failed).toEqual({ file: "01sep2026-30nov2026_form13f.zip", reason: "13f: not a zip" });
    expect(one.read).toMatchObject({ period: "2026-06-30" });
    const [sep] = await db.select().from(schema.instQuarters).where(eq(schema.instQuarters.period, "2026-09-30"));
    expect(sep).toMatchObject({ status: "failed", reason: "13f: not a zip", managers: null });
  });
});

describe("a company's institutional holders", () => {
  it("the latest quarter, its largest holders by name and the change from the quarter before", async () => {
    const { src } = source(files(), [JUN, MAR]);
    await refreshInstitutions(db, src, DAY);
    await refreshInstitutions(db, src, DAY);
    const r = await readInstitutions(db, "MSFT");
    expect(r).toMatchObject({
      kind: "report",
      cusip: "594918104",
      quarter: { period: "2026-06-30", due: "2026-08-14", file: "01jun2026-31aug2026_form13f.zip", receivedFrom: "2026-06-01", receivedTo: "2026-08-31", publishedAt: "2026-09-14T16:43:16.000Z", managers: 3 },
      previous: { period: "2026-03-31" },
      newer: null,
    });
    const o = (r as InstitutionsReport).ownership;
    // 101 went from 40 to 35, 202 is new with 35, 606 has gone; 505's line holds nothing.
    expect(o).toMatchObject({ holders: 2, shares: 70, value: 10_500, previous: { holders: 2, shares: 50 }, started: 1, exited: 1, more: 0, fewer: 1 });
    expect(o.top.map((t) => [t.name, t.shares, t.previous])).toEqual([
      ["Fund One LLC", 35, 40],
      ["Fund Two", 35, 0],
    ]);
  });

  it("says when the quarter before or a newer one couldn't be loaded", async () => {
    const f = files();
    f.delete(SEC + MAR);
    f.set(SEC + SEP, new Uint8Array(500));
    const { src } = source(f, [SEP, JUN, MAR]);
    await refreshInstitutions(db, src, DAY);
    const r = (await readInstitutions(db, "MSFT")) as InstitutionsReport;
    expect(r.quarter.period).toBe("2026-06-30");
    expect(r.newer).toEqual({ period: "2026-09-30", reason: "13f: not a zip" });
    expect(r.previous).toEqual({ period: "2026-03-31", missing: "not_loaded" });
    expect(r.ownership).toMatchObject({ previous: null, started: null });
  });

  it("without a CUSIP, before any quarter, and before its company is read", async () => {
    expect(await readInstitutions(db, "MSFT")).toEqual({ kind: "none", why: "no_cusip", newer: null });
    await db.insert(schema.cusips).values({ symbol: "MSFT", cusip: "594918104", seenOn: "2026-11-03", source: "x", checkedAt: DAY });
    expect(await readInstitutions(db, "MSFT")).toEqual({ kind: "none", why: "no_quarter", newer: null });
    const { src } = source(files(), [JUN, MAR]);
    await refreshInstitutions(db, src, DAY);
    await db.insert(schema.cusips).values({ symbol: "ORCL", cusip: "68389X105", seenOn: "2026-11-03", source: "x", checkedAt: DAY });
    expect(await readInstitutions(db, "ORCL")).toEqual({ kind: "none", why: "not_loaded", newer: null });
  });
});
