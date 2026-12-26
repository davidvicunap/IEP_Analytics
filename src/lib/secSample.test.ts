import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({ unstable_cache: () => () => Promise.reject(new Error("the sample must not use the data cache")) }));
vi.mock("@/db/client", () => ({ getDb: () => null }));

import { getFilings } from "./filings";
import { getFinancials } from "./financials";
import { getDoc, getRisks } from "./filingDocData";
import { buildWatch } from "./filingWatchData";
import en from "./i18n/en";
import es from "./i18n/es";
import { getInsiders } from "./insiders";
import { getQuality } from "./qualityData";
import { getRatios } from "./ratiosData";
import { getUniverse } from "./screenerData";
import { secJson, secText, submissionsUrl } from "./sec";
import { companyFactsUrl } from "./secFinancials";
import { sampleIssue, sampleManifest, usingSample } from "./secSample";
import { SAMPLE_DIR } from "./secSampleShared";
import { getSnapshot } from "./snapshot";

// In tests there is no FMP key and no database: demo mode, so the loaders read the sample.
const m = sampleManifest()!;
const securities = JSON.parse(readFileSync(path.join(SAMPLE_DIR, "securities.json"), "utf8")) as { symbol: string; cik: number; name: string }[];
const cikOf = (s: string) => securities.find((r) => r.symbol === s)!.cik;

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("the recorded SEC sample", () => {
  it("is five companies other than AAPL, recorded at a known time", () => {
    expect(m.symbols).toEqual(["MSFT", "NVDA", "KO", "JPM", "ORCL"]);
    expect(Number.isNaN(Date.parse(m.recordedAt))).toBe(false);
    expect(securities.some((r) => r.symbol === "AAPL" || /\bapple\b/i.test(r.name))).toBe(false);
    for (const s of m.symbols) expect(cikOf(s)).toBeGreaterThan(0);
  });

  it("names its companies in both languages wherever the demo explains it", () => {
    for (const text of [en.data.issues.not_in_sample, es.data.issues.not_in_sample, en.app.demoSample, es.app.demoSample]) {
      for (const s of m.symbols) expect(text).toContain(s);
    }
  });

  it("is used in demo mode without a database, never in a live deployment", () => {
    expect(usingSample()).toBe(true);
    vi.stubEnv("NODE_ENV", "production");
    expect(usingSample()).toBe(false);
    vi.stubEnv("DEMO_MODE", "1");
    expect(usingSample()).toBe(true);
    vi.stubEnv("FMP_API_KEY", "set");
    expect(usingSample()).toBe(false);
  });

  it("answers recorded SEC URLs and refuses the rest without touching the network", async () => {
    const net = vi.spyOn(globalThis, "fetch");
    const sub = (await secJson(submissionsUrl(cikOf("KO")))) as { name: string };
    expect(sub.name).toMatch(/coca.cola/i);
    const miss = await secJson("https://data.sec.gov/api/xbrl/frames/us-gaap/Revenues/USD/CY2025.json").catch((e) => e);
    expect(sampleIssue(miss)).toBe("not_in_sample");
    expect(sampleIssue(await secJson(companyFactsUrl(1)).catch((e) => e))).toBe("not_in_sample");
    expect(sampleIssue(await secText("https://www.sec.gov/Archives/edgar/data/1/x.xml").catch((e) => e))).toBe("not_in_sample");
    expect(net).not.toHaveBeenCalled();
  });
});

describe("loaders on the sample", () => {
  it("statements: real figures, dated when they were recorded", async () => {
    const r = await getFinancials("MSFT");
    if (!r.ok) throw new Error(r.error);
    expect(r.fetchedAt).toBe(m.recordedAt);
    expect(r.data.entityName).toMatch(/microsoft/i);
    expect(r.data.annual.periods.length).toBeGreaterThanOrEqual(10);
    expect(r.data.annual.lines.revenue?.at(-1)?.value).toBeGreaterThan(100e9);
    expect(r.data.quarterly.periods.length).toBeGreaterThanOrEqual(8);
  });

  it("a company outside the sample says so instead of 'not found'", async () => {
    expect(await getFinancials("HIMS")).toEqual({ ok: false, error: "not_in_sample" });
    expect(await getFilings("HIMS")).toEqual({ ok: false, error: "not_in_sample" });
    expect(await getSnapshot("HIMS")).toEqual({ ok: false, error: "not_in_sample" });
  });

  it("filings: the recorded list, without older pages", async () => {
    const r = await getFilings("KO");
    if (!r.ok) throw new Error(r.error);
    expect(r.fetchedAt).toBe(m.recordedAt);
    expect(r.data.filings.some((f) => f.form === "10-K")).toBe(true);
    expect(r.data.older.available).toBe(false);
  });

  it("ratios and quality, with industry peers from the sample (a bank too)", async () => {
    const nvda = await getRatios("NVDA");
    if (!nvda.ok) throw new Error(nvda.error);
    expect(nvda.data.peersYear).toBe(m.metricsYear);
    expect(nvda.data.ratios.some((x) => x.sector && x.sector.n >= 5)).toBe(true);
    const jpm = await getQuality("JPM");
    if (!jpm.ok) throw new Error(jpm.error);
    expect(jpm.data.businessType).toBe("bank");
  });

  it("screener: the sample's companies with yearly figures", async () => {
    const u = await getUniverse();
    if (!u.ok) throw new Error(u.error);
    expect(u.data.year).toBe(m.metricsYear);
    expect(u.fetchedAt).toBe(m.recordedAt);
    expect(u.data.rows.length).toBeGreaterThanOrEqual(30);
    expect(u.data.rows.length).toBeLessThanOrEqual(m.companies);
    expect(u.data.rows.map((r) => r.symbol)).toEqual(expect.arrayContaining(["MSFT", "NVDA", "KO", "ORCL"]));
  });

  it("insiders weren't recorded: they say so", async () => {
    expect(await getInsiders("MSFT")).toEqual({ ok: false, error: "not_in_sample" });
  });

  it("opens each company's newest reports, with what was filed beside them", async () => {
    for (const symbol of m.symbols)
      for (const kind of ["10-K", "10-Q", "release", "proxy"] as const) {
        const r = await getDoc(symbol, { kind, accn: null });
        if (!r.ok) throw new Error(`${symbol} ${kind}: ${r.error}`);
        expect(r.data.kind).toBe(kind);
        expect(r.data.doc.outline.length, `${symbol} ${kind}`).toBeGreaterThan(3);
        expect(r.fetchedAt).toBe(m.recordedAt);
      }
    const q = await getDoc("MSFT", { kind: "10-Q", accn: null });
    if (!q.ok) throw new Error(q.error);
    expect(q.data.event.map((f) => f.form)).toEqual(["8-K", "10-Q"]);
    expect(q.data.versions[0].accn).toBe(q.data.filing.accn);
    // One the sample didn't record says so.
    expect(await getDoc("MSFT", { kind: null, accn: q.data.versions[4].accn })).toEqual({ ok: false, error: "not_in_sample" });
    expect(await getDoc("HIMS", { kind: "10-K", accn: null })).toEqual({ ok: false, error: "not_in_sample" });
  });

  it("compares a 10-K's risks and its text with the year before", async () => {
    const k = await getDoc("KO", { kind: "10-K", accn: null });
    if (!k.ok) throw new Error(k.error);
    const risks = await getRisks("KO", k.data.filing.accn);
    if (!risks.ok || !("diff" in risks.data)) throw new Error("no comparison");
    expect(risks.data.diff.total).toBeGreaterThan(20);
    const watch = await buildWatch("KO", { now: new Date(m.recordedAt) });
    if (!watch.ok) throw new Error(watch.error);
    const card = watch.data.cards.find((c) => c.accn === k.data.filing.accn)!;
    expect(card.text.status).toBe("checked");
    expect(card.text.result!.risks!.added).toBe(risks.data.diff.added.length);
    expect(card.doc).toBe(`10-K_${k.data.filing.accn}`);
    expect(watch.data.cards.find((c) => c.kind === "annual" && c.accn !== k.data.filing.accn)!.text.status).toBe("not_in_sample");
  }, 20_000);
});
