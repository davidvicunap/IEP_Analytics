import { describe, expect, it } from "vitest";
import ref from "./__fixtures__/forensic-reference.json";
import { BENEISH, beneishDriver, forensicScores, frameScores, isManufacturer, yearEndValues, type ScoreSet, type YearScore } from "./forensic";
import type { LineKey, Period, StatementSet } from "./secFinancials";

// The made-up manufacturer of scripts/reference/forensic_reference.py, whose values are
// computed there from the papers' definitions.
type Lines = Partial<Record<LineKey, (number | null)[]>>;
const PERIODS: Period[] = ref.years.map((y, i) => ({ ...y, ...(i === 3 ? { accn: "0000950170-26-000010", form: "10-K", filed: "2026-02-20" } : {}) }));

function set(lines: Lines = ref.lines as Lines, periods: Period[] = PERIODS): StatementSet {
  return { periods, lines: Object.fromEntries(Object.entries(lines).map(([k, v]) => [k, v!.map((value) => ({ value }))])) };
}
const with_ = (k: LineKey, i: number, value: number | null): Lines => ({ ...(ref.lines as Lines), [k]: (ref.lines as Lines)[k]!.map((x, j) => (j === i ? value : x)) });
const market = (end: string) => (ref.marketValue as Record<string, number>)[end] ?? null;
const years = (s: ScoreSet): YearScore[] => {
  if (!s.applies) throw new Error(`not applicable: ${s.reason}`);
  return s.years;
};
const part = (y: YearScore, key: string) => y.parts.find((p) => p.key === key)!;
const SEMIS = 3674; // a manufacturer
const SOFTWARE = 7372;

describe("Piotroski F", () => {
  it("scores the nine signals as the reference does, for years with two years before them", () => {
    const got = years(forensicScores(set(), "general", SEMIS, market).piotroski);
    expect(got.map((y) => y.label)).toEqual(ref.piotroski.map((y) => y.label));
    got.forEach((y, n) => {
      expect(y.value).toBe(ref.piotroski[n].value);
      expect(Object.fromEntries(y.parts.map((p) => [p.key, p.point]))).toEqual(ref.piotroski[n].points);
    });
  });

  it("names the 10-K each year comes from", () => {
    const last = years(forensicScores(set(), "general", SEMIS).piotroski).at(-1)!;
    expect(last.filing).toEqual({ accn: "0000950170-26-000010", form: "10-K", filed: "2026-02-20" });
  });

  it("counts no debt in either year as not having added any", () => {
    const noDebt = { ...(ref.lines as Lines), longTermDebt: [0, 0, 0, 0] };
    const y = years(forensicScores(set(noDebt), "general", SEMIS).piotroski).at(-1)!;
    expect(part(y, "deltaLeverage")).toMatchObject({ value: 0, point: 1 });
  });

  it("skips a year whose two years before it don't follow each other", () => {
    const gap = PERIODS.map((p, i) => (i === 0 ? { ...p, end: "2021-12-31", label: "FY2021" } : p));
    expect(years(forensicScores(set(undefined, gap), "general", SEMIS).piotroski).map((y) => y.label)).toEqual(["FY2025"]);
  });
});

describe("Altman Z", () => {
  it("uses the original Z with the market value for a manufacturer", () => {
    const s = forensicScores(set(), "general", SEMIS, market).altman;
    expect(s).toMatchObject({ applies: true, model: "z" });
    years(s).forEach((y, n) => {
      const r = ref.altmanZ[n];
      expect(y.label).toBe(r.label);
      expect(y.value).toBeCloseTo(r.value, 10);
      expect(y.zone).toBe(r.zone);
      for (const [k, v] of Object.entries(r.parts)) expect(part(y, k).value).toBeCloseTo(v, 12);
    });
  });

  it("uses Z″ on book equity for everyone else", () => {
    const s = forensicScores(set(), "general", SOFTWARE).altman;
    expect(s).toMatchObject({ applies: true, model: "z2" });
    years(s).forEach((y, n) => {
      expect(y.value).toBeCloseTo(ref.altmanZ2[n].value, 10);
      expect(y.zone).toBe(ref.altmanZ2[n].zone);
      expect(y.parts.map((p) => p.key)).toEqual(["x1", "x2", "x3", "x4"]);
    });
  });

  it("can't compute the original Z without a price, and says so", () => {
    const y = years(forensicScores(set(), "general", SEMIS).altman).at(-1)!;
    expect(y.value).toBeNull();
    expect(y.zone).toBeUndefined();
    expect(y.missing).toEqual(["marketValue"]);
    expect(part(y, "x1").value).toBeCloseTo(ref.altmanZ[3].parts.x1, 12); // the other parts still show
  });

  it("works total liabilities out from assets − equity when the filing doesn't tag them", () => {
    const { totalLiabilities: _tl, ...lines } = ref.lines as Lines;
    const y = years(forensicScores(set(lines), "general", SOFTWARE).altman).at(-1)!;
    expect(part(y, "x4")).toMatchObject({ value: 620 / (1380 - 620), derived: ["totalLiabilities"] });
    expect(y.value).not.toBeNull();
  });

  it("lists what's missing instead of reading a gap as zero", () => {
    const y = years(forensicScores(set(with_("retainedEarnings", 3, null)), "general", SOFTWARE).altman).at(-1)!;
    expect(y.value).toBeNull();
    expect(y.missing).toEqual(["retainedEarnings"]);
    expect(part(y, "x2")).toMatchObject({ value: null, missing: ["retainedEarnings"] });
  });

  it("puts a weak balance sheet in the distress zone", () => {
    const weak = { ...(ref.lines as Lines), retainedEarnings: [-400, -400, -400, -400], operatingIncome: [-50, -50, -50, -50] };
    const y = years(forensicScores(set(weak), "general", SOFTWARE).altman).at(-1)!;
    // 6.56·(140/1380) + 3.26·(−400/1380) + 6.72·(−50/1380) + 1.05·(620/760)
    expect(y.value).toBeCloseTo(6.56 * (140 / 1380) + 3.26 * (-400 / 1380) + 6.72 * (-50 / 1380) + 1.05 * (620 / 760), 10);
    expect(y.zone).toBe("distress");
  });
});

describe("Beneish M", () => {
  it("computes the eight indexes and the score as the reference does", () => {
    years(forensicScores(set(), "general", SEMIS).beneish).forEach((y, n) => {
      const r = ref.beneish[n];
      expect(y.label).toBe(r.label);
      expect(y.value).toBeCloseTo(r.value, 10);
      expect(y.zone).toBe(r.zone);
      for (const [k, v] of Object.entries(r.indexes)) expect(part(y, k).value).toBeCloseTo(v, 12);
    });
  });

  it("gives −2.48 for a company whose indexes are all 1 and whose earnings are all cash", () => {
    const flat = Object.fromEntries(Object.entries(ref.lines).map(([k, v]) => [k, [v[3], v[3]]])) as Lines;
    flat.operatingCashFlow = flat.netIncome;
    const y = years(forensicScores(set(flat, PERIODS.slice(2)), "general", SEMIS).beneish)[0];
    expect(y.parts.filter((p) => p.key !== "tata").every((p) => p.value === 1)).toBe(true);
    expect(part(y, "tata").value).toBe(0);
    expect(y.value).toBeCloseTo(-2.48, 10);
    expect(y.zone).toBe("clear");
  });

  it("flags receivables growing much faster than sales", () => {
    const base = years(forensicScores(set(), "general", SEMIS).beneish).at(-1)!;
    const y = years(forensicScores(set(with_("receivables", 3, 400)), "general", SEMIS).beneish).at(-1)!;
    const dsri = 400 / 1150 / (150 / 1180);
    expect(part(y, "dsri").value).toBeCloseTo(dsri, 12);
    expect(y.value).toBeCloseTo(base.value! + BENEISH.dsri * (dsri - part(base, "dsri").value!), 10);
    expect(y.zone).toBe("flag");
    expect(beneishDriver(y)).toBe("dsri");
  });

  it("names what lifts the score most, and nothing for a company where nothing changed", () => {
    const fast = years(forensicScores(set(with_("revenue", 3, 2300)), "general", SEMIS).beneish).at(-1)!;
    expect(beneishDriver(fast)).toBe("sgi"); // sales doubled
    const flat = Object.fromEntries(Object.entries(ref.lines).map(([k, v]) => [k, [v[3], v[3]]])) as Lines;
    flat.operatingCashFlow = flat.netIncome;
    expect(beneishDriver(years(forensicScores(set(flat, PERIODS.slice(2)), "general", SEMIS).beneish)[0])).toBeNull();
  });

  it("refuses an index over a zero base", () => {
    const y = years(forensicScores(set(with_("receivables", 2, 0)), "general", SEMIS).beneish).at(-1)!;
    expect(part(y, "dsri")).toMatchObject({ value: null, undefinedBase: true, missing: [] });
    expect(y.value).toBeNull();
  });
});

describe("which scores apply", () => {
  it("leaves banks and insurers out: their balance sheets don't fit these models", () => {
    for (const type of ["bank", "insurance"] as const) {
      const s = forensicScores(set(), type, 6022);
      expect(s.piotroski).toEqual({ applies: false, reason: "financial" });
      expect(s.altman).toEqual({ applies: false, reason: "financial" });
      expect(s.beneish).toEqual({ applies: false, reason: "financial" });
    }
  });

  it("has nothing to score without fiscal years", () => {
    expect(forensicScores(set({}, []), "general", SEMIS).altman).toEqual({ applies: false, reason: "noYears" });
  });

  it("treats SIC 2000–3999 as manufacturers", () => {
    expect([isManufacturer(2000), isManufacturer(3999), isManufacturer(4000), isManufacturer(1999), isManufacturer(null)]).toEqual([true, true, false, false, false]);
  });
});

describe("market value at a fiscal year end", () => {
  const candle = (time: string, close: number) => ({ time, open: close, high: close, low: close, close, volume: 1 });
  const candles = [candle("2024-12-31", 8), candle("2025-12-24", 9), candle("2025-12-26", 10), candle("2026-01-02", 11)];
  // The last count before the year end was taken before a 2-for-1 split, so it doubles like the closes.
  const shares = {
    points: [{ end: "2025-10-20", value: 1000, filed: "2025-10-28" }, { end: "2026-01-20", value: 2010, filed: "2026-02-01" }],
    splits: [{ after: "2025-10-20", before: "2026-01-20", ratio: 2 }],
    reliableFrom: null,
  };

  it("takes the last close on or before the year end × the split-adjusted share count", () => {
    // 2025-12-28 is a Sunday: Friday's close.
    expect(yearEndValues(candles, shares, ["2025-12-28"])).toEqual([{ end: "2025-12-28", date: "2025-12-26", close: 10, shares: 2000, value: 20000 }]);
  });

  it("leaves out a year with no close in the week before it, or no share count yet", () => {
    expect(yearEndValues(candles, shares, ["2025-06-30", "2024-12-31", "2023-12-31"])).toEqual([]);
  });
});

describe("the screener's scores from yearly SEC frames", () => {
  // Worked by hand. The year before: assets 90 → 100; this year 100 → 110.
  const prior = { netIncome: 8, assets: 100, assetsPrev: 90, ocf: 10, longTermDebt: 30, currentAssets: 40, currentLiabilities: 25, dilutedShares: 50, revenue: 80, grossProfit: 32 };
  const cur = {
    netIncome: 12, assets: 110, assetsPrev: 100, ocf: 15, longTermDebt: 28, currentAssets: 48, currentLiabilities: 26, dilutedShares: 49, revenue: 95, grossProfit: 40,
    operatingIncome: 16, retainedEarnings: 35, totalLiabilities: 60, equity: 50,
  };

  it("Piotroski F: all nine signals improve", () => {
    // ROA 12/100 > 0; CFO 15/100 > 0; ROA 0.12 vs 8/90; accruals (12 − 15)/100 < 0; leverage
    // 28/105 vs 30/95; current ratio 48/26 vs 40/25; shares 49 vs 50; gross margin 40/95 vs 32/80;
    // turnover 95/100 vs 80/90.
    expect(frameScores(cur, prior, "general").piotroski).toBe(9);
    expect(frameScores({ ...cur, dilutedShares: 52 }, prior, "general").piotroski).toBe(8);
    expect(frameScores(cur, null, "general").piotroski).toBeNull(); // needs the year before
  });

  it("Altman Z″ with Altman's published weights, for every company (no share price)", () => {
    const z = 6.56 * ((48 - 26) / 110) + 3.26 * (35 / 110) + 6.72 * (16 / 110) + 1.05 * (50 / 60);
    expect(frameScores(cur, prior, "general").altmanZ).toBeCloseTo(z, 12);
    expect(z).toBeCloseTo(4.2017, 4);
    // Total liabilities not tagged: assets − equity (110 − 50, the same 60), as on the stock page.
    expect(frameScores({ ...cur, totalLiabilities: undefined }, prior, "general").altmanZ).toBeCloseTo(z, 12);
    expect(frameScores(cur, prior, "bank")).toEqual({ piotroski: null, altmanZ: null });
    expect(frameScores({ ...cur, retainedEarnings: undefined }, prior, "general").altmanZ).toBeNull();
  });
});
