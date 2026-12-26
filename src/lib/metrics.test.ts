import { describe, expect, it } from "vitest";
import { DERIVED_KEYS, METRICS, METRIC_GROUPS, appliesTo, businessType, metricValue, netDebt, unitOf, type Figures, type MetricKey } from "./metrics";
import { LINES, type LineKey } from "./secFinancials";

const figures = (now: Partial<Record<LineKey, number>>, before: Partial<Record<LineKey, number>> | null = null): Figures => ({ at: (k) => now[k] ?? null, before: before && ((k) => before[k] ?? null) });

// Coca-Cola's fiscal 2023, from its 10-K (in millions): the ratios it gives, worked out by hand.
const KO23 = figures(
  {
    revenue: 45_754, costOfRevenue: 18_520, grossProfit: 27_234, operatingIncome: 11_311, netIncome: 10_714, epsDiluted: 2.47, dilutedShares: 4_339,
    interestExpense: 1_527, operatingCashFlow: 11_599, capex: 1_852, depreciation: 1_128, stockComp: 254, dividendsPaid: 7_952,
    cash: 9_366, shortTermInvestments: 2_997, currentAssets: 26_732, currentLiabilities: 23_571, currentDebt: 1_960, longTermDebt: 35_547, equity: 25_941, totalAssets: 97_703,
  },
  { revenue: 43_004, epsDiluted: 2.19, dilutedShares: 4_350, operatingCashFlow: 11_018, capex: 1_484 },
);

describe("the catalogue's formulas", () => {
  it.each([
    ["grossMargin", 0.5952], ["operatingMargin", 0.2472], ["netMargin", 0.2342], ["fcfMargin", 0.213],
    ["roic", 0.1453], ["roe", 0.413], ["roa", 0.1097],
    ["revenueGrowth", 0.0639], ["epsGrowth", 0.1279], ["fcfGrowth", 0.0223], ["shareChange", -0.0025],
    ["debtToEquity", 1.3703], ["netDebtToEbitda", 2.0214], ["interestCover", 7.4073], ["currentRatio", 1.1341], ["equityToAssets", 0.2655],
    ["cashConversion", 1.0826], ["stockPay", 0.0056],
    ["ebitda", 12_439], ["netDebt", 25_144],
    ["fcfPerShare", 2.2464], ["bookValuePerShare", 5.9786], ["dividendsPerShare", 1.8327],
  ] as [MetricKey, number][])("%s of Coca-Cola's fiscal 2023 is %d", (k, v) => expect(metricValue(k, KO23)).toBeCloseTo(v, 4));

  it("covers every metric above", () => {
    for (const k of DERIVED_KEYS) expect(metricValue(k, KO23), k).not.toBeNull();
  });

  it("gives a statement line as it is", () => {
    expect(metricValue("revenue", KO23)).toBe(45_754);
    expect(metricValue("inventory", KO23)).toBeNull();
  });

  it("works gross profit out when the filing has only the cost of revenue", () => {
    expect(metricValue("grossMargin", figures({ revenue: 100, costOfRevenue: 60 }))).toBeCloseTo(0.4, 12);
    expect(metricValue("grossMargin", figures({ revenue: 100 }))).toBeNull();
  });

  it("never divides by nothing or less, nor grows from a loss", () => {
    expect(metricValue("operatingMargin", figures({ operatingIncome: 5, revenue: 0 }))).toBeNull();
    expect(metricValue("roe", figures({ netIncome: 5, equity: -10 }))).toBeNull();
    // Equity gone but debt large: the sum is positive, the return still means nothing.
    expect(metricValue("roic", figures({ operatingIncome: 5, equity: -10, longTermDebt: 50 }))).toBeNull();
    expect(metricValue("debtToEquity", figures({ longTermDebt: 50, equity: -10 }))).toBeNull();
    expect(metricValue("netDebtToEbitda", figures({ longTermDebt: 50, cash: 1, operatingIncome: -9, depreciation: 2 }))).toBeNull();
    expect(metricValue("epsGrowth", figures({ epsDiluted: 1 }, { epsDiluted: -1 }))).toBeNull();
    expect(metricValue("epsGrowth", figures({ epsDiluted: 1 }))).toBeNull();
  });

  it("asks for cash and long-term debt, and counts the other two parts of net debt as none", () => {
    expect(metricValue("netDebt", figures({ longTermDebt: 50, cash: 20 }))).toBe(30);
    expect(metricValue("netDebt", figures({ longTermDebt: 50, cash: 20, currentDebt: 5, shortTermInvestments: 40 }))).toBe(-5);
    expect(metricValue("netDebt", figures({ cash: 20 }))).toBeNull();
    expect(metricValue("netDebt", figures({ longTermDebt: 50 }))).toBeNull();
    // For an enterprise value, a company without a debt line has no debt.
    expect(netDebt(figures({ cash: 20 }).at, true)).toBe(-20);
    expect(netDebt(figures({ longTermDebt: 50 }).at, true)).toBeNull();
  });
});

describe("the catalogue", () => {
  it("names each metric's lines among the statements', and its group and unit", () => {
    const known = new Set<string>([...LINES.map((l) => l.key), "freeCashFlow"]);
    for (const k of DERIVED_KEYS) {
      expect(METRICS[k].key).toBe(k);
      expect(METRIC_GROUPS).toContain(METRICS[k].group);
      for (const l of METRICS[k].lines) expect(known.has(l), `${k}: ${l}`).toBe(true);
      // Every line the formula reads is listed: without any one of them the value changes or goes.
      const read = new Set<LineKey>();
      const spy = (f: (k: LineKey) => number | null) => (l: LineKey) => (read.add(l), f(l));
      METRICS[k].compute({ at: spy(KO23.at), before: spy(KO23.before!) });
      expect([...read].filter((l) => !METRICS[k].lines.includes(l)), k).toEqual([]);
    }
    expect([unitOf("revenue"), unitOf("epsDiluted"), unitOf("dilutedShares"), unitOf("roic"), unitOf("currentRatio")]).toEqual(["usd", "perShare", "shares", "pct", "x"]);
  });

  it("knows which kind of business a metric describes", () => {
    expect(appliesTo("grossMargin", businessType(6021))).toBe(false);
    expect(appliesTo("roe", businessType(6021))).toBe(true);
    expect(appliesTo("equityToAssets", businessType(2080))).toBe(false);
    expect(appliesTo("revenue", "bank")).toBe(true);
  });
});
