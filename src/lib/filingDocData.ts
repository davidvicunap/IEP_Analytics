// Server-side: a report for the reader (lib/filingDoc.ts), read once from sec.gov, turned into
// text, outline and tagged figures, and kept: in filing_docs for the companies in use, for a week
// in the data cache for the rest (this route is open, so a stranger's browsing never fills the
// database). No FMP calls. Demo mode reads the reports recorded in the sample.
import { gunzipSync, gzipSync } from "node:zlib";
import { and, eq, inArray, notInArray, sql } from "drizzle-orm";
import { unstable_cache } from "next/cache";
import type { Db } from "@/db/client";
import { filingDocs, researchNotes, securities, trades, userPrefs } from "@/db/schema";
import { DOC_VERSION, kindOf, latestOf, readable, sectionBlocks, type DocKind, type DocName, type FilingDoc } from "./filingDoc";
import { buildDoc, type SourceFile } from "./filingDocBuild";
import type { DocPayload, RisksPayload } from "./filingDocShared";
import { eventOf } from "./filingEvents";
import { annualReportFile, currentReportFiles, parseIndex, type FilingFile } from "./filingFiles";
import { compareRisks, riskTitles } from "./riskChanges";
import { filingDocUrl, filingIndexUrl, getFilings, type Filing } from "./filings";
import { secText } from "./sec";
import { SampleMiss, sampleBytes, sampleIssue, secDb, secFetchedAt, usingSample } from "./secSample";
import type { DataIssue, Result } from "./types";

/** A failed read is tried again after this long. */
export const RETRY_MS = 6 * 3_600_000;
const TIMEOUT_MS = 40_000;
const MAX_VERSIONS = 12;

export const pack = (doc: FilingDoc): string => gzipSync(JSON.stringify(doc)).toString("base64");
export const unpack = (body: string): FilingDoc => JSON.parse(gunzipSync(Buffer.from(body, "base64")).toString("utf8")) as FilingDoc;
/** Where the sample keeps a report. */
export const sampleDocName = (accn: string) => `docs/${accn}.json.gz`;

/** Whether the sample holds a report. */
export const recorded = (accn: string): boolean => sampleBytes(sampleDocName(accn)) !== null;

/** A discussion shorter than this only points at the annual report printed as an exhibit. */
const STUB_CHARS = 3_000;

const sizeOf = (blocks: ReturnType<typeof sectionBlocks>) => blocks.reduce((n, b) => n + (b.k === "p" ? b.t.length : b.r.length * 60), 0);

/** Reads a filing's files from sec.gov and builds the report: one request, two or three when it has exhibits worth reading. */
export async function readReport(cik: number, f: Filing, text: (url: string, timeoutMs?: number) => Promise<string> = secText): Promise<FilingDoc> {
  const folder = filingIndexUrl(cik, f.accn).replace(/[^/]+$/, "");
  const primary: FilingFile = { name: f.primaryDocument, type: f.form };
  const read = async (file: FilingFile): Promise<SourceFile> => ({ ...file, html: await text(file.name === f.primaryDocument ? filingDocUrl(cik, f) : `${folder}${file.name}`, TIMEOUT_MS) });
  if (/^(8-K|6-K)/.test(f.form)) {
    const listed = parseIndex(await text(filingIndexUrl(cik, f.accn), TIMEOUT_MS));
    return buildDoc(await Promise.all(currentReportFiles(listed, primary).map(read)), f.form);
  }
  const main = await read(primary);
  const doc = buildDoc([main], f.form);
  if (!/^10-K/.test(f.form) || sizeOf(sectionBlocks(doc, "mdna")) >= STUB_CHARS) return doc;
  // Some companies print the annual report as an exhibit and point at it from Item 7.
  const exhibit = annualReportFile(parseIndex(await text(filingIndexUrl(cik, f.accn), TIMEOUT_MS)));
  return exhibit ? buildDoc([main, await read(exhibit)], f.form) : doc;
}

/** A report already stored for the reader, or null. */
export async function storedDoc(db: Db, cik: number, accn: string): Promise<FilingDoc | null> {
  const [row] = await db
    .select()
    .from(filingDocs)
    .where(and(eq(filingDocs.cik, cik), eq(filingDocs.accn, accn)));
  return row?.status === "ok" && row.body && row.version === DOC_VERSION ? unpack(row.body) : null;
}

/** Whether anyone follows, studies or has traded the company: its reports are kept. */
export async function inUse(db: Db, cik: number): Promise<boolean> {
  const listed = await db.select({ symbol: securities.symbol }).from(securities).where(eq(securities.cik, cik));
  const symbols = listed.map((r) => r.symbol);
  if (!symbols.length) return false;
  const [note, held, followed] = await Promise.all([
    db.select({ n: sql`1` }).from(researchNotes).where(inArray(researchNotes.symbol, symbols)).limit(1),
    db.select({ n: sql`1` }).from(trades).where(inArray(trades.symbol, symbols)).limit(1),
    db
      .select({ n: sql`1` })
      .from(userPrefs)
      .where(and(eq(userPrefs.key, "watchlist"), sql.join(symbols.map((s) => sql`${userPrefs.value} @> ${JSON.stringify([s])}::jsonb`), sql` or `)))
      .limit(1),
  ]);
  return note.length + held.length + followed.length > 0;
}

/** The last few reports opened on this server, ready to answer again. */
const memory = new Map<string, Promise<FilingDoc>>();
const MEMORY = 6;

const cachedBody = unstable_cache(async (cik: number, f: Filing) => pack(await readReport(cik, f)), ["sec-doc", String(DOC_VERSION)], { revalidate: 7 * 86_400, tags: ["sec"] });

/** A read that failed a moment ago and isn't worth repeating yet. */
class NotYet extends Error {}

export interface LoadOptions {
  now?: Date;
  read?: (cik: number, f: Filing) => Promise<FilingDoc>;
}

/** A filing as a report: from the database, the week's cache or sec.gov. Throws what the read threw. */
export function loadDoc(db: Db, cik: number, f: Filing, opts: LoadOptions = {}): Promise<FilingDoc> {
  const key = `${cik}/${f.accn}`;
  const held = memory.get(key);
  if (held) return held;
  const p = load(db, cik, f, opts);
  memory.set(key, p);
  p.catch(() => memory.get(key) === p && memory.delete(key));
  while (memory.size > MEMORY) memory.delete(memory.keys().next().value as string);
  return p;
}

/** For tests: forget the reports held in memory. */
export const forgetDocs = () => memory.clear();

async function load(db: Db, cik: number, f: Filing, { now = new Date(), read = readReport }: LoadOptions): Promise<FilingDoc> {
  if (usingSample()) {
    const bytes = sampleBytes(sampleDocName(f.accn));
    if (!bytes) throw new SampleMiss(`${f.accn} report`);
    return JSON.parse(gunzipSync(bytes).toString("utf8")) as FilingDoc;
  }
  const [row] = await db
    .select()
    .from(filingDocs)
    .where(and(eq(filingDocs.cik, cik), eq(filingDocs.accn, f.accn)));
  if (row?.status === "ok" && row.body && row.version === DOC_VERSION) return unpack(row.body);
  if (row?.status === "failed" && row.version === DOC_VERSION && now.getTime() - row.checkedAt.getTime() < RETRY_MS) throw new NotYet("the last read failed");
  if (!(await inUse(db, cik))) return unpack(await cachedBody(cik, f));
  const save = (status: "ok" | "failed", body: string | null) =>
    db
      .insert(filingDocs)
      .values({ cik, accn: f.accn, form: f.form, filed: f.filed, version: DOC_VERSION, status, body, checkedAt: now })
      .onConflictDoUpdate({ target: [filingDocs.cik, filingDocs.accn], set: { version: DOC_VERSION, status, body, checkedAt: now } })
      .catch((e: unknown) => console.error(JSON.stringify({ event: "doc_save_failed", message: e instanceof Error ? e.message.slice(0, 200) : "unknown" })));
  try {
    const doc = await read(cik, f);
    await save("ok", pack(doc));
    return doc;
  } catch (e) {
    await save("failed", null);
    throw e;
  }
}

const issueOf = (e: unknown): DataIssue => {
  const status = (e as { status?: number }).status;
  return sampleIssue(e) ?? (status === 429 ? "rate_limited" : status === 404 ? "not_found" : "upstream");
};
const report = (event: string, e: unknown) => {
  if (!sampleIssue(e)) console.error(JSON.stringify({ event, status: (e as { status?: number }).status ?? null, message: e instanceof Error ? e.message.slice(0, 200) : "unknown" }));
};

async function find(symbol: string, wanted: DocName): Promise<Result<{ symbol: string; cik: number; name: string; filings: Filing[]; filing: Filing }>> {
  for (const older of [false, true]) {
    const list = await getFilings(symbol, older);
    if (!list.ok) return list;
    const { filings, cik, name } = list.data;
    const filing = wanted.accn ? filings.find((f) => f.accn === wanted.accn && readable(f)) : wanted.kind ? latestOf(filings, wanted.kind) : null;
    if (filing) return { ok: true, data: { symbol: list.data.symbol, cik, name, filings, filing }, fetchedAt: list.fetchedAt };
    // An old report is in the SEC's older pages; the newest of a kind is worth a look there too.
    if (!list.data.older.available || usingSample()) break;
  }
  return { ok: false, error: "not_found" };
}

export async function getDoc(symbol: string, wanted: DocName): Promise<Result<DocPayload>> {
  const db = await secDb();
  if (!db) return { ok: false, error: "not_configured" };
  const found = await find(symbol, wanted);
  if (!found.ok) return found;
  const { filing, filings, cik, name } = found.data;
  try {
    const doc = await loadDoc(db, cik, filing);
    const kind = kindOf(filing);
    const event = (eventOf(filings, filing.accn)?.filings ?? [filing]).filter(readable);
    const versions = kind ? filings.filter((f) => kindOf(f) === kind && readable(f) && !f.form.endsWith("/A")).slice(0, MAX_VERSIONS) : [];
    if (kind && !versions.some((f) => f.accn === filing.accn)) versions.push(filing);
    return { ok: true, data: { symbol: found.data.symbol, cik, name, filing, kind, event, versions, doc }, fetchedAt: secFetchedAt() };
  } catch (e) {
    report("doc_error", e);
    return { ok: false, error: issueOf(e) };
  }
}

/** This 10-K's risk titles against the one before. */
export async function getRisks(symbol: string, accn: string): Promise<Result<RisksPayload>> {
  const db = await secDb();
  if (!db) return { ok: false, error: "not_configured" };
  const found = await find(symbol, { kind: null, accn });
  if (!found.ok) return found;
  const { filing, filings, cik } = found.data;
  const annual = filings.filter((f) => f.form === "10-K" && readable(f));
  const prior = annual[annual.findIndex((f) => f.accn === filing.accn) + 1];
  const note = (n: "noPrior" | "noTitles"): Result<RisksPayload> => ({ ok: true, data: { note: n }, fetchedAt: secFetchedAt() });
  if (filing.form !== "10-K" || !prior) return note("noPrior");
  try {
    const [now, before] = (await Promise.all([loadDoc(db, cik, filing), loadDoc(db, cik, prior)])).map((d) => riskTitles(sectionBlocks(d, "risks")));
    if (now.length < 3 || before.length < 3) return note("noTitles");
    return { ok: true, data: { prior, diff: compareRisks(now, before) }, fetchedAt: secFetchedAt() };
  } catch (e) {
    report("doc_risks_error", e);
    return { ok: false, error: issueOf(e) };
  }
}

// ---- Kept ready -------------------------------------------------------------------------------

/** What people open most: read before they ask, for the companies in use. */
const READY: DocKind[] = ["release", "10-Q", "10-K", "proxy"];

export interface DocsRun {
  read: number;
  failed: number;
  dropped: number;
}

/**
 * Run by the filing watch's job with what is left of its time: reads the newest reports of the
 * companies in use that aren't stored yet, and drops those of companies nobody uses any more.
 */
export async function prepareDocs(db: Db, symbols: readonly string[], opts: { deadline: number; now?: Date; read?: LoadOptions["read"]; filings?: typeof getFilings }): Promise<DocsRun> {
  const run: DocsRun = { read: 0, failed: 0, dropped: 0 };
  if (!symbols.length) return run; // nothing to go by: keep what there is
  const listed = await db.select({ symbol: securities.symbol, cik: securities.cik }).from(securities).where(inArray(securities.symbol, [...symbols]));
  const ciks = [...new Set(listed.map((r) => r.cik))];
  if (!ciks.length) return run;
  const gone = await db.delete(filingDocs).where(notInArray(filingDocs.cik, ciks)).returning({ accn: filingDocs.accn });
  run.dropped = gone.length;
  const have = new Set((await db.select({ accn: filingDocs.accn, version: filingDocs.version, status: filingDocs.status }).from(filingDocs)).filter((r) => r.version === DOC_VERSION).map((r) => r.accn));
  // One kind at a time across companies, so everyone's latest results come before anyone's proxy.
  const lists = new Map<number, Filing[]>();
  for (const kind of READY)
    for (const cik of ciks) {
      if (Date.now() > opts.deadline) return run;
      if (!lists.has(cik)) {
        const r = await (opts.filings ?? getFilings)(listed.find((x) => x.cik === cik)!.symbol);
        lists.set(cik, r.ok ? r.data.filings : []);
      }
      const f = latestOf(lists.get(cik)!, kind);
      if (!f || have.has(f.accn)) continue;
      await loadDoc(db, cik, f, { now: opts.now, read: opts.read }).then(
        () => run.read++,
        () => run.failed++,
      );
    }
  return run;
}
