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

/** Frame period code: annual flows use CY2025, balances at year end use CY2025Q4I. */
export function framePeriod(spec: Pick<FrameSpec, "period">, year: number): string {
  if (spec.period === "prevYear") return `CY${year - 1}`;
  if (spec.period === "yearEnd") return `CY${year}Q4I`;
  if (spec.period === "prevYearEnd") return `CY${year - 1}Q4I`;
  return `CY${year}`;
}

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

/**
 * Most recent calendar year with near-complete coverage. A year's frame fills up as
 * annual reports arrive (most by March), so it is used once it has ≥ 90 % of the
 * previous year's filers.
 */
export function pickReferenceYear(counts: { year: number; pts: number }[]): number | null {
  const sorted = [...counts].sort((a, b) => b.year - a.year);
  for (let i = 0; i < sorted.length - 1; i++) {
    const prev = sorted.find((c) => c.year === sorted[i].year - 1);
    if (prev && sorted[i].pts >= prev.pts * 0.9) return sorted[i].year;
  }
  return sorted.length ? sorted[sorted.length - 1].year : null;
}

export type FetchJson = (url: string) => Promise<unknown>;

/**
 * Inputs per company for one year. Frames that 404 (concept unused that year) are skipped;
 * any other failure aborts, so a partial refresh never replaces good data. Revenue follows
 * the statements' rule (largest candidate); competing totals set `revenueAmbiguous`.
 */
export async function collectYear(year: number, fetchJson: FetchJson, keep?: Set<number>, sources?: Map<number, InputSources>): Promise<Map<number, RatioInputs>> {
  return collect(FRAME_SPECS, (spec) => framePeriod(spec, year), fetchJson, keep, sources);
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
export async function collectQuarter(quarter: string, fetchJson: FetchJson, keep?: Set<number>, sources?: Map<number, InputSources>): Promise<Map<number, RatioInputs>> {
  return collect(QUARTER_SPECS, () => quarter, fetchJson, keep, sources);
}

async function collect(
  specs: FrameSpec[],
  periodOf: (spec: FrameSpec) => string,
  fetchJson: FetchJson,
  keep?: Set<number>,
  sources?: Map<number, InputSources>,
): Promise<Map<number, RatioInputs>> {
  const byCik = new Map<number, RatioInputs>();
  const inputsOf = (cik: number) => {
    const i = byCik.get(cik) ?? {};
    byCik.set(cik, i);
    return i;
  };
  const note = (cik: number, input: string, concept: string, p: FramePoint) => {
    if (!sources || !p.accn || !p.end) return;
    const s = sources.get(cik) ?? {};
    s[input] = { c: concept, a: p.accn, e: p.end, ...(p.start ? { s: p.start } : {}) };
    sources.set(cik, s);
  };
  const load = async (concept: string, spec: FrameSpec): Promise<FramePoint[]> => {
    try {
      const points = parseFrame(await fetchJson(frameUrl(concept, spec.uom, periodOf(spec))));
      return keep ? points.filter((p) => keep.has(p.cik)) : points;
    } catch (e) {
      if ((e as { status?: number }).status === 404) return [];
      throw e;
    }
  };

  for (const spec of specs) {
    if (!spec.largest) {
      for (const concept of [...spec.concepts, ...(spec.fallback ?? [])]) {
        for (const p of await load(concept, spec)) {
          const inputs = inputsOf(p.cik);
          if (inputs[spec.input] === undefined) {
            inputs[spec.input] = p.val;
            note(p.cik, spec.input, concept, p);
          }
        }
      }
      continue;
    }
    const cands = new Map<number, { val: number; concept: string; p: FramePoint }[]>();
    for (const concept of spec.concepts) {
      for (const p of await load(concept, spec)) cands.set(p.cik, [...(cands.get(p.cik) ?? []), { val: p.val, concept, p }]);
    }
    for (const [cik, vals] of cands) {
      const best = vals.reduce((a, b) => (b.val > a.val ? b : a));
      const inputs = inputsOf(cik);
      inputs[spec.input] = best.val;
      note(cik, spec.input, best.concept, best.p);
      if (vals.some((v) => v.val > 0 && Math.abs(best.val - v.val) > Math.abs(best.val) * ALT_TOLERANCE)) inputs.revenueAmbiguous = 1;
    }
    for (const concept of spec.fallback ?? []) {
      for (const p of await load(concept, spec)) {
        if (cands.has(p.cik)) continue;
        const inputs = inputsOf(p.cik);
        if (inputs[spec.input] === undefined) {
          inputs[spec.input] = p.val;
          note(p.cik, spec.input, concept, p);
        }
      }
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
