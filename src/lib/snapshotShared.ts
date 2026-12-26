// A stock's one-line SEC summary for the hub's companies list: types and pure helpers, safe to
// import from the browser. Only what a row shows: its latest report, this week's filings about
// the business and when results are next expected. (Quality and insider trades have their own
// pages; reading Form 4 filings here made every row wait on the SEC and never cache.)
import { estimateFromReleases } from "./earnings";
import { formGroup, type Filing } from "./filingsShared";
import type { LatelyEvent } from "./lately";
import type { DataIssue } from "./types";

export type Part<T> = { ok: true; data: T } | { ok: false; error: DataIssue };

export type FilingRef = Pick<Filing, "accn" | "form" | "filed" | "reportDate" | "primaryDocument" | "items">;

export interface SnapshotPayload {
  symbol: string;
  cik: number;
  /** The SEC's industry for the company (its SIC description, in capitals as filed); null when the SEC gives none. Missing in summaries cached before it was added. */
  industry?: string | null;
  /** The condition score within its SEC industry (lib/condition.ts); null without one. Missing in summaries cached before it was added. */
  condition?: { score: number | null; scored: number } | null;
  filings: Part<{
    /** The newest periodic report (a holding's "report filed" reason). */
    report: FilingRef | null;
    /** Filings about the business in the last 7 days, newest first. */
    recent: FilingRef[];
    /** When results are next expected: 52 weeks after last year's release for that quarter (SEC, no quota). */
    nextResults: { date: string; basedOn: string } | null;
    /** The last weeks' events, with what changed in the reports' text (lib/lately.ts). Missing in summaries cached before it was added. */
    lately?: LatelyEvent[];
  }>;
}

const REPORT = /^(10-K|10-Q|20-F|40-F)$/;
const RECENT_DAYS = 7;
const MAX_RECENT = 5;
const MATERIAL = new Set(["annual", "quarterly", "current", "proxy", "registration"]);
/** Prospectuses of notes already registered: a bank files several a day. */
const NOTES = /^(424B2|424B3|FWP)$/;

const ref = (f: Filing): FilingRef => ({ accn: f.accn, form: f.form, filed: f.filed, reportDate: f.reportDate, primaryDocument: f.primaryDocument, items: f.items });

/**
 * The newest periodic report (10-K, 10-Q, 20-F, 40-F; amendments skipped) and the last week's
 * filings that say something about the business (reports, 8-K, proxies, offerings), leaving out
 * insider forms, ownership notices and the prospectuses banks file for each note they sell.
 */
export function pickFilings(filings: Filing[], today = new Date().toISOString().slice(0, 10)): Extract<SnapshotPayload["filings"], { ok: true }>["data"] {
  const sorted = [...filings].sort((a, b) => (a.filed < b.filed ? 1 : a.filed > b.filed ? -1 : 0));
  const report = sorted.find((f) => REPORT.test(f.form));
  const weekAgo = new Date(Date.parse(today) - RECENT_DAYS * 86_400_000).toISOString().slice(0, 10);
  const recent = sorted.filter((f) => MATERIAL.has(formGroup(f.form)) && !NOTES.test(f.form) && f.filed >= weekAgo && f.filed <= today).slice(0, MAX_RECENT).map(ref);
  const releases = filings.filter((f) => /^8-K/.test(f.form) && f.items.includes("2.02")).map((f) => f.filed);
  const next = estimateFromReleases(releases, today);
  return {
    report: report ? ref(report) : null,
    recent,
    nextResults: next && next.kind === "estimated" ? { date: next.date, basedOn: next.basedOn } : null,
  };
}

/** A summary worth caching: the filings answered (a failure is asked for again next time). */
export function settled(s: SnapshotPayload): boolean {
  return s.filings.ok;
}

// ---- Several rows in one request (the hub asks for its whole list at once) ----

/** Most summaries one request may ask for; the browser splits longer lists. */
export const MAX_SNAPSHOT_BATCH = 40;

export type SnapshotItem = { ok: true; data: SnapshotPayload; fetchedAt: string } | { ok: false; error: DataIssue };
/** /api/sec/snapshots: each symbol's own answer, so one company's failure doesn't hide the rest. */
export type SnapshotBatch = { items: Record<string, SnapshotItem> };

/** Sorted, so the same list is the same address (and the CDN's copy serves it). */
export const snapshotsUrl = (symbols: string[]) => `/api/sec/snapshots?s=${[...symbols].sort().map(encodeURIComponent).join(",")}`;

/**
 * The symbols a batch request asks for: cleaned with `normalize`, without repeats. Null when
 * there are none, one isn't a symbol, or there are more than a request may carry.
 */
export function batchSymbols(raw: string | null, normalize: (s: string) => string | null, max = MAX_SNAPSHOT_BATCH): string[] | null {
  const parts = (raw ?? "").split(",").filter((x) => x.trim() !== "");
  if (parts.length === 0 || parts.length > max) return null;
  const out = new Set<string>();
  for (const p of parts) {
    const s = normalize(p);
    if (!s) return null;
    out.add(s);
  }
  return [...out];
}

/** A batch the CDN may keep: every row answered and its filings with it. */
export function batchSettled(b: SnapshotBatch): boolean {
  return Object.values(b.items).every((i) => i.ok && settled(i.data));
}

/** Splits a list into requests of at most `size` symbols. */
export function chunk<T>(list: T[], size = MAX_SNAPSHOT_BATCH): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}
