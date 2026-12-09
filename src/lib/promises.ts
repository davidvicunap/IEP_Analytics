// Management report card, promises against results: what a 10-K's MD&A said the company
// expected, against what the next 10-K reported. The outlook is plain text, so Claude matches
// sentences to figures, and every claim must cite both: the sentence it rests on (S ids, quoted
// as filed) and, unless the figures can't tell, the results it was checked against (R ids). A
// claim that cites nothing we gave it is dropped. Pure: the reads, the call and the store are in
// promisesData.ts.
import { z } from "zod";
import { money, num, factsHash, type Fact, type Lang } from "./explain";
import type { Cell, LineKey, StatementSet } from "./secFinancials";
import type { AxisBreakdown, SegmentReport } from "./segments";

/** Outlook sentences given to Claude, at most; measurable ones first. */
export const MAX_STATEMENTS = 30;
/** Claims shown, at most. */
export const MAX_CLAIMS = 6;
/** Segment and region lines given as results, at most. */
const MAX_SEGMENT_FACTS = 12;

export interface Statement {
  id: string; // "S1"
  text: string;
}

export interface FilingRef {
  accn: string;
  form: string;
  filed: string;
  /** The fiscal year it reports ("FY2025"), when the figures say. */
  fiscal: string | null;
  href: string;
}

// ---- The outlook ------------------------------------------------------------------------------

const MEASURABLE = /\d|%|\$|\b(revenue|sales|margin|capital expenditures?|capex|growth|grow|increase|decrease|decline|expand|improve|costs?|expenses?|tax rate|cash flow|earnings|income|share repurchases?|buybacks?|dividends?|headcount|backlog|bookings|units?|shipments?)\b/i;
/** Accounting policy and estimates: how the books are kept, not what the business expects. */
const POLICY = /\b(we (account|evaluate|consider|review|allocate|assess)|accounting (literature|standards?|policy|policies)|critical accounting|assumptions?\b|fair value|discount rates?|deferred tax|uncertain tax|tax contingenc|impairment|goodwill|ASC \d+|best estimate|return allowances?)/i;
const LONG_RUN = /\b(long[- ]term|over time|in the future|coming years|next (several|few) years|over the next \d+ years)\b/i;

/**
 * The outlook sentences Claude may use: accounting policy left out, those that name something
 * measurable for the year ahead first, then the rest, up to MAX_STATEMENTS, kept in the order the
 * filing has them.
 */
export function pickStatements(sentences: readonly string[]): Statement[] {
  const ranked = sentences.filter((t) => !POLICY.test(t)).map((text, i) => ({ text, i, rank: MEASURABLE.test(text) ? (LONG_RUN.test(text) ? 1 : 0) : 2 }));
  const kept = [...ranked].sort((a, b) => a.rank - b.rank || a.i - b.i).slice(0, MAX_STATEMENTS);
  return kept.sort((a, b) => a.i - b.i).map((s, k) => ({ id: `S${k + 1}`, text: s.text }));
}

// ---- The results ------------------------------------------------------------------------------

const DAY = 86_400_000;
const yearApart = (a: string, b: string) => Math.abs((Date.parse(b) - Date.parse(a)) / DAY - 365) <= 20;
/** A reported figure: projections and trailing sums aren't results. */
const val = (c: Cell | undefined) => (c && c.value !== null && Number.isFinite(c.value) && c.derived !== "projection" && c.derived !== "ttm" ? c.value : null);

/** The year the results filing reports, and the year before it, among the annual periods. */
export function resultYears(annual: StatementSet, accn: string, reportDate: string | null): { now: number; before: number | null } | null {
  const ps = annual.periods;
  let now = ps.findIndex((p) => p.accn === accn);
  if (now < 0 && reportDate) now = ps.findIndex((p) => Math.abs(Date.parse(p.end) - Date.parse(reportDate)) <= 20 * DAY);
  if (now < 0) return null;
  const before = ps.findIndex((p) => yearApart(p.end, ps[now].end));
  return { now, before: before >= 0 ? before : null };
}

const T = {
  en: {
    vs: "vs {p}",
    pts: "pts",
    filed: "{f} filed on {d}",
    revenueOf: "Revenue · {l}",
    lines: {
      revenue: "Revenue",
      grossMargin: "Gross margin",
      operatingMargin: "Operating margin",
      operatingIncome: "Operating income",
      netIncome: "Net income",
      epsDiluted: "EPS (diluted)",
      researchDevelopment: "Research and development",
      operatingCashFlow: "Operating cash flow",
      capex: "Capital spending",
      freeCashFlow: "Free cash flow",
      buybacks: "Share buybacks",
      dividendsPaid: "Dividends paid",
      dilutedShares: "Diluted shares",
    },
  },
  es: {
    vs: "frente a {p}",
    pts: "pts",
    filed: "{f} presentado el {d}",
    revenueOf: "Ingresos · {l}",
    lines: {
      revenue: "Ingresos",
      grossMargin: "Margen bruto",
      operatingMargin: "Margen operativo",
      operatingIncome: "Resultado operativo",
      netIncome: "Beneficio neto",
      epsDiluted: "BPA (diluido)",
      researchDevelopment: "Investigación y desarrollo",
      operatingCashFlow: "Flujo de caja operativo",
      capex: "Inversión en activos (capex)",
      freeCashFlow: "Flujo de caja libre",
      buybacks: "Recompras de acciones",
      dividendsPaid: "Dividendos pagados",
      dilutedShares: "Acciones diluidas",
    },
  },
} as const;

type ResultLine = keyof (typeof T)["en"]["lines"];
const fill = (s: string, v: Record<string, string>) => s.replace(/\{(\w+)\}/g, (_, k) => v[k] ?? "");
const signed = (v: number, lang: Lang, d = 1) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${num(Math.abs(v), lang, d)}`;
/** Outflows are tagged as positive payments; shown as spent. */
const OUTFLOWS = new Set<ResultLine>(["capex", "buybacks", "dividendsPaid"]);
const LINE_ORDER: ResultLine[] = ["revenue", "grossMargin", "operatingMargin", "operatingIncome", "netIncome", "epsDiluted", "researchDevelopment", "operatingCashFlow", "capex", "freeCashFlow", "buybacks", "dividendsPaid", "dilutedShares"];

function lineValue(set: StatementSet, key: ResultLine, i: number): number | null {
  if (key === "grossMargin" || key === "operatingMargin") {
    const rev = val(set.lines.revenue?.[i]);
    const part = val(set.lines[key === "grossMargin" ? "grossProfit" : "operatingIncome"]?.[i]);
    return rev && part !== null && rev > 0 ? part / rev : null;
  }
  const v = val(set.lines[key as LineKey]?.[i]);
  return v === null ? null : OUTFLOWS.has(key) ? Math.abs(v) : v;
}

function show(key: ResultLine, v: number, lang: Lang): string {
  if (key === "grossMargin" || key === "operatingMargin") return `${num(v * 100, lang)}%`;
  if (key === "epsDiluted") return `${v < 0 ? "−" : ""}$${num(Math.abs(v), lang, 2)}`;
  if (key === "dilutedShares") return `${num(v / 1e6, lang, 0)}M`;
  return money(v, lang);
}

function change(key: ResultLine, now: number, before: number | null, lang: Lang): string {
  if (before === null) return "";
  if (key === "grossMargin" || key === "operatingMargin") return `${signed((now - before) * 100, lang)} ${T[lang].pts}`;
  if (before === 0 || Math.sign(before) !== Math.sign(now)) return "";
  return `${signed(((now - before) / Math.abs(before)) * 100, lang)}%`;
}

/**
 * The results: the year the later 10-K reports against the year before it, line by line, and
 * revenue by segment and region from the same filing's breakdowns. Lines without a figure are
 * left out (they can't be cited).
 */
export function resultFacts(annual: StatementSet, years: { now: number; before: number | null }, segments: SegmentReport | null, filing: FilingRef, lang: Lang): Fact[] {
  const L = T[lang];
  const p = annual.periods[years.now];
  const prev = years.before !== null ? annual.periods[years.before] : null;
  const source = fill(L.filed, { f: filing.form, d: filing.filed });
  const vs = prev ? fill(L.vs, { p: prev.label }) : "";
  const out: Omit<Fact, "id">[] = [];
  for (const key of LINE_ORDER) {
    const now = lineValue(annual, key, years.now);
    if (now === null) continue;
    const before = years.before !== null ? lineValue(annual, key, years.before) : null;
    const c = change(key, now, before, lang);
    const was = before !== null ? `; ${prev!.label}: ${show(key, before, lang)}` : "";
    out.push({ label: `${L.lines[key]} · ${p.label}`, value: `${show(key, now, lang)}${c ? ` (${c} ${vs})` : ""}${was}`, source, href: filing.href });
  }
  for (const f of segmentFacts(segments, lang)) out.push({ ...f, source, href: filing.href });
  return out.map((f, i) => ({ id: `R${i + 1}`, ...f }));
}

function segmentFacts(report: SegmentReport | null, lang: Lang): { label: string; value: string }[] {
  if (!report) return [];
  const out: { label: string; value: string }[] = [];
  const cuts = report.breakdowns.filter((b): b is AxisBreakdown => b.kind === "segments" || b.kind === "regions");
  for (const b of cuts) {
    const last = b.years.length - 1;
    if (last < 0) continue;
    for (const r of b.rows) {
      if (r.reconciling) continue;
      const now = r.revenue[last];
      if (now === null || now === undefined) continue;
      const before = last > 0 ? r.revenue[last - 1] : null;
      const c = before !== null && before !== undefined && before > 0 && now > 0 ? `${signed(((now - before) / before) * 100, lang)}%` : "";
      out.push({ label: `${fill(T[lang].revenueOf, { l: r.label })} · ${b.years[last]}`, value: `${money(now, lang)}${c ? ` (${c} ${fill(T[lang].vs, { p: b.years[last - 1] })})` : ""}` });
      if (out.length >= MAX_SEGMENT_FACTS) return out;
    }
  }
  return out;
}

// ---- What we ask Claude for, and what we accept back --------------------------------------------

export const OUTCOMES = ["met", "missed", "partly", "unclear"] as const;
export type Outcome = (typeof OUTCOMES)[number];

const Claim = z.object({
  expected: z.string().describe("What the company said it expected, in one plain sentence of your own."),
  sentences: z.array(z.string()).describe('Ids of the outlook sentences this rests on, e.g. ["S3"].'),
  outcome: z.enum(OUTCOMES).describe("met, missed, partly (some of it), or unclear (the figures given can't tell)."),
  happened: z.string().describe("What the figures show, in one or two plain sentences; for unclear, which figure would be needed."),
  results: z.array(z.string()).describe('Ids of the result figures checked, e.g. ["R1", "R4"]. Empty only when unclear.'),
});
export const PromisesSchema = z.object({ claims: z.array(Claim) });
export type RawPromises = z.infer<typeof PromisesSchema>;

export interface PromiseClaim {
  expected: string;
  sentences: string[];
  outcome: Outcome;
  happened: string;
  results: string[];
}

export function systemPrompt(lang: Lang): string {
  const language = lang === "es" ? "Spanish (neutral Latin American, addressing the reader as «tú»)" : "English";
  return [
    `You check what a US-listed company said it expected in one annual report against what its next annual report shows, for retail investors who are learning. Write in ${language}.`,
    "You get numbered outlook sentences quoted from the earlier 10-K's MD&A (S ids) and numbered result figures from the later 10-K (R ids).",
    `Pick up to ${MAX_CLAIMS} sentences that state a checkable expectation for the year the later report covers: a direction or a figure for revenue, margins, spending, a segment, cash returned to shareholders and the like. Skip boilerplate, accounting policy, risks, and anything about a longer horizon or about events rather than figures.`,
    "For each: say what was expected in your own plain words, cite the sentence ids in `sentences`, judge the outcome against the cited result figures only, say what happened using the numbers exactly as the figures give them, and cite the figure ids in `results`.",
    "met: the figures show what was expected. missed: they show the opposite or clearly short of it. partly: some of it. unclear: none of the figures given can tell (say which figure would be needed; cite no results). Don't stretch a figure to fit: a company-wide figure doesn't settle a claim about one product.",
    "Use nothing outside the sentences and figures: no news, no later guidance, no outside knowledge, no guesses about why. Write no ids in the text.",
    "This is education, not advice: never tell the reader to buy, sell or hold, never judge management's honesty, and never predict the price.",
  ].join("\n");
}

export function userPrompt(symbol: string, name: string | null, outlook: FilingRef, results: FilingRef, statements: Statement[], facts: Fact[]): string {
  return [
    `Company: ${name ? `${name} (${symbol})` : symbol}`,
    "",
    `Outlook sentences, from the ${outlook.form} filed ${outlook.filed}${outlook.fiscal ? ` (${outlook.fiscal})` : ""}:`,
    ...statements.map((s) => `${s.id}. ${s.text}`),
    "",
    `Results, from the ${results.form} filed ${results.filed}${results.fiscal ? ` (${results.fiscal})` : ""}:`,
    ...facts.map((f) => `${f.id}. ${f.label}: ${f.value}`),
    "",
    "Check the expectations against the results.",
  ].join("\n");
}

const ID_IN_TEXT = /\s*\[?\(?\b[SR]\d+\b(?:\s*(?:,|and|y)\s*[SR]\d+)*\)?\]?/g;
const ids = (xs: readonly string[], known: Set<string>) => [...new Set(xs.map((x) => x.trim().toUpperCase()))].filter((x) => known.has(x));

/**
 * Keeps only claims that cite a sentence we gave, and, unless the figures can't tell, a result
 * we gave; ids are cleaned from the text and de-duplicated. At most MAX_CLAIMS, one per sentence set.
 */
export function acceptPromises(raw: RawPromises, statements: readonly Statement[], facts: readonly Fact[]): PromiseClaim[] {
  const S = new Set(statements.map((s) => s.id));
  const R = new Set(facts.map((f) => f.id));
  const seen = new Set<string>();
  const out: PromiseClaim[] = [];
  for (const c of raw.claims) {
    const sentences = ids(c.sentences, S);
    const results = ids(c.results, R);
    const expected = c.expected.replace(ID_IN_TEXT, "").trim();
    const happened = c.happened.replace(ID_IN_TEXT, "").trim();
    if (!sentences.length || !expected || !happened) continue;
    if (c.outcome !== "unclear" && !results.length) continue;
    const key = [...sentences].sort().join(",");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ expected, sentences, outcome: c.outcome, happened, results });
    if (out.length >= MAX_CLAIMS) break;
  }
  return out;
}

/** A new outlook or new results (a new 10-K) means a new comparison. */
export function promisesHash(statements: readonly Statement[], facts: readonly Fact[], lang: Lang): string {
  return `p:${factsHash([...statements.map((s) => ({ id: s.id, label: s.id, value: s.text, source: "" })), ...facts], lang)}`;
}
