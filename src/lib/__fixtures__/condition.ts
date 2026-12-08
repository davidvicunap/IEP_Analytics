// A synthetic industry for the condition score's tests: twelve companies, from the weakest to the strongest.
import type { ConditionInput, QuarterFigures } from "../condition";
import type { RatioInputs } from "../ratios";

/** Twelve companies in one SIC industry, from the weakest (i = 0) to the strongest (i = 11). */
export function industry(n = 12, sic = 2080): ConditionInput[] {
  return Array.from({ length: n }, (_, i) => {
    const k = i + 1;
    const cur: RatioInputs = {
      revenue: 1000 * (1 + 0.02 * k),
      revenuePrev: 1000,
      grossProfit: 200 + 20 * k,
      operatingIncome: 50 + 15 * k,
      netIncome: 30 + 12 * k,
      eps: 1 + 0.1 * k,
      epsPrev: 1,
      ocf: 40 + 16 * k,
      capex: 20,
      equity: 600,
      assets: 1500,
      assetsPrev: 1500,
      longTermDebt: 600 - 40 * k,
      currentDebt: 0,
      cash: 50 + 10 * k,
      depreciation: 30,
      currentAssets: 300 + 20 * k,
      currentLiabilities: 300,
      retainedEarnings: 100 * k,
      totalLiabilities: 900,
      dilutedShares: 100 * (1.05 - 0.008 * k),
      stockComp: 40 - 3 * k,
      dividendsPaid: 20,
      buybacks: 0,
      interestExpense: 30 - 2 * k,
    };
    const prior: RatioInputs = { revenue: 1000, revenuePrev: 1000 - 5 * k, dilutedShares: 100, ocf: 40, capex: 20, netIncome: 30, assets: 1500, assetsPrev: 1500, equity: 600, longTermDebt: 600, currentAssets: 300, currentLiabilities: 300, grossProfit: 200 };
    const quarters = new Map<string, QuarterFigures>();
    for (const [qq, grow] of [["CY2025Q1", 0], ["CY2025Q2", 0], ["CY2025Q3", 0], ["CY2026Q1", 1], ["CY2026Q2", 1], ["CY2026Q3", 1]] as const) {
      quarters.set(qq, { revenue: 250 * (1 + grow * 0.01 * k), operatingIncome: 25 * (1 + grow * 0.03 * k), netIncome: 20 });
    }
    return { cik: 100 + i, sic, cur, prior, quarters };
  });
}
export const RECENT = ["CY2025Q4", "CY2026Q1", "CY2026Q2", "CY2026Q3"];
