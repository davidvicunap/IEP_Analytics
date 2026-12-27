// The desk's rules: which view an address opens, what a switch to another company keeps, which
// company comes next, and when a run of key presses has stopped. Pure (the address goes in as a
// string), so the page, the search, the command palette and the browser checks agree.
import { STATEMENT_ROWS, type Mode } from "./financialsView";
import { isMetric, isStatementLine, readLineId, readVs, writeVs, type ChartAsk, type LineId, type Per } from "./metricSeries";
import type { LineKey, StatementKey } from "./secFinancials";
import { AXIS_KINDS, type AxisKind } from "./segments";
import { docName, readDocName, readPlace, sharedSection, type DocName, type Place } from "./filingDoc";

export const TABS = ["chart", "numbers", "filings", "research"] as const;
export type Tab = (typeof TABS)[number];

export const STATEMENTS = ["income", "balance", "cashflow"] as const satisfies readonly StatementKey[];
/** Every view of Numbers, grouped as its menu lists them. */
export const NUMBER_GROUPS = [
  { key: "statements", views: [...STATEMENTS, "ratios"] },
  { key: "business", views: ["segments", "highlights", "management"] },
  { key: "valuation", views: ["comps", "history", "dcf"] },
  { key: "sideBySide", views: ["compare"] },
] as const;
export type NumberView = (typeof NUMBER_GROUPS)[number]["views"][number];
export const NUMBER_VIEWS: readonly NumberView[] = NUMBER_GROUPS.flatMap((g) => [...g.views] as NumberView[]);
export const FILING_VIEWS = ["watch", "filings", "insiders", "institutions"] as const;
export type FilingView = (typeof FILING_VIEWS)[number];

export type { Per };
export type Years = "5" | "10" | "all";

export interface DeskState {
  tab: Tab;
  numbers: NumberView;
  filings: FilingView;
  /** How the tables and their chart read: kept in the address, so the next company opens the same way. */
  per: Per;
  years: Years;
  mode: Mode;
  /** How the segments view breaks revenue down; null opens the first breakdown the company gives. */
  by: AxisKind | null;
  /** The line charted above the table, with the lines beside it. */
  chart: ChartAsk | null;
  /** The figure whose filing is beside it: a line, and how many periods back from the newest ("ttm": the last 12 months). */
  line: LineId | null;
  back: number | "ttm";
  /** The report open in the filing panel: one filing, or the newest of its kind. */
  doc: DocName | null;
  /** Where it is open: a section or a heading, or an exact place (a figure's cell, a paragraph). */
  section: string | null;
  at: Place | null;
  /** The company beside this one in Compare. */
  other: string | null;
  /** Words from the command box for a line of the segments view ("azure growth"), until it is found. */
  find: string | null;
}

const TICKER = /^[A-Z][A-Z.\-]{0,9}$/;
/** The page itself is the full list of filings. */
export const listsFilings = (s: Pick<DeskState, "tab" | "filings">): boolean => s.tab === "filings" && s.filings === "filings";

/** The statement a line belongs to. */
export const statementOf = (line: LineKey): StatementKey => STATEMENTS.find((s) => STATEMENT_ROWS[s].some((r) => r.key === line)) ?? "income";
/** The view whose table has a line. */
export const viewOf = (line: LineId): NumberView => (isStatementLine(line) ? statementOf(line) : isMetric(line) ? "ratios" : "segments");

/** How a table and its chart read. */
export type Reading = Pick<DeskState, "per" | "years" | "mode">;
const readingParams = (r: Partial<Reading>): [string, string][] => [
  ...(r.per && r.per !== "annual" ? [["per", r.per] as [string, string]] : []),
  ...(r.years && r.years !== "10" ? [["yrs", r.years] as [string, string]] : []),
  ...(r.mode && r.mode !== "values" ? [["as", r.mode] as [string, string]] : []),
];

/** A company's page with a line's table open, its chart above it and, if asked, one figure's filing beside it. */
export function numbersHref(symbol: string, at: { chart?: ChartAsk | null; line?: LineId; back?: number } & Partial<Reading>): string {
  const line = at.chart?.line ?? at.line;
  const p = new URLSearchParams([["tab", "numbers"], ["view", line ? viewOf(line) : "income"], ...readingParams(at)]);
  if (at.chart) {
    p.set("m", at.chart.line);
    const vs = writeVs(at.chart.vs);
    if (vs) p.set("vs", vs);
  }
  if (at.line) {
    p.set("line", at.line);
    if (at.back) p.set("back", String(at.back));
  }
  return `/stock/${encodeURIComponent(symbol)}?${p.toString()}`;
}

const has = <T extends string>(list: readonly T[], v: string | null | undefined): v is T => v != null && (list as readonly string[]).includes(v);

// Addresses from before the desk (bookmarks, shared links, alerts already delivered).
const OLD_TABS: Record<string, { tab: Tab; view?: string }> = {
  overview: { tab: "chart" },
  business: { tab: "numbers", view: "highlights" },
  fundamentals: { tab: "numbers", view: "highlights" },
  financials: { tab: "numbers", view: "income" },
  valuation: { tab: "numbers", view: "comps" },
  insiders: { tab: "filings", view: "insiders" },
  // The news view is gone: its SEC releases are in the filings list.
  news: { tab: "filings" },
};
const OLD_VIEWS: Record<string, string> = { statements: "income", summary: "highlights" };

/** The current form of an old address, or null when it is already current. */
export function modernSearch(search: string): string | null {
  const p = new URLSearchParams(search);
  const raw = p.get("tab");
  if (raw === "chart") {
    p.delete("tab");
    return p.toString();
  }
  const old = raw ? OLD_TABS[raw] : undefined;
  if (!old) return null;
  if (old.tab === "chart") p.delete("tab");
  else p.set("tab", old.tab);
  const asked = OLD_VIEWS[p.get("view") ?? ""] ?? p.get("view");
  const view = old.tab === "numbers" && has(NUMBER_VIEWS, asked) ? asked : old.view;
  if (view) p.set("view", view);
  else p.delete("view");
  return p.toString();
}

/** What an address shows. Anything unknown falls back to the default. */
export function readDesk(search: string): DeskState {
  const p = new URLSearchParams(modernSearch(search) ?? search);
  const tab = p.get("tab");
  const view = OLD_VIEWS[p.get("view") ?? ""] ?? p.get("view");
  const years = p.get("yrs");
  const mode = p.get("as");
  const line = readLineId(p.get("line"));
  const charted = readLineId(p.get("m"));
  const per = p.get("per");
  const by = p.get("by");
  const back = p.get("back");
  const doc = p.get("doc");
  const section = p.get("s");
  const other = p.get("with")?.trim().toUpperCase() ?? null;
  return {
    tab: has(TABS, tab) ? tab : "chart",
    numbers: has(NUMBER_VIEWS, view) ? view : "income",
    filings: has(FILING_VIEWS, view) ? view : "watch",
    per: per === "quarterly" || per === "ttm" ? per : "annual",
    years: years === "5" || years === "all" ? years : "10",
    mode: mode === "common" || mode === "growth" ? mode : "values",
    by: has(AXIS_KINDS, by) ? by : null,
    chart: charted && { line: charted, vs: readVs(p.get("vs")) },
    line,
    back: back === "ttm" ? "ttm" : back && /^\d{1,3}$/.test(back) ? Number(back) : 0,
    doc: readDocName(doc),
    section: section && /^[\w.-]{1,40}$/.test(section) ? section : null,
    at: readPlace(p.get("at")),
    other: other && TICKER.test(other) ? other : null,
    find: p.get("find")?.trim().slice(0, 80) || null,
  };
}

const KEPT = ["tab", "view", "per", "yrs", "as", "by", "with"] as const;

/**
 * What stays when the company changes: the view, how it reads, the line charted with the companies
 * beside it, the figure picked (the same line, the same number of periods back). A segment or a
 * figure of the company's own words has no counterpart in the next one. A report open in the panel
 * becomes the next company's newest of the same kind, at the same section; anything else that
 * belongs to one company is dropped.
 */
export function carried(search: string, next: string | null = null): string {
  const from = new URLSearchParams(modernSearch(search) ?? search);
  const to = new URLSearchParams();
  for (const k of KEPT) {
    const v = from.get(k);
    if (v) to.set(k, v);
  }
  const line = readLineId(from.get("line"));
  if (line && isMetric(line)) {
    to.set("line", line);
    const back = from.get("back");
    if (back) to.set("back", back);
  }
  const charted = readLineId(from.get("m"));
  if (charted && isMetric(charted)) {
    to.set("m", charted);
    // The company now on the page isn't beside itself, nor are another company's own lines kept without it.
    const vs = writeVs(readVs(from.get("vs")).map((v) => (v && v.symbol !== next && (!v.line || isMetric(v.line)) ? v : null)));
    if (vs) to.set("vs", vs);
  }
  // An address without a kind is from when only 10-Ks opened here.
  const doc = readDocName(from.get("doc"));
  if (doc) to.set("doc", docName({ kind: doc.kind ?? "10-K", accn: null }));
  const section = sharedSection(from.get("s"));
  if (section) to.set("s", section);
  return to.toString();
}

const STOCK_PATH = /^\/stock\/([^/]+)(\/report)?\/?$/;

/** The company a path shows, if it is a stock page. */
export function symbolOf(path: string): string | null {
  const m = path.match(STOCK_PATH);
  return m ? decodeURIComponent(m[1]).toUpperCase() : null;
}

/** Where `symbol` opens from here: in the same view when a company is already on screen. */
export function switchHref(symbol: string, path = "", search = ""): string {
  const m = path.match(STOCK_PATH);
  const qs = m ? carried(search, symbol) : "";
  return `/stock/${encodeURIComponent(symbol)}${m?.[2] ?? ""}${qs ? `?${qs}` : ""}`;
}

/** The company after (or before) `current`; the ends hold. From one outside the list, the first. */
export function neighbor(list: string[], current: string | null, by: 1 | -1): string | null {
  if (list.length === 0) return null;
  const i = current === null ? -1 : list.indexOf(current);
  if (i < 0) return list[0];
  return list[i + by] ?? null;
}

/** How many recently viewed companies the list shows below yours. */
export const RECENT_SHOWN = 5;

/**
 * The companies you viewed that aren't in your list. The order holds while you move through
 * them: `shown` keeps its places, and a company opened now joins at the top.
 */
export function recentRows(shown: string[], viewed: string[], yours: string[], current: string | null): string[] {
  const mine = new Set(yours);
  const base = (shown.length ? shown : viewed).filter((s) => !mine.has(s));
  const rows = current && !mine.has(current) && !base.includes(current) ? [current, ...base] : base;
  const top = rows.slice(0, RECENT_SHOWN);
  return current && rows.includes(current) && !top.includes(current) ? [...top.slice(0, -1), current] : top;
}

/** A pause this long after the last key press opens the company. */
export const SETTLE_MS = 300;

/**
 * Moving through companies with the keyboard: each press moves the highlight at once, and only
 * the company you stop on is opened, so running down the list spends no price calls.
 */
export function createStepper(open: (symbol: string) => void, ms = SETTLE_MS) {
  let pending: string | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    /** Moves the highlight; null at the end of the list. */
    step(list: string[], current: string | null, by: 1 | -1): string | null {
      const next = neighbor(list, pending ?? current, by);
      if (next === null) return null;
      clearTimeout(timer);
      pending = next;
      timer = setTimeout(() => {
        pending = null;
        if (next !== current) open(next);
      }, ms);
      return next;
    },
    /** Forgets a move under way (a company was opened another way, or the list is gone). */
    cancel() {
      clearTimeout(timer);
      pending = null;
    },
    get pending() {
      return pending;
    },
  };
}

/** A finger's travel read as a move between companies: far enough, fast enough, and clearly sideways. */
export function swipeStep(dx: number, dy: number, ms: number): 1 | -1 | null {
  if (ms > 700 || Math.abs(dx) < 64 || Math.abs(dx) < 2 * Math.abs(dy)) return null;
  return dx < 0 ? 1 : -1;
}
