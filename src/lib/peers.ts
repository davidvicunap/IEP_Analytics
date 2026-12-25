// Peer data for sector percentiles: SIC codes per company (SEC submissions, filled in
// gradually, largest companies first) and yearly inputs for every filer (SEC frames).
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte, max, ne, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { companyMetrics, companyQuarters, securities } from "@/db/schema";
import type { RatioInputs } from "./ratios";
import { parseSubmissions, secJson, submissionsUrl } from "./sec";
import {
  cleanInputs, cleanSources, collectQuarter, collectYear, frameUrl, mainFiling, parseFrame, pickReferenceYear, quarterCode, quartersUpTo, REFERENCE_COVERAGE, TO_READ,
  type FetchJson, type YearFigures,
} from "./secFrames";

const CHUNK = 500;
const log = (event: string, extra: Record<string, unknown> = {}) => console.info(JSON.stringify({ event, ...extra }));

// ---- SIC codes ----------------------------------------------------------------

async function storeSic(db: Db, cik: number, fetchJson: FetchJson): Promise<{ sic: number | null; sicDescription: string | null }> {
  let info: { sic: number | null; sicDescription: string | null };
  try {
    info = parseSubmissions(await fetchJson(submissionsUrl(cik)));
  } catch (e) {
    if ((e as { status?: number }).status !== 404) throw e;
    info = { sic: null, sicDescription: null }; // no submissions file: record the check, don't retry daily
  }
  await db.update(securities).set({ ...info, sicCheckedAt: new Date() }).where(eq(securities.cik, cik));
  return info;
}

/** The company's SIC, fetched once from the SEC if it hasn't been checked yet. */
export async function ensureSic(db: Db, cik: number, fetchJson: FetchJson = secJson) {
  const [row] = await db
    .select({ sic: securities.sic, sicDescription: securities.sicDescription, checked: securities.sicCheckedAt })
    .from(securities)
    .where(eq(securities.cik, cik))
    .limit(1);
  if (row?.checked) return { sic: row.sic, sicDescription: row.sicDescription };
  return storeSic(db, cik, fetchJson);
}

/** Fills missing SIC codes, largest companies first, until the time budget runs out. */
export async function backfillSic(db: Db, budgetMs: number, fetchJson: FetchJson = secJson): Promise<{ filled: number; remaining: number }> {
  const deadline = Date.now() + budgetMs;
  const pending = await db
    .select({ cik: securities.cik, rank: sql<number>`min(${securities.rank})` })
    .from(securities)
    .where(and(eq(securities.active, true), isNull(securities.sicCheckedAt)))
    .groupBy(securities.cik)
    .orderBy(sql`min(${securities.rank}) asc nulls last`);
  let filled = 0;
  for (const { cik } of pending) {
    if (Date.now() >= deadline) break;
    try {
      await storeSic(db, cik, fetchJson);
      filled++;
    } catch (e) {
      log("sic_backfill_stopped", { cik, message: e instanceof Error ? e.message : String(e) });
      break; // likely rate limited: stop and resume next run
    }
  }
  return { filled, remaining: pending.length - filled };
}

// ---- Yearly inputs from frames ------------------------------------------------------

/**
 * The reference year: the newest one nearly every company has reported (as `pickReferenceYear`).
 * Companies whose fiscal year ends from June on report the next one months before the rest: those
 * rows are stored too, and `newestYears` reads each company's own newest.
 */
export async function latestMetricsYear(db: Db): Promise<{ year: number; updatedAt: Date } | null> {
  const rows = await db
    .select({ year: companyMetrics.year, n: sql<number>`count(*)::int`, updatedAt: max(companyMetrics.updatedAt) })
    .from(companyMetrics)
    .groupBy(companyMetrics.year)
    .orderBy(desc(companyMetrics.year));
  const ref = rows.find((r) => {
    const before = rows.find((b) => b.year === r.year - 1);
    return !before || r.n >= before.n * REFERENCE_COVERAGE;
  });
  return ref ? { year: ref.year, updatedAt: ref.updatedAt ?? new Date(0) } : null;
}

/** A company's newest fiscal year, and the one before it. */
export interface CompanyYear {
  cik: number;
  /** The calendar year of the SEC frame it comes from: the reference year or the one after. */
  year: number;
  /** The fiscal year's last day (null for figures stored before it was kept). */
  end: string | null;
  inputs: RatioInputs;
  prior: RatioInputs | null;
}

/** A newer year counts once its report is in: a profit or revenue figure and a balance sheet. */
const reported = (i: RatioInputs) => (i.netIncome !== undefined || i.revenue !== undefined) && (i.assets !== undefined || i.equity !== undefined);

/** Each company's newest fiscal year on file, for everyone or for `ciks`. */
export async function newestYears(db: Db, ref: number, ciks?: number[]): Promise<Map<number, CompanyYear>> {
  if (ciks && !ciks.length) return new Map();
  const rows = await db
    .select({ cik: companyMetrics.cik, year: companyMetrics.year, end: companyMetrics.periodEnd, inputs: companyMetrics.inputs })
    .from(companyMetrics)
    .where(and(inArray(companyMetrics.year, [ref - 1, ref, ref + 1]), ciks ? inArray(companyMetrics.cik, ciks) : undefined));
  const byYear = new Map<number, Map<number, { end: string | null; inputs: RatioInputs }>>();
  for (const r of rows) {
    const m = byYear.get(r.year) ?? new Map();
    m.set(r.cik, { end: r.end, inputs: cleanInputs(r.inputs) });
    byYear.set(r.year, m);
  }
  const out = new Map<number, CompanyYear>();
  for (const year of [ref, ref + 1]) {
    for (const [cik, r] of byYear.get(year) ?? []) {
      if (year > ref && !reported(r.inputs)) continue;
      out.set(cik, { cik, year, end: r.end, inputs: r.inputs, prior: byYear.get(year - 1)?.get(cik)?.inputs ?? null });
    }
  }
  return out;
}

/** A company's newest fiscal year (the same source as its peers'). */
export async function companyNewestYear(db: Db, cik: number, ref: number): Promise<CompanyYear | null> {
  return (await newestYears(db, ref, [cik])).get(cik) ?? null;
}

/** The fiscal year's name, as in the statements ("FY2026" for a year to June 2026): the year it ends in. */
export const fiscalYear = (y: Pick<CompanyYear, "end" | "year">): number => (y.end ? Number(y.end.slice(0, 4)) : y.year);

/**
 * Stores every listed company's inputs for a year: the reference year, picked from frame coverage,
 * or `onlyYear` (the year after it, which some companies have already reported; the year before,
 * which the screener's Piotroski F reads alongside; a past year).
 */
export async function refreshCompanyMetrics(db: Db, now = new Date(), fetchJson: FetchJson = secJson, onlyYear?: number) {
  let year = onlyYear ?? null;
  if (year === null) {
    const y = now.getUTCFullYear();
    const counts = [];
    for (const yr of [y - 1, y - 2]) {
      const pts = parseFrame(await fetchJson(frameUrl("NetIncomeLoss", "USD", `CY${yr}`))).length;
      counts.push({ year: yr, pts });
    }
    year = pickReferenceYear(counts);
  }
  if (!year) throw new Error("metrics: no reference year");

  const listed = await db.selectDistinct({ cik: securities.cik }).from(securities).where(eq(securities.active, true));
  const byCik = await collectYear(year, fetchJson, new Set(listed.map((r) => r.cik)));
  if (byCik.size === 0) throw new Error("metrics: frames returned no listed companies");

  await keepRead(db, year, byCik);

  const updatedAt = new Date();
  const rows = [...byCik.entries()].map(([cik, f]) => ({ cik, year, periodEnd: f.end, inputs: f.inputs as Record<string, number>, sources: f.sources as Record<string, { c: string; a: string; e: string }>, updatedAt }));
  for (let i = 0; i < rows.length; i += CHUNK) {
    await db
      .insert(companyMetrics)
      .values(rows.slice(i, i + CHUNK))
      .onConflictDoUpdate({
        target: [companyMetrics.cik, companyMetrics.year],
        set: { inputs: sql`excluded.inputs`, sources: sql`excluded.sources`, periodEnd: sql`excluded.period_end`, updatedAt: sql`excluded.updated_at` },
      });
  }
  // Rows from before balances were matched to the fiscal year, for companies with no annual figures that year.
  await db.delete(companyMetrics).where(and(eq(companyMetrics.year, year), isNull(companyMetrics.periodEnd)));
  return { year, companies: rows.length };
}

/** Net income already read from the same annual report (lib/netIncome.ts) stays: nothing to read again. */
async function keepRead(db: Db, year: number, byCik: Map<number, YearFigures>) {
  const ciks = [...byCik].filter(([, f]) => f.sources[TO_READ]).map(([cik]) => cik);
  for (let i = 0; i < ciks.length; i += CHUNK) {
    const stored = await db
      .select({ cik: companyMetrics.cik, inputs: companyMetrics.inputs, sources: companyMetrics.sources })
      .from(companyMetrics)
      .where(and(eq(companyMetrics.year, year), isNotNull(companyMetrics.periodEnd), inArray(companyMetrics.cik, ciks.slice(i, i + CHUNK))));
    for (const r of stored) {
      const f = byCik.get(r.cik)!;
      const had = cleanSources(r.sources);
      if (had[TO_READ] || !had.netIncome || mainFiling(had) !== mainFiling(f.sources)) continue;
      const netIncome = cleanInputs(r.inputs).netIncome;
      if (netIncome === undefined) continue;
      f.inputs.netIncome = netIncome;
      f.sources.netIncome = had.netIncome;
      delete f.sources[TO_READ];
    }
  }
}

// ---- Quarters and past years, for the condition score -----------------------------------------

/** Quarters the direction reads: the last four and the four before them. */
export const QUARTERS_KEPT = 8;
/** Days after a quarter's end before it counts as reported (10-Qs are due within 40 to 45 days). */
export const QUARTER_SETTLE_DAYS = 50;
/** Past years kept for the score's history and track record, before the year before the reference year. */
export const PAST_YEARS = 6;
const WEEK_MS = 7 * 24 * 3600 * 1000;

/** The latest calendar quarter that ended at least QUARTER_SETTLE_DAYS ago. */
export function referenceQuarter(now: Date): string {
  const settled = new Date(now.getTime() - QUARTER_SETTLE_DAYS * 86_400_000);
  const y = settled.getUTCFullYear();
  const q = Math.floor(settled.getUTCMonth() / 3); // quarters fully ended before this month's quarter
  return q === 0 ? quarterCode(y - 1, 4) : quarterCode(y, q);
}

/**
 * Which quarters to (re)read: missing ones, and the two newest when older than a week (late
 * filers keep arriving). Newest first, at most `limit` per run.
 */
export function quartersToRefresh(wanted: string[], stored: Map<string, Date>, now: Date, limit: number): string[] {
  const newest = new Set(wanted.slice(-2));
  return [...wanted]
    .reverse()
    .filter((q) => {
      const at = stored.get(q);
      return !at || (newest.has(q) && now.getTime() - at.getTime() > WEEK_MS);
    })
    .slice(0, limit);
}

/** Stores up to `limit` quarters of revenue, operating and net income for every listed company. */
export async function refreshCompanyQuarters(db: Db, now = new Date(), fetchJson: FetchJson = secJson, limit = 2) {
  const wanted = quartersUpTo(referenceQuarter(now), QUARTERS_KEPT);
  const have = await db
    .select({ quarter: companyQuarters.quarter, at: max(companyQuarters.updatedAt) })
    .from(companyQuarters)
    .where(inArray(companyQuarters.quarter, wanted))
    .groupBy(companyQuarters.quarter);
  const todo = quartersToRefresh(wanted, new Map(have.map((h) => [h.quarter, h.at ?? new Date(0)])), now, limit);
  if (!todo.length) return { fresh: true, quarters: wanted.at(-1) };
  const listed = new Set((await db.selectDistinct({ cik: securities.cik }).from(securities).where(eq(securities.active, true))).map((r) => r.cik));
  const done: { quarter: string; companies: number }[] = [];
  for (const quarter of todo) {
    const byCik = await collectQuarter(quarter, fetchJson, listed);
    const updatedAt = new Date();
    const rows = [...byCik.entries()].map(([cik, f]) => ({ cik, quarter, inputs: f.inputs as Record<string, number>, sources: f.sources as Record<string, { c: string; a: string; e: string }>, updatedAt }));
    for (let i = 0; i < rows.length; i += CHUNK) {
      await db
        .insert(companyQuarters)
        .values(rows.slice(i, i + CHUNK))
        .onConflictDoUpdate({
          target: [companyQuarters.cik, companyQuarters.quarter],
          set: { inputs: sql`excluded.inputs`, sources: sql`excluded.sources`, updatedAt: sql`excluded.updated_at` },
        });
    }
    done.push({ quarter, companies: rows.length });
  }
  return { quarters: done };
}

/**
 * When the year after the reference year starts to have annual reports: it holds fiscal years ending
 * from June, whose 10-Ks arrive from late July.
 */
export const newerYearOpens = (ref: number): Date => new Date(Date.UTC(ref + 1, 7, 1));
/** It is read again every day: a 10-K that has just come out changes a company's score. */
const NEWER_STALE_MS = 20 * 3600 * 1000;

/** Whether the year after the reference year needs (re)reading: its reports have started and it wasn't read today. */
export async function newerYearDue(db: Db, ref: number, now: Date): Promise<boolean> {
  if (now < newerYearOpens(ref)) return false;
  const [row] = await db
    .select({ at: max(companyMetrics.updatedAt) })
    .from(companyMetrics)
    .where(and(eq(companyMetrics.year, ref + 1), isNotNull(companyMetrics.periodEnd)));
  return !row?.at || now.getTime() - row.at.getTime() > NEWER_STALE_MS;
}

/** The newest past year (before the year before `latest`) that isn't stored yet, or null. */
export async function missingPastYear(db: Db, latest: number): Promise<number | null> {
  const years = new Set((await db.selectDistinct({ year: companyMetrics.year }).from(companyMetrics).where(isNotNull(companyMetrics.periodEnd))).map((r) => r.year));
  for (let y = latest - 2; y >= latest - 1 - PAST_YEARS; y--) if (!years.has(y)) return y;
  return null;
}

/**
 * Whether a year's stored inputs include the figures the scores read, dated at each company's own
 * year end (the last thing added): rows stored before that need refreshing.
 */
export async function metricsComplete(db: Db, year: number): Promise<boolean> {
  const [row] = await db
    .select({ cik: companyMetrics.cik })
    .from(companyMetrics)
    .where(and(eq(companyMetrics.year, year), sql`${companyMetrics.inputs} ->> 'stockComp' is not null`, sql`${companyMetrics.sources} is not null`, isNotNull(companyMetrics.periodEnd)))
    .limit(1);
  return !!row;
}

// ---- Peers -------------------------------------------------------------------------------

export interface PeerRow {
  cik: number;
  sic: number;
  inputs: RatioInputs;
}

/** Peers in the same 2-digit SIC major group, each with its newest fiscal year, excluding the company itself. */
export async function peerInputs(db: Db, sic: number, ref: number, excludeCik: number): Promise<PeerRow[]> {
  return (await sicGroup(db, sic, ref, excludeCik)).map(({ cik, sic, inputs }) => ({ cik, sic, inputs })).sort((a, b) => a.cik - b.cik);
}

/** The listed companies of a 2-digit SIC group with yearly figures, one per company (its most valuable share class), largest first. */
async function sicGroup(db: Db, sic: number, ref: number, excludeCik: number): Promise<ListedPeer[]> {
  const lo = Math.floor(sic / 100) * 100;
  const rows = await db
    .select({ cik: securities.cik, symbol: securities.symbol, rank: securities.rank, sic: securities.sic })
    .from(securities)
    .where(and(eq(securities.active, true), gte(securities.sic, lo), lte(securities.sic, lo + 99), ne(securities.cik, excludeCik)))
    .orderBy(sql`${securities.rank} asc nulls last`, asc(securities.symbol));
  const years = await newestYears(db, ref, [...new Set(rows.map((r) => r.cik))]);
  const seen = new Set<number>();
  return rows.flatMap((r) => {
    const y = years.get(r.cik);
    if (seen.has(r.cik) || r.sic === null || !y) return [];
    seen.add(r.cik);
    return [{ cik: r.cik, symbol: r.symbol, rank: r.rank, sic: r.sic, inputs: y.inputs }];
  });
}

// ---- Peers for valuation ---------------------------------------------------------------

export interface ListedPeer extends PeerRow {
  symbol: string;
  rank: number | null;
}

/** The largest listed companies in the same 2-digit SIC group with yearly inputs. */
export async function listedPeers(db: Db, sic: number, ref: number, excludeCik: number, limit = 40): Promise<ListedPeer[]> {
  return (await sicGroup(db, sic, ref, excludeCik)).slice(0, limit);
}

/**
 * Peers ordered by how close they are, in four bands: same 3-digit SIC industry within 10× the
 * target's revenue; same industry within 100×; the wider 2-digit group within 10×; everyone
 * else. Within a band: same 4-digit SIC first, then nearest in revenue (log distance), then size.
 * A smaller company in the same industry is a better comparison than a similar-sized one in a
 * neighbouring industry (computers before tractors).
 */
export function rankPeers(pool: ListedPeer[], sic: number, revenue: number | null, n: number): string[] {
  const sameIndustry = (p: ListedPeer) => Math.floor(p.sic / 10) === Math.floor(sic / 10);
  const dist = (p: ListedPeer) => (revenue && revenue > 0 && p.inputs.revenue && p.inputs.revenue > 0 ? Math.abs(Math.log(p.inputs.revenue / revenue)) : Infinity);
  const band = (p: ListedPeer) => {
    const d = dist(p);
    if (sameIndustry(p)) return d <= Math.log(10) ? 0 : d <= Math.log(100) ? 1 : 3;
    return d <= Math.log(10) ? 2 : 3;
  };
  const byDist = (a: ListedPeer, b: ListedPeer) => {
    const da = dist(a);
    const db = dist(b);
    return da === db ? 0 : da - db;
  };
  return [...pool]
    .sort((a, b) => band(a) - band(b) || Number(a.sic !== sic) - Number(b.sic !== sic) || byDist(a, b) || (a.rank ?? Infinity) - (b.rank ?? Infinity))
    .slice(0, n)
    .map((p) => p.symbol);
}

/** Suggested peers for comps: the 2-digit SIC group's largest 80 listed companies, ranked by `rankPeers`. */
export async function suggestedPeers(db: Db, sic: number, year: number, cik: number, n: number, revenue: number | null = null): Promise<string[]> {
  return rankPeers(await listedPeers(db, sic, year, cik, 80), sic, revenue, n);
}
