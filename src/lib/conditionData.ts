// Server side of the condition score (lib/condition.ts): every listed company's SEC figures, scored
// within its industry once per load and kept in memory for a few hours (like the screener's
// universe); a company's evidence with the filing each figure came from; the score's history
// (filing by filing, from the daily job, and year by year from the stored past years); and the
// track record. Database only: no provider calls, so no FMP quota.
import { and, asc, desc, eq, inArray, lte, max, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { companyMetrics, companyQuarters, conditionHistory, securities } from "@/db/schema";
import {
  changed,
  explainChange,
  groupMedian,
  median,
  MEASURE_INPUTS,
  METHOD,
  newestFiling,
  PARTS,
  partMeasures,
  rowMetric,
  scoreUniverse,
  snapshotParts,
  trackRecord,
  type ChangeExplanation,
  type ConditionInput,
  type ConditionMeasure,
  type ConditionResult,
  type ConditionUniverse,
  type Part,
  type QuarterFigures,
  type Snapshot,
  type TrackBucket,
} from "./condition";
import { MIN_VALUES, rankIn, type PeerGroup } from "./factors";
import { getFilings } from "./filings";
import { filingIndexUrl } from "./filingsShared";
import { METRICS, type DerivedKey } from "./metrics";
import { fiscalYear, latestMetricsYear, newestYears, type CompanyYear } from "./peers";
import { businessType, type BusinessType, type RatioInputs } from "./ratios";
import { cleanInputs, cleanSources, quartersUpTo, TO_READ, yearBefore, type InputSources } from "./secFrames";
import { secDb, secMissing } from "./secSample";
import { groupName } from "./sicGroups";
import type { Result } from "./types";

const TTL_MS = 6 * 3600 * 1000;
const CHUNK = 500;

interface Meta {
  symbol: string;
  name: string;
  cik: number;
  sic: number | null;
  industry: string | null;
}

export interface LoadedUniverse {
  /** The reference year: the newest one nearly every company has reported (some are a year ahead). */
  year: number;
  /** The quarters the direction read, oldest first (empty before any are stored). */
  quarters: string[];
  updatedAt: string;
  u: ConditionUniverse;
  meta: Meta[];
  bySymbol: Map<string, number>;
  byCik: Map<number, number>;
  /** The inputs scored, by row: for evidence. */
  inputs: ConditionInput[];
  /** The fiscal year each row was scored on. */
  years: Pick<CompanyYear, "year" | "end">[];
}

/** The listed companies (one row per CIK, its largest share class first) and every symbol's CIK. */
async function listed(db: Db) {
  const rows = await db
    .select({ symbol: securities.symbol, name: securities.name, cik: securities.cik, sic: securities.sic, industry: securities.sicDescription })
    .from(securities)
    .where(eq(securities.active, true))
    .orderBy(sql`${securities.rank} asc nulls last`, asc(securities.symbol));
  const first = new Map<number, Meta>();
  const symbolCik = new Map<string, number>();
  for (const r of rows) {
    symbolCik.set(r.symbol, r.cik);
    if (!first.has(r.cik)) first.set(r.cik, r);
  }
  return { first, symbolCik };
}

async function yearInputs(db: Db, year: number): Promise<Map<number, RatioInputs>> {
  const rows = await db.select({ cik: companyMetrics.cik, inputs: companyMetrics.inputs }).from(companyMetrics).where(eq(companyMetrics.year, year));
  return new Map(rows.map((r) => [r.cik, cleanInputs(r.inputs)]));
}

/** The newest stored quarter, and the quarters the direction reads (it and the three before). */
async function recentQuarters(db: Db): Promise<string[]> {
  const [row] = await db.select({ q: max(companyQuarters.quarter) }).from(companyQuarters);
  return row?.q ? quartersUpTo(row.q, 4) : [];
}

async function quarterInputs(db: Db, recent: string[]): Promise<Map<number, Map<string, QuarterFigures>>> {
  const out = new Map<number, Map<string, QuarterFigures>>();
  if (!recent.length) return out;
  const wanted = [...recent, ...recent.map(yearBefore)];
  const rows = await db.select({ cik: companyQuarters.cik, quarter: companyQuarters.quarter, inputs: companyQuarters.inputs }).from(companyQuarters).where(inArray(companyQuarters.quarter, wanted));
  for (const r of rows) {
    const m = out.get(r.cik) ?? new Map<string, QuarterFigures>();
    m.set(r.quarter, cleanInputs(r.inputs) as QuarterFigures);
    out.set(r.cik, m);
  }
  return out;
}

/** Every listed company, each on the newest fiscal year it has reported, scored within its industry. */
export async function loadConditionUniverse(db: Db): Promise<LoadedUniverse | null> {
  const latest = await latestMetricsYear(db);
  if (!latest) return null;
  const [{ first, symbolCik }, newest, recent] = await Promise.all([listed(db), newestYears(db, latest.year), recentQuarters(db)]);
  const quarters = await quarterInputs(db, recent);
  const meta: Meta[] = [];
  const inputs: ConditionInput[] = [];
  const years: LoadedUniverse["years"] = [];
  for (const [cik, m] of first) {
    const y = newest.get(cik);
    if (!y) continue;
    meta.push(m);
    years.push({ year: y.year, end: y.end });
    inputs.push({ cik, sic: m.sic, cur: y.inputs, prior: y.prior, quarters: quarters.get(cik) ?? null });
  }
  const u = scoreUniverse(inputs, recent);
  const byCik = new Map(meta.map((m, i) => [m.cik, i]));
  const bySymbol = new Map<string, number>();
  for (const [symbol, cik] of symbolCik) {
    const i = byCik.get(cik);
    if (i !== undefined) bySymbol.set(symbol, i);
  }
  return { year: latest.year, quarters: recent, updatedAt: latest.updatedAt.toISOString(), u, meta, bySymbol, byCik, inputs, years };
}

/**
 * Past years scored the same way (without direction: quarters aren't kept that far back), oldest
 * first. The reference year is among them: it is a past year for the companies that have already
 * reported the next.
 */
export async function loadPastUniverses(db: Db, latest: number): Promise<{ year: number; u: ConditionUniverse; rows: ConditionInput[] }[]> {
  const years = (await db.selectDistinct({ year: companyMetrics.year }).from(companyMetrics).where(lte(companyMetrics.year, latest))).map((r) => r.year).sort((a, b) => a - b);
  const { first } = await listed(db);
  const byYear = new Map<number, Map<number, RatioInputs>>();
  for (const y of years) byYear.set(y, await yearInputs(db, y));
  const out: { year: number; u: ConditionUniverse; rows: ConditionInput[] }[] = [];
  for (const y of years) {
    const cur = byYear.get(y)!;
    const prior = byYear.get(y - 1);
    const rows: ConditionInput[] = [];
    for (const [cik, m] of first) {
      const c = cur.get(cik);
      if (c) rows.push({ cik, sic: m.sic, cur: c, prior: prior?.get(cik) ?? null, quarters: null });
    }
    out.push({ year: y, u: scoreUniverse(rows, []), rows });
  }
  return out;
}

let memo: { at: number; p: Promise<LoadedUniverse | null> } | null = null;
let pastMemo: { at: number; year: number; p: Promise<Awaited<ReturnType<typeof loadPastUniverses>>> } | null = null;

export async function conditionUniverse(db: Db, now = Date.now()): Promise<LoadedUniverse | null> {
  if (!memo || now - memo.at > TTL_MS) {
    const p = loadConditionUniverse(db);
    memo = { at: now, p };
    p.catch(() => memo?.p === p && (memo = null));
  }
  return memo.p;
}

async function pastUniverses(db: Db, latest: number, now = Date.now()) {
  if (!pastMemo || pastMemo.year !== latest || now - pastMemo.at > TTL_MS) {
    const p = loadPastUniverses(db, latest);
    pastMemo = { at: now, year: latest, p };
    p.catch(() => pastMemo?.p === p && (pastMemo = null));
  }
  return pastMemo.p;
}

/** Forget the loaded universes (tests, and after the daily job stores new figures). */
export function resetConditionMemo() {
  memo = null;
  pastMemo = null;
}

/** Where a company stands on a metric among the companies its score compares it with. */
export interface IndustryFigure {
  /** 0–100: how many of them are below it, ties counting half. */
  percentile: number;
  median: number;
  n: number;
}

/**
 * Each metric of the catalogue against the company's industry: the group its condition score uses,
 * the company among them, each on its newest fiscal year. A metric too few of them have
 * (MIN_VALUES) is left out.
 */
export function industryFigures(lu: LoadedUniverse, cik: number, keys: readonly DerivedKey[]): { group: PeerGroup | null; figures: Partial<Record<DerivedKey, IndustryFigure>> } {
  const i = lu.byCik.get(cik);
  const group = i === undefined ? null : lu.u.results[i].group;
  if (!group) return { group: null, figures: {} };
  const width = 10 ** (4 - group.level);
  const rows = lu.inputs.filter((r) => r.sic && Math.floor(r.sic / width) === group.code);
  const figures: Partial<Record<DerivedKey, IndustryFigure>> = {};
  for (const k of keys) {
    const mine = rowMetric(k, lu.inputs[i!]);
    if (mine === null || METRICS[k].better === null) continue;
    const values = rows.map((r) => rowMetric(k, r)).filter((v): v is number => v !== null).sort((a, b) => a - b);
    if (values.length >= MIN_VALUES) figures[k] = { percentile: rankIn(values, mine), median: median(values)!, n: values.length };
  }
  return { group, figures };
}

// ---- Payloads ---------------------------------------------------------------------------------

export interface SourceLine {
  input: string;
  concept: string;
  value: number | null;
  /** The period: its end, and its start for flows. */
  end: string;
  start: string | null;
  accn: string;
  form: string | null;
  filed: string | null;
  url: string;
}

export interface MeasureEvidence {
  key: ConditionMeasure;
  value: number | null;
  decile: number | null;
  median: number | null;
  /** Companies in the group with a value for it. */
  n: number;
  sources: SourceLine[];
}

export interface PartPayload {
  key: Part;
  applies: boolean;
  score: number | null;
  measures: MeasureEvidence[];
}

export interface ConditionGroup {
  level: 4 | 3 | 2;
  sic: string;
  name: string | null;
  size: number;
}

export interface ConditionChange extends ChangeExplanation {
  /** filing: between two snapshots of the daily job; year: this year's figures against last year's. */
  kind: "filing" | "year";
  at: string | null;
  fromYear: number | null;
  /** The filing that brought it, when its own: form and date from the company's filings list. */
  form: string | null;
  filed: string | null;
  url: string | null;
}

export interface ConditionPayload {
  symbol: string;
  cik: number;
  name: string;
  type: BusinessType;
  /** The company's newest fiscal year, named by the year it ends in, and its last day. */
  year: number;
  end: string | null;
  quarters: string[];
  updatedAt: string;
  group: ConditionGroup | null;
  score: number | null;
  rank: number | null;
  scored: number;
  betterThan: number | null;
  parts: PartPayload[];
  history: {
    /** Year by year, from each year's annual figures (without direction). */
    yearly: { year: number; score: number | null }[];
    /** Filing by filing, from the daily job. */
    filings: { at: string; score: number | null; accn: string | null }[];
  };
  change: ConditionChange | null;
}

export interface ConditionSummary {
  score: number | null;
  rank: number | null;
  scored: number;
  parts: Record<Part, number | null>;
}

function summaryOf(r: ConditionResult): ConditionSummary {
  return { score: r.score, rank: r.rank, scored: r.scored, parts: Object.fromEntries(PARTS.map((p) => [p, r.parts[p].score])) as Record<Part, number | null> };
}

function groupOf(r: ConditionResult, m: Meta): ConditionGroup | null {
  if (!r.group) return null;
  const g = groupName(r.group.level, r.group.code, m.industry);
  return { level: r.group.level, sic: g.sic, name: g.name, size: r.group.size };
}

/** A company's sources: its newest fiscal year, the year before, and its quarters. */
async function sourcesOf(db: Db, cik: number, year: number, quarters: string[]) {
  const [metrics, qs] = await Promise.all([
    db.select({ year: companyMetrics.year, sources: companyMetrics.sources }).from(companyMetrics).where(and(eq(companyMetrics.cik, cik), inArray(companyMetrics.year, [year, year - 1]))),
    quarters.length
      ? db.select({ quarter: companyQuarters.quarter, sources: companyQuarters.sources, inputs: companyQuarters.inputs }).from(companyQuarters).where(and(eq(companyQuarters.cik, cik), inArray(companyQuarters.quarter, quarters)))
      : Promise.resolve([] as { quarter: string; sources: unknown; inputs: unknown }[]),
  ]);
  const byYear = new Map(metrics.map((m) => [m.year, cleanSources(m.sources)]));
  return {
    cur: byYear.get(year) ?? ({} as InputSources),
    prior: byYear.get(year - 1) ?? ({} as InputSources),
    quarters: qs.map((q) => ({ quarter: q.quarter, sources: cleanSources(q.sources), inputs: cleanInputs(q.inputs) as Record<string, number> })),
  };
}

/** Annual and quarterly reports: the filings a figure is shown as coming from. */
const PERIODIC = /^(10-K|10-Q|20-F|40-F)(\/A)?$/;

/**
 * The filing lines behind a measure. The SEC's frames name the latest filing that reported a
 * figure, which can be a proxy statement (its pay-versus-performance table repeats net income) or
 * an 8-K: such a line points to the period's own 10-K or 10-Q instead, when the list has it. A net
 * income still to be read in the 10-K (lib/netIncome.ts) names the filing it did come from.
 */
export function evidence(
  m: ConditionMeasure,
  row: ConditionInput,
  src: { cur: InputSources; prior: InputSources; quarters: { quarter: string; sources: InputSources; inputs: Record<string, number> }[] },
  filed: Map<string, { form: string; filed: string }>,
  periodic: Map<string, { accn: string; form: string; filed: string }> = new Map(),
): SourceLine[] {
  const out: SourceLine[] = [];
  const unread = (input: string, s: InputSources) => input === "netIncome" && s[TO_READ] !== undefined;
  const line = (input: string, value: number | null | undefined, s: { c: string; a: string; e: string; s?: string } | undefined, asIs = false) => {
    if (!s) return;
    let f: { accn: string; form: string; filed: string } | undefined = filed.has(s.a) ? { accn: s.a, ...filed.get(s.a)! } : undefined;
    if (!asIs && (!f || !PERIODIC.test(f.form))) f = periodic.get(s.e) ?? f;
    const accn = f?.accn ?? s.a;
    out.push({ input, concept: s.c, value: value ?? null, end: s.e, start: s.s ?? null, accn, form: f?.form ?? null, filed: f?.filed ?? null, url: filingIndexUrl(row.cik, accn) });
  };
  for (const ref of MEASURE_INPUTS[m]) {
    if (ref.from === "cur") line(ref.input, (row.cur as Record<string, number | undefined>)[ref.input], src.cur[ref.input], unread(ref.input, src.cur));
    else if (ref.from === "prior") line(ref.input, (row.prior as Record<string, number | undefined> | null)?.[ref.input], src.prior[ref.input], unread(ref.input, src.prior));
    else for (const q of [...src.quarters].sort((a, b) => b.quarter.localeCompare(a.quarter))) line(ref.input, q.inputs[ref.input], q.sources[ref.input]);
  }
  return out;
}

/** The snapshots measured the way the score is now, oldest first. */
async function historyOf(db: Db, cik: number): Promise<Snapshot[]> {
  const rows = await db.select().from(conditionHistory).where(eq(conditionHistory.cik, cik)).orderBy(asc(conditionHistory.at));
  return rows.filter((r) => r.basis.method === METHOD).map((r) => ({ at: r.at.toISOString(), score: r.score, parts: r.parts, filing: r.filing ?? null, basis: r.basis }));
}

/** The company's score, every part's measures with the industry median and the filing lines behind them, and its history. */
export async function getCondition(symbol: string): Promise<Result<ConditionPayload>> {
  let db: Db | null;
  try {
    db = await secDb();
  } catch {
    return { ok: false, error: "upstream" };
  }
  if (!db) return { ok: false, error: "not_configured" };
  try {
    const lu = await conditionUniverse(db);
    if (!lu) return { ok: false, error: "not_found" };
    const i = lu.bySymbol.get(symbol.toUpperCase());
    if (i === undefined) return { ok: false, error: secMissing() };
    const r = lu.u.results[i];
    const m = lu.meta[i];
    const row = lu.inputs[i];
    const own = lu.years[i];
    const named = fiscalYear(own);
    const allQuarters = [...lu.quarters, ...lu.quarters.map(yearBefore)];
    const [src, filings, snaps, past] = await Promise.all([
      sourcesOf(db, m.cik, own.year, allQuarters),
      getFilings(m.symbol),
      historyOf(db, m.cik),
      pastUniverses(db, lu.year),
    ]);
    const filed = new Map<string, { form: string; filed: string }>();
    const periodic = new Map<string, { accn: string; form: string; filed: string }>();
    if (filings.ok) {
      for (const f of filings.data.filings) {
        filed.set(f.accn, { form: f.form, filed: f.filed });
        // The first report for each period end (the list is newest first, so the last one seen is the original).
        if (PERIODIC.test(f.form) && f.reportDate) periodic.set(f.reportDate, { accn: f.accn, form: f.form, filed: f.filed });
      }
    }

    const parts: PartPayload[] = PARTS.map((part) => ({
      key: part,
      applies: r.parts[part].applies,
      score: r.parts[part].score,
      measures: partMeasures(r.type, part).map((key) => {
        const mr = r.parts[part].measures[key];
        const med = groupMedian(lu.u, key, r.group);
        return { key, value: mr?.value ?? null, decile: mr?.decile ?? null, median: med.median, n: med.n, sources: evidence(key, row, src, filed, periodic) };
      }),
    }));

    const before = past.filter((p) => p.year < own.year);
    const yearly = before.map((p) => {
      const j = p.rows.findIndex((x) => x.cik === m.cik);
      return { year: named - (own.year - p.year), score: j === -1 ? null : p.u.results[j].score };
    });
    yearly.push({ year: named, score: r.score });

    // The latest move: between the daily job's snapshots, or else this year's figures against last year's.
    let change: ConditionChange | null = null;
    for (let k = snaps.length - 1; k > 0 && !change; k--) {
      const e = explainChange(snaps[k - 1], snaps[k]);
      if (e) {
        // As in the evidence: a proxy statement or an 8-K stands for the period's own report.
        let f = e.filing && filed.has(e.filing.accn) ? { accn: e.filing.accn, ...filed.get(e.filing.accn)! } : undefined;
        if (e.filing && (!f || !PERIODIC.test(f.form))) f = periodic.get(e.filing.end) ?? f;
        const accn = f?.accn ?? e.filing?.accn ?? null;
        change = { ...e, kind: "filing", at: snaps[k].at, fromYear: null, form: f?.form ?? null, filed: f?.filed ?? null, url: accn ? filingIndexUrl(m.cik, accn) : null };
      }
    }
    const last = before.at(-1);
    if (!change && last && last.year === own.year - 1) {
      const j = last.rows.findIndex((x) => x.cik === m.cik);
      if (j !== -1) {
        const then: Snapshot = { at: "", score: last.u.results[j].score, parts: snapshotParts(last.u.results[j]), filing: null, basis: { year: last.year, quarter: null } };
        const now: Snapshot = { at: "", score: r.score, parts: snapshotParts(r), filing: null, basis: { year: own.year, quarter: null } };
        const e = explainChange(then, now);
        if (e) change = { ...e, cause: "own_filing", kind: "year", at: null, fromYear: named - 1, form: null, filed: null, url: null };
      }
    }

    return {
      ok: true,
      data: {
        symbol: m.symbol,
        cik: m.cik,
        name: m.name,
        type: r.type,
        year: named,
        end: own.end,
        quarters: lu.quarters,
        updatedAt: lu.updatedAt,
        group: groupOf(r, m),
        score: r.score,
        rank: r.rank,
        scored: r.scored,
        betterThan: r.betterThan,
        parts,
        history: { yearly, filings: snaps.map((s) => ({ at: s.at, score: s.score, accn: s.filing?.accn ?? null })) },
        change,
      },
      fetchedAt: lu.updatedAt,
    };
  } catch (e) {
    console.error(JSON.stringify({ event: "condition_error", message: e instanceof Error ? e.message : String(e) }));
    return { ok: false, error: "upstream" };
  }
}

/** Several companies' headline and part scores at once (companies list, screener, compare). */
export async function getConditionSummaries(symbols: string[]): Promise<Result<{ year: number; items: Record<string, ConditionSummary & { group: ConditionGroup | null; name: string } | null> }>> {
  let db: Db | null;
  try {
    db = await secDb();
  } catch {
    return { ok: false, error: "upstream" };
  }
  if (!db) return { ok: false, error: "not_configured" };
  try {
    const lu = await conditionUniverse(db);
    if (!lu) return { ok: false, error: "not_found" };
    const items: Record<string, (ConditionSummary & { group: ConditionGroup | null; name: string }) | null> = {};
    for (const s of symbols) {
      const i = lu.bySymbol.get(s.toUpperCase());
      items[s] = i === undefined ? null : { ...summaryOf(lu.u.results[i]), group: groupOf(lu.u.results[i], lu.meta[i]), name: lu.meta[i].name };
    }
    return { ok: true, data: { year: lu.year, items }, fetchedAt: lu.updatedAt };
  } catch {
    return { ok: false, error: "upstream" };
  }
}

/** One company's headline score, for the hub's row summary (null when it has none). */
export async function conditionForCik(db: Db, cik: number): Promise<{ score: number | null; scored: number } | null> {
  const lu = await conditionUniverse(db);
  const i = lu?.byCik.get(cik);
  if (!lu || i === undefined) return null;
  return { score: lu.u.results[i].score, scored: lu.u.results[i].scored };
}

/** Condition scores by CIK, for the screener's universe (null when the figures aren't loaded). */
export async function conditionScores(db: Db): Promise<Map<number, number | null> | null> {
  const lu = await conditionUniverse(db);
  if (!lu) return null;
  return new Map(lu.meta.map((m, i) => [m.cik, lu.u.results[i].score]));
}

// ---- Track record -----------------------------------------------------------------------------

export interface TrackRecordPayload {
  /** The years scored (each against the year after). */
  years: number[];
  buckets: TrackBucket[];
  companies: number;
  updatedAt: string;
}

type PastUniverse = Awaited<ReturnType<typeof loadPastUniverses>>[number];

/** Each scored year with the figures of the calendar year after it (stored past years, or the reference year). */
export function pairYears(past: readonly PastUniverse[], latestYear: number, latestInputs: Map<number, RatioInputs>) {
  const curByYear = new Map<number, Map<number, RatioInputs>>(past.map((p) => [p.year, new Map(p.rows.map((r) => [r.cik, r.cur]))]));
  curByYear.set(latestYear, latestInputs);
  const years: { scored: { score: number; type: BusinessType; cur: RatioInputs; next: RatioInputs }[] }[] = [];
  const used: number[] = [];
  for (const y of past) {
    const after = curByYear.get(y.year + 1);
    if (!after) continue;
    const scored = y.rows.flatMap((row, i) => {
      const score = y.u.results[i].score;
      const next = after.get(row.cik);
      return score !== null && next ? [{ score, type: businessType(row.sic), cur: row.cur, next }] : [];
    });
    if (scored.length) {
      years.push({ scored });
      used.push(y.year);
    }
  }
  return { years, used };
}

export async function getTrackRecord(): Promise<Result<TrackRecordPayload>> {
  let db: Db | null;
  try {
    db = await secDb();
  } catch {
    return { ok: false, error: "upstream" };
  }
  if (!db) return { ok: false, error: "not_configured" };
  try {
    const latest = await latestMetricsYear(db);
    if (!latest) return { ok: false, error: "not_found" };
    const past = (await pastUniverses(db, latest.year)).filter((p) => p.year < latest.year);
    const { years, used } = pairYears(past, latest.year, await yearInputs(db, latest.year));
    const buckets = trackRecord(years);
    return { ok: true, data: { years: used, buckets, companies: buckets.reduce((a, b) => a + b.companies, 0), updatedAt: latest.updatedAt.toISOString() }, fetchedAt: latest.updatedAt.toISOString() };
  } catch (e) {
    console.error(JSON.stringify({ event: "track_record_error", message: e instanceof Error ? e.message : String(e) }));
    return { ok: false, error: "upstream" };
  }
}

// ---- The daily snapshot -------------------------------------------------------------------------

/**
 * Records the score of every company whose score, parts or filings changed since its last
 * snapshot (the first run records everyone). Run by the daily SEC job after the figures refresh.
 */
export async function snapshotConditions(db: Db, now = new Date()): Promise<{ scored: number; recorded: number }> {
  const lu = await loadConditionUniverse(db);
  if (!lu) return { scored: 0, recorded: 0 };
  resetConditionMemo();
  const quarters = [...lu.quarters, ...lu.quarters.map(yearBefore)];
  const [metrics, qs, lastRows] = await Promise.all([
    db.select({ cik: companyMetrics.cik, year: companyMetrics.year, sources: companyMetrics.sources }).from(companyMetrics).where(inArray(companyMetrics.year, [lu.year, lu.year + 1])),
    quarters.length ? db.select({ cik: companyQuarters.cik, sources: companyQuarters.sources }).from(companyQuarters).where(inArray(companyQuarters.quarter, lu.quarters)) : Promise.resolve([]),
    db
      .selectDistinctOn([conditionHistory.cik], { cik: conditionHistory.cik, score: conditionHistory.score, parts: conditionHistory.parts, filing: conditionHistory.filing, basis: conditionHistory.basis })
      .from(conditionHistory)
      .orderBy(conditionHistory.cik, desc(conditionHistory.at)),
  ]);
  const yearOf = new Map(lu.meta.map((m, i) => [m.cik, lu.years[i].year]));
  const srcs = new Map<number, { a: string; e: string }[]>();
  for (const r of [...metrics.filter((r) => r.year === yearOf.get(r.cik)), ...qs]) {
    const list = srcs.get(r.cik) ?? [];
    const { netIncome, [TO_READ]: toRead, ...own } = cleanSources(r.sources);
    // A proxy statement isn't the filing that moved a score.
    for (const s of [...Object.values(own), toRead ?? netIncome]) if (s) list.push({ a: s.a, e: s.e });
    srcs.set(r.cik, list);
  }
  const last = new Map(lastRows.map((r) => [r.cik, { score: r.score, parts: r.parts, filing: r.filing ?? null, basis: r.basis }]));
  const quarter = lu.quarters.at(-1) ?? null;
  const rows: (typeof conditionHistory.$inferInsert)[] = [];
  lu.u.results.forEach((r, i) => {
    const cik = lu.meta[i].cik;
    const next = { score: r.score, parts: snapshotParts(r), filing: newestFiling(srcs.get(cik) ?? []), basis: { year: lu.years[i].year, quarter, method: METHOD } };
    if (r.score === null && !last.has(cik)) return; // nothing to say yet
    if (!changed(last.get(cik) ?? null, next)) return;
    rows.push({ cik, at: now, score: r.score, rank: r.rank, groupSize: r.scored, parts: next.parts, filing: next.filing, basis: next.basis });
  });
  for (let k = 0; k < rows.length; k += CHUNK) await db.insert(conditionHistory).values(rows.slice(k, k + CHUNK)).onConflictDoNothing();
  return { scored: lu.u.results.filter((r) => r.score !== null).length, recorded: rows.length };
}
