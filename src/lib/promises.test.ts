import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Fact } from "./explain";
import { MAX_CLAIMS, MAX_STATEMENTS, acceptPromises, pickStatements, promisesHash, resultFacts, resultYears, systemPrompt, userPrompt, type FilingRef } from "./promises";
import type { StatementSet } from "./secFinancials";
import type { SegmentReport } from "./segments";

// The loaders are replaced: these tests never touch the SEC, a database or Claude.
vi.mock("@/db/client", () => ({ getDb: () => null }));
vi.mock("./data", async (orig) => ({ ...(await orig<typeof import("./data")>()), isDemo: vi.fn(() => true) }));
vi.mock("./quota", () => ({ providerCallsToday: vi.fn(async () => 0), providerDailyLimit: () => 40, recordProviderCall: vi.fn(async () => 1) }));
vi.mock("./secSample", async (orig) => ({
  ...(await orig<typeof import("./secSample")>()),
  secDb: vi.fn(async () => ({})),
  usingSample: () => true,
  sampleBytes: vi.fn(),
}));
vi.mock("./securities", () => ({ getSecurity: vi.fn(async () => ({ symbol: "ORCL", cik: 1341439, name: "Oracle Corporation" })) }));
vi.mock("./filings", async (orig) => ({ ...(await orig<typeof import("./filings")>()), getFilings: vi.fn() }));
vi.mock("./financials", () => ({ getFinancials: vi.fn() }));
vi.mock("./segmentsData", () => ({ getSegments: vi.fn(async () => ({ ok: false, error: "upstream" })) }));

const { getFilings } = await import("./filings");
const { getFinancials } = await import("./financials");
const { sampleBytes } = await import("./secSample");
const { providerCallsToday } = await import("./quota");
const { getPromises } = await import("./promisesData");

// Two fiscal years and a projection column that must never count as a result.
const annual: StatementSet = {
  periods: [
    { end: "2025-05-31", start: "2024-06-01", label: "FY2025", accn: "0000950170-25-087926" },
    { end: "2026-05-31", start: "2025-06-01", label: "FY2026", accn: "0000950170-26-090001" },
    { end: "2027-05-31", start: "2026-06-01", label: "FY2027E" },
  ],
  lines: {
    revenue: [{ value: 57.4e9 }, { value: 64.1e9 }, { value: 70e9, derived: "projection" }],
    grossProfit: [{ value: 40.2e9 }, { value: 43.6e9 }, { value: null }],
    operatingIncome: [{ value: 17.7e9 }, { value: 19.2e9 }, { value: null }],
    capex: [{ value: 21.2e9 }, { value: 35e9 }, { value: null }],
    researchDevelopment: [{ value: 9.9e9 }, { value: 10.8e9 }, { value: null }],
    epsDiluted: [{ value: 4.34 }, { value: null }, { value: null }],
  },
};
const results: FilingRef = { accn: "0000950170-26-090001", form: "10-K", filed: "2026-06-20", fiscal: "FY2026", href: "https://www.sec.gov/Archives/edgar/data/1341439/000095017026090001/0000950170-26-090001-index.htm" };
const segments = {
  accn: results.accn,
  form: "10-K",
  filed: results.filed,
  reportDate: "2026-05-31",
  breakdowns: [
    {
      kind: "segments",
      concept: "us-gaap:Revenues",
      years: ["FY2024", "FY2025", "FY2026"],
      ends: [],
      total: [53e9, 57.4e9, 64.1e9],
      rows: [
        { member: "orcl:CloudAndLicenseMember", label: "Cloud and license", revenue: [44e9, 49.2e9, 56e9], profit: [], reconciling: false },
        { member: "us-gaap:CorporateNonSegmentMember", label: "Corporate", revenue: [1e9, 1e9, 1e9], profit: [], reconciling: true },
      ],
      rest: [0, 0, 0],
      dropped: [],
      overlap: false,
    },
  ],
} as unknown as SegmentReport;

describe("the outlook sentences", () => {
  it("leaves out accounting policy, puts measurable ones for the year ahead first and keeps the filing's order", () => {
    const s = pickStatements([
      "We account for uncertain tax issues pursuant to ASC 740, which contains a two-step approach.",
      "Our international operations are expected to continue to provide a significant portion of revenues and expenses.",
      "We expect our competitors to remain active.",
      "We expect to increase capital expenditures in fiscal 2026 relative to fiscal 2025.",
      "Over the long term we expect revenue to grow.",
    ]);
    expect(s.map((x) => x.text.slice(0, 22))).toEqual(["Our international opera", "We expect our competito", "We expect to increase c", "Over the long term we e"].map((t) => t.slice(0, 22)));
    expect(s.map((x) => x.id)).toEqual(["S1", "S2", "S3", "S4"]);
  });

  it("keeps at most MAX_STATEMENTS, dropping the unmeasurable ones first", () => {
    const vague = Array.from({ length: MAX_STATEMENTS }, (_, i) => `We expect partner ${"x".repeat(i + 1)} to stay with us.`);
    const s = pickStatements([...vague, "We expect revenue to increase next year."]);
    expect(s).toHaveLength(MAX_STATEMENTS);
    expect(s.at(-1)!.text).toBe("We expect revenue to increase next year.");
  });
});

describe("the results", () => {
  it("finds the year the later 10-K reports and the year before, by accession number or by date", () => {
    expect(resultYears(annual, results.accn, null)).toEqual({ now: 1, before: 0 });
    expect(resultYears(annual, "unknown", "2026-05-31")).toEqual({ now: 1, before: 0 });
    expect(resultYears(annual, "unknown", "2020-01-01")).toBeNull();
  });

  it("numbers each figure against the year before, with its source; outflows as spent; segments from the same 10-K", () => {
    const f = resultFacts(annual, { now: 1, before: 0 }, segments, results, "en");
    const by = (label: string) => f.find((x) => x.label.startsWith(label));
    expect(f[0]).toEqual({ id: "R1", label: "Revenue · FY2026", value: "$64.1B (+11.7% vs FY2025); FY2025: $57.4B", source: "10-K filed on 2026-06-20", href: results.href });
    expect(by("Gross margin")!.value).toBe("68% (−2 pts vs FY2025); FY2025: 70%");
    expect(by("Capital spending")!.value).toBe("$35B (+65.1% vs FY2025); FY2025: $21.2B");
    expect(by("Revenue · Cloud and license")!.value).toBe("$56B (+13.8% vs FY2025)");
    // No figure, no fact: it couldn't be cited. Reconciling lines aren't segments.
    expect(by("EPS")).toBeUndefined();
    expect(by("Revenue · Corporate")).toBeUndefined();
    expect(resultFacts(annual, { now: 1, before: 0 }, null, results, "es")[0].value).toBe("$64.1B (+11.7% frente a FY2025); FY2025: $57.4B");
  });
});

const statements = [
  { id: "S1", text: "We expect to increase capital expenditures in fiscal 2026 relative to fiscal 2025." },
  { id: "S2", text: "We expect cloud services revenue to continue to grow as a share of total revenues." },
];
const facts: Fact[] = [
  { id: "R1", label: "Capital spending · FY2026", value: "$35B (+65.1% vs FY2025)", source: "10-K filed on 2026-06-20" },
  { id: "R2", label: "Revenue · FY2026", value: "$64.1B (+11.7% vs FY2025)", source: "10-K filed on 2026-06-20" },
];

describe("what we accept back", () => {
  it("keeps claims that cite a sentence and a result we gave, with ids cleaned from the text", () => {
    const claims = acceptPromises(
      {
        claims: [
          { expected: "More capital spending (S1).", sentences: ["s1"], outcome: "met", happened: "Capital spending rose 65.1% to $35B [R1].", results: ["R1", "R9"] },
          { expected: "Invented.", sentences: ["S7"], outcome: "met", happened: "Something.", results: ["R1"] },
          { expected: "Cloud's share grows.", sentences: ["S2"], outcome: "missed", happened: "Revenue grew.", results: [] },
          { expected: "Cloud's share grows.", sentences: ["S2"], outcome: "unclear", happened: "The figures don't split cloud services from license.", results: [] },
          { expected: "Again more spending.", sentences: ["S1"], outcome: "met", happened: "Same.", results: ["R1"] },
        ],
      },
      statements,
      facts,
    );
    expect(claims).toEqual([
      { expected: "More capital spending.", sentences: ["S1"], outcome: "met", happened: "Capital spending rose 65.1% to $35B.", results: ["R1"] },
      { expected: "Cloud's share grows.", sentences: ["S2"], outcome: "unclear", happened: "The figures don't split cloud services from license.", results: [] },
    ]);
  });

  it(`keeps at most ${MAX_CLAIMS}`, () => {
    const many = Array.from({ length: 10 }, (_, i) => ({ id: `S${i + 1}`, text: `Sentence ${i}.` }));
    const raw = { claims: many.map((s) => ({ expected: "x", sentences: [s.id], outcome: "met" as const, happened: "y", results: ["R1"] })) };
    expect(acceptPromises(raw, many, facts)).toHaveLength(MAX_CLAIMS);
  });

  it("asks for both kinds of citation, in the reader's language, and with no advice", () => {
    expect(systemPrompt("es")).toMatch(/Spanish/);
    expect(systemPrompt("en")).toMatch(/never tell the reader to buy, sell or hold/);
    const u = userPrompt("ORCL", "Oracle Corporation", { ...results, accn: "a", filed: "2025-06-18", fiscal: "FY2025" }, results, statements, facts);
    expect(u).toContain("S1. We expect to increase capital expenditures");
    expect(u).toContain("R2. Revenue · FY2026: $64.1B (+11.7% vs FY2025)");
    expect(u).toContain("from the 10-K filed 2025-06-18 (FY2025)");
  });

  it("fingerprints the sentences, the figures and the language, apart from the explanations", () => {
    const h = promisesHash(statements, facts, "en");
    expect(h.startsWith("p:")).toBe(true);
    expect(promisesHash(statements, facts, "es")).not.toBe(h);
    expect(promisesHash(statements.slice(1), facts, "en")).not.toBe(h);
  });
});

// ---- The flow: two 10-Ks, the sample's sentences, the store and the cap --------------------------

const tenK = (accn: string, filed: string, reportDate: string) => ({ accn, form: "10-K", filed, reportDate, primaryDocument: "orcl-10k.htm", description: "", items: [], inlineXbrl: true });
const filingsOf = (list: ReturnType<typeof tenK>[], older = false) => ({ ok: true as const, fetchedAt: "x", data: { symbol: "ORCL", cik: 1341439, name: "Oracle", filings: list, older: { available: older, loaded: false, from: null } } });
const outlookFile = (sentences: string[]) => new TextEncoder().encode(JSON.stringify({ sentences, noMdna: false }));
const memoryStore = () => {
  const m = new Map<string, never>();
  return { get: vi.fn(async (s: string, l: string, h: string) => m.get(`${s}|${l}|${h}`) ?? null), put: vi.fn(async (s: string, l: string, h: string, v: never) => void m.set(`${s}|${l}|${h}`, v)) };
};

describe("getPromises", () => {
  beforeEach(() => {
    vi.mocked(getFilings).mockResolvedValue(filingsOf([tenK(results.accn, "2026-06-20", "2026-05-31"), tenK("0000950170-25-087926", "2025-06-18", "2025-05-31")]) as never);
    vi.mocked(getFinancials).mockResolvedValue({ ok: true, fetchedAt: "x", data: { cik: 1341439, entityName: "Oracle", annual } } as never);
    vi.mocked(sampleBytes).mockReturnValue(outlookFile([statements[0].text, statements[1].text]));
    vi.mocked(providerCallsToday).mockResolvedValue(0);
  });

  it("gives the sentences and the figures, and writes the comparison once when asked", async () => {
    const store = memoryStore();
    const writer = vi.fn(async () => ({ ok: true as const, fetchedAt: "x", data: [{ expected: "More capital spending.", sentences: ["S1"], outcome: "met" as const, happened: "Capital spending rose 65.1%.", results: ["R5"] }] }));
    const idle = await getPromises("ORCL", "en", { write: false, writer, store });
    expect(idle.ok && idle.data).toMatchObject({ claims: null, canGenerate: true, outlook: { fiscal: "FY2025", filed: "2025-06-18" }, results: { fiscal: "FY2026" } });
    expect(idle.ok && idle.data.statements).toHaveLength(2);
    expect(idle.ok && idle.data.outlook!.href).toBe("https://www.sec.gov/Archives/edgar/data/1341439/000095017025087926/orcl-10k.htm");
    expect(writer).not.toHaveBeenCalled();

    const written = await getPromises("ORCL", "en", { write: true, writer, store });
    expect(written.ok && written.data.claims).toHaveLength(1);
    const again = await getPromises("ORCL", "en", { write: true, writer, store });
    expect(again.ok && again.data.claims).toHaveLength(1);
    expect(writer).toHaveBeenCalledTimes(1);
  });

  it("says what's missing instead of comparing: one 10-K so far, or no outlook in the MD&A", async () => {
    vi.mocked(getFilings).mockResolvedValue(filingsOf([tenK(results.accn, "2026-06-20", "2026-05-31")]) as never);
    const one = await getPromises("ORCL", "en", { write: true, writer: vi.fn(), store: memoryStore() });
    expect(one.ok && one.data).toMatchObject({ missing: "one_10k", canGenerate: false, claims: null });

    vi.mocked(getFilings).mockResolvedValue(filingsOf([tenK(results.accn, "2026-06-20", "2026-05-31"), tenK("0000950170-25-087926", "2025-06-18", "2025-05-31")]) as never);
    vi.mocked(sampleBytes).mockReturnValue(outlookFile(["We account for revenue under ASC 606 and expect no change."]));
    const none = await getPromises("ORCL", "en", { write: true, writer: vi.fn(), store: memoryStore() });
    expect(none.ok && none.data).toMatchObject({ missing: "no_outlook", canGenerate: false });
  });

  it("reads the older filing pages when last year's 10-K fell off the recent list", async () => {
    vi.mocked(getFilings).mockImplementation(async (_s, older) =>
      (older ? filingsOf([tenK(results.accn, "2026-06-20", "2026-05-31"), tenK("0000950170-25-087926", "2025-06-18", "2025-05-31")]) : filingsOf([tenK(results.accn, "2026-06-20", "2026-05-31")], true)) as never,
    );
    const r = await getPromises("ORCL", "en", { write: false, store: memoryStore() });
    expect(r.ok && r.data.missing).toBeUndefined();
    expect(getFilings).toHaveBeenCalledWith("ORCL", true);
  });

  it("writes nothing new once today's cap is reached, and says so", async () => {
    vi.mocked(providerCallsToday).mockResolvedValue(40);
    const writer = vi.fn();
    const r = await getPromises("ORCL", "es", { write: true, writer, store: memoryStore() });
    expect(r.ok && r.data).toMatchObject({ canGenerate: false, why: "daily_cap", claims: null });
    expect(writer).not.toHaveBeenCalled();
  });
});
