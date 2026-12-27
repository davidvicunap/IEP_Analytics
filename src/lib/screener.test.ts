import { describe, expect, it } from "vitest";
import { EMPTY_SCREEN, PRESETS, divisionOf, parseScreen, passes, runScreen, scoreRows, screenRow, writeScreen, type Screen, type ScreenRow } from "./screener";
import { frameMetric } from "./ratios";

const company = (symbol: string, rank: number, sic: number | null, industry: string) => ({ symbol, name: `${symbol} Inc.`, cik: rank, rank, sic, industry });

// Figures in millions; ratios follow lib/ratios.ts.
const rows: ScreenRow[] = [
  screenRow(company("SOFT", 1, 7372, "SERVICES-PREPACKAGED SOFTWARE"), { revenue: 200, revenuePrev: 160, grossProfit: 160, operatingIncome: 80, netIncome: 60, ocf: 90, capex: 10, equity: 300, longTermDebt: 30, assets: 500, eps: 3, epsPrev: 2 }),
  screenRow(company("SHOE", 2, 3021, "RUBBER & PLASTICS FOOTWEAR"), { revenue: 500, revenuePrev: 480, grossProfit: 220, operatingIncome: 60, netIncome: 40, ocf: 50, capex: 20, equity: 200, longTermDebt: 150, assets: 600 }),
  screenRow(company("BANK", 3, 6021, "NATIONAL COMMERCIAL BANKS"), { revenue: 100, netIncome: 30, equity: 250, assets: 3000, longTermDebt: 900, eps: 4, epsPrev: 3.5 }),
  screenRow(company("BUYB", 4, 2080, "BEVERAGES"), { revenue: 300, revenuePrev: 290, grossProfit: 180, operatingIncome: 90, netIncome: 70, equity: -50, longTermDebt: 400, assets: 900 }),
  screenRow(company("AMBG", 5, null, ""), { revenue: 1000, revenuePrev: 100, grossProfit: 900, revenueAmbiguous: 1, equity: 100, netIncome: 10 }),
];
const bySymbol = (s: string) => rows.find((r) => r.symbol === s)!;
const screen = (patch: Partial<Screen>): Screen => ({ ...EMPTY_SCREEN, ...patch });

describe("rows", () => {
  it("compute the same ratios as the stock pages", () => {
    const soft = bySymbol("SOFT").ratios;
    expect(soft.grossMargin).toBeCloseTo(0.8);
    expect(soft.revenueGrowth).toBeCloseTo(0.25);
    expect(soft.fcfMargin).toBeCloseTo(0.4);
    expect(soft.roic).toBeCloseTo((80 * 0.79) / 330);
    expect(soft.debtToEquity).toBeCloseTo(0.1);
  });

  it("leave out ratios that don't apply, rest on negative equity or on an ambiguous revenue", () => {
    expect(bySymbol("BANK").ratios.grossMargin).toBeNull(); // banks: no comparable revenue
    expect(bySymbol("BANK").ratios.roe).toBeCloseTo(0.12);
    expect(bySymbol("BUYB").ratios.roe).toBeNull(); // negative equity
    expect(bySymbol("BUYB").ratios.debtToEquity).toBeNull();
    expect(bySymbol("AMBG").ratios.revenueGrowth).toBeNull();
    expect(bySymbol("AMBG").revenue).toBeNull();
  });

  it("place companies in SIC divisions", () => {
    expect(divisionOf(7372)).toBe("services");
    expect(divisionOf(3021)).toBe("manufacturing");
    expect(divisionOf(6021)).toBe("finance");
    expect(divisionOf(null)).toBeNull();
  });
});

describe("filters", () => {
  it("treat lower-is-better ratios as maximums and missing values as not passing", () => {
    const s = screen({ bounds: { debtToEquity: 0.5 } });
    expect(passes(bySymbol("SOFT"), s)).toBe(true);
    expect(passes(bySymbol("SHOE"), s)).toBe(false); // 0.75
    expect(passes(bySymbol("BUYB"), s)).toBe(false); // negative equity: no figure
  });

  it("combine thresholds, sector, industry text and size", () => {
    expect(runScreen(rows, screen({ bounds: { grossMargin: 0.4 } })).rows.map((r) => r.symbol)).toEqual(["SOFT", "SHOE", "BUYB"]);
    expect(runScreen(rows, screen({ division: "manufacturing" })).rows.map((r) => r.symbol)).toEqual(["SHOE", "BUYB"]);
    expect(runScreen(rows, screen({ industry: "software" })).rows.map((r) => r.symbol)).toEqual(["SOFT"]);
    expect(runScreen(rows, screen({ size: "100" })).matched).toBe(5);
  });

  it("run the presets", () => {
    expect(runScreen(rows, screen(PRESETS.quality)).rows.map((r) => r.symbol)).toEqual(["SOFT"]);
    expect(runScreen(rows, screen(PRESETS.growth)).rows.map((r) => r.symbol)).toEqual(["SOFT"]);
  });

  it("sort with empty values last, and cap the rows returned", () => {
    const s = runScreen(rows, screen({ sort: "roe", dir: "desc" }), 3);
    expect(s.matched).toBe(5);
    expect(s.rows.map((r) => r.symbol)).toEqual(["SHOE", "SOFT", "BANK"]); // SHOE and SOFT tie at 20 %: alphabetical
    const asc = runScreen(rows, screen({ sort: "roe", dir: "asc" }));
    expect(asc.rows.map((r) => r.symbol)).toEqual(["AMBG", "BANK", "SHOE", "SOFT", "BUYB"]); // BUYB has no ROE: last
  });
});

describe("URL state", () => {
  it("round-trips a screen with percentages in the URL", () => {
    const s = screen({ bounds: { roic: 0.15, grossMargin: 0.4, debtToEquity: 0.5 }, division: "services", industry: "software", size: "500", sort: "roic", dir: "desc" });
    const q = writeScreen(s);
    expect(q).toBe("gm=40&roic=15&de=0.5&sector=services&q=software&size=500&sort=roic");
    expect(parseScreen(new URLSearchParams(q))).toEqual(s);
  });

  it("ignores junk and keeps defaults short", () => {
    expect(parseScreen(new URLSearchParams("gm=abc&sector=moon&size=7&sort=evil&q=" + "x".repeat(200)))).toEqual({ ...EMPTY_SCREEN, industry: "x".repeat(60) });
    expect(writeScreen(EMPTY_SCREEN)).toBe("");
  });
});

describe("size", () => {
  it("counts the SEC list from 0: the 100 largest are ranks 0 to 99", () => {
    const at = (rank: number) => screenRow(company("X", rank, 7372, "SOFTWARE"), { revenue: 1 });
    expect(passes(at(0), screen({ size: "100" }))).toBe(true);
    expect(passes(at(99), screen({ size: "100" }))).toBe(true);
    expect(passes(at(100), screen({ size: "100" }))).toBe(false);
    expect(passes(at(100), screen({ size: "all" }))).toBe(true);
  });
});

describe("factor scores", () => {
  // Twelve software companies: the higher the index, the better on every measure.
  const soft = scoreRows(
    Array.from({ length: 12 }, (_, i) => {
      const cur = {
        revenue: 100 + 10 * i, revenuePrev: 100, grossProfit: 50 + 4 * i, operatingIncome: 10 + 2 * i, netIncome: 8 + i, ocf: 12 + 2 * i, capex: 2,
        equity: 100, longTermDebt: 60 - 4 * i, assets: 200, assetsPrev: 190, eps: 1 + i / 10, epsPrev: 1,
        currentAssets: 80, currentLiabilities: 40, retainedEarnings: 50 + i, totalLiabilities: 100, dilutedShares: 10,
      };
      const prior = { netIncome: 8, assets: 190, assetsPrev: 180, ocf: 11, capex: 2, longTermDebt: 60, currentAssets: 80, currentLiabilities: 40, dilutedShares: 10, revenue: 100, grossProfit: 50 };
      return screenRow(company(`S${String(i).padStart(2, "0")}`, i, 7372, "SERVICES-PREPACKAGED SOFTWARE"), cur, prior);
    }),
  );
  const at = (i: number) => soft[i];

  it("read FCF growth on last year's, never from a negative base", () => {
    expect(frameMetric("fcfGrowth", "general", { ocf: 15, capex: 5 }, { ocf: 10, capex: 2 })).toBeCloseTo(0.25, 12);
    expect(frameMetric("fcfGrowth", "general", { ocf: 15, capex: 5 }, { ocf: 1, capex: 2 })).toBeNull();
    expect(frameMetric("fcfGrowth", "general", { ocf: 15, capex: 5 }, null)).toBeNull();
  });

  it("rank every company in its industry: the best of twelve is near the top on all three", () => {
    expect(at(11).detail.group).toEqual({ level: 4, code: 7372, size: 12 });
    // ROIC, gross and operating margin rise with the index; best of twelve: (11 + ½) ÷ 12.
    expect(at(11).detail.pct.roic).toBe(96);
    expect(at(11).detail.values.piotroski).not.toBeNull();
    for (const f of ["quality", "growth", "health"] as const) expect(at(11).factors[f]!).toBeGreaterThan(at(0).factors[f]!);
  });

  it("filter on each factor and on the composite, and sort by it", () => {
    const top = runScreen(soft, screen({ compositeMin: 75, sort: "composite", dir: "desc" }));
    expect(top.rows[0].symbol).toBe("S11");
    expect(top.rows.every((r) => r.composite! >= 75)).toBe(true);
    expect(top.rows.map((r) => r.composite)).toEqual([...top.rows.map((r) => r.composite)].sort((a, b) => b! - a!));
    expect(runScreen(soft, screen({ factorMin: { growth: 90 } })).rows.every((r) => r.factors.growth! >= 90)).toBe(true);
    // Growth weighted alone: the composite is the growth score.
    const g = runScreen(soft, screen({ weights: { quality: 0, growth: 1, health: 0 } })).rows;
    expect(g.every((r) => r.composite === r.factors.growth)).toBe(true);
    // A bank has no factor scores, so it never meets a factor filter.
    expect(passes(bySymbol("BANK"), screen({ factorMin: { quality: 0 } }))).toBe(false);
    // Companies without scores (here: not ranked against an industry) never meet the "top of industry" screen.
    expect(runScreen(rows, screen(PRESETS.leaders)).matched).toBe(0);
    expect(runScreen(soft, screen(PRESETS.leaders)).rows[0].symbol).toBe("S11");
  });

  it("keep factor filters and weights in the URL", () => {
    const s = screen({ factorMin: { quality: 70, health: 50 }, compositeMin: 60, weights: { quality: 2, growth: 1, health: 0 }, sort: "composite", dir: "desc" });
    const q = writeScreen(s);
    expect(q).toBe("fq=70&fh=50&fc=60&w=2-1-0&sort=composite");
    expect(parseScreen(new URLSearchParams(q))).toEqual(s);
    expect(parseScreen(new URLSearchParams("fq=101&fc=-1&w=4-1-1&sort=quality"))).toEqual({ ...EMPTY_SCREEN, sort: "quality", dir: "desc" });
  });

  it("filter and sort 7,000 companies in well under 300 ms", () => {
    let seed = 1;
    const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const sics = [7372, 3674, 2834, 6021, 1311, 4911, 5812, 3711, 2080, 7370];
    const universe = scoreRows(
      Array.from({ length: 7000 }, (_, i) => {
        const rev = 100 + 900 * r();
        const cur = {
          revenue: rev, revenuePrev: rev * (0.8 + 0.4 * r()), grossProfit: rev * r(), operatingIncome: rev * (r() - 0.2), netIncome: rev * (r() - 0.3) * 0.5,
          ocf: rev * r() * 0.3, capex: rev * r() * 0.1, equity: 50 + 500 * r(), longTermDebt: 300 * r(), assets: 800 + 400 * r(), assetsPrev: 800,
          eps: r() * 5, epsPrev: r() * 5, currentAssets: 300 * r(), currentLiabilities: 200 * r() + 1, retainedEarnings: 400 * (r() - 0.3), totalLiabilities: 500 * r() + 1, dilutedShares: 100,
        };
        const prior = { netIncome: 20 * r(), assets: 800, assetsPrev: 780, ocf: 30 * r() + 1, capex: 5, longTermDebt: 200 * r(), currentAssets: 250, currentLiabilities: 150, dilutedShares: 100 + r(), revenue: cur.revenuePrev, grossProfit: cur.revenuePrev * r() };
        return screenRow(company(`T${i}`, i, sics[i % sics.length] + (i % 3), "INDUSTRY"), cur, prior);
      }),
    );
    const screens = [
      screen({ compositeMin: 60, sort: "composite", dir: "desc", size: "all" }),
      screen({ factorMin: { quality: 50, growth: 50 }, bounds: { roic: 0.05 }, weights: { quality: 3, growth: 1, health: 2 }, sort: "quality", size: "all" }),
      screen({ industry: "indus", sort: "symbol", size: "all" }),
    ];
    const t0 = performance.now();
    for (const s of screens) runScreen(universe, s);
    const ms = (performance.now() - t0) / screens.length;
    expect(ms).toBeLessThan(300);
  });
});

describe("the condition score", () => {
  const scored = rows.map((r, i) => ({ ...r, condition: [8, 3, null, 10, 5][i] }));

  it("filters on a minimum from 1 to 10 and sorts best first, companies without one last", () => {
    const s = screen({ conditionMin: 5, sort: "condition", dir: "desc" });
    expect(runScreen(scored, { ...s, size: "all" }).rows.map((r) => r.symbol)).toEqual(["BUYB", "SOFT", "AMBG"]);
    expect(runScreen(scored, screen({ sort: "condition", dir: "desc", size: "all" })).rows.map((r) => r.symbol)).toEqual(["BUYB", "SOFT", "AMBG", "SHOE", "BANK"]);
    expect(passes(scored[2], s)).toBe(false); // no score: it can't be shown to meet the minimum
  });

  it("keeps its minimum in the URL, whole scores from 1 to 10 only", () => {
    const s = screen({ conditionMin: 7, sort: "condition", dir: "desc" });
    const q = writeScreen(s);
    expect(q).toBe("cs=7&sort=condition");
    expect(parseScreen(new URLSearchParams(q))).toEqual(s);
    for (const bad of ["0", "11", "6.5", "x"]) expect(parseScreen(new URLSearchParams(`cs=${bad}`)).conditionMin).toBeNull();
  });
});
