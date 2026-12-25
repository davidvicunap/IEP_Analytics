import { beforeEach, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
import * as schema from "@/db/schema";
import type { Db } from "@/db/client";
import { conceptUrl, readNetIncomes, reportedNetIncome } from "./netIncome";
import { refreshCompanyMetrics } from "./peers";

const notFound = () => Object.assign(new Error("404"), { status: 404 });
const Y25 = { start: "2025-01-01", end: "2025-12-31" };
const Y24 = { start: "2024-01-01", end: "2024-12-31" };
// JPMorgan's net income as the SEC lists it: the 10-Ks, and the proxy statement filed after them, in billions to one decimal.
const JPM = {
  units: {
    USD: [
      { ...Y24, val: 58_471e6, accn: "10K-24", form: "10-K", filed: "2025-02-14" },
      { ...Y24, val: 58_471e6, accn: "10K-25", form: "10-K", filed: "2026-02-13" },
      { ...Y24, val: 58_500e6, accn: "PROXY", form: "DEF 14A", filed: "2026-04-06" },
      { ...Y25, val: 57_048e6, accn: "10K-25", form: "10-K", filed: "2026-02-13" },
      { ...Y25, val: 57_000e6, accn: "PROXY", form: "DEF 14A", filed: "2026-04-06" },
      { start: "2025-10-01", end: "2025-12-31", val: 13_000e6, accn: "10K-25", form: "10-K", filed: "2026-02-13" },
    ],
  },
};
let asked: string[];
const answers = (by: Record<string, unknown>) => async (url: string) => {
  asked.push(url);
  if (url in by) return by[url];
  throw notFound();
};

beforeEach(() => {
  asked = [];
});

describe("a company's net income from its annual reports", () => {
  it("is the 10-K's figure for the fiscal year, never the proxy statement's or a quarter's", async () => {
    const got = await reportedNetIncome(19617, ["2025-12-31", "2024-12-31"], answers({ [conceptUrl(19617, "NetIncomeLoss")]: JPM }));
    expect(got.get("2025-12-31")).toEqual({ val: 57_048e6, source: { c: "NetIncomeLoss", a: "10K-25", e: "2025-12-31", s: "2025-01-01" } });
    expect(got.get("2024-12-31")?.val).toBe(58_471e6);
    expect(asked).toEqual(["https://data.sec.gov/api/xbrl/companyconcept/CIK0000019617/us-gaap/NetIncomeLoss.json"]);
  });

  it("falls back to the next concept the statements use, and is missing when no report gives it", async () => {
    const proxyOnly = { units: { USD: [{ ...Y25, val: 9, accn: "PROXY", form: "DEF 14A", filed: "2026-04-06" }] } };
    const profit = { units: { USD: [{ ...Y25, val: 11, accn: "10K", form: "10-K", filed: "2026-02-13" }] } };
    const got = await reportedNetIncome(7, ["2025-12-31", "2019-12-31"], answers({ [conceptUrl(7, "NetIncomeLoss")]: proxyOnly, [conceptUrl(7, "ProfitLoss")]: profit }));
    expect(got.get("2025-12-31")).toMatchObject({ val: 11, source: { c: "ProfitLoss" } });
    expect(got.has("2019-12-31")).toBe(false);
  });
});

describe("the job that reads them", () => {
  let db: Db;
  const point = (cik: number, val: number, accn: string, period: object) => ({ cik, val, accn, ...period });
  // Company 2 is the better-known one. Both have a proxy's net income in the frames; company 1's has the wrong scale.
  const frames = (accn = "10K-25") => async (url: string) => {
    const p = [["CY2025", Y25], ["CY2024", Y24]].find(([k]) => url.endsWith(`/${k}.json`));
    if (!p) throw notFound();
    const period = p[1] as object;
    if (url.includes("/NetIncomeLoss/")) return { data: [point(19617, 57_000e6, "PROXY", period), point(1, 5, "PROXY-1", period)] };
    if (url.includes("/Revenues/")) return { data: [point(19617, 182e9, accn, period), point(1, 80_000, "10K-1", period)] };
    if (url.includes("/ProfitLoss/")) return { data: [point(19617, 57_048e6, accn, period), point(1, 5_000, "10K-1", period)] };
    throw notFound();
  };
  const concepts = answers({ [conceptUrl(19617, "NetIncomeLoss")]: JPM, [conceptUrl(1, "NetIncomeLoss")]: { units: { USD: [{ ...Y25, val: 5_000, accn: "10K-1", form: "10-K", filed: "2026-02-13" }] } } });
  const stored = async (cik: number, year = 2025) => (await db.select().from(schema.companyMetrics).where(eq(schema.companyMetrics.cik, cik))).find((r) => r.year === year)!;

  beforeEach(async () => {
    const pg = drizzle(new PGlite(), { schema });
    await migrate(pg, { migrationsFolder: "./drizzle" });
    db = pg as unknown as Db;
    await db.insert(schema.securities).values([{ symbol: "SMALL", cik: 1, name: "Small", rank: 900 }, { symbol: "JPM", cik: 19617, name: "JPMorgan", rank: 10 }]);
    await refreshCompanyMetrics(db, new Date("2026-05-01"), frames(), 2025);
  });

  it("replaces each marked figure with the report's, the best-known company first, one request each", async () => {
    expect((await stored(19617)).inputs.netIncome).toBe(57_000e6); // supported by the report's profit until it is read
    expect((await stored(1)).inputs.netIncome).toBeUndefined(); // 5 against a profit of 5,000: left out
    expect(await readNetIncomes(db, 30_000, null, concepts)).toEqual({ companies: 2, left: 0 });
    expect(asked[0]).toContain("CIK0000019617");
    expect(asked).toHaveLength(2);
    expect(await stored(19617)).toMatchObject({ inputs: { netIncome: 57_048e6, revenue: 182e9 }, sources: { netIncome: { a: "10K-25", c: "NetIncomeLoss" } } });
    expect((await stored(1)).inputs.netIncome).toBe(5_000);
    expect(await readNetIncomes(db, 30_000, null, concepts)).toEqual({ fresh: true });
    expect(asked).toHaveLength(2);
  });

  it("keeps what it read when the year is refreshed, until another annual report comes out", async () => {
    await readNetIncomes(db, 30_000, null, concepts);
    await refreshCompanyMetrics(db, new Date("2026-05-08"), frames(), 2025);
    expect((await stored(19617)).inputs.netIncome).toBe(57_048e6);
    expect(await readNetIncomes(db, 30_000, null, concepts)).toEqual({ fresh: true });
    await refreshCompanyMetrics(db, new Date("2026-05-15"), frames("10K-A"), 2025); // an amended report
    expect(await readNetIncomes(db, 30_000, null, concepts)).toEqual({ companies: 1, left: 0 });
  });

  it("does the years asked for first, and stops when the time is up or the SEC fails", async () => {
    await refreshCompanyMetrics(db, new Date("2026-05-01"), frames(), 2024);
    expect(await readNetIncomes(db, -1, null, concepts)).toEqual({ companies: 0, left: 2 });
    const down = async () => {
      throw Object.assign(new Error("503"), { status: 503 });
    };
    await expect(readNetIncomes(db, 30_000, null, down)).rejects.toThrow("503");
    expect(await readNetIncomes(db, 30_000, 2026, concepts)).toEqual({ fresh: true });
    await readNetIncomes(db, 30_000, 2025, concepts); // a company picked for 2025 has its earlier years done with it
    expect((await stored(19617, 2024)).inputs.netIncome).toBe(58_471e6);
  });
});
