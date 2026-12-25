import { beforeEach, describe, expect, it, vi } from "vitest";
import type { HistoryDeps } from "./dailyPricesData";

vi.mock("./screenerData", () => ({ getUniverse: vi.fn() }));
vi.mock("./secSample", () => ({ secDb: vi.fn() }));
vi.mock("./peers", async (actual) => ({ ...(await actual<typeof import("./peers")>()), companyNewestYear: vi.fn() }));
vi.mock("./compsData", () => ({ coverOf: vi.fn() }));
vi.mock("./dailyPricesData", () => ({ storedAsIs: vi.fn() }));

import { coverOf } from "./compsData";
import { storedAsIs } from "./dailyPricesData";
import { companyNewestYear } from "./peers";
import { getUniverse } from "./screenerData";
import { secDb } from "./secSample";
import { getYourCompanies } from "./yourCompaniesData";

const deps = {} as HistoryDeps;
const now = new Date("2026-12-04T12:00:00Z");
const factors = { quality: 80, growth: 40, health: 60 };
// 260 closes rising 1 a day from 100: momentum = close 21 days back ÷ close 252 days back − 1.
const closes = Array.from({ length: 260 }, (_, i) => ({ time: `d${String(i).padStart(3, "0")}`, open: 0, high: 0, low: 0, close: 100 + i, volume: 0 }));

beforeEach(() => {
  vi.mocked(getUniverse).mockResolvedValue({
    ok: true,
    data: {
      year: 2025,
      updatedAt: "2026-12-01T07:00:00.000Z",
      rows: [{ symbol: "KO", cik: 21344, name: "Coca-Cola", sic: 2086, factors }, { symbol: "JPM", cik: 19617, name: "JPMorgan", sic: 6021, factors }],
    } as never,
    fetchedAt: "2026-12-01T07:00:00.000Z",
  });
  vi.mocked(secDb).mockResolvedValue({} as never);
  vi.mocked(companyNewestYear).mockImplementation(async (_db, cik) => ({ cik, year: 2025, end: "2025-12-31", inputs: cik === 21344 ? { netIncome: 10, ocf: 12, capex: 2 } : { netIncome: 50 }, prior: null }));
  vi.mocked(coverOf).mockResolvedValue({ value: 2, end: "2026-10-20", filed: "2026-10-28", accn: "x", form: "10-Q" });
  vi.mocked(storedAsIs).mockResolvedValue(
    new Map([
      ["KO", { ok: true as const, data: closes, fetchedAt: "2026-12-03T23:40:00.000Z" }],
      ["JPM", { ok: true as const, data: closes, fetchedAt: "2026-12-02T23:40:00.000Z" }],
      ["ORCL", { ok: false as const, error: "not_stored" as const }],
    ]),
  );
});

describe("value and momentum for your companies", () => {
  it("joins the SEC figures, the stored closes and the cover-page shares", async () => {
    const r = await getYourCompanies(["KO", "JPM", "ORCL", "KO"], deps, 4, "FMP", now);
    if (!r.ok) throw new Error(r.error);
    expect(vi.mocked(storedAsIs)).toHaveBeenCalledWith(["KO", "JPM", "ORCL"], deps, 4);
    const [ko, jpm, orcl] = r.data.rows;
    // Last close 359 × 2 shares = 718: earnings yield 10 ÷ 718, FCF yield (12 − 2) ÷ 718.
    expect(ko.marketCap?.value).toBe(718);
    expect(ko.earningsYield).toBeCloseTo(10 / 718, 12);
    expect(ko.fcfYield).toBeCloseTo(10 / 718, 12);
    expect(ko.momentum).toBeCloseTo(338 / 107 - 1, 12);
    expect(ko.factors).toEqual(factors);
    // A bank: no free-cash-flow yield.
    expect(jpm).toMatchObject({ earningsYield: 50 / 718, fcfYield: null, why: { fcfYield: "not_applicable" } });
    // Not among the SEC figures and never stored.
    expect(orcl).toMatchObject({ name: null, factors: null, why: { earningsYield: "not_in_sec", momentum: "no_price" } });
    // The oldest renewal among the closes, and who they come from.
    expect(r.data).toMatchObject({ year: 2025, priceSource: "FMP", pricesAt: "2026-12-02T23:40:00.000Z" });
    expect(r.fetchedAt).toBe("2026-12-02T23:40:00.000Z");
  });

  it("asks for nothing when you have no companies, and passes on the universe's failure", async () => {
    const empty = await getYourCompanies([], deps, 4, "FMP", now);
    expect(empty).toMatchObject({ ok: true, data: { rows: [], pricesAt: null }, fetchedAt: "2026-12-01T07:00:00.000Z" });
    expect(vi.mocked(storedAsIs)).not.toHaveBeenCalled();
    vi.mocked(getUniverse).mockResolvedValueOnce({ ok: false, error: "not_configured" });
    expect(await getYourCompanies(["KO"], deps, 4, "FMP", now)).toEqual({ ok: false, error: "not_configured" });
  });
});
