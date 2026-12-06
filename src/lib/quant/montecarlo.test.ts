import { describe, expect, it } from "vitest";
import ref from "../__fixtures__/quant-reference.json";
import { bootstrapGrowth, seeded } from "./montecarlo";
import { must } from "./result";

// Bootstrapping [+1 %, −1 %] for 252 days has an exact answer (a binomial number of up days),
// computed in scripts/reference/quant_reference.py.
const B = ref.bootstrap;
const repeat = (xs: number[], n: number) => Array.from({ length: n }, (_, i) => xs[i % xs.length]);

describe("bootstrap of daily returns", () => {
  const sim = must(bootstrapGrowth(repeat(B.returns, 40), { paths: 20000, horizon: B.horizon, losses: [0, B.loss], seed: 7 }));
  const end = sim.bands.at(-1)!;
  // One more or one fewer up day moves the growth by 1.01 ÷ 0.99.
  const step = Math.log(1.01 / 0.99);

  it("its percentiles land within a day's step of the exact binomial ones", () => {
    expect(end.step).toBe(252);
    expect(Math.abs(Math.log(end.p5 / B.p5))).toBeLessThanOrEqual(2 * step);
    expect(Math.abs(Math.log(end.p50 / B.p50))).toBeLessThanOrEqual(2 * step);
    expect(Math.abs(Math.log(end.p95 / B.p95))).toBeLessThanOrEqual(2 * step);
  });

  it("its chance of a loss is within three standard errors of the exact one", () => {
    const [any, ten] = sim.lossChances;
    const se = (p: number) => 3 * Math.sqrt((p * (1 - p)) / 20000);
    expect(Math.abs(any.chance - B.anyLossChance)).toBeLessThan(se(B.anyLossChance));
    expect(Math.abs(ten.chance - B.lossChance)).toBeLessThan(se(B.lossChance));
  });

  it("reads the bands every month and at the horizon, in order", () => {
    expect(sim.bands.map((b) => b.step)).toEqual([21, 42, 63, 84, 105, 126, 147, 168, 189, 210, 231, 252]);
    for (const b of sim.bands) expect(b.p5 <= b.p50 && b.p50 <= b.p95).toBe(true);
  });

  it("a series that always returns the same gives one path", () => {
    const one = must(bootstrapGrowth(repeat([0.001], 30), { paths: 50, horizon: 10, every: 5 }));
    for (const b of one.bands) for (const v of [b.p5, b.p50, b.p95]) expect(v).toBeCloseTo(1.001 ** b.step, 13);
    expect(one.lossChances.every((l) => l.chance === 0)).toBe(true);
  });

  it("is the same for the same seed, and differs for another", () => {
    const rs = repeat([0.02, -0.015, 0.004, -0.007, 0.011], 60);
    expect(bootstrapGrowth(rs, { paths: 300, seed: 3 })).toEqual(bootstrapGrowth(rs, { paths: 300, seed: 3 }));
    expect(bootstrapGrowth(rs, { paths: 300, seed: 4 })).not.toEqual(bootstrapGrowth(rs, { paths: 300, seed: 3 }));
  });

  it("the generator is uniform enough: ten equal bins within 3 %", () => {
    const u = seeded(42);
    const bins = new Array(10).fill(0);
    for (let i = 0; i < 100000; i++) bins[Math.floor(u() * 10)]++;
    for (const n of bins) expect(Math.abs(n - 10000)).toBeLessThan(300);
  });

  it("needs at least 20 days and sensible settings", () => {
    expect(bootstrapGrowth([])).toEqual({ ok: false, reason: "empty" });
    expect(bootstrapGrowth([0.01, 0.02])).toEqual({ ok: false, reason: "too_short" });
    expect(bootstrapGrowth(repeat([0.01], 30), { paths: 0 })).toEqual({ ok: false, reason: "invalid_input" });
    expect(bootstrapGrowth(repeat([0.01], 30), { losses: [1] })).toEqual({ ok: false, reason: "invalid_input" });
    expect(bootstrapGrowth(repeat([NaN], 30))).toEqual({ ok: false, reason: "invalid_input" });
  });
});
