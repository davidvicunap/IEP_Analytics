// Institutional ownership: the daily job that loads the SEC's Form 13F data sets for the companies
// in use, and the read behind a company's Institutions view. The data sets are ~100 MB zips; the
// job reads their directory, the two small files that say which filings count, and streams the
// holdings file through inflate, keeping only the CUSIPs in use, so it fits a 60-second function.
// Rules live in thirteenF.ts; this file is the I/O.
import { and, desc, eq, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { cusips as cusipsTable, instCoverage, instPositions, instQuarters } from "@/db/schema";
import { symbolsInUse } from "./dailyPricesData";
import { largeExits, type HolderExit } from "./filingWatch";
import { secRange, secStream, secText } from "./sec";
import { usingSample } from "./secSample";
import {
  bareTicker,
  chooseFilings,
  cusipsFromFails,
  dataSetsIn,
  dueDate,
  failsFilesIn,
  HoldingsReader,
  LineSplitter,
  mainPeriod,
  ownership,
  parseCovers,
  parseSubmissions,
  previousPeriod,
  type DataSet,
  type Ownership,
  type TopHolder,
} from "./thirteenF";
import type { DataIssue, Result } from "./types";
import { findDirectory, localDataStart, readDirectory, readZip64, TAIL_BYTES, type ZipEntry } from "./zipEntries";

export const LISTING_13F = "https://www.sec.gov/data-research/sec-markets-data/form-13f-data-sets";
export const LISTING_FAILS = "https://www.sec.gov/data-research/sec-markets-data/fails-deliver-data";

/** Where the job reads from: the SEC (secSource) or, in tests, files in memory. */
export interface ThirteenFSource {
  page(url: string): Promise<string>;
  range(url: string, start: number, end: number | null): Promise<{ bytes: Uint8Array; size: number; modified: string | null }>;
  stream(url: string, start: number, end: number): Promise<AsyncIterable<Uint8Array>>;
}

const zlib = () => (process as unknown as { getBuiltinModule(id: "node:zlib"): typeof import("node:zlib") }).getBuiltinModule("node:zlib");

export const secSource: ThirteenFSource = {
  page: (url) => secText(url, 20_000),
  range: (url, start, end) => secRange(url, start, end),
  stream: async (url, start, end) => (await secStream(url, start, end, 50_000)) as unknown as AsyncIterable<Uint8Array>,
};

// ---- Reading a zip by ranges -----------------------------------------------------------------

interface RemoteZip {
  entries: ZipEntry[];
  modified: string | null;
  text(name: string): Promise<string>;
  lines(name: string, onLine: (line: string) => void): Promise<void>;
}

async function openZip(src: ThirteenFSource, url: string): Promise<RemoteZip> {
  const tail = await src.range(url, -TAIL_BYTES, null);
  let dir = findDirectory(tail.bytes, tail.size);
  if (dir && "needs" in dir) {
    dir = readZip64((await src.range(url, dir.needs, dir.needs + 55)).bytes);
  }
  if (!dir || "needs" in dir) throw new Error("13f: not a zip");
  const from = tail.size - tail.bytes.length;
  const dirBytes = dir.offset >= from ? tail.bytes.subarray(dir.offset - from, dir.offset - from + dir.size) : (await src.range(url, dir.offset, dir.offset + dir.size - 1)).bytes;
  const entries = readDirectory(dirBytes);
  const entry = (name: string) => {
    const e = entries.find((x) => x.name === name);
    if (!e) throw new Error(`13f: no ${name}`);
    if (e.method !== 0 && e.method !== 8) throw new Error(`13f: ${name} uses method ${e.method}`);
    return e;
  };
  const dataStart = async (e: ZipEntry) => {
    const at = localDataStart((await src.range(url, e.offset, e.offset + 29)).bytes);
    if (at === null) throw new Error("13f: bad local header");
    return e.offset + at;
  };
  return {
    entries,
    modified: tail.modified,
    async text(name) {
      const e = entry(name);
      const start = await dataStart(e);
      const raw = e.compressedSize === 0 ? new Uint8Array() : (await src.range(url, start, start + e.compressedSize - 1)).bytes;
      return (e.method === 8 ? zlib().inflateRawSync(raw) : Buffer.from(raw)).toString("utf8");
    },
    async lines(name, onLine) {
      const e = entry(name);
      const start = await dataStart(e);
      const split = new LineSplitter(onLine);
      const decoder = new TextDecoder();
      const body = await src.stream(url, start, start + e.compressedSize - 1);
      if (e.method === 0) {
        for await (const chunk of body) split.push(decoder.decode(chunk, { stream: true }));
      } else {
        const inflate = zlib().createInflateRaw();
        const done = new Promise<void>((resolve, reject) => {
          inflate.on("data", (c: Buffer) => split.push(decoder.decode(c, { stream: true })));
          inflate.on("end", resolve);
          inflate.on("error", reject);
        });
        for await (const chunk of body) if (!inflate.write(chunk)) await new Promise((r) => inflate.once("drain", r));
        inflate.end();
        await done;
      }
      split.push(decoder.decode());
      split.end();
    },
  };
}

// ---- The daily job ---------------------------------------------------------------------------

/** A ticker's CUSIP is checked again this often; one not found, sooner. */
const CUSIP_RECHECK_DAYS = 30;
const CUSIP_RETRY_DAYS = 7;
/** Fails-to-deliver files read to find CUSIPs (two a month). */
const FAILS_FILES = 4;
/** Data sets kept current: the latest quarter and the one before, for the change. */
const QUARTERS = 2;
const CHUNK = 5_000;
/** A failed set leaves time for the next one only if it failed this early. */
const RETRY_WITHIN_MS = 15_000;

export interface InstitutionsSummary {
  inUse: number;
  cusips: number;
  looked: number;
  found: number;
  /** The data set read this run, if any. */
  read: { file: string; period: string; cusips: number; positions: number; lines: number; ms: number } | null;
  failed: { file: string; reason: string } | null;
}

const daysAgo = (now: Date, d: number) => new Date(now.getTime() - d * 86_400_000);

/** Finds the CUSIPs of tickers in use that have none or an old one, from the latest fails-to-deliver files. */
async function refreshCusips(db: Db, src: ThirteenFSource, symbols: string[], now: Date): Promise<{ looked: number; found: number }> {
  const known = symbols.length ? await db.select().from(cusipsTable).where(inArray(cusipsTable.symbol, symbols)) : [];
  const by = new Map(known.map((r) => [r.symbol, r]));
  const need = symbols.filter((s) => {
    const r = by.get(s);
    if (!r) return true;
    return r.checkedAt < daysAgo(now, r.cusip ? CUSIP_RECHECK_DAYS : CUSIP_RETRY_DAYS);
  });
  if (need.length === 0) return { looked: 0, found: 0 };
  const files = failsFilesIn(await src.page(LISTING_FAILS)).slice(0, FAILS_FILES);
  const found = new Map<string, { cusip: string; date: string; file: string }>();
  for (const f of files) {
    if (need.every((s) => found.has(s))) break;
    const whole = await src.range(f.url, 0, null);
    const dir = findDirectory(whole.bytes.subarray(Math.max(0, whole.bytes.length - TAIL_BYTES)), whole.bytes.length);
    if (!dir || "needs" in dir) throw new Error("fails: not a zip");
    const [e] = readDirectory(whole.bytes.subarray(dir.offset, dir.offset + dir.size));
    const start = e.offset + (localDataStart(whole.bytes.subarray(e.offset, e.offset + 30)) ?? 0);
    const raw = whole.bytes.subarray(start, start + e.compressedSize);
    const text = (e.method === 8 ? zlib().inflateRawSync(raw) : Buffer.from(raw)).toString("latin1");
    const map = cusipsFromFails(text);
    for (const s of need) {
      if (found.has(s)) continue;
      const hit = map.get(bareTicker(s));
      if (hit) found.set(s, { ...hit, file: f.file });
    }
  }
  for (const s of need) {
    const hit = found.get(s);
    const row = { symbol: s, cusip: hit?.cusip ?? null, seenOn: hit?.date ?? null, source: hit?.file ?? null, checkedAt: now };
    // A ticker found before and missing from these files keeps its CUSIP (it may simply have had no fails).
    const keep = !hit && by.get(s)?.cusip ? { checkedAt: now } : row;
    await db.insert(cusipsTable).values(row).onConflictDoUpdate({ target: cusipsTable.symbol, set: keep });
  }
  return { looked: need.length, found: found.size };
}

/** Reads one data set's holdings for some CUSIPs and stores them (all of the quarter's, with `replace`). */
async function loadQuarter(db: Db, src: ThirteenFSource, set: DataSet, todo: Set<string>, replace: boolean, now: Date) {
  const t0 = Date.now();
  const zip = await openZip(src, set.url);
  const subs = parseSubmissions(await zip.text("SUBMISSION.tsv"));
  const covers = parseCovers(await zip.text("COVERPAGE.tsv"));
  const main = mainPeriod(subs);
  if (main !== set.period) throw new Error(`13f: ${set.file} holds ${main ?? "no"} reports, not ${set.period}`);
  const chosen = chooseFilings(subs, covers, set.period);
  const reader = new HoldingsReader(chosen.filings, todo);
  await zip.lines("INFOTABLE.tsv", (l) => reader.line(l));
  const positions = reader.positions();
  const codes = [...todo];
  if (replace) {
    await db.delete(instPositions).where(eq(instPositions.period, set.period));
    await db.delete(instCoverage).where(eq(instCoverage.period, set.period));
  } else {
    await db.delete(instPositions).where(and(eq(instPositions.period, set.period), inArray(instPositions.cusip, codes)));
  }
  for (let i = 0; i < positions.length; i += CHUNK) await db.insert(instPositions).values(positions.slice(i, i + CHUNK).map((p) => ({ ...p, period: set.period })));
  for (let i = 0; i < codes.length; i += CHUNK) await db.insert(instCoverage).values(codes.slice(i, i + CHUNK).map((cusip) => ({ period: set.period, cusip }))).onConflictDoNothing();
  const row = { period: set.period, file: set.file, receivedFrom: set.from, receivedTo: set.to, publishedAt: zip.modified ? new Date(zip.modified) : null, managers: chosen.managers, status: "ok", reason: null, processedAt: now };
  await db.insert(instQuarters).values(row).onConflictDoUpdate({ target: instQuarters.period, set: row });
  return { file: set.file, period: set.period, cusips: codes.length, positions: positions.length, lines: reader.lines, ms: Date.now() - t0 };
}

const reasonOf = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 200);

/**
 * The daily job: CUSIPs for the tickers in use, then the latest two quarters' holdings for those
 * CUSIPs, one data set a run (a new or republished set first, then CUSIPs a set hasn't been read for).
 * A set that can't be read is stored as failed, so the page says so instead of showing an older
 * quarter as the latest.
 */
export async function refreshInstitutions(db: Db, src: ThirteenFSource = secSource, now = new Date()): Promise<InstitutionsSummary> {
  const symbols = await symbolsInUse(db);
  const { looked, found } = await refreshCusips(db, src, symbols, now);
  const rows = symbols.length ? await db.select({ cusip: cusipsTable.cusip }).from(cusipsTable).where(inArray(cusipsTable.symbol, symbols)) : [];
  const inUse = new Set(rows.flatMap((r) => (r.cusip ? [r.cusip] : [])));
  const summary: InstitutionsSummary = { inUse: symbols.length, cusips: inUse.size, looked, found, read: null, failed: null };
  if (inUse.size === 0) return summary;

  const sets = dataSetsIn(await src.page(LISTING_13F)).slice(0, QUARTERS);
  const t0 = Date.now();
  for (const set of sets) {
    // After a failure, try the next set only while there's time for a whole one.
    if (summary.failed && Date.now() - t0 > RETRY_WITHIN_MS) break;
    const [q] = await db.select().from(instQuarters).where(eq(instQuarters.period, set.period));
    let todo: Set<string>;
    let replace = false;
    if (!q || q.file !== set.file || q.status !== "ok") {
      todo = inUse;
      replace = true;
    } else {
      const covered = await db.select({ cusip: instCoverage.cusip }).from(instCoverage).where(eq(instCoverage.period, set.period));
      const have = new Set(covered.map((r) => r.cusip));
      todo = new Set([...inUse].filter((c) => !have.has(c)));
    }
    if (todo.size === 0) continue;
    try {
      summary.read = await loadQuarter(db, src, set, todo, replace, now);
    } catch (e) {
      summary.failed = { file: set.file, reason: reasonOf(e) };
      // A quarter already loaded from this file stays as it is; a new one is marked as missing.
      if (replace) {
        const row = { period: set.period, file: set.file, receivedFrom: set.from, receivedTo: set.to, publishedAt: null, managers: null, status: "failed", reason: reasonOf(e), processedAt: now };
        await db.insert(instQuarters).values(row).onConflictDoUpdate({ target: instQuarters.period, set: row });
      }
      continue;
    }
    break; // one data set a run: each is ~100 MB
  }
  return summary;
}

// ---- The read ----------------------------------------------------------------------------------

export interface QuarterInfo {
  period: string;
  /** When its reports were due (45 days after the quarter). */
  due: string;
  file: string;
  receivedFrom: string;
  receivedTo: string;
  publishedAt: string | null;
  managers: number | null;
}

export interface InstitutionsReport {
  kind: "report";
  symbol: string;
  cusip: string;
  quarter: QuarterInfo;
  /** The quarter before, or why its change isn't shown. */
  previous: { period: string } | { period: string; missing: "failed" | "not_loaded" };
  /** A newer quarter that couldn't be loaded. */
  newer: { period: string; reason: string | null } | null;
  ownership: Omit<Ownership, "top"> & { top: (TopHolder & { name: string })[] };
  loadedAt: string;
}

export type InstitutionsAnswer =
  | InstitutionsReport
  /** No CUSIP for the ticker in the files read; not loaded for it yet; or no quarter loaded at all. */
  | { kind: "none"; why: "no_cusip" | "not_loaded" | "no_quarter"; newer: { period: string; reason: string | null } | null };

const quarterInfo = (q: typeof instQuarters.$inferSelect): QuarterInfo => ({
  period: q.period,
  due: dueDate(q.period),
  file: q.file,
  receivedFrom: q.receivedFrom,
  receivedTo: q.receivedTo,
  publishedAt: q.publishedAt?.toISOString() ?? null,
  managers: q.managers,
});

/** A company's institutional holders in the latest quarter loaded, against the quarter before. */
export async function readInstitutions(db: Db, symbol: string, top = 10): Promise<InstitutionsAnswer> {
  const [c] = await db.select().from(cusipsTable).where(eq(cusipsTable.symbol, symbol));
  const quarters = await db.select().from(instQuarters).orderBy(desc(instQuarters.period)).limit(8);
  const failedNewer = (after: string | null) => {
    const f = quarters.find((q) => q.status !== "ok" && (after === null || q.period > after));
    return f ? { period: f.period, reason: f.reason } : null;
  };
  if (!c?.cusip) return { kind: "none", why: "no_cusip", newer: null };
  const covered = new Set((await db.select({ period: instCoverage.period }).from(instCoverage).where(eq(instCoverage.cusip, c.cusip))).map((r) => r.period));
  const ok = quarters.filter((q) => q.status === "ok");
  const latest = ok.find((q) => covered.has(q.period));
  if (!latest) return { kind: "none", why: ok.length ? "not_loaded" : "no_quarter", newer: failedNewer(null) };
  const prevPeriod = previousPeriod(latest.period);
  const prevQ = quarters.find((q) => q.period === prevPeriod);
  const prevOk = prevQ?.status === "ok" && covered.has(prevPeriod);
  const periods = prevOk ? [latest.period, prevPeriod] : [latest.period];
  const rows = await db
    .select({ period: instPositions.period, cik: instPositions.cik, shares: instPositions.shares, value: instPositions.value })
    .from(instPositions)
    .where(and(eq(instPositions.cusip, c.cusip), inArray(instPositions.period, periods)));
  const own = ownership(
    rows.filter((r) => r.period === latest.period),
    prevOk ? rows.filter((r) => r.period === prevPeriod) : null,
    top,
  );
  const ciks = own.top.map((t) => t.cik);
  const names = ciks.length
    ? new Map(
        (
          await db
            .select({ cik: instPositions.cik, name: instPositions.name })
            .from(instPositions)
            .where(and(eq(instPositions.cusip, c.cusip), eq(instPositions.period, latest.period), inArray(instPositions.cik, ciks)))
        ).map((r) => [r.cik, r.name]),
      )
    : new Map<number, string>();
  return {
    kind: "report",
    symbol,
    cusip: c.cusip,
    quarter: quarterInfo(latest),
    previous: prevOk ? { period: prevPeriod } : { period: prevPeriod, missing: prevQ && prevQ.status !== "ok" ? "failed" : "not_loaded" },
    newer: failedNewer(latest.period),
    ownership: { ...own, top: own.top.map((t) => ({ ...t, name: names.get(t.cik) ?? "" })) },
    loadedAt: latest.processedAt.toISOString(),
  };
}

export type HolderExitsAnswer =
  | { kind: "exits"; period: string; previous: string; due: string; exits: HolderExit[]; loadedAt: string }
  /** No CUSIP, nothing loaded, or the quarter before isn't loaded, so there's nothing to compare. */
  | { kind: "none"; why: "no_cusip" | "not_loaded" | "no_quarter" | "no_previous" };

/** The latest quarter's large exits: of the largest holders a quarter before, those that sold all or more than half. */
export async function readHolderExits(db: Db, symbol: string): Promise<HolderExitsAnswer> {
  const [c] = await db.select().from(cusipsTable).where(eq(cusipsTable.symbol, symbol));
  if (!c?.cusip) return { kind: "none", why: "no_cusip" };
  const quarters = (await db.select().from(instQuarters).orderBy(desc(instQuarters.period)).limit(8)).filter((q) => q.status === "ok");
  if (!quarters.length) return { kind: "none", why: "no_quarter" };
  const covered = new Set((await db.select({ period: instCoverage.period }).from(instCoverage).where(eq(instCoverage.cusip, c.cusip))).map((r) => r.period));
  const latest = quarters.find((q) => covered.has(q.period));
  if (!latest) return { kind: "none", why: "not_loaded" };
  const prev = previousPeriod(latest.period);
  if (!quarters.some((q) => q.period === prev) || !covered.has(prev)) return { kind: "none", why: "no_previous" };
  const rows = await db
    .select({ period: instPositions.period, cik: instPositions.cik, name: instPositions.name, shares: instPositions.shares })
    .from(instPositions)
    .where(and(eq(instPositions.cusip, c.cusip), inArray(instPositions.period, [latest.period, prev])));
  const exits = largeExits(
    rows.filter((r) => r.period === latest.period),
    rows.filter((r) => r.period === prev),
  );
  return { kind: "exits", period: latest.period, previous: prev, due: dueDate(latest.period), exits, loadedAt: latest.processedAt.toISOString() };
}

/** The read for the API: the database (the sample's in demo mode), or why there's none. */
export async function getInstitutions(symbol: string, dbOf: () => Promise<Db | null>): Promise<Result<InstitutionsAnswer>> {
  const db = await dbOf();
  if (!db) return { ok: false, error: "not_configured" };
  try {
    const answer = await readInstitutions(db, symbol);
    // The demo's sample holds a few companies: any other is outside it, not missing at the SEC.
    if (usingSample() && answer.kind === "none" && answer.why === "no_cusip") return { ok: false, error: "not_in_sample" };
    return { ok: true, data: answer, fetchedAt: answer.kind === "report" ? answer.loadedAt : new Date().toISOString() };
  } catch (e) {
    console.error(JSON.stringify({ event: "institutions_read_failed", message: reasonOf(e) }));
    return { ok: false, error: "upstream" satisfies DataIssue };
  }
}
