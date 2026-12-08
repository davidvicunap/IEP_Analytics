// Peer data for sector percentiles: SIC codes per company (SEC submissions, filled in
// gradually, largest companies first) and yearly inputs for every filer (SEC frames).
import { and, asc, eq, gte, inArray, isNull, lte, max, ne, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { companyMetrics, companyQuarters, securities } from "@/db/schema";
import type { RatioInputs } from "./ratios";
import { parseSubmissions, secJson, submissionsUrl } from "./sec";
import { cleanInputs, collectQuarter, collectYear, frameUrl, parseFrame, pickReferenceYear, quarterCode, quartersUpTo, type FetchJson, type InputSources } from "./secFrames";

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

export async function latestMetricsYear(db: Db): Promise<{ year: number; updatedAt: Date } | null> {
  const [row] = await db
    .select({ year: max(companyMetrics.year) })
    .from(companyMetrics);
  if (!row?.year) return null;
  const [u] = await db
    .select({ updatedAt: max(companyMetrics.updatedAt) })
    .from(companyMetrics)
    .where(eq(companyMetrics.year, row.year));
  return { year: row.year, updatedAt: u?.updatedAt ?? new Date(0) };
}

/**
 * Stores every listed company's inputs for a year: the reference year, picked from frame coverage,
 * or `onlyYear` (the year before it, which the screener's Piotroski F reads alongside).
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
  const sources = new Map<number, InputSources>();
  const byCik = await collectYear(year, fetchJson, new Set(listed.map((r) => r.cik)), sources);
  if (byCik.size === 0) throw new Error("metrics: frames returned no listed companies");

  const updatedAt = new Date();
  const rows = [...byCik.entries()].map(([cik, inputs]) => ({ cik, year, inputs: inputs as Record<string, number>, sources: (sources.get(cik) ?? {}) as Record<string, { c: string; a: string; e: string }>, updatedAt }));
  for (let i = 0; i < rows.length; i += CHUNK) {
    await db
      .insert(companyMetrics)
      .values(rows.slice(i, i + CHUNK))
      .onConflictDoUpdate({
        target: [companyMetrics.cik, companyMetrics.year],
        set: { inputs: sql`excluded.inputs`, sources: sql`excluded.sources`, updatedAt: sql`excluded.updated_at` },
      });
  }
  return { year, companies: rows.length };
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
    const sources = new Map<number, InputSources>();
    const byCik = await collectQuarter(quarter, fetchJson, listed, sources);
    const updatedAt = new Date();
    const rows = [...byCik.entries()].map(([cik, inputs]) => ({ cik, quarter, inputs: inputs as Record<string, number>, sources: (sources.get(cik) ?? {}) as Record<string, { c: string; a: string; e: string }>, updatedAt }));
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

/** The newest past year (before the year before `latest`) that isn't stored yet, or null. */
export async function missingPastYear(db: Db, latest: number): Promise<number | null> {
  const years = new Set((await db.selectDistinct({ year: companyMetrics.year }).from(companyMetrics)).map((r) => r.year));
  for (let y = latest - 2; y >= latest - 1 - PAST_YEARS; y--) if (!years.has(y)) return y;
  return null;
}

/**
 * Whether a year's stored inputs include the figures the scores read (stock pay and the filing
 * sources were the last added): rows stored before that need refreshing.
 */
export async function metricsComplete(db: Db, year: number): Promise<boolean> {
  const [row] = await db
    .select({ cik: companyMetrics.cik })
    .from(companyMetrics)
    .where(and(eq(companyMetrics.year, year), sql`${companyMetrics.inputs} ->> 'stockComp' is not null`, sql`${companyMetrics.sources} is not null`))
    .limit(1);
  return !!row;
}

// ---- Peers -------------------------------------------------------------------------------

export interface PeerRow {
  cik: number;
  sic: number;
  inputs: RatioInputs;
}

/** Peers in the same 2-digit SIC major group for a year, excluding the company itself. */
export async function peerInputs(db: Db, sic: number, year: number, excludeCik: number): Promise<PeerRow[]> {
  const lo = Math.floor(sic / 100) * 100;
  const peers = db
    .selectDistinct({ cik: securities.cik, sic: securities.sic })
    .from(securities)
    .where(and(eq(securities.active, true), gte(securities.sic, lo), lte(securities.sic, lo + 99), ne(securities.cik, excludeCik)))
    .as("peers");
  const rows = await db
    .select({ cik: companyMetrics.cik, sic: peers.sic, inputs: companyMetrics.inputs })
    .from(companyMetrics)
    .innerJoin(peers, eq(peers.cik, companyMetrics.cik))
    .where(eq(companyMetrics.year, year))
    .orderBy(asc(companyMetrics.cik));
  // A CIK with share classes in two SIC rows can't happen (SIC is per CIK), but dedupe anyway.
  const seen = new Set<number>();
  return rows.flatMap((r) => (seen.has(r.cik) || r.sic === null ? [] : (seen.add(r.cik), [{ cik: r.cik, sic: r.sic, inputs: cleanInputs(r.inputs) }])));
}

// ---- Peers for valuation ---------------------------------------------------------------

export interface ListedPeer extends PeerRow {
  symbol: string;
  rank: number | null;
}

/**
 * The largest listed companies in the same 2-digit SIC group with yearly inputs, one
 * symbol per company (its most valuable share class), largest first.
 */
export async function listedPeers(db: Db, sic: number, year: number, excludeCik: number, limit = 40): Promise<ListedPeer[]> {
  const lo = Math.floor(sic / 100) * 100;
  const rows = await db
    .select({
      cik: securities.cik,
      symbol: securities.symbol,
      rank: securities.rank,
      sic: securities.sic,
      inputs: companyMetrics.inputs,
    })
    .from(securities)
    .innerJoin(companyMetrics, and(eq(companyMetrics.cik, securities.cik), eq(companyMetrics.year, year)))
    .where(and(eq(securities.active, true), gte(securities.sic, lo), lte(securities.sic, lo + 99), ne(securities.cik, excludeCik)))
    .orderBy(sql`${securities.rank} asc nulls last`, asc(securities.symbol));
  const seen = new Set<number>();
  const out: ListedPeer[] = [];
  for (const r of rows) {
    if (seen.has(r.cik) || r.sic === null) continue;
    seen.add(r.cik);
    out.push({ cik: r.cik, symbol: r.symbol, rank: r.rank, sic: r.sic, inputs: cleanInputs(r.inputs) });
    if (out.length >= limit) break;
  }
  return out;
}

/** A company's own yearly inputs (same source and year as its peers). */
export async function companyYearInputs(db: Db, cik: number, year: number): Promise<RatioInputs | null> {
  const [row] = await db
    .select({ inputs: companyMetrics.inputs })
    .from(companyMetrics)
    .where(and(eq(companyMetrics.cik, cik), eq(companyMetrics.year, year)))
    .limit(1);
  return row ? cleanInputs(row.inputs) : null;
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
