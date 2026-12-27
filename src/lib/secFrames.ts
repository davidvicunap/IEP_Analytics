// SEC XBRL "frames": one request returns every filer's value for a concept in a calendar
// period. Used to build peer distributions without one request per company.
import { INPUT_KEYS, type RatioInputs } from "./ratios";
import { ALT_TOLERANCE, LINES, type LineKey } from "./secFinancials";

export interface FramePoint {
  cik: number;
  val: number;
  /** The filing the value comes from, and the period it covers. */
  accn?: string;
  start?: string;
  end?: string;
}

/** Where an input came from: the concept, the filing (accession number) and the period's end (and start, for flows). */
export interface FrameSource {
  c: string;
  a: string;
  e: string;
  s?: string;
}
export type InputSources = Partial<Record<string, FrameSource>>;

interface FrameSpec {
  input: keyof RatioInputs;
  concepts: string[]; // first concept with a value for a company wins, as in the statements
  uom: string;
  /** Flows of the fiscal year or the one before; balances at its end, or at the end of the one before. */
  period: "year" | "prevYear" | "yearEnd" | "prevYearEnd";
  largest?: boolean; // revenue: the largest candidate wins, as in the statements
  fallback?: string[];
}

const chain = (key: LineKey) => LINES.find((l) => l.key === key)!.concepts;
const revenue = LINES.find((l) => l.key === "revenue")!;

export const FRAME_SPECS: FrameSpec[] = [
  { input: "revenue", concepts: revenue.concepts, fallback: revenue.fallback, largest: true, uom: "USD", period: "year" },
  { input: "revenuePrev", concepts: revenue.concepts, fallback: revenue.fallback, largest: true, uom: "USD", period: "prevYear" },
  { input: "grossProfit", concepts: chain("grossProfit"), uom: "USD", period: "year" },
  { input: "costOfRevenue", concepts: chain("costOfRevenue"), uom: "USD", period: "year" },
  { input: "operatingIncome", concepts: chain("operatingIncome"), uom: "USD", period: "year" },
  { input: "netIncome", concepts: chain("netIncome"), uom: "USD", period: "year" },
  { input: "eps", concepts: chain("epsDiluted"), uom: "USD-per-shares", period: "year" },
  { input: "epsPrev", concepts: chain("epsDiluted"), uom: "USD-per-shares", period: "prevYear" },
  { input: "ocf", concepts: chain("operatingCashFlow"), uom: "USD", period: "year" },
  { input: "capex", concepts: chain("capex"), uom: "USD", period: "year" },
  { input: "equity", concepts: chain("equity"), uom: "USD", period: "yearEnd" },
  { input: "assets", concepts: chain("totalAssets"), uom: "USD", period: "yearEnd" },
  { input: "longTermDebt", concepts: chain("longTermDebt"), uom: "USD", period: "yearEnd" },
  // For comps: enterprise value (debt − cash) and EBITDA (operating income + D&A).
  { input: "currentDebt", concepts: chain("currentDebt"), uom: "USD", period: "yearEnd" },
  { input: "cash", concepts: chain("cash"), uom: "USD", period: "yearEnd" },
  { input: "shortTermInvestments", concepts: chain("shortTermInvestments"), uom: "USD", period: "yearEnd" },
  { input: "depreciation", concepts: chain("depreciation"), uom: "USD", period: "year" },
  // For the screener's Piotroski F and Altman Z″ (lib/factors.ts), with the year before's row.
  { input: "currentAssets", concepts: chain("currentAssets"), uom: "USD", period: "yearEnd" },
  { input: "currentLiabilities", concepts: chain("currentLiabilities"), uom: "USD", period: "yearEnd" },
  { input: "retainedEarnings", concepts: chain("retainedEarnings"), uom: "USD", period: "yearEnd" },
  { input: "totalLiabilities", concepts: chain("totalLiabilities"), uom: "USD", period: "yearEnd" },
  { input: "dilutedShares", concepts: chain("dilutedShares"), uom: "shares", period: "year" },
  { input: "assetsPrev", concepts: chain("totalAssets"), uom: "USD", period: "prevYearEnd" },
  // For the condition score (lib/condition.ts): what shareholders got, and what debt costs.
  { input: "stockComp", concepts: chain("stockComp"), uom: "USD", period: "year" },
  { input: "dividendsPaid", concepts: chain("dividendsPaid"), uom: "USD", period: "year" },
  { input: "buybacks", concepts: chain("buybacks"), uom: "USD", period: "year" },
  { input: "interestExpense", concepts: chain("interestExpense"), uom: "USD", period: "year" },
];

/** A quarter's flows, for the condition score's direction: revenue, operating and net income. */
export const QUARTER_SPECS: FrameSpec[] = [
  { input: "revenue", concepts: revenue.concepts, fallback: revenue.fallback, largest: true, uom: "USD", period: "year" },
  { input: "operatingIncome", concepts: chain("operatingIncome"), uom: "USD", period: "year" },
  { input: "netIncome", concepts: chain("netIncome"), uom: "USD", period: "year" },
];
export const QUARTER_INPUTS = ["revenue", "operatingIncome", "netIncome", "revenueAmbiguous"] as const;

/**
 * The quarter-end frames that hold the balances of an annual frame's companies, oldest first.
 * "CY2025" holds each filer's fiscal year closest to the calendar year: years ending from June 2025
 * to early June 2026. A balance sits in the frame of the quarter end nearest to its date, so a year
 * to June 30, 2025 has its balances in CY2025Q2I and a year to December in CY2025Q4I.
 */
export function balanceFrames(year: number): string[] {
  return [`CY${year}Q2I`, `CY${year}Q3I`, `CY${year}Q4I`, `CY${year + 1}Q1I`, `CY${year + 1}Q2I`];
}

const DAY = 86_400_000;
/** Dates this close are the same period end (a 52-week year ends on a weekday; some balances carry the month's last day). */
const SAME_DATE_DAYS = 10;
const sameDate = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) <= SAME_DATE_DAYS * DAY;
const dayBefore = (d: string) => new Date(Date.parse(d) - DAY).toISOString().slice(0, 10);

export function frameUrl(concept: string, uom: string, period: string): string {
  return `https://data.sec.gov/api/xbrl/frames/us-gaap/${concept}/${uom}/${period}.json`;
}

/** Valid points of a frames payload; throws on an unexpected shape. */
export function parseFrame(json: unknown): FramePoint[] {
  const data = (json as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) throw new Error("sec: unexpected frames payload");
  const out: FramePoint[] = [];
  for (const d of data as { cik?: unknown; val?: unknown; accn?: unknown }[]) {
    const cik = d?.cik;
    const val = d?.val;
    // Strict types: Number(null) would turn a missing value into 0.
    if (typeof cik === "number" && Number.isInteger(cik) && cik > 0 && typeof val === "number" && Number.isFinite(val)) {
      const p: FramePoint = { cik, val };
      const { accn, start, end } = d as { accn?: unknown; start?: unknown; end?: unknown };
      if (typeof accn === "string" && typeof end === "string") {
        p.accn = accn;
        p.end = end;
        if (typeof start === "string") p.start = start;
      }
      out.push(p);
    }
  }
  return out;
}

/** Share of the previous year's filers a year needs before it is the reference year. */
export const REFERENCE_COVERAGE = 0.9;

/**
 * Most recent calendar year with near-complete coverage. A year's frame fills up as
 * annual reports arrive (most by March), so it is used once it has ≥ 90 % of the
 * previous year's filers.
 */
export function pickReferenceYear(counts: { year: number; pts: number }[]): number | null {
  const sorted = [...counts].sort((a, b) => b.year - a.year);
  for (let i = 0; i < sorted.length - 1; i++) {
    const prev = sorted.find((c) => c.year === sorted[i].year - 1);
    if (prev && sorted[i].pts >= prev.pts * REFERENCE_COVERAGE) return sorted[i].year;
  }
  return sorted.length ? sorted[sorted.length - 1].year : null;
}

export type FetchJson = (url: string) => Promise<unknown>;

/** A company's figures from the frames, with the filing each came from. */
export interface Figures {
  inputs: RatioInputs;
  sources: InputSources;
}
/** One fiscal year: `end` is its last day; every flow covers it and every balance is dated at it. */
export interface YearFigures extends Figures {
  end: string;
}

/**
 * In a row's sources: the annual report whose net income is still to be read (lib/netIncome.ts).
 * A frame keeps the last figure filed, and proxy statements repeat net income in their
 * pay-versus-performance table, often rounded and now and then with the wrong sign or scale.
 */
export const TO_READ = "netIncomeToRead";

/** The filing most of a year's figures come from: the company's annual report. Net income has no vote. */
export function mainFiling(sources: InputSources): string | null {
  const votes = new Map<string, number>();
  for (const [k, s] of Object.entries(sources)) if (s && k !== "netIncome" && k !== TO_READ) votes.set(s.a, (votes.get(s.a) ?? 0) + 1);
  let best: string | null = null;
  for (const [a, n] of votes) if (best === null || n > votes.get(best)!) best = a;
  return best;
}

const within = (a: number, b: number, share: number) => Math.abs(a - b) <= Math.abs(b) * share;

/**
 * A net income from another filing is marked to be read in the annual report. Until then it counts
 * only when the report's own lines support it: a profit within 2 %, or its EPS times its diluted
 * shares within 5 %. Otherwise it is left out.
 */
function checkNetIncome(cik: number, row: YearFigures, reported: Map<number, FramePoint[]>) {
  const s = row.sources.netIncome;
  const n = row.inputs.netIncome;
  if (!s || n === undefined) return;
  const main = mainFiling(row.sources);
  if (!main || s.a === main) return;
  row.sources[TO_READ] = { ...s, a: main };
  const { eps, dilutedShares } = row.inputs;
  const supported =
    (reported.get(cik) ?? []).some((p) => p.accn === main && p.end !== undefined && sameDate(p.end, row.end) && within(n, p.val, 0.02)) ||
    (eps !== undefined && dilutedShares !== undefined && row.sources.eps?.a === main && row.sources.dilutedShares?.a === main && within(n, eps * dilutedShares, 0.05));
  if (supported) return;
  delete row.inputs.netIncome;
  delete row.sources.netIncome;
}

/** The flows a fiscal year is dated by, in order. */
const ANCHORS = ["netIncome", "revenue", "ocf", "operatingIncome"] as const;

/**
 * Inputs per company for its fiscal year in the calendar year's annual frame, all from that one
 * year: balances are read at the company's own year end, never at December 31 for everyone (a year
 * to June would otherwise be paired with the balance sheet six months later). Companies with no
 * annual flow that year are left out. Frames that 404 (concept unused then) are skipped; any other
 * failure aborts, so a partial refresh never replaces good data. Revenue follows the statements'
 * rule (largest candidate); competing totals set `revenueAmbiguous`.
 */
export async function collectYear(year: number, fetchJson: FetchJson, keep?: Set<number>): Promise<Map<number, YearFigures>> {
  const specs = (period: FrameSpec["period"]) => FRAME_SPECS.filter((s) => s.period === period);
  const at = balanceFrames(year);
  const before = balanceFrames(year - 1);
  const read = await readFrames(
    [
      ...urlsOf(specs("year"), [`CY${year}`]),
      ...urlsOf(specs("prevYear"), [`CY${year - 1}`]),
      ...urlsOf(specs("yearEnd"), at),
      ...urlsOf(specs("prevYearEnd"), before),
    ],
    fetchJson,
    keep,
  );
  const flows = assemble(specs("year"), `CY${year}`, read);
  const prev = assemble(specs("prevYear"), `CY${year - 1}`, read);

  const profits = new Map<number, FramePoint[]>();
  for (const concept of chain("netIncome")) for (const p of read(concept, "USD", `CY${year}`)) profits.set(p.cik, [...(profits.get(p.cik) ?? []), p]);

  const out = new Map<number, YearFigures>();
  for (const [cik, f] of flows) {
    const anchor = ANCHORS.map((k) => f.sources[k]).find((s) => s !== undefined);
    if (!anchor) continue;
    const row: YearFigures = { end: anchor.e, inputs: {}, sources: {} };
    // A figure from another fiscal year (the company moved its year end) is left out, not mixed in.
    const take = (from: Figures, end: string) => {
      for (const [k, s] of Object.entries(from.sources)) {
        if (!s || !sameDate(s.e, end)) continue;
        row.inputs[k as keyof RatioInputs] = from.inputs[k as keyof RatioInputs];
        row.sources[k] = s;
      }
      if (from.inputs.revenueAmbiguous) row.inputs.revenueAmbiguous = 1;
    };
    take(f, anchor.e);
    const p = prev.get(cik);
    if (p && anchor.s) take(p, dayBefore(anchor.s));
    checkNetIncome(cik, row, profits);
    out.set(cik, row);
  }

  const balances = (spec: FrameSpec, frames: string[], endOf: (r: YearFigures) => string | null) => {
    for (const concept of [...spec.concepts, ...(spec.fallback ?? [])]) {
      for (const frame of frames) {
        for (const p of read(concept, spec.uom, frame)) {
          const row = out.get(p.cik);
          const end = row ? endOf(row) : null;
          if (!row || !end || row.inputs[spec.input] !== undefined || !p.end || !sameDate(p.end, end)) continue;
          row.inputs[spec.input] = p.val;
          const s = sourceOf(concept, p);
          if (s) row.sources[spec.input] = s;
        }
      }
    }
  };
  for (const spec of specs("yearEnd")) balances(spec, at, (r) => r.end);
  const startOf = (r: YearFigures) => [...ANCHORS, TO_READ].map((k) => r.sources[k]?.s).find((s) => s !== undefined);
  for (const spec of specs("prevYearEnd")) {
    balances(spec, before, (r) => {
      const s = startOf(r);
      return s ? dayBefore(s) : null;
    });
  }
  return out;
}

/** Calendar quarters as frames name them: "CY2026Q3". */
export const quarterCode = (year: number, q: number) => `CY${year}Q${q}`;

/** The same calendar quarter a year before: CY2026Q3 → CY2025Q3. */
export function yearBefore(code: string): string {
  const m = /^CY(\d{4})Q([1-4])$/.exec(code);
  if (!m) throw new Error(`not a quarter: ${code}`);
  return quarterCode(Number(m[1]) - 1, Number(m[2]));
}

/** The `n` calendar quarters up to and including `last`, oldest first. */
export function quartersUpTo(last: string, n: number): string[] {
  const m = /^CY(\d{4})Q([1-4])$/.exec(last);
  if (!m) throw new Error(`not a quarter: ${last}`);
  let y = Number(m[1]);
  let q = Number(m[2]);
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    out.unshift(quarterCode(y, q));
    q -= 1;
    if (q === 0) {
      q = 4;
      y -= 1;
    }
  }
  return out;
}

/**
 * The latest calendar quarter whose frame has ≥ 90 % of the filers the same quarter had a year
 * before (quarters fill up as 10-Qs arrive, within about 45 days of the quarter's end).
 */
export function pickReferenceQuarter(counts: { quarter: string; pts: number }[]): string | null {
  const by = new Map(counts.map((c) => [c.quarter, c.pts]));
  const sorted = [...counts].map((c) => c.quarter).sort().reverse();
  for (const q of sorted) {
    const prev = by.get(yearBefore(q));
    if (prev !== undefined && (by.get(q) ?? 0) >= prev * 0.9) return q;
  }
  return null;
}

/** Revenue, operating and net income for one calendar quarter, per company. */
export async function collectQuarter(quarter: string, fetchJson: FetchJson, keep?: Set<number>): Promise<Map<number, Figures>> {
  return assemble(QUARTER_SPECS, quarter, await readFrames(urlsOf(QUARTER_SPECS, [quarter]), fetchJson, keep));
}

const urlsOf = (specs: FrameSpec[], frames: string[]) =>
  specs.flatMap((s) => [...s.concepts, ...(s.fallback ?? [])].flatMap((c) => frames.map((f) => frameUrl(c, s.uom, f))));

type ReadFrame = (concept: string, uom: string, period: string) => FramePoint[];

/** Requests in flight at once; the SEC client spaces them out under its rate limit. */
const PARALLEL = 4;

/** Every frame asked for, once each. A concept nobody used (404) is an empty frame; any other failure aborts. */
async function readFrames(urls: string[], fetchJson: FetchJson, keep?: Set<number>): Promise<ReadFrame> {
  const got = new Map<string, FramePoint[]>();
  const todo = [...new Set(urls)];
  const worker = async () => {
    for (let url = todo.shift(); url !== undefined; url = todo.shift()) {
      try {
        const points = parseFrame(await fetchJson(url));
        got.set(url, keep ? points.filter((p) => keep.has(p.cik)) : points);
      } catch (e) {
        if ((e as { status?: number }).status === 404) continue;
        todo.length = 0; // the others stop too
        throw e;
      }
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  return (concept, uom, period) => got.get(frameUrl(concept, uom, period)) ?? [];
}

const sourceOf = (concept: string, p: FramePoint): FrameSource | null => (p.accn && p.end ? { c: concept, a: p.accn, e: p.end, ...(p.start ? { s: p.start } : {}) } : null);

/** One period's flows per company: the first concept with a value wins, and for revenue the largest. */
function assemble(specs: FrameSpec[], period: string, read: ReadFrame): Map<number, Figures> {
  const byCik = new Map<number, Figures>();
  const of = (cik: number) => {
    const f = byCik.get(cik) ?? { inputs: {}, sources: {} };
    byCik.set(cik, f);
    return f;
  };
  const set = (cik: number, input: keyof RatioInputs, concept: string, p: FramePoint) => {
    const f = of(cik);
    f.inputs[input] = p.val;
    const s = sourceOf(concept, p);
    if (s) f.sources[input] = s;
  };
  for (const spec of specs) {
    if (!spec.largest) {
      for (const concept of [...spec.concepts, ...(spec.fallback ?? [])]) {
        for (const p of read(concept, spec.uom, period)) if (of(p.cik).inputs[spec.input] === undefined) set(p.cik, spec.input, concept, p);
      }
      continue;
    }
    const cands = new Map<number, { concept: string; p: FramePoint }[]>();
    for (const concept of spec.concepts) {
      for (const p of read(concept, spec.uom, period)) cands.set(p.cik, [...(cands.get(p.cik) ?? []), { concept, p }]);
    }
    for (const [cik, vals] of cands) {
      const best = vals.reduce((a, b) => (b.p.val > a.p.val ? b : a));
      set(cik, spec.input, best.concept, best.p);
      if (vals.some((v) => v.p.val > 0 && Math.abs(best.p.val - v.p.val) > Math.abs(best.p.val) * ALT_TOLERANCE)) of(cik).inputs.revenueAmbiguous = 1;
    }
    for (const concept of spec.fallback ?? []) {
      for (const p of read(concept, spec.uom, period)) if (!cands.has(p.cik) && of(p.cik).inputs[spec.input] === undefined) set(p.cik, spec.input, concept, p);
    }
  }
  return byCik;
}

/** Sources read back from the database: only well-formed entries. */
export function cleanSources(raw: unknown): InputSources {
  const out: InputSources = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const o = v as Partial<FrameSource> | null;
    if (o && typeof o.c === "string" && typeof o.a === "string" && typeof o.e === "string") out[k] = { c: o.c, a: o.a, e: o.e, ...(typeof o.s === "string" ? { s: o.s } : {}) };
  }
  return out;
}

/** Drops anything that isn't a known numeric input (jsonb read back from the database). */
export function cleanInputs(raw: unknown): RatioInputs {
  const out: RatioInputs = {};
  if (!raw || typeof raw !== "object") return out;
  for (const k of INPUT_KEYS) {
    const v = (raw as Record<string, unknown>)[k];
    if (typeof v === "number" && Number.isFinite(v)) out[k] = v;
  }
  return out;
}
