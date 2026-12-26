// Server-side: the figures a company gives in words (lib/companyKpis.ts), read from the text of its
// last five years of 10-Ks and 10-Qs, and of the press release for each fiscal year's last quarter
// (a 10-K gives the year only). Each report is read once and what it said is kept in kpi_reports
// for the companies in use, and for a month in the data cache for the rest. One request a report,
// three for a press release, all to sec.gov; no FMP calls and no AI. Demo mode reads the sample's
// kept figures (scripts/record-kpis-sample.ts).
import { gunzipSync } from "node:zlib";
import { eq, inArray, notInArray } from "drizzle-orm";
import { unstable_cache } from "next/cache";
import type { Db } from "@/db/client";
import { kpiReports, securities } from "@/db/schema";
import { KPI_VERSION, kpiFacts, kpiLines, type KpiFacts, type KpiLine } from "./companyKpis";
import { readable } from "./filingDoc";
import { readReport as readDoc, storedDoc } from "./filingDocData";
import { isRelease } from "./filingEvents";
import { getFilings, type Filing } from "./filings";
import { getFinancials } from "./financials";
import { readPass, spaced, type PassOptions } from "./reportPass";
import { sampleBytes, SampleMiss, sampleIssue, secDb, secFetchedAt, usingSample } from "./secSample";
import type { StatementSet } from "./secFinancials";
import type { HistoryPeriod } from "./segmentHistory";
import type { FilingRef } from "./segments";
import type { Result } from "./types";

/** Reports read back from the newest: five years. */
const REPORTS = 20;
/** How long one request reads new reports before it answers with what it has. */
const PASS_MS = 9_000;

export interface KpisPayload {
  symbol: string;
  cik: number;
  annual: { periods: HistoryPeriod[] };
  quarterly: { periods: HistoryPeriod[] };
  lines: KpiLine[];
  /** The reports read, by accession number. */
  reports: Record<string, { form: string; filed: string; end: string }>;
  pending: number;
  failed: number;
}

export interface KpiRef extends FilingRef {
  filing: Filing;
}

const DAY = 86_400_000;

/** The 10-Ks and 10-Qs to read, newest first, each year's press release after its 10-K. */
export function kpiReportsOf(fin: { annual: StatementSet; quarterly: StatementSet }, filings: readonly Filing[]): KpiRef[] {
  const ends = new Map([...fin.annual.periods, ...fin.quarterly.periods].flatMap((p) => (p.accn ? [[p.accn, p.end] as const] : [])));
  const main = filings.filter((f) => /^10-[KQ]$/.test(f.form) && readable(f)).slice(0, REPORTS);
  return main.flatMap((f): KpiRef[] => {
    const end = ends.get(f.accn) ?? f.reportDate ?? f.filed;
    const own: KpiRef = { accn: f.accn, form: f.form, filed: f.filed, reportDate: end, filing: f };
    const news = f.form === "10-K" ? filings.find((x) => isRelease(x) && readable(x) && x.filed <= f.filed && x.filed > end && Date.parse(f.filed) - Date.parse(x.filed) < 60 * DAY) : undefined;
    return news ? [own, { accn: news.accn, form: news.form, filed: news.filed, reportDate: end, filing: news }] : [own];
  });
}

/** What one report says. */
export async function readKpis(cik: number, r: KpiRef, text = spaced.text): Promise<KpiFacts> {
  const { filing, ...ref } = r;
  return kpiFacts(await readDoc(cik, filing, text), ref);
}
const cachedKpis = unstable_cache((cik: number, r: KpiRef) => readKpis(cik, r), ["sec-kpi-facts", String(KPI_VERSION)], { revalidate: 30 * 86_400, tags: ["sec"] });

async function loadKpis(db: Db, cik: number, reports: KpiRef[], opts: PassOptions & { read?: typeof readKpis }) {
  const { got, pending, failed } = await readPass<KpiFacts, KpiRef>(db, "kpis", cik, reports, {
    ...opts,
    version: KPI_VERSION,
    // A big bank's 10-Q is 10 MB of HTML: two at a time.
    atATime: 2,
    read: async (r, _, kept) => {
      if (opts.read) return opts.read(cik, r);
      if (!kept) return cachedKpis(cik, r);
      const doc = await storedDoc(db, cik, r.accn);
      const { filing: _f, ...ref } = r;
      return doc ? kpiFacts(doc, ref) : readKpis(cik, r);
    },
  });
  return { facts: reports.flatMap((r) => got.get(r.accn) ?? []), pending, failed };
}

/** Where the sample keeps what a company's reports say. */
export const sampleKpis = (cik: number) => `kpis/CIK${String(cik).padStart(10, "0")}.json.gz`;

/** A company's filings, with the older pages when the newest don't reach five years of reports (banks file thousands). */
async function reportList(symbol: string, read: typeof getFilings = getFilings): Promise<Filing[] | null> {
  const list = await read(symbol);
  if (!list.ok) return null;
  const enough = list.data.filings.filter((f) => /^10-[KQ]$/.test(f.form)).length >= REPORTS;
  if (enough || !list.data.older.available) return list.data.filings;
  const all = await read(symbol, true);
  return all.ok ? all.data.filings : list.data.filings;
}

export async function getKpis(symbol: string, now = new Date()): Promise<Result<KpisPayload>> {
  const db = await secDb();
  if (!db) return { ok: false, error: "not_configured" };
  const fin = await getFinancials(symbol);
  if (!fin.ok) return fin;
  const { cik } = fin.data;
  try {
    let pass: { facts: KpiFacts[]; pending: number; failed: number };
    if (usingSample()) {
      const bytes = sampleBytes(sampleKpis(cik));
      if (!bytes) throw new SampleMiss(`kpis of ${cik}`);
      pass = { facts: JSON.parse(gunzipSync(bytes).toString("utf8")) as KpiFacts[], pending: 0, failed: 0 };
    } else {
      const filings = await reportList(symbol);
      if (!filings) return { ok: false, error: "upstream" };
      pass = await loadKpis(db, cik, kpiReportsOf(fin.data, filings), { deadline: Date.now() + PASS_MS, now });
    }
    const slim = (set: StatementSet) => set.periods.map(({ end, start, label }) => ({ end, start, label }));
    const annual = slim(fin.data.annual);
    const quarterly = slim(fin.data.quarterly);
    return {
      ok: true,
      data: {
        symbol: fin.data.symbol,
        cik,
        annual: { periods: annual },
        quarterly: { periods: quarterly },
        lines: kpiLines(pass.facts, annual, quarterly),
        reports: Object.fromEntries(pass.facts.map((f) => [f.accn, { form: f.form, filed: f.filed, end: f.reportDate }])),
        pending: pass.pending,
        failed: pass.failed,
      },
      fetchedAt: secFetchedAt(),
    };
  } catch (e) {
    const status = (e as { status?: number }).status;
    if (!sampleIssue(e)) console.error(JSON.stringify({ event: "kpis_error", status: status ?? null, message: e instanceof Error ? e.message.slice(0, 200) : String(e) }));
    return { ok: false, error: sampleIssue(e) ?? (status === 429 ? "rate_limited" : status === 404 ? "not_found" : "upstream") };
  }
}

export interface KpisRun {
  read: number;
  failed: number;
  dropped: number;
}

/** Run by the filings job with what is left of its time: reads what's missing for the companies in use, and drops the rest. */
export async function prepareKpis(db: Db, symbols: readonly string[], opts: { deadline: number; now?: Date; read?: typeof readKpis; financials?: typeof getFinancials; filings?: typeof getFilings }): Promise<KpisRun> {
  const run: KpisRun = { read: 0, failed: 0, dropped: 0 };
  if (!symbols.length) return run;
  const listed = await db.select({ symbol: securities.symbol, cik: securities.cik }).from(securities).where(inArray(securities.symbol, [...symbols]));
  const byCik = new Map(listed.map((r) => [r.cik, r.symbol]));
  if (!byCik.size) return run;
  run.dropped = (await db.delete(kpiReports).where(notInArray(kpiReports.cik, [...byCik.keys()])).returning({ accn: kpiReports.accn })).length;
  for (const [cik, symbol] of byCik) {
    if (Date.now() > opts.deadline) break;
    const [fin, filings] = await Promise.all([(opts.financials ?? getFinancials)(symbol), reportList(symbol, opts.filings)]);
    if (!fin.ok || !filings) continue;
    const before = await db.select({ accn: kpiReports.accn }).from(kpiReports).where(eq(kpiReports.cik, cik));
    const pass = await loadKpis(db, cik, kpiReportsOf(fin.data, filings), { deadline: opts.deadline, now: opts.now, keep: true, read: opts.read }).catch(() => null);
    if (!pass) break; // the SEC asked to slow down
    run.read += Math.max(0, pass.facts.length - before.length);
    run.failed += pass.failed;
  }
  return run;
}
