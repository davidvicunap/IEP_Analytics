import { describe, expect, it } from "vitest";
import ref from "../__fixtures__/quant-reference.json";
import { normCdf, normInv, normPdf } from "./normal";

describe("standard normal", () => {
  it("matches the printed tables", () => {
    // Any statistics textbook's z-table: N(0) = 0.5, N(1.96) = 0.9750, N(−1) = 0.1587, N(1.645) = 0.9500.
    expect(normCdf(0)).toBe(0.5);
    expect(normCdf(1.96)).toBeCloseTo(0.975, 4);
    expect(normCdf(-1)).toBeCloseTo(0.1587, 4);
    expect(normCdf(1.645)).toBeCloseTo(0.95, 3);
    expect(normInv(0.975)).toBeCloseTo(1.96, 2);
    expect(normPdf(0)).toBeCloseTo(0.398942, 6); // 1 / √(2π)
  });

  it("agrees with Python's statistics.NormalDist to double precision", () => {
    for (const [x, p] of ref.normal.cdf) expect(Math.abs(normCdf(x) - p)).toBeLessThan(1e-14);
    for (const [x, d] of ref.normal.pdf) expect(normPdf(x)).toBeCloseTo(d, 15);
    for (const [p, z] of ref.normal.inv) expect(Math.abs(normInv(p)! - z)).toBeLessThan(1e-9 * Math.max(1, Math.abs(z)));
  });

  it("is symmetric and its inverse undoes it", () => {
    for (const x of [-4, -1.3, 0.2, 2.7]) {
      expect(normCdf(x) + normCdf(-x)).toBeCloseTo(1, 15);
      expect(normInv(normCdf(x))!).toBeCloseTo(x, 9);
    }
  });

  it("has no inverse outside (0, 1)", () => {
    for (const p of [0, 1, -0.1, 1.5, NaN]) expect(normInv(p)).toBeNull();
  });
});
