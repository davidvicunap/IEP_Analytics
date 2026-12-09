// Management report card, segments and regions: the latest 10-K's breakdowns (lib/segments.ts),
// read once per filing from its own XBRL instance and labels at sec.gov and kept in
// segment_reports. Three SEC requests the first time a 10-K is seen (its file list, the instance
// and the labels, about half a megabyte compressed), none after. No FMP calls. Demo mode reads
// the sample's trimmed copies (scripts/record-segments-sample.ts).
import { and, eq } from "drizzle-orm";
import { segmentReports } from "@/db/schema";
import { filingIndexUrl, getFilings, type Filing } from "./filings";
import { secJson, secText } from "./sec";
import { SampleMiss, sampleBytes, sampleIssue, secDb, secFetchedAt, secMissing, usingSample } from "./secSample";
import { getSecurity } from "./securities";
import { segmentReport, type FilingRef, type SegmentReport } from "./segments";
import type { DataIssue, Result } from "./types";

/** A failed read is tried again after this long. */
export const RETRY_MS = 6 * 3_600_000;
const TIMEOUT_MS = 40_000;

export interface SegmentsPayload {
  symbol: string;
  cik: number;
  /** The 10-K read, or null when the company files none (a foreign filer's 20-F, a new listing). */
  report: SegmentReport | null;
  /** The filing's index page at the SEC. */
  url: string | null;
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

/** Where the sample keeps a filing's trimmed instance and labels. */
export const sampleName = (accn: string, part: "instance" | "labels") => `xbrl/${accn}-${part}.xml`;

// A filing without a period date is read up to the day it was filed.
const refOf = (f: Filing): FilingRef => ({ accn: f.accn, form: f.form, filed: f.filed, reportDate: f.reportDate ?? f.filed });

/** The 10-K's instance and labels, as text. */
export async function readXbrl(cik: number, accn: string): Promise<{ instance: string; labels: string }> {
  if (usingSample()) {
    const instance = sampleBytes(sampleName(accn, "instance"));
    const labels = sampleBytes(sampleName(accn, "labels"));
    if (!instance || !labels) throw new SampleMiss(`${accn} XBRL`);
    const text = new TextDecoder();
    return { instance: text.decode(instance), labels: text.decode(labels) };
  }
  const index = (await secJson(`${folder(cik, accn)}/index.json`)) as { directory?: { item?: { name?: string }[] } };
  const files = xbrlFiles((index.directory?.item ?? []).map((i) => i.name ?? ""));
  if (!files) throw new Error("segments: the filing has no XBRL instance");
  const [instance, labels] = await Promise.all([secText(`${folder(cik, accn)}/${files.instance}`, TIMEOUT_MS), secText(`${folder(cik, accn)}/${files.labels}`, TIMEOUT_MS)]);
  return { instance, labels };
}

const issueOf = (e: unknown): DataIssue => {
  const status = (e as { status?: number }).status;
  return sampleIssue(e) ?? (status === 429 ? "rate_limited" : status === 404 ? "not_found" : "upstream");
};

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
  try {
    if (usingSample()) {
      const x = await readXbrl(cik, f.accn);
      return { ok: true, data: { ...base, report: segmentReport(x.instance, x.labels, refOf(f)), url }, fetchedAt: secFetchedAt() };
    }
    const [row] = await db
      .select()
      .from(segmentReports)
      .where(and(eq(segmentReports.cik, cik), eq(segmentReports.accn, f.accn)));
    if (row?.status === "ok" && row.result) return { ok: true, data: { ...base, report: row.result as SegmentReport, url }, fetchedAt: row.checkedAt.toISOString() };
    if (row && now.getTime() - row.checkedAt.getTime() < RETRY_MS) return { ok: false, error: "upstream" };
    let report: SegmentReport | null = null;
    try {
      const x = await readXbrl(cik, f.accn);
      report = segmentReport(x.instance, x.labels, refOf(f));
      return { ok: true, data: { ...base, report, url }, fetchedAt: now.toISOString() };
    } finally {
      // Kept either way: a good read for good, a failed one until it's worth trying again.
      const values = { cik, accn: f.accn, status: report ? "ok" : "failed", result: report, checkedAt: now };
      await db
        .insert(segmentReports)
        .values(values)
        .onConflictDoUpdate({ target: [segmentReports.cik, segmentReports.accn], set: { status: values.status, result: values.result, checkedAt: now } })
        .catch(() => {});
    }
  } catch (e) {
    console.error(JSON.stringify({ event: "segments_error", status: (e as { status?: number }).status ?? null, message: e instanceof Error ? e.message.slice(0, 200) : String(e) }));
    return { ok: false, error: issueOf(e) };
  }
}
