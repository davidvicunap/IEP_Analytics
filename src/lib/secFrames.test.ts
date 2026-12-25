import { describe, expect, it } from "vitest";
import { balanceFrames, cleanInputs, collectQuarter, collectYear, frameUrl, mainFiling, parseFrame, pickReferenceYear, TO_READ } from "./secFrames";

type Period = { start?: string; end: string };
const CALENDAR: Period = { start: "2025-01-01", end: "2025-12-31" };
const frame = (points: [number, number, Period?][]) => ({ data: points.map(([cik, val, p = CALENDAR]) => ({ cik, val, accn: `a${cik}`, ...p })) });
const notFound = () => Object.assign(new Error("404"), { status: 404 });
const from = (responses: Record<string, unknown>) => async (url: string) => {
  const key = url.replace("https://data.sec.gov/api/xbrl/frames/us-gaap/", "").replace(".json", "");
  if (key in responses) return responses[key];
  throw notFound();
};
const inputsOf = async (...a: Parameters<typeof collectYear>) => new Map([...(await collectYear(...a))].map(([cik, f]) => [cik, f.inputs]));

describe("frames helpers", () => {
  it("builds frame URLs, and the quarter ends that hold a year's balances", () => {
    expect(frameUrl("Assets", "USD", "CY2025Q4I")).toBe("https://data.sec.gov/api/xbrl/frames/us-gaap/Assets/USD/CY2025Q4I.json");
    // Fiscal years ending from June 2025 to early June 2026 are all "CY2025" to the SEC.
    expect(balanceFrames(2025)).toEqual(["CY2025Q2I", "CY2025Q3I", "CY2025Q4I", "CY2026Q1I", "CY2026Q2I"]);
  });

  it("keeps valid points and rejects unexpected payloads", () => {
    expect(parseFrame({ data: [{ cik: 1, val: 5 }, { cik: "x", val: 1 }, { cik: 2, val: null }] })).toEqual([{ cik: 1, val: 5 }]);
    expect(() => parseFrame({})).toThrow();
  });

  it("uses the latest year once it has ≥ 90 % of the previous year's filers", () => {
    expect(pickReferenceYear([{ year: 2025, pts: 5707 }, { year: 2024, pts: 6082 }])).toBe(2025);
    expect(pickReferenceYear([{ year: 2025, pts: 2100 }, { year: 2024, pts: 6082 }])).toBe(2024);
  });

  it("cleans jsonb read back from the database", () => {
    expect(cleanInputs({ revenue: 5, equity: "7", junk: 1 })).toEqual({ revenue: 5 });
    expect(cleanInputs(null)).toEqual({});
  });
});

describe("collectYear", () => {
  const fetchJson = from({
    "RevenueFromContractWithCustomerExcludingAssessedTax/USD/CY2025": frame([[1, 1000]]),
    "Revenues/USD/CY2025": frame([[1, 999], [2, 500], [3, 70]]), // company 1 already has a preferred tag
    "NetIncomeLoss/USD/CY2025": frame([[1, 100], [2, 40]]),
    "Assets/USD/CY2025Q4I": frame([[1, 3000, { end: "2025-12-31" }], [9, 5, { end: "2025-12-31" }]]),
  });

  it("takes the first concept in the chain per company and skips concepts with no frame", async () => {
    const m = await collectYear(2025, fetchJson);
    expect(m.get(1)).toMatchObject({ end: "2025-12-31", inputs: { revenue: 1000, netIncome: 100, assets: 3000 }, sources: { assets: { c: "Assets", a: "a1", e: "2025-12-31" } } });
    expect(m.get(2)!.inputs).toEqual({ revenue: 500, netIncome: 40 });
    expect(m.has(9)).toBe(false); // a balance sheet but no annual figures: no fiscal year to score
  });

  it("keeps listed companies only", async () => {
    const m = await collectYear(2025, fetchJson, new Set([2]));
    expect([...m.keys()]).toEqual([2]);
  });

  it("aborts on any error other than 404, so partial data never replaces good data", async () => {
    const failing = async (url: string) => {
      if (url.includes("NetIncomeLoss")) throw Object.assign(new Error("429"), { status: 429 });
      return fetchJson(url);
    };
    await expect(collectYear(2025, failing)).rejects.toThrow("429");
  });
});

describe("a fiscal year that doesn't end in December", () => {
  // Microsoft's figures as filed: fiscal years to June 30, in $ millions.
  const FY25: Period = { start: "2024-07-01", end: "2025-06-30" };
  const FY24: Period = { start: "2023-07-01", end: "2024-06-30" };
  const fetchJson = from({
    "RevenueFromContractWithCustomerExcludingAssessedTax/USD/CY2025": frame([[789019, 281_724, FY25]]),
    "RevenueFromContractWithCustomerExcludingAssessedTax/USD/CY2024": frame([[789019, 245_122, FY24]]),
    "NetIncomeLoss/USD/CY2025": frame([[789019, 101_832, FY25], [5, 10], [6, 10, { start: "2025-06-01", end: "2026-05-31" }]]),
    "Assets/USD/CY2025Q2I": frame([[789019, 619_003, { end: "2025-06-30" }], [5, 1, { end: "2025-06-30" }]]),
    "Assets/USD/CY2025Q4I": frame([[789019, 665_302, { end: "2025-12-31" }], [5, 2, { end: "2025-12-28" }], [6, 3, { end: "2025-11-30" }]]),
    "Assets/USD/CY2026Q2I": frame([[6, 4, { end: "2026-05-31" }]]),
    "Assets/USD/CY2024Q2I": frame([[789019, 512_163, { end: "2024-06-30" }]]),
    "Assets/USD/CY2024Q4I": frame([[789019, 533_898, { end: "2024-12-31" }]]),
  });

  it("is paired with the balance sheet of its own last day, not December's", async () => {
    const m = await collectYear(2025, fetchJson);
    expect(m.get(789019)).toMatchObject({ end: "2025-06-30", inputs: { revenue: 281_724, revenuePrev: 245_122, assets: 619_003, assetsPrev: 512_163 } });
    expect(m.get(789019)!.sources.assets!.e).toBe("2025-06-30");
    expect(m.get(6)).toMatchObject({ end: "2026-05-31", inputs: { assets: 4 } });
  });

  it("accepts a balance a few days from the year's last day (52-week years)", async () => {
    expect((await collectYear(2025, fetchJson)).get(5)!.inputs.assets).toBe(2);
  });

  it("leaves out figures from another fiscal year instead of mixing them in", async () => {
    // The company moved its year end from June to December: its cash flow point is still the old year's.
    const moved = from({
      "NetIncomeLoss/USD/CY2025": frame([[7, 50]]),
      "NetCashProvidedByUsedInOperatingActivities/USD/CY2025": frame([[7, 80, FY25]]),
      "EarningsPerShareDiluted/USD-per-shares/CY2025": frame([[7, 2]]),
      "EarningsPerShareDiluted/USD-per-shares/CY2024": frame([[7, 1, FY24]]),
      "Assets/USD/CY2025Q2I": frame([[7, 900, { end: "2025-06-30" }]]),
    });
    expect((await inputsOf(2025, moved)).get(7)).toEqual({ netIncome: 50, eps: 2 });
  });
});

describe("collectYear revenue rule", () => {
  const fetchJson = from({
    "RevenueFromContractWithCustomerExcludingAssessedTax/USD/CY2025": frame([[1, 27], [2, 100], [3, 50]]),
    "Revenues/USD/CY2025": frame([[1, 85], [2, 101]]),
    "RevenueFromContractWithCustomerIncludingAssessedTax/USD/CY2025": frame([[2, 999], [4, 40]]),
  });

  it("takes the largest total, flags totals more than 2 % apart, and falls back last", async () => {
    const m = await inputsOf(2025, fetchJson);
    expect(m.get(1)).toEqual({ revenue: 85, revenueAmbiguous: 1 });
    expect(m.get(2)).toEqual({ revenue: 101 }); // 1 % apart: fine; excise-tax total ignored
    expect(m.get(3)).toEqual({ revenue: 50 });
    expect(m.get(4)).toEqual({ revenue: 40 }); // fallback only
  });
});

describe("collectQuarter", () => {
  it("reads one quarter's revenue and profits with the filing each came from", async () => {
    const q: Period = { start: "2026-07-01", end: "2026-09-30" };
    const m = await collectQuarter("CY2026Q3", from({ "Revenues/USD/CY2026Q3": frame([[1, 85, q]]), "NetIncomeLoss/USD/CY2026Q3": frame([[1, 9, q]]) }));
    expect(m.get(1)).toEqual({
      inputs: { revenue: 85, netIncome: 9 },
      sources: { revenue: { c: "Revenues", a: "a1", e: "2026-09-30", s: "2026-07-01" }, netIncome: { c: "NetIncomeLoss", a: "a1", e: "2026-09-30", s: "2026-07-01" } },
    });
  });
});

describe("a net income from another filing than the annual report", () => {
  // The frame gives the last figure filed: a proxy statement, after the 10-K.
  const PROXY = { ...CALENDAR, accn: "proxy" };
  const year = (netIncome: number, more: Record<string, unknown> = {}) =>
    from({
      "NetIncomeLoss/USD/CY2025": { data: [{ cik: 1, val: netIncome, ...PROXY }] },
      "Revenues/USD/CY2025": frame([[1, 5000]]),
      "NetCashProvidedByUsedInOperatingActivities/USD/CY2025": frame([[1, 900]]),
      ...more,
    });
  const row = async (netIncome: number, more?: Record<string, unknown>) => (await collectYear(2025, year(netIncome, more))).get(1)!;

  it("is marked to be read in the annual report, and kept meanwhile when the report's own profit agrees", async () => {
    const r = await row(570, { "ProfitLoss/USD/CY2025": frame([[1, 571]]) });
    expect(mainFiling(r.sources)).toBe("a1");
    expect(r.inputs.netIncome).toBe(570);
    expect(r.sources).toMatchObject({ netIncome: { a: "proxy" }, [TO_READ]: { c: "NetIncomeLoss", a: "a1", e: "2025-12-31" } });
  });

  it("is kept when the report's EPS times its diluted shares agrees", async () => {
    const eps = { "EarningsPerShareDiluted/USD-per-shares/CY2025": frame([[1, 2.85]]), "WeightedAverageNumberOfDilutedSharesOutstanding/shares/CY2025": frame([[1, 200]]) };
    expect((await row(571, eps)).inputs.netIncome).toBe(571);
  });

  it("is left out when its sign or scale is wrong, or nothing in the report supports it", async () => {
    const profit = { "ProfitLoss/USD/CY2025": frame([[1, 571]]) };
    for (const r of [await row(571_000, profit), await row(-571, profit), await row(571)]) {
      expect(r.inputs).toEqual({ revenue: 5000, ocf: 900 });
      expect(r.end).toBe("2025-12-31");
      expect(r.sources.netIncome).toBeUndefined();
      expect(r.sources[TO_READ]).toMatchObject({ a: "a1" });
    }
  });

  it("isn't questioned when it comes from the same filing as the rest", async () => {
    const m = await collectYear(2025, year(0, { "NetIncomeLoss/USD/CY2025": frame([[1, 3]]) }));
    expect(m.get(1)!.inputs.netIncome).toBe(3);
    expect(m.get(1)!.sources[TO_READ]).toBeUndefined();
  });
});
