// The desk's rules: which view an address opens, what a switch to another company keeps, which
// company comes next, and when a run of key presses has stopped. Pure (the address goes in as a
// string), so the page, the search, the command palette and the browser checks agree.
import { STATEMENT_ROWS, type Mode } from "./financialsView";
import type { LineKey, StatementKey } from "./secFinancials";
import { docName, readDocName, readPlace, sharedSection, type DocName, type Place } from "./filingDoc";

export const TABS = ["chart", "numbers", "filings", "research"] as const;
export type Tab = (typeof TABS)[number];

export const STATEMENTS = ["income", "balance", "cashflow"] as const satisfies readonly StatementKey[];
/** Every view of Numbers, grouped as its menu lists them. */
export const NUMBER_GROUPS = [
  { key: "statements", views: STATEMENTS },
  { key: "business", views: ["highlights", "management"] },
  { key: "valuation", views: ["comps", "history", "dcf"] },
  { key: "sideBySide", views: ["compare"] },
] as const;
export type NumberView = (typeof NUMBER_GROUPS)[number]["views"][number];
export const NUMBER_VIEWS: readonly NumberView[] = NUMBER_GROUPS.flatMap((g) => [...g.views] as NumberView[]);
export const FILING_VIEWS = ["watch", "filings", "insiders", "institutions"] as const;
export type FilingView = (typeof FILING_VIEWS)[number];

export type Per = "annual" | "quarterly";
export type Years = "5" | "10" | "all";

export interface DeskState {
  tab: Tab;
  numbers: NumberView;
  filings: FilingView;
  /** How the statements read: kept in the address, so the next company opens the same way. */
  per: Per;
  years: Years;
  mode: Mode;
  /** The figure whose filing is beside it: a statement line, and how many periods back from the newest ("ttm": the last 12 months). */
  line: LineKey | null;
  back: number | "ttm";
  /** The report open in the filing panel: one filing, or the newest of its kind. */
  doc: DocName | null;
  /** Where it is open: a section or a heading, or an exact place (a figure's cell, a paragraph). */
  section: string | null;
  at: Place | null;
  /** The company beside this one in Compare. */
  other: string | null;
}

const TICKER = /^[A-Z][A-Z.\-]{0,9}$/;
const LINE_KEYS = new Set<string>(Object.values(STATEMENT_ROWS).flatMap((rows) => rows.map((r) => r.key)));
/** The page itself is the full list of filings. */
export const listsFilings = (s: Pick<DeskState, "tab" | "filings">): boolean => s.tab === "filings" && s.filings === "filings";

/** The statement a line belongs to. */
export const statementOf = (line: LineKey): StatementKey => STATEMENTS.find((s) => STATEMENT_ROWS[s].some((r) => r.key === line)) ?? "income";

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
  const line = p.get("line");
  const back = p.get("back");
  const doc = p.get("doc");
  const section = p.get("s");
  const other = p.get("with")?.trim().toUpperCase() ?? null;
  return {
    tab: has(TABS, tab) ? tab : "chart",
    numbers: has(NUMBER_VIEWS, view) ? view : "income",
    filings: has(FILING_VIEWS, view) ? view : "watch",
    per: p.get("per") === "quarterly" ? "quarterly" : "annual",
    years: years === "5" || years === "all" ? years : "10",
    mode: mode === "common" || mode === "growth" ? mode : "values",
    line: line && LINE_KEYS.has(line) ? (line as LineKey) : null,
    back: back === "ttm" ? "ttm" : back && /^\d{1,3}$/.test(back) ? Number(back) : 0,
    doc: readDocName(doc),
    section: section && /^[\w.-]{1,40}$/.test(section) ? section : null,
    at: readPlace(p.get("at")),
    other: other && TICKER.test(other) ? other : null,
  };
}

const KEPT = ["tab", "view", "per", "yrs", "as", "line", "back", "with"] as const;

/**
 * What stays when the company changes: the view, how it reads, the figure picked (the same line,
 * the same number of periods back). A report open in the panel becomes the next company's newest
 * of the same kind, at the same section; anything else that belongs to one company is dropped.
 */
export function carried(search: string): string {
  const from = new URLSearchParams(modernSearch(search) ?? search);
  const to = new URLSearchParams();
  for (const k of KEPT) {
    const v = from.get(k);
    if (v) to.set(k, v);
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
  const qs = m ? carried(search) : "";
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
