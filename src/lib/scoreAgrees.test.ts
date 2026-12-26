// The condition score and the statements describe the same year with the same figures: every input
// the score reads for a company's newest year is the figure Financials shows for that year, and
// Piotroski F comes out the same on both. Checked on the recorded SEC filings of five companies.
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({ unstable_cache: () => () => Promise.reject(new Error("the sample must not use the data cache")) }));
vi.mock("@/db/client", () => ({ getDb: () => null }));

import { securities } from "@/db/schema";
import { getCondition } from "./conditionData";
import { getFinancials } from "./financials";
import { forensicScores, frameScores } from "./forensic";
import { companyNewestYear, latestMetricsYear, type CompanyYear } from "./peers";
import { businessType, type RatioInputs } from "./ratios";

import type { LineKey } from "./secFinancials";
import { sampleManifest, secDb } from "./secSample";

// The score's name for each figure, and the statement line that shows it.
const SAME: Partial<Record<keyof RatioInputs, LineKey>> = {
  revenue: "revenue", grossProfit: "grossProfit", costOfRevenue: "costOfRevenue", operatingIncome: "operatingIncome", netIncome: "netIncome",
  eps: "epsDiluted", ocf: "operatingCashFlow", capex: "capex", equity: "equity", assets: "totalAssets", longTermDebt: "longTermDebt",
  currentDebt: "currentDebt", cash: "cash", depreciation: "depreciation", currentAssets: "currentAssets", currentLiabilities: "currentLiabilities",
  retainedEarnings: "retainedEarnings", totalLiabilities: "totalLiabilities", dilutedShares: "dilutedShares", stockComp: "stockComp",
  dividendsPaid: "dividendsPaid", buybacks: "buybacks", interestExpense: "interestExpense", shortTermInvestments: "shortTermInvestments",
};

const years = new Map<string, CompanyYear>();
const sics = new Map<string, number | null>();
beforeAll(async () => {
  const db = (await secDb())!;
  for (const r of await db.select({ symbol: securities.symbol, sic: securities.sic }).from(securities)) sics.set(r.symbol, r.sic);
  const ref = (await latestMetricsYear(db))!;
  for (const s of sampleManifest()!.symbols) {
    const f = await getFinancials(s);
    if (!f.ok) throw new Error(f.error);
    years.set(s, (await companyNewestYear(db, f.data.cik, ref.year))!);
  }
}, 60_000);

describe.each(sampleManifest()!.symbols)("%s: the score and Financials agree", (symbol) => {
  it("reads the newest fiscal year on file, with balances from its last day", async () => {
    const f = await getFinancials(symbol);
    const c = await getCondition(symbol);
    if (!f.ok || !c.ok) throw new Error("no data");
    const newest = f.data.annual.periods.at(-1)!;
    expect(years.get(symbol)!.end).toBe(newest.end);
    expect(c.data.end).toBe(newest.end);
  });

  it("has the statements' figures, for the year and the one before", async () => {
    const f = await getFinancials(symbol);
    if (!f.ok) throw new Error(f.error);
    const { lines } = f.data.annual;
    const y = years.get(symbol)!;
    const differ: string[] = [];
    for (const [k, line] of Object.entries(SAME) as [keyof RatioInputs, LineKey][])
      for (const [back, inputs] of [[1, y.inputs], [2, y.prior]] as const) {
        const cell = lines[line]?.at(-back);
        const mine = inputs?.[k];
        if (mine === undefined || !cell || cell.value === null) continue;
        if (Math.abs(mine - cell.value) > Math.abs(cell.value) * 1e-6) differ.push(`${k} (${back === 1 ? "newest" : "before"}): ${mine} vs ${cell.value}`);
      }
    expect(differ).toEqual([]);
  });

  it("gives the same Piotroski F as Health checks", async () => {
    const f = await getFinancials(symbol);
    if (!f.ok) throw new Error(f.error);
    const sic = sics.get(symbol) ?? null;
    const type = businessType(sic);
    const y = years.get(symbol)!;
    const full = forensicScores(f.data.annual, type, sic).piotroski;
    const mine = frameScores(y.inputs, y.prior, type).piotroski;
    if (!full.applies) expect(mine).toBeNull();
    else expect(mine).toBe(full.years.at(-1)!.value);
  });
});
