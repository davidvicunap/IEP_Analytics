import { describe, expect, it } from "vitest";
import { ALL_MEASURES, composite, factorScores, MIN_GROUP, peerGroup, rankIn, type FactorInput, type Measure } from "./factors";
import { percentileRank } from "./ratios";

const blank = (): Record<Measure, number | null> => Object.fromEntries(ALL_MEASURES.map((m) => [m, null])) as Record<Measure, number | null>;
const row = (sic: number | null, m: Partial<Record<Measure, number>>): FactorInput => ({ sic, measures: { ...blank(), ...m } });

describe("percentiles", () => {
  it("match ratios.ts percentileRank (ties count half), found by binary search", () => {
    let seed = 7;
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let n = 1; n < 60; n += 7) {
      const values = Array.from({ length: n }, () => Math.round(rand() * 20) / 4);
      const sorted = [...values].sort((a, b) => a - b);
      for (const x of [...values, -1, 99, 2.5]) expect(rankIn(sorted, x)).toBe(percentileRank(values, x));
    }
    // The best of ten: (9 below + ½ itself) ÷ 10.
    expect(rankIn([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 10)).toBe(95);
  });
});

describe("the companies a score compares against", () => {
  const sizes = new Map([
    [4 * 10_000 + 3674, 12],
    [4 * 10_000 + 3672, 3],
    [3 * 10_000 + 367, 15],
    [4 * 10_000 + 3999, 2],
    [3 * 10_000 + 399, 4],
    [2 * 10_000 + 39, 9],
  ]);
  it("is its SIC industry, widened to 3 then 2 digits while fewer than ten companies report", () => {
    expect(MIN_GROUP).toBe(10);
    expect(peerGroup(3674, sizes)).toEqual({ level: 4, code: 3674, size: 12 });
    expect(peerGroup(3672, sizes)).toEqual({ level: 3, code: 367, size: 15 });
    expect(peerGroup(3999, sizes)).toBeNull(); // 9 in the whole 39xx group
    expect(peerGroup(null, sizes)).toBeNull();
  });
});

describe("factor scores", () => {
  // Ten chip makers: ROIC 1 % … 10 %, debt/equity 0.1 … 1.0, revenue growth for the first four only.
  const chips = Array.from({ length: 10 }, (_, i) =>
    row(3674, {
      roic: (i + 1) / 100,
      grossMargin: 0.4 + i / 100,
      debtToEquity: (i + 1) / 10,
      altmanZ: 1 + i,
      ...(i < 4 ? { revenueGrowth: i / 10 } : {}),
      ...(i === 0 ? { epsGrowth: 0.5, fcfGrowth: 0.2 } : {}),
    }),
  );
  const scored = factorScores([...chips, row(7372, { roic: 0.3 })]);

  it("rank each measure within the group, lower debt ranking higher", () => {
    const best = scored[9];
    expect(best.group).toEqual({ level: 4, code: 3674, size: 10 });
    expect(best.pct.roic).toBe(95);
    expect(best.pct.debtToEquity).toBe(5); // the most indebted of ten
    expect(scored[0].pct.debtToEquity).toBe(95);
    // Quality: ROIC and gross margin of four measures (half is enough): (95 + 95) ÷ 2.
    expect(best.scores.quality).toBe(95);
    // Health: debt (5) and Altman Z″ (95).
    expect(best.scores.health).toBe(50);
  });

  it("compare a company widened to a wider group with every company in it", () => {
    // Twelve in SIC 36xx: ten chip makers (3674) and two in 3663, too few for their own industry.
    const radios = [row(3663, { roic: 0.055 }), row(3663, { roic: 0.2 })];
    const s = factorScores([...chips, ...radios]);
    expect(s[10].group).toEqual({ level: 2, code: 36, size: 12 });
    // 0.055 among the twelve ROICs (1 % … 10 %, 5.5 %, 20 %): 5 below → (5 + ½) ÷ 12.
    expect(s[10].pct.roic).toBe(46);
    expect(s[11].pct.roic).toBe(96);
    // The chip makers still compare within their own ten.
    expect(s[9].pct.roic).toBe(95);
  });

  it("leave a measure empty with fewer than five values, and a factor with fewer than half its measures", () => {
    // Revenue growth: only four companies report it.
    expect(scored[0].pct.revenueGrowth).toBeNull();
    // Growth needs two of its three measures: none has enough peers.
    expect(scored.every((s) => s.scores.growth === null)).toBe(true);
    // A software company alone in its group isn't scored at all.
    expect(scored[10]).toMatchObject({ group: null, scores: { quality: null, growth: null, health: null } });
  });
});

describe("the composite", () => {
  it("is the weighted mean of the factors you weight", () => {
    const s = { quality: 90, growth: 60, health: 30 };
    expect(composite(s, { quality: 1, growth: 1, health: 1 })).toBe(60);
    expect(composite(s, { quality: 3, growth: 1, health: 0 })).toBe((3 * 90 + 60) / 4);
    expect(composite(s, { quality: 0, growth: 0, health: 0 })).toBeNull();
  });

  it("isn't given to a company missing a factor you weight", () => {
    const s = { quality: 90, growth: null, health: 30 };
    expect(composite(s, { quality: 1, growth: 1, health: 1 })).toBeNull();
    expect(composite(s, { quality: 1, growth: 0, health: 1 })).toBe(60);
  });
});
