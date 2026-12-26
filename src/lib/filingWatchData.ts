// Server-side: a company's filing watch (lib/filingWatch.ts holds the rules) and the job that
// checks the companies in use and tells their followers about new cards. Everything is sec.gov
// or our own database: no FMP calls. The text of 10-Ks and 10-Qs is read once per filing and
// kept; the rest is read as it is (filings list, XBRL figures, forensic scores, Form 4, 13F).
import { and, asc, eq, gte, inArray, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { filingTexts, insiderChecks, insiderTransactions, researchNotes, securities, trades, userPrefs, watchChecks, watchEvents } from "@/db/schema";
import { nameOf, paragraphs, readable, sectionBlocks, sectionText } from "./filingDoc";
import { loadDoc, recorded } from "./filingDocData";
import { filingIndexUrl, getFilings, type Filing } from "./filings";
import { getFinancials } from "./financials";
import * as W from "./filingWatch";
import type { Lang } from "./format";
import type { CoreDict } from "./i18n/es";
import { LISTING_13F, readHolderExits } from "./institutionsData";
import { institutionsDb } from "./institutionsSample";
import { deliver } from "./notify";
import { watchMessages, type PushMessage, type WatchNews } from "./push";
import { riskTitles } from "./riskChanges";
import { getScores } from "./scoresData";
import { secDb, secMissing, usingSample } from "./secSample";
import { getSecurity } from "./securities";
import type { DataIssue, Result } from "./types";
import { sanitizeList } from "./watchlistShared";

const DAY = 86_400_000;
/** A failed read of a filing's text is tried again after this long. */
export const TEXT_RETRY_MS = 6 * 60 * 60 * 1000;
/** Cards older than this are recorded without telling anyone (text read late for an old filing). */
export const ANNOUNCE_DAYS = 14;

export type SourceState = { ok: true; at: string | null } | { ok: false; issue: DataIssue | "not_loaded" | "no_previous" };

export interface WatchPayload {
  symbol: string;
  cik: number;
  name: string;
  since: string;
  /** The SEC's recent list starts after `since` (a very active filer): the timeline starts on this date. */
  coveredFrom: string | null;
  cards: W.WatchCard[];
  sources: { figures: SourceState; scores: SourceState; insiders: SourceState; institutions: SourceState; text: SourceState };
  /** The last time the watch job checked this company, or null when it isn't followed by anyone. */
  checkedAt: string | null;
}

// ---- Reading a filing's text ------------------------------------------------------------------

/** What the checks read: the whole text, the management discussion (null when the report has none we can find) and a 10-K's risk titles. */
async function readDoc(db: Db, cik: number, f: Filing): Promise<W.ReportText> {
  const doc = await loadDoc(db, cik, f);
  const risks = f.form === "10-K" ? riskTitles(sectionBlocks(doc, "risks")) : [];
  return { all: paragraphs(doc.blocks), mdna: sectionText(doc, "mdna"), risks: risks.length < 3 ? null : risks };
}

/** The checks stored for some filings. In the demo, those its sample can make (both reports recorded) are made on first use. */
export async function textResults(db: Db, cik: number, wanted: readonly Filing[], all: readonly Filing[]): Promise<Map<string, W.TextResult>> {
  const list = wanted.filter((f) => W.PERIODIC.test(f.form));
  if (!list.length) return new Map();
  if (usingSample()) await checkRecorded(db, cik, list, all);
  const rows = await db
    .select()
    .from(filingTexts)
    .where(and(eq(filingTexts.cik, cik), inArray(filingTexts.accn, list.map((f) => f.accn))));
  return new Map(rows.flatMap((r) => (r.status === "ok" && r.result ? [[r.accn, r.result as W.TextResult] as const] : [])));
}

/** The sample's own checks, each made once: only where it holds the report and the one before. */
const sampleChecks = new Map<string, Promise<boolean>>();
async function checkRecorded(db: Db, cik: number, list: readonly Filing[], all: readonly Filing[]) {
  for (const f of list) {
    const prior = W.priorOf(all, f);
    if (!recorded(f.accn) || !prior || !recorded(prior.accn)) continue;
    if (!sampleChecks.has(f.accn)) sampleChecks.set(f.accn, checkText(db, cik, f, all));
    await sampleChecks.get(f.accn);
  }
}

/** Reads a report and the same form before it, and stores what the text says (or that it failed). */
export async function checkText(db: Db, cik: number, f: Filing, all: readonly Filing[], now = new Date()): Promise<boolean> {
  const prior = W.priorOf(all, f);
  try {
    const [doc, before] = await Promise.all([readDoc(db, cik, f), prior ? readDoc(db, cik, prior) : null]);
    const result = W.readText(doc, prior && before ? { accn: prior.accn, filed: prior.filed, ...before } : null);
    await saveText(db, cik, f, "ok", result, now);
    return true;
  } catch (e) {
    console.error(JSON.stringify({ event: "watch_text_failed", status: (e as { status?: number }).status ?? null, message: e instanceof Error ? e.message.slice(0, 200) : "unknown" }));
    await saveText(db, cik, f, "failed", null, now);
    return false;
  }
}

async function saveText(db: Db, cik: number, f: Filing, status: "ok" | "failed", result: W.TextResult | null, now: Date) {
  const row = { cik, accn: f.accn, form: f.form, filed: f.filed, status, result, checkedAt: now };
  await db.insert(filingTexts).values(row).onConflictDoUpdate({ target: [filingTexts.cik, filingTexts.accn], set: { status, result, checkedAt: now } });
}

// ---- The timeline -----------------------------------------------------------------------------

export interface BuildOptions {
  /** Reports whose text may be read now (newest first), when not read yet. */
  readText?: number;
  /** Stop reading text after this time (ms since epoch). */
  deadline?: number;
  now?: Date;
}

const iso = (d: Date) => d.toISOString().slice(0, 10);

export async function buildWatch(symbol: string, opts: BuildOptions = {}): Promise<Result<WatchPayload>> {
  const now = opts.now ?? new Date();
  const db = await secDb();
  if (!db) return { ok: false, error: "not_configured" };
  const security = await getSecurity(db, symbol).catch(() => null);
  if (!security) return { ok: false, error: secMissing() };
  const filings = await getFilings(security.symbol);
  if (!filings.ok) return filings;
  const cik = security.cik;
  const sample = usingSample();
  const since = iso(new Date(now.getTime() - W.WATCH_DAYS * DAY));
  const list = W.watchedFilings(filings.data.filings, since);
  const [fin, scores] = await Promise.all([getFinancials(security.symbol), getScores(security.symbol)]);
  const forensic = scores.ok ? W.forensicFlags(scores.data.scores) : new Map<string, W.WatchFlag[]>();

  if (sample) await checkRecorded(db, cik, list.filter((f) => W.PERIODIC.test(f.form)), filings.data.filings);
  let texts = await textRows(db, cik);
  if (!sample && opts.readText) {
    let left = opts.readText;
    for (const f of list) {
      if (left <= 0 || (opts.deadline && Date.now() > opts.deadline)) break;
      if (!W.PERIODIC.test(f.form)) continue;
      const row = texts.get(f.accn);
      if (row && (row.status === "ok" || now.getTime() - row.checkedAt.getTime() < TEXT_RETRY_MS)) continue;
      left--;
      await checkText(db, cik, f, filings.data.filings, now);
    }
    texts = await textRows(db, cik);
  }

  const cards: W.WatchCard[] = list.map((f) => {
    const kind = W.cardKindOf(f.form)!;
    const periodic = W.PERIODIC.test(f.form);
    const set = fin.ok ? (kind === "quarterly" ? fin.data.quarterly : fin.data.annual) : null;
    const figures = periodic && set ? W.figureChanges(set, f.accn) : [];
    const flags = [...W.formFlags(f)];
    const dilution = W.dilutionFlag(figures);
    if (dilution) flags.push(dilution);
    flags.push(...(forensic.get(f.accn) ?? []));
    let text: W.WatchCard["text"];
    if (!periodic) text = { status: "not_applicable", result: null };
    else if (sample && !texts.has(f.accn)) text = { status: "not_in_sample", result: null };
    else {
      const row = texts.get(f.accn);
      if (row?.status === "ok" && row.result) {
        const result = row.result as W.TextResult;
        text = { status: "checked", result };
        flags.push(...W.textFlags(result));
      } else text = { status: row ? "failed" : "pending", result: null };
    }
    return { id: f.accn, kind, date: f.filed, form: f.form, accn: f.accn, reportDate: f.reportDate, url: filingIndexUrl(cik, f.accn), doc: readable(f) ? nameOf(f) : null, flags: W.sortFlags(flags), figures, text };
  });

  // Insiders selling together (Form 4s stored by the insiders job or a visit to the page).
  let insiders: SourceState;
  if (sample) insiders = { ok: false, issue: "not_in_sample" };
  else {
    const [check] = await db.select().from(insiderChecks).where(eq(insiderChecks.issuerCik, cik));
    if (!check) insiders = { ok: false, issue: "not_loaded" };
    else {
      insiders = { ok: true, at: check.checkedAt.toISOString() };
      const txs = await db.select().from(insiderTransactions).where(and(eq(insiderTransactions.issuerCik, cik), gte(insiderTransactions.date, since)));
      for (const c of W.insiderClusters(txs)) {
        const last = [...c.sellers].sort((a, b) => (a.last < b.last ? 1 : -1))[0];
        cards.push({ id: `insiders:${c.from}`, kind: "insiders", date: c.to, form: "4", accn: last.accn, reportDate: null, url: filingIndexUrl(cik, last.accn), doc: null, flags: [{ kind: "insiderSelling", ...c }], figures: [], text: { status: "not_applicable", result: null } });
      }
    }
  }

  // 13F: large holders out in the latest quarter.
  let institutions: SourceState;
  try {
    const idb = await institutionsDb();
    const ex = idb ? await readHolderExits(idb, security.symbol) : null;
    if (!ex) institutions = { ok: false, issue: "not_configured" };
    else if (ex.kind === "none") institutions = { ok: false, issue: ex.why === "no_cusip" && sample ? "not_in_sample" : ex.why === "no_previous" ? "no_previous" : "not_loaded" };
    else {
      institutions = { ok: true, at: ex.loadedAt };
      if (ex.exits.length)
        cards.push({ id: `13f:${ex.period}`, kind: "institutions", date: ex.due, form: "13F-HR", accn: null, reportDate: ex.period, url: LISTING_13F, doc: null, flags: [{ kind: "holderExits", period: ex.period, previous: ex.previous, holders: ex.exits }], figures: [], text: { status: "not_applicable", result: null } });
    }
  } catch {
    institutions = { ok: false, issue: "upstream" };
  }

  const [checked] = sample ? [] : await db.select().from(watchChecks).where(eq(watchChecks.cik, cik));
  return {
    ok: true,
    data: {
      symbol: security.symbol,
      cik,
      name: filings.data.name || security.name,
      since,
      coveredFrom: coveredFrom(filings.data.filings, filings.data.older.available, since),
      cards: W.sortCards(cards),
      sources: {
        figures: fin.ok ? { ok: true, at: fin.fetchedAt } : { ok: false, issue: fin.error },
        scores: scores.ok ? { ok: true, at: scores.fetchedAt } : { ok: false, issue: scores.error },
        insiders,
        institutions,
        text: sample && !texts.size ? { ok: false, issue: "not_in_sample" } : { ok: true, at: null },
      },
      checkedAt: checked?.checkedAt.toISOString() ?? null,
    },
    fetchedAt: filings.fetchedAt,
  };
}

/**
 * Where the SEC's recent list starts when it doesn't reach `since` because it was cut (older
 * pages exist, or it holds the 1,000 filings the SEC puts in it at least); null when it reaches
 * back, or the company is simply younger.
 */
export function coveredFrom(filings: readonly Filing[], olderPages: boolean, since: string): string | null {
  const oldest = filings.at(-1)?.filed;
  return oldest && oldest > since && (olderPages || filings.length >= 1000) ? oldest : null;
}

async function textRows(db: Db, cik: number) {
  const rows = await db.select().from(filingTexts).where(eq(filingTexts.cik, cik));
  return new Map(rows.map((r) => [r.accn, r]));
}

// ---- The job ----------------------------------------------------------------------------------

/** Who follows each symbol: their followed list, a notebook or a trade. */
export async function trackersBySymbol(db: Db): Promise<Map<string, string[]>> {
  const [lists, notes, held] = await Promise.all([
    db.select({ owner: userPrefs.owner, value: userPrefs.value }).from(userPrefs).where(eq(userPrefs.key, "watchlist")),
    db.selectDistinct({ owner: researchNotes.owner, symbol: researchNotes.symbol }).from(researchNotes),
    db.selectDistinct({ owner: trades.owner, symbol: trades.symbol }).from(trades),
  ]);
  const out = new Map<string, Set<string>>();
  const add = (symbol: string, owner: string) => out.set(symbol, (out.get(symbol) ?? new Set()).add(owner));
  for (const r of lists) for (const s of sanitizeList(r.value)) add(s, r.owner);
  for (const r of [...notes, ...held]) add(r.symbol, r.owner);
  return new Map([...out].map(([s, o]) => [s, [...o].sort()]));
}

export interface WatchRun {
  companies: number;
  checked: number;
  failed: number;
  recorded: number;
  announced: number;
  owners: number;
  sent: number;
}

export interface RunDeps {
  budgetMs?: number;
  now?: Date;
  build?: (symbol: string, opts: BuildOptions) => Promise<Result<WatchPayload>>;
  notify?: (owner: string, build: (t: CoreDict, lang: Lang) => PushMessage[]) => Promise<{ push: { sent: number } }>;
}

/**
 * Checks the companies in use, least recently checked first, within the time budget: records
 * every card and flag it hasn't seen, and pushes the recent ones to the people who follow the
 * company. A company's first check records what's there without telling anyone.
 */
export async function runWatch(db: Db, deps: RunDeps = {}): Promise<WatchRun> {
  const now = deps.now ?? new Date();
  const deadline = Date.now() + (deps.budgetMs ?? 45_000);
  const build = deps.build ?? buildWatch;
  const notify = deps.notify ?? ((owner, b) => deliver(owner, b));
  const trackers = await trackersBySymbol(db);
  const summary: WatchRun = { companies: trackers.size, checked: 0, failed: 0, recorded: 0, announced: 0, owners: 0, sent: 0 };
  if (!trackers.size) return summary;

  const listed = await db
    .select({ symbol: securities.symbol, cik: securities.cik, checkedAt: watchChecks.checkedAt })
    .from(securities)
    .leftJoin(watchChecks, eq(watchChecks.cik, securities.cik))
    .where(inArray(securities.symbol, [...trackers.keys()]))
    .orderBy(sql`${watchChecks.checkedAt} asc nulls first`, asc(securities.symbol));
  const recent = iso(new Date(now.getTime() - ANNOUNCE_DAYS * DAY));
  const news = new Map<string, WatchNews[]>();

  for (const { symbol, cik } of listed) {
    if (Date.now() > deadline) break;
    const r = await build(symbol, { readText: 2, deadline, now });
    if (!r.ok) {
      summary.failed++;
      continue;
    }
    summary.checked++;
    const seen = new Set((await db.select({ key: watchEvents.key }).from(watchEvents).where(eq(watchEvents.cik, cik))).map((x) => x.key));
    const [check] = await db.select().from(watchChecks).where(eq(watchChecks.cik, cik));
    const items: WatchNews["items"] = [];
    const rows: (typeof watchEvents.$inferInsert)[] = [];
    for (const card of r.data.cards) {
      const fresh = W.eventKeys(card).filter((k) => !seen.has(k));
      if (!fresh.length) continue;
      const tell = !!check && card.date >= recent;
      for (const key of fresh) rows.push({ cik, key, date: card.date, seenAt: now, announcedAt: tell ? now : null });
      if (tell) {
        const isNew = fresh.includes(`card:${card.id}`);
        const flags = card.flags.filter((f) => fresh.includes(`flag:${card.id}:${f.kind}`)).map((f) => f.kind);
        if (isNew || flags.length) items.push({ form: card.form, kind: card.kind, date: card.date, flags, isNew, textChecked: card.text.status === "checked" || card.text.status === "not_applicable" });
      }
    }
    for (let i = 0; i < rows.length; i += 500) await db.insert(watchEvents).values(rows.slice(i, i + 500)).onConflictDoNothing();
    summary.recorded += rows.length;
    await db
      .insert(watchChecks)
      .values({ cik, firstAt: now, checkedAt: now })
      .onConflictDoUpdate({ target: watchChecks.cik, set: { checkedAt: now } });
    if (items.length) {
      summary.announced += items.length;
      for (const owner of trackers.get(symbol) ?? []) news.set(owner, [...(news.get(owner) ?? []), { symbol, items }]);
    }
  }

  for (const [owner, list] of news) {
    summary.owners++;
    const res = await notify(owner, (t, lang) => watchMessages(list, t, lang)).catch(() => ({ push: { sent: 0 } }));
    summary.sent += res.push.sent;
  }
  return summary;
}
