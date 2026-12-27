import { beforeEach, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
import * as schema from "@/db/schema";
import type { Db } from "@/db/client";
import { evidence, industryFigures, loadConditionUniverse, loadPastUniverses, pairYears, snapshotConditions } from "./conditionData";
import { industry, RECENT } from "./__fixtures__/condition";
import { METHOD, scoreUniverse } from "./condition";
import { TO_READ } from "./secFrames";

let db: Db;
const rows = industry();
const accn = (cik: number, n: number) => `000${cik}-26-00000${n}`;

async function seed() {
  await db.insert(schema.securities).values(
    rows.flatMap((r, i) => [
      { symbol: `CO${i}`, cik: r.cik, name: `Company ${i}`, sic: 2080, sicDescription: "MALT BEVERAGES", rank: i * 2 },
      // A second share class of the strongest company maps to the same score.
      ...(i === 11 ? [{ symbol: `CO${i}.B`, cik: r.cik, name: `Company ${i} class B`, sic: 2080, sicDescription: "MALT BEVERAGES", rank: i * 2 + 1 }] : []),
    ]),
  );
  await db.insert(schema.companyMetrics).values(
    rows.flatMap((r) => [
      { cik: r.cik, year: 2025, inputs: r.cur as Record<string, number>, sources: { revenue: { c: "Revenues", a: accn(r.cik, 1), e: "2025-12-31", s: "2025-01-01" } } },
      { cik: r.cik, year: 2024, inputs: r.prior as Record<string, number>, sources: null },
    ]),
  );
  await db.insert(schema.companyQuarters).values(
    rows.flatMap((r) => [...r.quarters!].map(([quarter, inputs]) => ({ cik: r.cik, quarter, inputs: inputs as Record<string, number>, sources: { revenue: { c: "Revenues", a: accn(r.cik, quarter === "CY2026Q3" ? 2 : 1), e: "2026-09-30" } } }))),
  );
}

beforeEach(async () => {
  const pg = drizzle(new PGlite(), { schema });
  await migrate(pg, { migrationsFolder: "./drizzle" });
  db = pg as unknown as Db;
  await seed();
});

describe("the stored universe", () => {
  it("scores every listed company with figures, once per company, every share class mapped to it", async () => {
    const lu = (await loadConditionUniverse(db))!;
    expect(lu.year).toBe(2025);
    expect(lu.quarters).toEqual(RECENT);
    expect(lu.meta).toHaveLength(12);
    const best = lu.bySymbol.get("CO11")!;
    expect(lu.bySymbol.get("CO11.B")).toBe(best);
    expect(lu.u.results[best].score).toBe(10);
    expect(lu.u.results[best].parts.direction.score).toBe(10);
    expect(lu.u.results[lu.bySymbol.get("CO0")!].score).toBe(1);
  });

  it("leaves out companies no longer listed", async () => {
    await db.update(schema.securities).set({ active: false }).where(eq(schema.securities.symbol, "CO0"));
    const lu = (await loadConditionUniverse(db))!;
    expect(lu.meta).toHaveLength(11);
    expect(lu.bySymbol.has("CO0")).toBe(false);
  });

  it("scores a company that has reported a newer year on that year, against the year it had before", async () => {
    const r = rows[0];
    await db.insert(schema.companyMetrics).values({ cik: r.cik, year: 2026, periodEnd: "2026-06-30", inputs: rows[11].cur as Record<string, number>, sources: null });
    const lu = (await loadConditionUniverse(db))!;
    const i = lu.bySymbol.get("CO0")!;
    expect(lu.year).toBe(2025);
    expect(lu.years[i]).toEqual({ year: 2026, end: "2026-06-30" });
    expect(lu.inputs[i]).toMatchObject({ cur: rows[11].cur, prior: r.cur });
    expect(lu.years[lu.bySymbol.get("CO1")!].year).toBe(2025);
    expect(lu.u.results[i].parts.profitability.score).toBeGreaterThan(5);
  });

  it("places a company's metrics among the companies its score compares it with, itself included", async () => {
    const lu = (await loadConditionUniverse(db))!;
    const { group, figures } = industryFigures(lu, rows[11].cik, ["operatingMargin", "roe", "netDebt", "equityToAssets"]);
    expect(group).toMatchObject({ level: 4, code: 2080, size: 12 });
    const values = lu.inputs.map((r) => r.cur.operatingIncome! / r.cur.revenue!).sort((a, b) => a - b);
    expect(figures.operatingMargin).toEqual({ percentile: 96, median: (values[5] + values[6]) / 2, n: 12 }); // (11 + 0.5) / 12
    expect(figures.netDebt).toBeUndefined(); // an amount: more isn't better or worse
    expect(figures.equityToAssets).toBeUndefined(); // for banks and insurers
    expect(industryFigures(lu, 999_999, ["roe"])).toEqual({ group: null, figures: {} });
  });

  it("scores past years from their own figures, without direction", async () => {
    const past = await loadPastUniverses(db, 2025);
    // The reference year is a past year for the companies that have already reported the next one.
    expect(past.map((p) => p.year)).toEqual([2024, 2025]);
    expect(past[0].rows).toHaveLength(12);
    expect(past[0].u.results.every((r) => r.parts.direction.score === null)).toBe(true);
  });
});

describe("the score's history", () => {
  it("records everyone the first time, then only the companies whose score or filings changed", async () => {
    const t0 = new Date("2026-11-01T06:00:00Z");
    expect(await snapshotConditions(db, t0)).toEqual({ scored: 12, recorded: 12 });
    const first = await db.select().from(schema.conditionHistory).where(eq(schema.conditionHistory.cik, rows[11].cik));
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ score: 10, rank: 1, groupSize: 12, filing: { accn: accn(rows[11].cik, 2), end: "2026-09-30" }, basis: { year: 2025, quarter: "CY2026Q3", method: METHOD } });
    expect(first[0].parts.profitability.score).toBe(10);

    expect(await snapshotConditions(db, new Date("2026-11-02T06:00:00Z"))).toEqual({ scored: 12, recorded: 0 });

    // A new 10-Q for one company: its newest filing changes, so it gets a new point.
    await db.update(schema.companyQuarters).set({ sources: { revenue: { c: "Revenues", a: accn(rows[3].cik, 3), e: "2026-09-30" } } }).where(eq(schema.companyQuarters.cik, rows[3].cik));
    expect(await snapshotConditions(db, new Date("2026-11-03T06:00:00Z"))).toEqual({ scored: 12, recorded: 1 });
  });

  it("starts again when the way of measuring changes", async () => {
    await snapshotConditions(db, new Date("2026-11-01T06:00:00Z"));
    await db.update(schema.conditionHistory).set({ basis: { year: 2025, quarter: "CY2026Q3" } });
    expect(await snapshotConditions(db, new Date("2026-12-26T06:00:00Z"))).toEqual({ scored: 12, recorded: 12 });
  });
});

describe("the track record's pairs", () => {
  it("compares each year with the calendar year after it, skipping gaps", () => {
    const scored = (year: number) => {
      const r = industry().map((x) => ({ ...x, quarters: null }));
      return { year, rows: r, u: scoreUniverse(r, []) };
    };
    const next = new Map(rows.map((r) => [r.cik, r.cur]));
    // 2021 pairs with 2022 and 2022 with 2023; 2023 pairs with the reference year 2024. With a gap, nothing pairs.
    expect(pairYears([scored(2021), scored(2022), scored(2023)], 2024, next).used).toEqual([2021, 2022, 2023]);
    expect(pairYears([scored(2021), scored(2023)], 2025, next).used).toEqual([]);
    const { years } = pairYears([scored(2024)], 2025, next);
    expect(years[0].scored).toHaveLength(12);
    expect(years[0].scored[11]).toMatchObject({ score: 10, type: "general", next: rows[11].cur });
  });
});

describe("the evidence's filing lines", () => {
  const row = { cik: 19617, sic: 6021, cur: { netIncome: 57e9, equity: 360e9 }, prior: null, quarters: null };
  const src = {
    cur: { netIncome: { c: "NetIncomeLoss", a: "PROXY-1", e: "2025-12-31", s: "2025-01-01" }, equity: { c: "StockholdersEquity", a: "10K-1", e: "2025-12-31" } },
    prior: {},
    quarters: [],
  };
  const filed = new Map([
    ["PROXY-1", { form: "DEF 14A", filed: "2026-04-06" }],
    ["10K-1", { form: "10-K", filed: "2026-02-14" }],
  ]);
  const periodic = new Map([["2025-12-31", { accn: "10K-1", form: "10-K", filed: "2026-02-14" }]]);

  it("point a figure the SEC took from a proxy statement to the period's own 10-K", () => {
    const lines = evidence("roe", row, src, filed, periodic);
    expect(lines.map((l) => [l.input, l.concept, l.form, l.accn])).toEqual([
      ["netIncome", "NetIncomeLoss", "10-K", "10K-1"],
      ["equity", "StockholdersEquity", "10-K", "10K-1"],
    ]);
    expect(lines[0].url).toBe("https://www.sec.gov/Archives/edgar/data/19617/10K1/10K-1-index.htm");
    expect(lines[0]).toMatchObject({ value: 57e9, start: "2025-01-01", end: "2025-12-31", filed: "2026-02-14" });
  });

  it("name the proxy statement itself while the 10-K's net income is still to be read", () => {
    const unread = { ...src, cur: { ...src.cur, [TO_READ]: { c: "NetIncomeLoss", a: "10K-1", e: "2025-12-31" } } };
    expect(evidence("roe", row, unread, filed, periodic).map((l) => [l.input, l.form])).toEqual([["netIncome", "DEF 14A"], ["equity", "10-K"]]);
  });

  it("keep the SEC's filing when the period's report isn't in the list", () => {
    expect(evidence("roe", row, src, filed)[0]).toMatchObject({ form: "DEF 14A", accn: "PROXY-1" });
    expect(evidence("roe", row, src, new Map())[0]).toMatchObject({ form: null, filed: null, accn: "PROXY-1" });
  });
});
