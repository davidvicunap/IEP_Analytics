import { describe, expect, it } from "vitest";
import { yourRow, type YourInputs } from "./yourCompanies";

const now = new Date("2026-12-04T23:00:00Z");
const day = (i: number) => new Date(Date.UTC(2025, 9, 1) + i * 86_400_000).toISOString().slice(0, 10);
// 300 closes: 100 for the first 48, 125 up to a month ago, 150 for the last 21 days.
const closes = Array.from({ length: 300 }, (_, i) => ({ time: day(i), close: i < 48 ? 100 : i < 279 ? 125 : 150 }));
const cover = { value: 2e9, end: "2026-10-20", filed: "2026-10-28", accn: "0000000000-26-000001", form: "10-Q" };
const factors = { quality: 80, growth: 60, health: 40 };
const base: YourInputs = {
  symbol: "KO",
  sec: { name: "COCA COLA CO", sic: 2080, factors, inputs: { netIncome: 15e9, ocf: 9e9, capex: 2e9, eps: 7.5 } },
  closes,
  cover,
};

describe("value and momentum for one of your companies", () => {
  it("earnings and free cash flow over SEC shares × the last close; momentum from a year to a month ago", () => {
    const r = yourRow(base, 2025, now);
    // Market value: 2,000 million shares × 150 = 300 billion.
    expect(r.marketCap).toMatchObject({ value: 300e9, sharesSource: "cover", price: 150, priceAt: day(299) });
    expect(r.earningsYield).toBeCloseTo(15e9 / 300e9, 12);
    expect(r.fcfYield).toBeCloseTo(7e9 / 300e9, 12);
    // A year ago (index 47) 100; a month ago (index 278) 125.
    expect(r.momentum).toBeCloseTo(0.25, 12);
    expect(r).toMatchObject({ name: "COCA COLA CO", factors, why: {} });
  });

  it("says why a figure is missing instead of filling it", () => {
    expect(yourRow({ ...base, sec: null }, 2025, now)).toMatchObject({ earningsYield: null, fcfYield: null, momentum: 0.25, why: { earningsYield: "not_in_sec", fcfYield: "not_in_sec" } });
    expect(yourRow({ ...base, closes: null }, 2025, now).why).toEqual({ earningsYield: "no_price", fcfYield: "no_price", momentum: "no_price" });
    expect(yourRow({ ...base, closes: closes.slice(-100) }, 2025, now).why).toEqual({ momentum: "short_history" });
    // No cover count and no EPS to work the shares out from.
    const noShares = yourRow({ ...base, cover: null, sec: { ...base.sec!, inputs: { netIncome: 15e9 } } }, 2025, now);
    expect(noShares.why).toMatchObject({ earningsYield: "no_shares", fcfYield: "no_shares" });
    const bank = yourRow({ ...base, sec: { ...base.sec!, sic: 6021 } }, 2025, now);
    expect(bank).toMatchObject({ fcfYield: null, why: { fcfYield: "not_applicable" } });
    expect(bank.earningsYield).toBeCloseTo(0.05, 12);
  });

  it("works the shares out from net income ÷ diluted EPS when the cover count is missing", () => {
    // 15 billion ÷ 7.5 = 2,000 million shares: the same market value.
    const r = yourRow({ ...base, cover: null }, 2025, now);
    expect(r.marketCap).toMatchObject({ sharesSource: "diluted", value: 300e9 });
  });
});
