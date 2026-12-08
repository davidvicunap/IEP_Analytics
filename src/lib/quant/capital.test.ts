import { describe, expect, it } from "vitest";
import ref from "../__fixtures__/quant-reference.json";
import { cashUses, nopat, roiic, shareChange, stockPayToFcf, taxRate, USES, type CapitalYear } from "./capital";

const C = ref.capital;
const years = C.years as CapitalYear[];
const close = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(1e-9 * Math.max(1, Math.abs(b)));

describe("capital allocation, against the Python reference", () => {
  it("sums where operating cash flow went, a missing use counting as zero", () => {
    const u = cashUses(years);
    if (!u.ok) throw new Error(u.reason);
    close(u.value.ocf, C.uses.ocf);
    for (const k of USES) {
      close(u.value.totals[k], C.uses.totals[k]);
      close(u.value.shares[k], C.uses.shares[k]);
    }
    close(u.value.netDebt, C.uses.netDebt);
    close(u.value.kept, C.uses.kept);
    expect([u.value.from, u.value.to, u.value.years]).toEqual(["FY2016", "FY2025", 10]);
  });

  it("takes NOPAT at each year's tax rate, 21% when it can't be read, never above 50%", () => {
    years.forEach((y, i) => close(nopat(y)!, C.nopat[i]));
    expect(taxRate(years[4])).toBe(0.21); // a loss before tax
    expect(taxRate(years[5])).toBe(0.5); // 6.0 / 10.2, capped
    expect(taxRate(years[7])).toBe(0.21); // no tax tagged
  });

  it("finds the return on money reinvested over the last 5 years", () => {
    const r = roiic(years, 5);
    if (!r.ok) throw new Error(r.reason);
    close(r.value.value, C.roiic5.value);
    close(r.value.reinvested, C.roiic5.reinvested);
    expect([r.value.from, r.value.to]).toEqual([C.roiic5.from, C.roiic5.to]);
  });

  it("gives diluted shares' change a year and stock pay over free cash flow", () => {
    const s = shareChange(years);
    if (!s.ok) throw new Error(s.reason);
    close(s.value.value, C.shareChange);
    const p = stockPayToFcf(years);
    if (!p.ok) throw new Error(p.reason);
    close(p.value.value, C.stockPayToFcf);
  });
});

describe("says why instead of a number", () => {
  it("needs years, operating cash flow, net reinvestment and positive free cash flow", () => {
    expect(cashUses([])).toEqual({ ok: false, reason: "empty" });
    expect(cashUses(years.slice(0, 2))).toEqual({ ok: false, reason: "too_short" });
    expect(cashUses([...years.slice(0, 3), { ...years[3], operatingCashFlow: null }])).toEqual({ ok: false, reason: "invalid_input" });
    expect(roiic(years.slice(0, 5), 5)).toEqual({ ok: false, reason: "too_short" });
    const shrinking = years.map((y) => ({ ...y, capex: 1e9, acquisitions: 0, depreciation: 2e9 }));
    expect(roiic(shrinking, 5)).toEqual({ ok: false, reason: "invalid_input" }); // nothing net reinvested
    expect(shareChange([years[0]])).toEqual({ ok: false, reason: "too_short" });
    expect(stockPayToFcf(years.map((y) => ({ ...y, capex: y.operatingCashFlow! * 2 })))).toEqual({ ok: false, reason: "invalid_input" });
  });

  it("measures the share change across a gap by the years between", () => {
    const gap = years.slice(0, 3).map((y, i) => ({ ...y, dilutedShares: i === 1 ? null : y.dilutedShares }));
    const s = shareChange(gap);
    if (!s.ok) throw new Error(s.reason);
    close(s.value.value, (990e6 / 1000e6) ** (1 / 2) - 1);
    expect(s.value.years).toBe(2);
  });
});
