// Segments, regions and product lines (lib/segments.ts, lib/segmentHistory.ts), read from the
// XBRL of a company's own 10-Ks and 10-Qs at sec.gov: ten years of reports, each read once. What
// a report breaks down is kept in segment_reports for the companies in use, and for a month in the
// data cache for the rest (these routes are open, so a stranger's browsing never fills the
// database). One to three SEC requests a report; a company seen for the first time takes a few
// passes, newest reports first, and the page shows what is read so far. No FMP calls. Demo mode
// reads the sample's kept figures (scripts/record-segments-sample.ts).
import { gunzipSync } from "node:zlib";
import { eq, inArray, notInArray } from "drizzle-orm";
import { unstable_cache } from "next/cache";
import type { Db } from "@/db/client";
import { securities, segmentReports } from "@/db/schema";
import { filingIndexUrl, getFilings, type Filing } from "./filings";
import { getFinancials } from "./financials";
import { READ_TIMEOUT_MS, readPass, spaced, type PassOptions, type Reader } from "./reportPass";
import { sampleBytes, SampleMiss, sampleIssue, secDb, secFetchedAt, secMissing, usingSample } from "./secSample";
import { getSecurity } from "./securities";
import type { Period, StatementSet } from "./secFinancials";
import { segmentHistory, type SegmentHistory } from "./segmentHistory";
import { FACTS_VERSION, segmentFacts, segmentReport, type FilingRef, type SegmentFacts, type SegmentReport } from "./segments";
import type { DataIssue, Result } from "./types";

/** How long one request reads new reports before it answers with what it has. */
const PASS_MS = 9_000;

export interface SegmentsPayload {
  symbol: string;
  cik: number;
  /** The 10-K read, or null when the company files none (a foreign filer's 20-F, a new listing). */
  report: SegmentReport | null;
  /** The filing's index page at the SEC. */
  url: string | null;
}

export interface SegmentHistoryPayload extends SegmentHistory {
  symbol: string;
  cik: number;
  /** The reports the lines come from, by accession number. */
  reports: Record<string, { form: string; filed: string; end: string }>;
  /** Reports still to read (ask again), and ones the SEC didn't give or that carry no XBRL. */
  pending: number;
  failed: number;
}

/** A report to read: its accession number, and its main document when the filings list names it. */
export interface ReportRef extends FilingRef {
  doc?: string | null;
  inline?: boolean;
}

const folder = (cik: number, accn: string) => `https://www.sec.gov/Archives/edgar/data/${cik}/${accn.replace(/-/g, "")}`;

/** The instance and the labels among a filing's files: inline XBRL's extracted instance first, then a plain one. */
export function xbrlFiles(names: readonly string[]): { instance: string; labels: string } | null {
  const instance =
    names.find((n) => /_htm\.xml$/i.test(n)) ?? names.find((n) => /\.xml$/i.test(n) && !/^FilingSummary\.xml$/i.test(n) && !/_(cal|def|lab|pre)\.xml$/i.test(n));
  // Newer filings embed the label linkbase in the schema.
  const labels = names.find((n) => /_lab\.xml$/i.test(n)) ?? names.find((n) => /\.xsd$/i.test(n));
  return instance && labels ? { instance, labels } : null;
}

/** Where the sample keeps a company's reports, already read. */
export const sampleSegments = (cik: number) => `segments/CIK${String(cik).padStart(10, "0")}.json.gz`;

function sampleFacts(cik: number): SegmentFacts[] {
  const bytes = sampleBytes(sampleSegments(cik));
  if (!bytes) throw new SampleMiss(`segments of ${cik}`);
  return JSON.parse(gunzipSync(bytes).toString("utf8")) as SegmentFacts[];
}

/** The 10-Ks and 10-Qs behind the statements' periods, newest first: one report for each year and quarter. */
export function reportsOf(fin: { annual: StatementSet; quarterly: StatementSet }, listed: readonly Filing[] = []): ReportRef[] {
  const main = new Map(listed.map((f) => [f.accn, f]));
  const out = new Map<string, ReportRef>();
  const add = (p: Period) => {
    if (!p.accn || out.has(p.accn) || !/^10-[KQ]/.test(p.form ?? "")) return;
    const f = main.get(p.accn);
    out.set(p.accn, { accn: p.accn, form: p.form!, filed: p.filed ?? p.end, reportDate: p.end, doc: f?.primaryDocument || null, inline: f?.inlineXbrl });
  };
  const first = fin.quarterly.periods[0]?.end ?? "";
  // The years the quarters reach, and one before: enough for ten years and their growth.
  fin.annual.periods.filter((p) => p.end >= first).forEach(add);
  fin.quarterly.periods.filter((p) => !p.label.startsWith("Q4")).forEach(add);
  return [...out.values()].sort((a, b) => (a.filed < b.filed ? 1 : a.filed > b.filed ? -1 : 0));
}

/**
 * What one report breaks down, from sec.gov. An inline report's instance has the name of its main
 * document, so it takes one request; an older one needs its list of files first. The labels are
 * read for a 10-K, and for a 10-Q only when it has a line no other report names (`known`).
 */
export async function readReport(cik: number, r: ReportRef, known: ReadonlySet<string> = new Set(), read: Reader = spaced): Promise<SegmentFacts> {
  const base = folder(cik, r.accn);
  const ref: FilingRef = { accn: r.accn, form: r.form, filed: r.filed, reportDate: r.reportDate };
  let files: { instance: string; labels: string } | null = null;
  const list = async () => {
    const index = (await read.json(`${base}/index.json`)) as { directory?: { item?: { name?: string }[] } };
    files = xbrlFiles((index.directory?.item ?? []).map((i) => i.name ?? ""));
    if (!files) throw new Error("segments: the filing has no XBRL instance");
    return files;
  };
  let instance: string | null = null;
  if (r.inline && r.doc && /\.html?$/i.test(r.doc)) {
    instance = await read.text(`${base}/${r.doc.replace(/\.(html?)$/i, "_$1.xml")}`).catch((e: { status?: number }) => {
      if (e.status === 404) return null;
      throw e;
    });
  }
  instance ??= await read.text(`${base}/${(await list()).instance}`);
  const facts = segmentFacts(instance, null, ref);
  const unnamed = facts.rows.some((x) => x.m && !known.has(x.m));
  if (!facts.rows.length || (!unnamed && !r.form.startsWith("10-K"))) return facts;
  return segmentFacts(instance, await read.text(`${base}/${(files ?? (await list())).labels}`), ref);
}

const cachedReport = unstable_cache((cik: number, r: ReportRef) => readReport(cik, r), ["sec-segment-facts", String(FACTS_VERSION)], { revalidate: 30 * 86_400, tags: ["sec"] });

export interface Pass {
  facts: SegmentFacts[];
  pending: number;
  failed: number;
}

/** The reports read so far, reading more, newest first, until `deadline`. */
export async function loadReports(db: Db, cik: number, reports: ReportRef[], opts: PassOptions & { read?: typeof readReport }): Promise<Pass> {
  const { got, pending, failed } = await readPass<SegmentFacts, ReportRef>(db, "segments", cik, reports, {
    ...opts,
    version: FACTS_VERSION,
    atATime: 3,
    read: (r, have, kept) => (opts.read || kept ? (opts.read ?? readReport)(cik, r, new Set([...have.values()].flatMap((f) => Object.keys(f.names)))) : cachedReport(cik, r)),
  });
  return { facts: reports.flatMap((r) => got.get(r.accn) ?? []), pending, failed };
}

const issueOf = (e: unknown): DataIssue => {
  const status = (e as { status?: number }).status;
  return sampleIssue(e) ?? (status === 429 ? "rate_limited" : status === 404 ? "not_found" : "upstream");
};

/** Ten years of a company's segments, regions and product lines, by year and by quarter. */
export async function getSegmentHistory(symbol: string, now = new Date()): Promise<Result<SegmentHistoryPayload>> {
  const db = await secDb();
  if (!db) return { ok: false, error: "not_configured" };
  const fin = await getFinancials(symbol);
  if (!fin.ok) return fin;
  const { cik, annual, quarterly } = fin.data;
  try {
    let pass: Pass;
    if (usingSample()) pass = { facts: sampleFacts(cik), pending: 0, failed: 0 };
    else {
      const list = await getFilings(symbol);
      pass = await loadReports(db, cik, reportsOf(fin.data, list.ok ? list.data.filings : []), { deadline: Date.now() + PASS_MS, now });
    }
    const h = segmentHistory(pass.facts, annual.periods, quarterly.periods);
    return {
      ok: true,
      data: { symbol: fin.data.symbol, cik, ...h, reports: Object.fromEntries(pass.facts.map((f) => [f.accn, { form: f.form, filed: f.filed, end: f.reportDate }])), pending: pass.pending, failed: pass.failed },
      fetchedAt: secFetchedAt(),
    };
  } catch (e) {
    if (!sampleIssue(e)) console.error(JSON.stringify({ event: "segments_error", status: (e as { status?: number }).status ?? null, message: e instanceof Error ? e.message.slice(0, 200) : String(e) }));
    return { ok: false, error: issueOf(e) };
  }
}

/** The latest 10-K's breakdowns for its three years (promises against results read them). */
export async function getSegments(symbol: string, now = new Date()): Promise<Result<SegmentsPayload>> {
  const db = await secDb();
  if (!db) return { ok: false, error: "not_configured" };
  const security = await getSecurity(db, symbol).catch(() => null);
  if (!security) return { ok: false, error: secMissing() };
  const filings = await getFilings(security.symbol);
  if (!filings.ok) return filings;
  const cik = security.cik;
  const f = filings.data.filings.find((x) => x.form === "10-K");
  const base = { symbol: security.symbol, cik };
  if (!f) return { ok: true, data: { ...base, report: null, url: null }, fetchedAt: secFetchedAt() };
  const url = filingIndexUrl(cik, f.accn);
  // A filing without a period date is read up to the day it was filed.
  const ref: ReportRef = { accn: f.accn, form: f.form, filed: f.filed, reportDate: f.reportDate ?? f.filed, doc: f.primaryDocument, inline: f.inlineXbrl };
  try {
    const facts = usingSample() ? sampleFacts(cik).find((x) => x.accn === f.accn) : (await loadReports(db, cik, [ref], { deadline: Date.now() + READ_TIMEOUT_MS, now })).facts[0];
    if (!facts) return { ok: false, error: usingSample() ? "not_in_sample" : "upstream" };
    return { ok: true, data: { ...base, report: segmentReport(facts), url }, fetchedAt: secFetchedAt() };
  } catch (e) {
    return { ok: false, error: issueOf(e) };
  }
}

export interface SegmentsRun {
  read: number;
  failed: number;
  dropped: number;
}

/** Run by the filings job with what is left of its time: reads what's missing for the companies in use, and drops the rest. */
export async function prepareSegments(db: Db, symbols: readonly string[], opts: { deadline: number; now?: Date; read?: typeof readReport; financials?: typeof getFinancials; filings?: typeof getFilings }): Promise<SegmentsRun> {
  const run: SegmentsRun = { read: 0, failed: 0, dropped: 0 };
  if (!symbols.length) return run;
  const listed = await db.select({ symbol: securities.symbol, cik: securities.cik }).from(securities).where(inArray(securities.symbol, [...symbols]));
  const byCik = new Map(listed.map((r) => [r.cik, r.symbol]));
  if (!byCik.size) return run;
  run.dropped = (await db.delete(segmentReports).where(notInArray(segmentReports.cik, [...byCik.keys()])).returning({ accn: segmentReports.accn })).length;
  for (const [cik, symbol] of byCik) {
    if (Date.now() > opts.deadline) break;
    const [fin, list] = await Promise.all([(opts.financials ?? getFinancials)(symbol), (opts.filings ?? getFilings)(symbol)]);
    if (!fin.ok) continue;
    const reports = reportsOf(fin.data, list.ok ? list.data.filings : []);
    const before = await db.select({ accn: segmentReports.accn }).from(segmentReports).where(eq(segmentReports.cik, cik));
    const pass = await loadReports(db, cik, reports, { deadline: opts.deadline, now: opts.now, keep: true, read: opts.read }).catch(() => null);
    if (!pass) break; // the SEC asked to slow down
    run.read += Math.max(0, pass.facts.length - before.length);
    run.failed += pass.failed;
  }
  return run;
}
