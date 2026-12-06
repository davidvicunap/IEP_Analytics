// Institutional ownership from the SEC's Form 13F data sets: which quarter a data set holds,
// which filings count for each manager, the holdings of the companies in use, and what changed
// from one quarter to the next. Pure: no I/O. The data sets' columns are described in the SEC's
// FORM13F_readme (each zip carries it).
//
// A manager with $100 million or more in US-listed equities reports its holdings within 45 days
// of each quarter's end. Since 2024 the SEC publishes the filings received in three-month
// windows (1 June to 31 August holds the reports on 30 June): a window's quarter is the one
// ending in its first month.

export interface DataSet {
  /** The zip's file name, e.g. 01jun2026-31aug2026_form13f.zip. */
  file: string;
  url: string;
  /** Filings received from and to (inclusive). */
  from: string;
  to: string;
  /** The quarter-end most of its reports are for. */
  period: string;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** "01jun2026" → "2026-06-01". */
function nameDate(s: string): string | null {
  const m = s.match(/^(\d{2})([a-z]{3})(\d{4})$/);
  const mon = m ? MONTHS.indexOf(m[2]) + 1 : 0;
  return m && mon > 0 ? iso(Number(m[3]), mon, Number(m[1])) : null;
}

/** The quarter a window of filings holds: the one ending in the window's first month. */
export function periodOfWindow(from: string): string | null {
  const [y, m] = from.split("-").map(Number);
  if (![3, 6, 9, 12].includes(m)) return null;
  return iso(y, m, lastDay(y, m));
}

/** The three-month data sets a listing page links to, newest first. Older quarterly sets are left out. */
export function dataSetsIn(html: string, origin = "https://www.sec.gov"): DataSet[] {
  const seen = new Map<string, DataSet>();
  for (const m of html.matchAll(/href="([^"]*\/(\d{2}[a-z]{3}\d{4})-(\d{2}[a-z]{3}\d{4})_form13f\.zip)"/gi)) {
    const from = nameDate(m[2].toLowerCase());
    const to = nameDate(m[3].toLowerCase());
    const period = from ? periodOfWindow(from) : null;
    if (!from || !to || !period) continue;
    const file = `${m[2].toLowerCase()}-${m[3].toLowerCase()}_form13f.zip`;
    if (!seen.has(file)) seen.set(file, { file, url: new URL(m[1], origin).toString(), from, to, period });
  }
  return [...seen.values()].sort((a, b) => b.period.localeCompare(a.period));
}

/** "30-JUN-2026" → "2026-06-30". */
export function secDate(s: string): string | null {
  const m = s.trim().match(/^(\d{2})-([A-Za-z]{3})-(\d{4})$/);
  const mon = m ? MONTHS.indexOf(m[2].toLowerCase()) + 1 : 0;
  return m && mon > 0 ? iso(Number(m[3]), mon, Number(m[1])) : null;
}

/** The quarter before a quarter-end. */
export function previousPeriod(period: string): string {
  const [y, m] = period.split("-").map(Number);
  const pm = m === 3 ? 12 : m - 3;
  const py = m === 3 ? y - 1 : y;
  return iso(py, pm, lastDay(py, pm));
}

/** When the quarter's reports were due: 45 days after it ended. */
export function dueDate(period: string): string {
  return new Date(Date.parse(`${period}T00:00:00Z`) + 45 * 86_400_000).toISOString().slice(0, 10);
}

// ---- Tab-separated files ----------------------------------------------------------------------

/** Where each wanted column is in a header line, or null if one is missing. */
export function columns<K extends string>(header: string, wanted: readonly K[]): Record<K, number> | null {
  const names = header.replace(/\r$/, "").split("\t");
  const out = {} as Record<K, number>;
  for (const w of wanted) {
    const i = names.indexOf(w);
    if (i < 0) return null;
    out[w] = i;
  }
  return out;
}

function* rows(text: string): Generator<string[]> {
  let start = text.indexOf("\n") + 1;
  while (start > 0 && start < text.length) {
    let end = text.indexOf("\n", start);
    if (end < 0) end = text.length;
    const line = text.slice(start, end).replace(/\r$/, "");
    if (line) yield line.split("\t");
    start = end + 1;
  }
}

export interface Submission {
  accession: string;
  filed: string;
  /** 13F-HR, 13F-HR/A, 13F-NT, 13F-NT/A. */
  type: string;
  cik: number;
  period: string;
}

export function parseSubmissions(text: string): Submission[] {
  const c = columns(text.slice(0, text.indexOf("\n")), ["ACCESSION_NUMBER", "FILING_DATE", "SUBMISSIONTYPE", "CIK", "PERIODOFREPORT"] as const);
  if (!c) throw new Error("13f: SUBMISSION.tsv lacks a column");
  const out: Submission[] = [];
  for (const r of rows(text)) {
    const filed = secDate(r[c.FILING_DATE] ?? "");
    const period = secDate(r[c.PERIODOFREPORT] ?? "");
    const cik = Number(r[c.CIK]);
    if (!filed || !period || !Number.isFinite(cik)) continue;
    out.push({ accession: r[c.ACCESSION_NUMBER], filed, type: r[c.SUBMISSIONTYPE].trim(), cik, period });
  }
  return out;
}

export interface Cover {
  /** A restatement replaces the manager's report; new holdings add to it. */
  amendment: "restatement" | "new_holdings" | null;
  /** A notice says another manager reports the holdings: it has no table. */
  notice: boolean;
  name: string;
}

export function parseCovers(text: string): Map<string, Cover> {
  const c = columns(text.slice(0, text.indexOf("\n")), ["ACCESSION_NUMBER", "ISAMENDMENT", "AMENDMENTTYPE", "REPORTTYPE", "FILINGMANAGER_NAME"] as const);
  if (!c) throw new Error("13f: COVERPAGE.tsv lacks a column");
  const out = new Map<string, Cover>();
  for (const r of rows(text)) {
    const amended = (r[c.ISAMENDMENT] ?? "").trim().toUpperCase() === "Y";
    const kind = (r[c.AMENDMENTTYPE] ?? "").trim().toUpperCase();
    out.set(r[c.ACCESSION_NUMBER], {
      // An amendment that doesn't say which kind is read as a restatement: it never adds twice.
      amendment: amended ? (kind === "NEW HOLDINGS" ? "new_holdings" : "restatement") : null,
      notice: (r[c.REPORTTYPE] ?? "").trim().toUpperCase() === "13F NOTICE",
      name: (r[c.FILINGMANAGER_NAME] ?? "").trim(),
    });
  }
  return out;
}

export interface Filer {
  cik: number;
  name: string;
}

export interface Chosen {
  period: string;
  /** The filings whose tables count, by accession number. */
  filings: Map<string, Filer>;
  /** Managers with a holdings report for the quarter. */
  managers: number;
}

const later = (a: Submission, b: Submission) => a.filed > b.filed || (a.filed === b.filed && a.accession > b.accession);

/**
 * The filings that make each manager's report for a quarter: its latest full report (the original
 * or a restatement) plus the new-holdings amendments filed after it. Notices and reports for
 * other quarters are left out.
 */
export function chooseFilings(subs: readonly Submission[], covers: ReadonlyMap<string, Cover>, period: string): Chosen {
  const base = new Map<number, Submission>();
  const adds: Submission[] = [];
  for (const s of subs) {
    if (s.period !== period || !s.type.startsWith("13F-HR")) continue;
    const cover = covers.get(s.accession);
    if (!cover || cover.notice) continue;
    const amendment = s.type === "13F-HR/A" ? (cover.amendment ?? "restatement") : null;
    if (amendment === "new_holdings") {
      adds.push(s);
      continue;
    }
    const held = base.get(s.cik);
    if (!held || later(s, held)) base.set(s.cik, s);
  }
  const filings = new Map<string, Filer>();
  const name = (s: Submission) => covers.get(s.accession)?.name ?? "";
  for (const s of base.values()) filings.set(s.accession, { cik: s.cik, name: name(s) });
  for (const s of adds) {
    const b = base.get(s.cik);
    if (b && later(s, b)) filings.set(s.accession, { cik: s.cik, name: name(b) });
  }
  return { period, filings, managers: base.size };
}

/** The quarter most holdings reports in a data set are for. */
export function mainPeriod(subs: readonly Submission[]): string | null {
  const n = new Map<string, number>();
  for (const s of subs) if (s.type === "13F-HR") n.set(s.period, (n.get(s.period) ?? 0) + 1);
  let best: string | null = null;
  for (const [p, c] of n) if (best === null || c > n.get(best)!) best = p;
  return best;
}

// ---- Holdings ---------------------------------------------------------------------------------

export interface Position {
  cusip: string;
  cik: number;
  name: string;
  shares: number;
  /** US dollars (reported rounded to the dollar since 3 January 2023). */
  value: number;
}

const INFO_COLUMNS = ["ACCESSION_NUMBER", "CUSIP", "VALUE", "SSHPRNAMT", "SSHPRNAMTTYPE", "PUTCALL"] as const;

/**
 * Reads INFOTABLE.tsv a line at a time and keeps the shares the chosen filings report in the
 * CUSIPs asked for. Options (a put or call) and principal amounts (bonds) are left out; a manager's
 * several lines for one security (by discretion or co-manager) are added up.
 */
export class HoldingsReader {
  private c: Record<(typeof INFO_COLUMNS)[number], number> | null = null;
  private readonly held = new Map<string, Position>();
  lines = 0;

  constructor(
    private readonly filings: ReadonlyMap<string, Filer>,
    private readonly cusips: ReadonlySet<string>,
  ) {}

  line(raw: string): void {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    if (!this.c) {
      this.c = columns(line, INFO_COLUMNS);
      if (!this.c) throw new Error("13f: INFOTABLE.tsv lacks a column");
      return;
    }
    if (!line) return;
    this.lines++;
    const c = this.c;
    // Most lines are for other filings or securities: look at those two fields before splitting.
    const tab = line.indexOf("\t");
    const filer = this.filings.get(line.slice(0, tab));
    if (!filer) return;
    const f = line.split("\t");
    const cusip = f[c.CUSIP].trim().toUpperCase();
    if (!this.cusips.has(cusip)) return;
    if (f[c.SSHPRNAMTTYPE].trim().toUpperCase() !== "SH" || f[c.PUTCALL].trim() !== "") return;
    const shares = Number(f[c.SSHPRNAMT]);
    const value = Number(f[c.VALUE]);
    if (!Number.isFinite(shares) || !Number.isFinite(value)) return;
    const key = `${cusip}|${filer.cik}`;
    const p = this.held.get(key);
    if (p) {
      p.shares += shares;
      p.value += value;
    } else this.held.set(key, { cusip, cik: filer.cik, name: filer.name, shares, value });
  }

  positions(): Position[] {
    return [...this.held.values()];
  }
}

/** Splits streamed text into lines, carrying a partial line to the next chunk. */
export class LineSplitter {
  private rest = "";
  constructor(private readonly onLine: (line: string) => void) {}
  push(chunk: string): void {
    let start = 0;
    let text = this.rest + chunk;
    let end: number;
    while ((end = text.indexOf("\n", start)) >= 0) {
      this.onLine(text.slice(start, end));
      start = end + 1;
    }
    this.rest = text.slice(start);
    text = "";
  }
  end(): void {
    if (this.rest) this.onLine(this.rest);
    this.rest = "";
  }
}

// ---- Tickers and CUSIPs -----------------------------------------------------------------------

/** A ticker as the SEC's fails-to-deliver files write it: letters and digits only (BRK-B is BRKB). */
export const bareTicker = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");

/**
 * Tickers' CUSIPs from an SEC fails-to-deliver file (SETTLEMENT DATE|CUSIP|SYMBOL|…): the latest
 * settlement date wins when a ticker shows more than one.
 */
export function cusipsFromFails(text: string): Map<string, { cusip: string; date: string }> {
  const out = new Map<string, { cusip: string; date: string }>();
  for (const line of text.split("\n")) {
    const f = line.split("|");
    if (f.length < 3 || !/^\d{8}$/.test(f[0])) continue;
    const cusip = f[1].trim().toUpperCase();
    const symbol = bareTicker(f[2]);
    if (!/^[0-9A-Z]{9}$/.test(cusip) || !symbol) continue;
    const date = `${f[0].slice(0, 4)}-${f[0].slice(4, 6)}-${f[0].slice(6, 8)}`;
    const had = out.get(symbol);
    if (!had || date >= had.date) out.set(symbol, { cusip, date });
  }
  return out;
}

/** The fails-to-deliver files a listing page links to (cnsfails202611a.zip…), newest first. */
export function failsFilesIn(html: string, origin = "https://www.sec.gov"): { file: string; url: string }[] {
  const seen = new Map<string, string>();
  for (const m of html.matchAll(/href="([^"]*\/(cnsfails(\d{6})([ab])\.zip))"/gi)) seen.set(m[2].toLowerCase(), new URL(m[1], origin).toString());
  return [...seen.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([file, url]) => ({ file, url }));
}

// ---- One quarter against the one before ---------------------------------------------------------

export interface Holding {
  cik: number;
  shares: number;
  value: number;
}

export interface TopHolder extends Holding {
  /** The holder's part of the shares 13F managers report. */
  part: number;
  /** Shares a quarter before (0 if it held none), or null without that quarter. */
  previous: number | null;
}

export interface Ownership {
  holders: number;
  shares: number;
  value: number;
  previous: { holders: number; shares: number; value: number } | null;
  /** Managers that report it now and didn't a quarter before, and the reverse. */
  started: number | null;
  exited: number | null;
  /** Managers in both quarters that report more or fewer shares. */
  more: number | null;
  fewer: number | null;
  top: TopHolder[];
}

const held = (xs: readonly Holding[]) => xs.filter((x) => x.shares > 0);
const total = (xs: readonly Holding[], k: "shares" | "value") => xs.reduce((s, x) => s + x[k], 0);

/** A quarter's holders, its largest, and what changed from the quarter before when there is one. */
export function ownership(current: readonly Holding[], previous: readonly Holding[] | null, top = 10): Ownership {
  const now = held(current);
  const shares = total(now, "shares");
  const before = previous ? new Map(held(previous).map((h) => [h.cik, h])) : null;
  const nowBy = new Set(now.map((h) => h.cik));
  let started = 0;
  let more = 0;
  let fewer = 0;
  if (before)
    for (const h of now) {
      const b = before.get(h.cik);
      if (!b) started++;
      else if (h.shares > b.shares) more++;
      else if (h.shares < b.shares) fewer++;
    }
  const exited = before ? [...before.keys()].filter((cik) => !nowBy.has(cik)).length : null;
  const ranked = [...now].sort((a, b) => b.shares - a.shares || a.cik - b.cik).slice(0, top);
  return {
    holders: now.length,
    shares,
    value: total(now, "value"),
    previous: before ? { holders: before.size, shares: total([...before.values()], "shares"), value: total([...before.values()], "value") } : null,
    started: before ? started : null,
    exited,
    more: before ? more : null,
    fewer: before ? fewer : null,
    top: ranked.map((h) => ({ cik: h.cik, shares: h.shares, value: h.value, part: shares > 0 ? h.shares / shares : 0, previous: before ? (before.get(h.cik)?.shares ?? 0) : null })),
  };
}
