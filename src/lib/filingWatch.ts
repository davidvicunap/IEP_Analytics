// Filing watch, the pure parts: red flags and comparisons for a company's filings. They come from
// the SEC's list of its filings (forms and 8-K items), the filings' own text, their XBRL figures,
// the forensic scores, Form 4 and Form 13F. No I/O here (filingWatchData.ts reads and stores);
// every rule is tested against small fixtures, and its thresholds are on the methodology page.
import type { Filing } from "./filingsShared";
import { compareRisks, similarity, words, REWORDED } from "./riskChanges";
import { ALTMAN_Z, ALTMAN_Z2, BENEISH, type ForensicScores } from "./forensic";
import type { InsiderTx } from "./form4";
import type { Cell, LineKey, StatementSet } from "./secFinancials";

// ---- Thresholds -------------------------------------------------------------------------------

/** Diluted shares up this much on the same period a year before. */
export const DILUTION_JUMP = 0.05;
/** Insider selling is "clustered" when at least this many insiders sell within the window. */
export const CLUSTER_INSIDERS = 3;
export const CLUSTER_DAYS = 30;
/** 13F: of the largest holders a quarter before, those that sold all or more than this share. */
export const EXIT_TOP = 10;
export const EXIT_CUT = 0.5;
/** The timeline covers this many days of filings. */
export const WATCH_DAYS = 730;
/** Sentences kept per comparison (outlook, lawsuits). */
export const MAX_SENTENCES = 6;
const QUOTE_CHARS = 420;

// ---- What a card holds ------------------------------------------------------------------------

export type FlagKind =
  | "restatement"
  | "auditorChange"
  | "lateFiling"
  | "goingConcern"
  | "materialWeakness"
  | "dilution"
  | "beneish"
  | "altman"
  | "insiderSelling"
  | "holderExits";

export const FLAG_KINDS: FlagKind[] = ["restatement", "auditorChange", "lateFiling", "goingConcern", "materialWeakness", "dilution", "beneish", "altman", "insiderSelling", "holderExits"];

export interface ClusterSeller {
  name: string;
  /** The officer's title as filed, or null for a director or a 10% owner. */
  title: string | null;
  director: boolean;
  shares: number;
  /** Shares × price, when every sale has a price. */
  value: number | null;
  last: string;
  accn: string;
}

export interface HolderExit {
  cik: number;
  name: string;
  before: number;
  after: number;
  /** Its part of all the shares 13F managers reported a quarter before. */
  part: number;
}

export type WatchFlag =
  | { kind: "restatement" | "auditorChange"; items: string[] }
  | { kind: "lateFiling"; form: string }
  | { kind: "goingConcern" | "materialWeakness"; quote: string }
  | { kind: "dilution"; now: number; before: number; change: number; end: string; endBefore: string }
  | { kind: "beneish"; value: number; year: string; cutoff: number }
  | { kind: "altman"; value: number; year: string; model: "z" | "z2"; distress: number }
  | { kind: "insiderSelling"; from: string; to: string; sellers: ClusterSeller[] }
  | { kind: "holderExits"; period: string; previous: string; holders: HolderExit[] };

/** One figure of a report against the same period a year before. */
export interface FigureChange {
  key: FigureKey;
  now: number;
  before: number | null;
  /** Relative change; null when there's no figure a year before or the sign flipped (loss ↔ profit). */
  change: number | null;
  end: string;
  endBefore: string | null;
}

export const FIGURES = ["revenue", "operatingIncome", "netIncome", "operatingCashFlow", "freeCashFlow", "dilutedShares"] as const satisfies readonly LineKey[];
export type FigureKey = (typeof FIGURES)[number];

export interface SentenceDiff {
  added: string[];
  /** Kept with other figures: { now, before }. */
  changed: { now: string; before: string }[];
  dropped: string[];
}

/** What the filing's text says, checked once per filing. */
export interface TextResult {
  goingConcern: string | null;
  materialWeakness: string | null;
  /** Against the same form filed before it; null without one. */
  prior: { accn: string; filed: string } | null;
  outlook: SentenceDiff | null;
  lawsuits: string[] | null;
  /** True when the MD&A couldn't be found, so the outlook wasn't compared. */
  noMdna?: boolean;
  /** 10-Ks: how many risk titles are new, reworded or gone against the year before. Missing in checks stored before it was added. */
  risks?: { added: number; changed: number; removed: number } | null;
}

/** What the checks read of a report. */
export interface ReportText {
  all: string[];
  mdna: string[] | null;
  /** Risk titles (10-Ks); null when the report has none we can compare. */
  risks?: string[] | null;
}

export type TextStatus = "checked" | "pending" | "failed" | "not_in_sample" | "not_applicable";

export type CardKind = "annual" | "quarterly" | "current" | "late" | "insiders" | "institutions" | "scores";

export interface WatchCard {
  /** Stable: the filing's accession number, or the cluster's or quarter's key. */
  id: string;
  kind: CardKind;
  date: string;
  form: string | null;
  accn: string | null;
  reportDate: string | null;
  url: string;
  /** Its name in the reader (`docName`), when it opens in the app. */
  doc: string | null;
  flags: WatchFlag[];
  figures: FigureChange[];
  text: { status: TextStatus; result: TextResult | null };
}

// ---- From the list of filings -----------------------------------------------------------------

export const PERIODIC = /^(10-K|10-Q|20-F|40-F)$/;
const LATE = /^NT (10-K|10-Q|20-F|11-K)(\/A)?$/;
/** 8-K items that are red flags: 4.01 a change of auditor, 4.02 previous statements no longer to be relied on. */
const RED_ITEMS: Record<string, "auditorChange" | "restatement"> = { "4.01": "auditorChange", "4.02": "restatement" };

export function cardKindOf(form: string): CardKind | null {
  if (/^(10-K|20-F|40-F)$/.test(form)) return "annual";
  if (form === "10-Q") return "quarterly";
  if (LATE.test(form)) return "late";
  if (/^8-K(\/A)?$/.test(form)) return "current";
  return null;
}

/** The flags a filing raises by its form and 8-K items alone. */
export function formFlags(f: Pick<Filing, "form" | "items">): WatchFlag[] {
  const out: WatchFlag[] = [];
  if (LATE.test(f.form)) out.push({ kind: "lateFiling", form: f.form });
  if (/^8-K(\/A)?$/.test(f.form)) {
    const by = new Map<"auditorChange" | "restatement", string[]>();
    for (const item of f.items) {
      const k = RED_ITEMS[item];
      if (k) by.set(k, [...(by.get(k) ?? []), item]);
    }
    // The restatement first: it's the graver of the two.
    for (const k of ["restatement", "auditorChange"] as const) if (by.has(k)) out.push({ kind: k, items: by.get(k)! });
  }
  return out;
}

/** The filings the timeline shows: reports, late-filing notices and 8-Ks with a red flag. */
export function watchedFilings(filings: readonly Filing[], since: string): Filing[] {
  return filings.filter((f) => f.filed >= since && (PERIODIC.test(f.form) || LATE.test(f.form) || formFlags(f).length > 0));
}

// ---- Figures against a year before ------------------------------------------------------------

const DAY = 86_400_000;
const days = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / DAY;
const yearApart = (a: string, b: string) => Math.abs(days(a, b) - 365) <= 20;

/** The report's own period (the one it first reported) and its figures against the same period a year before. */
export function figureChanges(set: StatementSet, accn: string): FigureChange[] {
  const i = set.periods.findIndex((p) => p.accn === accn);
  if (i < 0) return [];
  const p = set.periods[i];
  const len = p.start ? days(p.start, p.end) : null;
  const j = set.periods.findIndex((q) => yearApart(q.end, p.end) && (len === null || !q.start || Math.abs(days(q.start, q.end) - len) <= 20));
  const out: FigureChange[] = [];
  for (const key of FIGURES) {
    const now = value(set.lines[key]?.[i]);
    if (now === null) continue;
    const before = j >= 0 ? value(set.lines[key]?.[j]) : null;
    const change = before === null || before === 0 || Math.sign(before) !== Math.sign(now) ? null : (now - before) / Math.abs(before);
    out.push({ key, now, before, change, end: p.end, endBefore: j >= 0 ? set.periods[j].end : null });
  }
  return out;
}

const value = (c: Cell | undefined) => (c && c.value !== null && Number.isFinite(c.value) ? c.value : null);

export function dilutionFlag(figures: readonly FigureChange[]): WatchFlag | null {
  const d = figures.find((f) => f.key === "dilutedShares");
  if (!d || d.before === null || d.change === null || d.change < DILUTION_JUMP) return null;
  return { kind: "dilution", now: d.now, before: d.before, change: d.change, end: d.end, endBefore: d.endBefore! };
}

// ---- Forensic scores --------------------------------------------------------------------------

/** Beneish above its cut-off, or Altman in its distress zone, in the year a 10-K reported. Keyed by that 10-K. */
export function forensicFlags(scores: ForensicScores): Map<string, WatchFlag[]> {
  const out = new Map<string, WatchFlag[]>();
  const add = (accn: string | undefined, f: WatchFlag) => accn && out.set(accn, [...(out.get(accn) ?? []), f]);
  if (scores.beneish.applies)
    for (const y of scores.beneish.years)
      if (y.value !== null && y.zone === "flag") add(y.filing?.accn, { kind: "beneish", value: y.value, year: y.label, cutoff: BENEISH.cutoff });
  if (scores.altman.applies) {
    const model = scores.altman.model;
    for (const y of scores.altman.years)
      if (y.value !== null && y.zone === "distress") add(y.filing?.accn, { kind: "altman", value: y.value, year: y.label, model, distress: model === "z" ? ALTMAN_Z.distress : ALTMAN_Z2.distress });
  }
  return out;
}

// ---- Insider selling --------------------------------------------------------------------------

/**
 * Open-market sales (code S) not made under a 10b5-1 plan, grouped into clusters: at least
 * CLUSTER_INSIDERS different insiders selling within CLUSTER_DAYS of each other. Overlapping
 * windows are one cluster. Planned sales are left out: they were set up months before.
 */
export function insiderClusters(txs: readonly InsiderTx[]): { from: string; to: string; sellers: ClusterSeller[] }[] {
  const sales = txs.filter((t) => t.code === "S" && !t.acquired && !t.planned && t.shares > 0).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const who = (t: InsiderTx) => (t.ownerCik !== null ? `c${t.ownerCik}` : `n${t.ownerName.toLowerCase()}`);
  const spans: { from: number; to: number }[] = [];
  let lo = 0;
  for (let hi = 0; hi < sales.length; hi++) {
    while (days(sales[lo].date, sales[hi].date) > CLUSTER_DAYS) lo++;
    const window = sales.slice(lo, hi + 1);
    if (new Set(window.map(who)).size >= CLUSTER_INSIDERS) {
      const last = spans.at(-1);
      if (last && lo <= last.to) last.to = hi;
      else spans.push({ from: lo, to: hi });
    }
  }
  return spans.map(({ from, to }) => {
    const part = sales.slice(from, to + 1);
    const by = new Map<string, ClusterSeller & { priced: boolean }>();
    for (const t of part) {
      const s = by.get(who(t)) ?? { name: t.ownerName, title: t.isOfficer ? t.officerTitle : null, director: t.isDirector, shares: 0, value: 0, last: t.date, accn: t.accn, priced: true };
      s.shares += t.shares;
      if (t.price === null) s.priced = false;
      else if (s.value !== null) s.value += t.shares * t.price;
      if (t.date >= s.last) {
        s.last = t.date;
        s.accn = t.accn;
      }
      by.set(who(t), s);
    }
    const sellers = [...by.values()].map(({ priced, ...s }) => ({ ...s, value: priced ? s.value : null })).sort((a, b) => b.shares - a.shares);
    return { from: part[0].date, to: part.at(-1)!.date, sellers };
  });
}

// ---- 13F holders ------------------------------------------------------------------------------

/** Of the EXIT_TOP largest holders a quarter before, those that sold everything or more than EXIT_CUT of it. */
export function largeExits(current: readonly { cik: number; shares: number }[], previous: readonly { cik: number; shares: number; name?: string }[], names: ReadonlyMap<number, string> = new Map()): HolderExit[] {
  const before = previous.filter((h) => h.shares > 0);
  const total = before.reduce((s, h) => s + h.shares, 0);
  if (!total) return [];
  const now = new Map(current.map((h) => [h.cik, h.shares]));
  return [...before]
    .sort((a, b) => b.shares - a.shares || a.cik - b.cik)
    .slice(0, EXIT_TOP)
    .map((h) => ({ cik: h.cik, name: names.get(h.cik) ?? h.name ?? "", before: h.shares, after: Math.max(0, now.get(h.cik) ?? 0), part: h.shares / total }))
    .filter((h) => h.after <= h.before * (1 - EXIT_CUT));
}

// ---- The filing's text ------------------------------------------------------------------------

/** Sentences of a paragraph (". " followed by a capital, a quote or a bracket). */
export function sentences(paragraph: string): string[] {
  return paragraph
    .replace(/\s+/g, " ")
    .split(/(?<=[.;!?][”")]?)\s+(?=[A-Z“"(\[])/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

const quote = (s: string) => (s.length > QUOTE_CHARS ? `${s.slice(0, QUOTE_CHARS - 1).trimEnd()}…` : s);
const HYPOTHETICAL = /\b(may|might|could|would|should|if|whether|future|potential(ly)?|risk)\b/i;

/**
 * A going-concern doubt stated as a fact. Left out: the accounting standard's description
 * ("management evaluates whether…"), hypotheticals ("could raise substantial doubt") and doubts
 * stated as resolved ("alleviated", "no substantial doubt").
 */
export function isGoingConcern(s: string): boolean {
  if (!/substantial doubt/i.test(s) || !/going concern/i.test(s)) return false;
  if (HYPOTHETICAL.test(s) || /\b(evaluat\w*|assess\w*|alleviat\w*|mitigat\w*)\b/i.test(s)) return false;
  return !/\b(no|not|did not|does not|do not|without)\b[^.]{0,60}substantial doubt/i.test(s);
}

/**
 * A material weakness or ineffective controls stated as a fact. Left out: the definition
 * ("a material weakness is a deficiency…"), hypotheticals, "no material weakness", and weaknesses
 * already remediated.
 */
export function isMaterialWeakness(s: string): boolean {
  const weakness = /material weakness/i.test(s);
  const notEffective = /(disclosure controls and procedures|internal control over financial reporting)\b[^.]{0,160}\b(were|was|are|is) not effective/i.test(s);
  if (!weakness && !notEffective) return false;
  if (HYPOTHETICAL.test(s) || /\bis a deficiency\b|\bdefin\w*/i.test(s)) return false;
  if (/\b(no|not identify|did not identify|were no|was no|not aware of any)\b[^.]{0,40}material weakness/i.test(s)) return false;
  if (/\b(has|have|had|was|were) (been )?(fully )?remediated\b/i.test(s)) return false;
  if (notEffective) return true;
  return /\b(identified|existed|exists|exist|there (is|was|were|are)|resulted in|due to|because of|has not been remediated|not yet been remediated|remain(s|ed)? unremediated|continue[sd]? to (have|exist))\b/i.test(s);
}

const OUTLOOK = /\b(expects?|expected|expecting|anticipates?|anticipated|outlook|guidance|forecasts?|forecasted)\b/i;
const BOILERPLATE = /forward-looking|safe harbor|words such as|such as ["“]|undue reliance|actual results (could|may)/i;

/** Sentences about what the company expects, from the MD&A. */
export function outlookSentences(paragraphs: readonly string[]): string[] {
  return dedupe(paragraphs.flatMap(sentences).filter((s) => s.length >= 60 && s.length <= 700 && OUTLOOK.test(s) && !BOILERPLATE.test(s)));
}

const LAWSUIT = /\b(lawsuits?|class actions?|putative class|complaints? (was|were) filed|filed (a|an|two|three|several) (complaint|lawsuit|suit|petition)s?|filed suit|derivative (action|suit|complaint)s?|qui tam|antitrust (suit|action|lawsuit)s?)\b/i;

/** Sentences that describe a lawsuit, from anywhere in the filing (Legal Proceedings and the notes). */
export function lawsuitSentences(paragraphs: readonly string[]): string[] {
  return dedupe(paragraphs.flatMap(sentences).filter((s) => s.length >= 60 && s.length <= 900 && LAWSUIT.test(s) && !/from time to time|in the ordinary course/i.test(s) && !HYPOTHETICAL.test(s)));
}

function dedupe(xs: string[]): string[] {
  const seen = new Set<string>();
  return xs.filter((x) => {
    const k = x.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

const numbers = (s: string) => (s.match(/\$?\d[\d,]*(\.\d+)?\s?(%|percent|million|billion)?/gi) ?? []).map((n) => n.replace(/\s+/g, "").toLowerCase()).sort().join("|");

/**
 * This filing's sentences against the previous one's: new ones, ones kept with other figures
 * (same words, different numbers), and ones no longer there. Alike is the filing reader's
 * measure for reworded risk titles.
 */
export function compareSentences(now: readonly string[], before: readonly string[]): SentenceDiff {
  const b = before.map((s) => ({ s, w: words(s) }));
  const matched = new Set<number>();
  const added: string[] = [];
  const changed: { now: string; before: string }[] = [];
  for (const s of now) {
    const w = words(s);
    let best = -1;
    let score = 0;
    b.forEach((x, i) => {
      const v = similarity(w, x.w);
      if (v > score) {
        score = v;
        best = i;
      }
    });
    if (best < 0 || score < REWORDED) {
      added.push(s);
      continue;
    }
    matched.add(best);
    if (numbers(s) !== numbers(b[best].s)) changed.push({ now: s, before: b[best].s });
  }
  const dropped = b.filter((_, i) => !matched.has(i)).map((x) => x.s);
  return { added: added.slice(0, MAX_SENTENCES), changed: changed.slice(0, MAX_SENTENCES), dropped: dropped.slice(0, MAX_SENTENCES) };
}

/** Everything the text says, for one filing against the same form before it. */
export function readText(doc: ReportText, prior: (ReportText & { accn: string; filed: string }) | null): TextResult {
  const all = doc.all.flatMap(sentences);
  const going = all.find(isGoingConcern) ?? null;
  const weak = all.find(isMaterialWeakness) ?? null;
  const outlook = prior && doc.mdna && prior.mdna ? compareSentences(outlookSentences(doc.mdna), outlookSentences(prior.mdna)) : null;
  const lawsuits = prior ? compareSentences(lawsuitSentences(doc.all), lawsuitSentences(prior.all)).added : null;
  const risks = prior && doc.risks && prior.risks ? compareRisks(doc.risks, prior.risks) : null;
  return {
    goingConcern: going && quote(going),
    materialWeakness: weak && quote(weak),
    prior: prior && { accn: prior.accn, filed: prior.filed },
    outlook,
    lawsuits,
    ...(doc.mdna ? {} : { noMdna: true }),
    ...(risks ? { risks: { added: risks.added.length, changed: risks.changed.length, removed: risks.removed.length } } : {}),
  };
}

export function textFlags(r: TextResult): WatchFlag[] {
  const out: WatchFlag[] = [];
  if (r.goingConcern) out.push({ kind: "goingConcern", quote: r.goingConcern });
  if (r.materialWeakness) out.push({ kind: "materialWeakness", quote: r.materialWeakness });
  return out;
}

/** The filing of the same form filed just before this one (amendments aside), for comparisons. */
export function priorOf(filings: readonly Filing[], f: Pick<Filing, "accn" | "form" | "filed">): Filing | null {
  return [...filings].filter((x) => x.form === f.form && x.accn !== f.accn && x.filed <= f.filed).sort((a, b) => (a.filed < b.filed ? 1 : -1))[0] ?? null;
}

// ---- What's new since the last check ------------------------------------------------------------

/** A key per card and per flag, so each is announced once: "card:<id>", "flag:<id>:<kind>". */
export function eventKeys(card: WatchCard): string[] {
  return [`card:${card.id}`, ...card.flags.map((f) => `flag:${card.id}:${f.kind}`)];
}

/** Severity order for a card's flags in a short message. */
export function sortFlags(flags: readonly WatchFlag[]): WatchFlag[] {
  return [...flags].sort((a, b) => FLAG_KINDS.indexOf(a.kind) - FLAG_KINDS.indexOf(b.kind));
}

export function sortCards(cards: WatchCard[]): WatchCard[] {
  return cards.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.id < b.id ? 1 : -1));
}
