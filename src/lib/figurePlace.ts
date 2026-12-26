// From a figure in the statements to its place in the filing, and what management said about it.
// Filings since 2019 or so tag every figure (concept and period), so the place is exact; older
// ones are searched for the number as printed, on a row that names the line. Pure and small:
// it runs in the browser on the stored report (filingDoc.ts).
import { cellText, endOf, type DocBlock, type FilingDoc, type Place } from "./filingDoc";
import type { Cell, LineKey } from "./secFinancials";

/** How filings name each line: for the number's row in an untagged filing, and for management's sentences about it. */
export const LINE_WORDS: Record<LineKey, RegExp> = {
  revenue: /\b((net )?(operating )?revenues?|net sales|sales(?! (and marketing|volume|mix)))\b/i,
  costOfRevenue: /\bcosts? (of|and) (revenues?|(goods|products?|services?)( and services?)? sold|(net |product )?sales|products?|services?)\b/i,
  grossProfit: /\bgross (profit|margin)\b/i,
  researchDevelopment: /\bresearch(,| and) (development|engineering)\b|\bR&D\b/i,
  sga: /\b(selling(,| and) (general|marketing)|general and administrative|SG&A|sales and marketing)\b/i,
  operatingIncome: /\b(operating (income|profit|loss)|(income|loss|earnings) from operations)\b/i,
  interestExpense: /\binterest (expense|and debt expense)\b/i,
  pretaxIncome: /\b(income|earnings|loss|profit)( \(loss\))?( from continuing operations)? before\b/i,
  incomeTax: /\b((provision|benefit)[^.]{0,20} for (income )?taxes|income tax(es)?( expense)?|effective tax rate)\b/i,
  netIncome: /\bnet (income|earnings|loss)\b/i,
  epsDiluted: /\b(diluted|(earnings|income|loss)( \(loss\))? per (common )?share|EPS)\b/i,
  dilutedShares: /\bdiluted\b/i,
  cash: /\bcash and cash equivalents\b/i,
  shortTermInvestments: /\b(short-term investments|marketable securities)\b/i,
  receivables: /\b(accounts|trade)( and [a-z ]+)? receivables?\b/i,
  inventory: /\binventor(y|ies)\b/i,
  currentAssets: /\btotal current assets\b/i,
  ppe: /\bproperty(,| and)( plant,?)?( and)? ?equipment\b/i,
  totalAssets: /\btotal assets\b/i,
  currentLiabilities: /\btotal current liabilities\b/i,
  totalLiabilities: /\btotal liabilities\b/i,
  currentDebt: /\b(current (portion|maturities) of|short-term) [a-z -]*(debt|borrowings|notes)\b|\bcommercial paper\b/i,
  longTermDebt: /\b(long-term debt|notes payable|senior notes)\b/i,
  retainedEarnings: /\b(retained earnings|accumulated deficit|reinvested earnings)\b/i,
  equity: /\btotal [a-z’' -]*equity\b|\b(share|stock)(holders|owners)[’']? equity\b/i,
  operatingCashFlow: /\bcash (flows? )?((provided|generated|used)( by| in| from|\W+used in\W+)*|from) ?(\(used in\) )?operat(ing activities|ions)\b|\bcash from operations\b|\boperating cash flows?\b/i,
  depreciation: /\bdepreciation\b/i,
  stockComp: /\b(stock|share)-based compensation\b/i,
  capex: /\b(capital expenditures?|(purchases?|additions?|acquisitions?|payments?)[a-z ]* (of|to|for) (property|equipment)|(property|equipment)[a-z, ]* (acquired|purchased))\b/i,
  freeCashFlow: /\bfree cash flow\b/i,
  acquisitions: /\bacquisitions?\b/i,
  dividendsPaid: /\bdividends?\b/i,
  buybacks: /\b(repurchase[sd]?|buybacks?|treasury)\b/i,
  debtIssued: /\b(proceeds from|issu(ance|ed)|borrow)[a-z ,-]*(debt|notes|borrowings)\b/i,
  debtRepaid: /\b(repayments?|repaid|payments?|redemption)[a-z ,-]*(debt|notes|borrowings)\b/i,
};

const DAY = 86_400_000;
const apart = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / DAY;
const length = (start: string | null, end: string) => (start ? Math.round((Date.parse(end) - Date.parse(start)) / DAY) : 0);

/** `exact`: that figure, for that period. `span`: the filing reports it over a longer stretch (the year, or the year to date) and ours is worked out from it. `printed`: found by the number, in a filing without tags. */
export type PlaceHow = "exact" | "span" | "printed";
export interface FigurePlace extends Place {
  how: PlaceHow;
  /** The number at that place, in units. */
  value: number;
  /** The span it covers when it isn't the one asked for, in days. */
  days: number | null;
  /** The same figure a year before, when the filing prints it: what management compares it with. */
  before: number | null;
}

export interface Asked {
  line: LineKey;
  cell: Pick<Cell, "value" | "concept" | "splitAdjusted">;
  start?: string;
  end: string;
}

/** Restated for a split after the filing: what the filing itself says. */
const asFiled = (a: Asked): number | null => {
  const { value, splitAdjusted: k } = a.cell;
  if (value === null || !k) return value;
  return a.line === "dilutedShares" ? value / k : value * k;
};

const same = (a: number, b: number) => a === b || Math.abs(a - b) <= Math.abs(b) * 1e-6;

/** Where a figure is in a report: a place per tag it is made of (two when we add two lines). Empty when it isn't there. */
export function findFigure(doc: FilingDoc, asked: Asked): FigurePlace[] {
  const concepts = asked.cell.concept?.split(" + ") ?? [];
  const value = asFiled(asked);
  const wanted = asked.start ? length(asked.start, asked.end) : null;
  const places = concepts.map((concept): FigurePlace | null => {
    let best: { p: FigurePlace; score: number } | null = null;
    for (const [c, period, v, block, x, y] of doc.facts) {
      if (c !== concept) continue;
      const [start, end] = doc.periods[period];
      if (apart(end, asked.end) > 3) continue;
      const days = length(start, end);
      const fits = start === null || wanted === null || Math.abs(days - wanted) <= 16;
      const table = doc.blocks[block].k === "grid";
      // The figure itself first, then its period, then a table (the statements come before the notes).
      const score = (fits ? 4 : 0) + (value !== null && concepts.length === 1 && same(v, value) ? 2 : 0) + (table ? 1 : 0) - (fits ? 0 : days / 10_000);
      if (!best || score > best.score) best = { score, p: { block, row: table ? x : null, cell: table ? y : null, how: fits ? "exact" : "span", value: v, days: fits ? null : days, before: null } };
    }
    return best ? { ...best.p, before: yearBefore(doc, concept, best.p) } : null;
  });
  const found = places.filter((p): p is FigurePlace => p !== null);
  if (found.length || doc.facts.length > 0 || value === null) return found;
  const printed = printedPlace(doc, asked.line, value);
  return printed ? [printed] : [];
}

/** The same tag over the same length of time, a year earlier. */
function yearBefore(doc: FilingDoc, concept: string, p: FigurePlace): number | null {
  const at = doc.facts.find(([c, , v, b, x, y]) => c === concept && v === p.value && b === p.block && (p.row === null || (x === p.row && y === p.cell)));
  if (!at) return null;
  const [start, end] = doc.periods[at[1]];
  for (const [c, period, v] of doc.facts) {
    if (c !== concept) continue;
    const [s, e] = doc.periods[period];
    const gap = (Date.parse(end) - Date.parse(e)) / DAY;
    if (gap > 340 && gap < 390 && Math.abs(length(start, end) - length(s, e)) <= 16) return v;
  }
  return null;
}

const group = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 0 });

/** Without tags: the number as the filing would print it (in units, thousands or millions), on a row that names the line. */
export function printedPlace(doc: Pick<FilingDoc, "blocks" | "outline">, line: LineKey, value: number): FigurePlace | null {
  const perShare = line === "epsDiluted";
  const abs = Math.abs(value);
  const forms = new Set(perShare ? [abs.toFixed(2)] : [1e6, 1e3, 1].map((s) => abs / s).filter((n) => n >= 10 && Math.abs(n - Math.round(n)) < 1e-6).map(group));
  if (!forms.size) return null;
  const words = LINE_WORDS[line];
  const from = doc.outline.find((o) => o.k === "statements")?.b ?? 0;
  const look = (a: number, b: number): FigurePlace | null => {
    for (let i = a; i < b; i++) {
      const block = doc.blocks[i];
      if (block.k !== "grid") continue;
      for (let r = 0; r < block.r.length; r++) {
        const cells = block.r[r].c;
        const at = cells.findIndex((c, k) => k > 0 && forms.has(c[0].replace(/[\s$€£()]/g, "")));
        if (at > 0 && words.test(cells[0][0])) return { block: i, row: r, cell: at, how: "printed", value, days: null, before: null };
      }
    }
    return null;
  };
  return look(from, doc.blocks.length) ?? look(0, from);
}

/** Where a figure's statement starts, when the figure itself isn't found: the statements section. */
export const statementsPlace = (doc: Pick<FilingDoc, "outline">): Place | null => {
  const o = doc.outline.find((x) => x.k === "statements") ?? doc.outline.find((x) => x.k === "annualReport");
  return o ? { block: o.b, row: null, cell: null } : null;
};

/**
 * What to show of a table around a figure: the rows that name its columns, then the figure's
 * with its neighbours. Several rows (two lines we add up) are shown on their own.
 */
export function excerpt(block: DocBlock, at: readonly number[], around = 2): number[] {
  if (block.k !== "grid") return [];
  const data = firstData(block);
  const rows = new Set(block.r.map((_, i) => i).filter((i) => i < data && block.r[i].c.some((c) => c[1] > 0)));
  const reach = at.length > 1 ? 0 : around;
  for (const r of at) for (let i = Math.max(data, r - reach); i <= Math.min(block.r.length - 1, r + reach); i++) rows.add(i);
  return [...rows].sort((x, y) => x - y);
}

const YEARLIKE = /^(19|20)\d\d$|\b(19|20)\d\d$/;
const NUMBER = /^[-−(]?[$€£]?\(?[\d,]*\.?\d+\)?%?\)?$|^[—–-]$/;
/** A cell that is a figure (or a dash standing for none). */
export const isNumber = (t: string) => NUMBER.test(t.replace(/\s/g, "")) && !YEARLIKE.test(t);

/** The first row of figures: the ones above it name the columns. */
export function firstData(block: Extract<DocBlock, { k: "grid" }>): number {
  const i = block.r.findIndex((r) => r.c.length > 1 && r.c[0][1] === 0 && r.c.slice(1).some((c) => isNumber(c[0])));
  if (i <= 0) return Math.max(0, i);
  // "Revenue:" right above the first figures is a heading of the rows, not of the columns.
  let k = i;
  while (k > 0 && block.r[k - 1].c.length === 1 && block.r[k - 1].c[0][1] === 0 && block.r[k - 1].c[0].length === 2 && k - 1 > 0 && block.r.slice(0, k - 1).some((r) => r.c.some((c) => c[1] > 0))) k--;
  return k;
}

// ---- What management said ---------------------------------------------------------------------

export interface Said {
  t: string;
  block: number;
}

const MOVED = /\b(increas|decreas|grew|grow|declin|higher|lower|rose|fell|improv|expand|reduc|unchanged|flat\b)/i;
const WHY = /\b(driven|due to|primarily|reflect|as a result|attributable|offset|because|resulting from|mainly|partially|led by)\b/i;
const HAS_FIGURE = /\$\s?\d|\d\s?%|\d (million|billion|percent|points)/i;
const FORWARD = /\b(expects?|anticipates?|may|could|would|estimat|forward-looking|critical accounting)\b/i;

/** Sentences of a paragraph (a full stop, then a capital). Written without look-behind: Safari 15 can't read it. */
function split(t: string): string[] {
  const out: string[] = [];
  let from = 0;
  for (const m of t.matchAll(/[.;!?][”")]?\s+(?=[A-Z“"(])/g)) {
    const end = m.index + m[0].trimEnd().length;
    // "U.S. dollar", "No. 5", "Inc. (the…": not the end of a sentence.
    if (/\b(U\.S|Inc|Corp|Co|Ltd|No|Mr|Ms|Dr|vs|St)\.$/.test(t.slice(from, end))) continue;
    out.push(t.slice(from, end));
    from = m.index + m[0].length;
  }
  out.push(t.slice(from));
  return out.map((s) => s.replace(/^[•·▪■\s–-]+/, "").trim()).filter(Boolean);
}

/** The figure and the one it is compared with, to tell a sentence about the whole company from one about a segment. */
export interface Moved {
  now: number;
  before: number | null;
}

const UNITS: Record<string, number> = { thousand: 1e3, million: 1e6, billion: 1e9, trillion: 1e12 };
const close = (a: number, b: number, by: number) => Math.abs(a - Math.abs(b)) <= by;

/** Whether the amounts in a sentence are this figure's: its size, the one before, or the change between them. Null when it has none, or nothing to check with. */
function agrees(s: string, m: Moved | null, opens: boolean): boolean | null {
  if (!m || m.before === null) return null;
  const by = m.now - m.before;
  const pct = m.before ? (by / Math.abs(m.before)) * 100 : null;
  let any = false;
  for (const x of s.matchAll(/\$\s?([\d,]+(?:\.\d+)?)\s*(thousand|million|billion|trillion)/gi)) {
    any = true;
    const v = Number(x[1].replace(/,/g, "")) * UNITS[x[2].toLowerCase()];
    // Half of the last digit printed: "$50.1 billion" stands for 50.05 to 50.15.
    const slack = (UNITS[x[2].toLowerCase()] / 10 ** (x[1].split(".")[1]?.length ?? 0)) * 0.6;
    if ([m.now, m.before, by].some((y) => close(v, y, slack))) return true;
  }
  for (const x of s.matchAll(/(\d+(?:\.\d+)?)\s?%/g)) {
    any = true;
    // A percentage alone can be a coincidence: only for a sentence that opens with the line.
    if (opens && pct !== null && close(Number(x[1]), Math.abs(pct), x[1].includes(".") ? 0.06 : 0.6)) return true;
  }
  return any ? false : null;
}

/** How much a sentence is about the line: it opens with it, says how it moved, by how much, and why. */
function weight(s: string, line: LineKey, moved: Moved | null): number {
  const at = LINE_WORDS[line].exec(s);
  if (!at || s.length < 40 || s.length > 620 || !/^[A-Z“"\d(]/.test(s) || !MOVED.test(s)) return 0;
  const lead = s.slice(0, at.index).replace(/^(our|total|consolidated|the company[’']s|company|net|overall|the)\b\s*/gi, "").trim();
  const ours = agrees(s, moved, lead.length === 0);
  if (ours === false) return 0; // another period, or one segment
  return (lead.length === 0 ? 4 : lead.length < 25 ? 1 : 0) + (HAS_FIGURE.test(s) ? 2 : 0) + (WHY.test(s) ? 2 : 0) + (ours ? 4 : 0) - (FORWARD.test(s) ? 3 : 0);
}

/** What the filing's discussion says about a line: at most `max` sentences, the most to the point, in the order they appear. */
export function saidAbout(doc: FilingDoc, line: LineKey, moved: Moved | null = null, max = 2): Said[] {
  const section = doc.outline.find((o) => o.k === "mdna");
  if (!section) return [];
  const found: { t: string; block: number; w: number }[] = [];
  const end = endOf(doc, section);
  for (let i = section.b; i < end; i++) {
    const b = doc.blocks[i];
    if (b.k !== "p" || b.e || !LINE_WORDS[line].test(b.t)) continue;
    for (const t of split(b.t)) {
      const w = weight(t, line, moved);
      if (w >= 6 && !found.some((f) => f.t === t)) found.push({ t, block: i, w });
    }
  }
  return found
    .sort((a, b) => b.w - a.w || a.block - b.block)
    .slice(0, max)
    .sort((a, b) => a.block - b.block)
    .map(({ t, block }) => ({ t, block }));
}

/** The label of a table row, for reading a place aloud. */
export const rowLabel = (doc: Pick<FilingDoc, "blocks">, p: Place): string | null => {
  const b = doc.blocks[p.block];
  if (!b) return null;
  if (b.k === "p") return b.t;
  const r = p.row === null ? null : b.r[p.row];
  return r ? (r.c[0]?.[1] === 0 ? r.c[0][0] : cellText(r)) : null;
};
