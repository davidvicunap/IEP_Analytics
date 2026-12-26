// Figures a company gives in words: "Azure and other cloud services revenue increased 41%", "Data
// Center revenue was $107.6 billion, up 110% from a year ago". They are in the text of its 10-Ks,
// 10-Qs and year-end press releases and in no tag, so the sentence is the source: every figure
// keeps it, with its place in the report. Pure; the caller reads the reports (companyKpisData.ts).
//
// What is read, by rule and never guessed:
//  - Sentences that name something, say it rose, fell or stayed even on the year before, and give
//    the percentage; and the amount, when the same sentence gives it.
//  - Rows of a table that counts things ("Medicare Advantage | 8,445 | 7,845 | 8%": people, stores,
//    subscribers; never dollars, which are tagged), when the row's own arithmetic confirms its change.
//  - Only the report's own quarter (or year): running totals, changes on the quarter before and
//    lists that end in "respectively" are left out.
//  - Not the lines of the financial statements (revenue, operating income…) or costs: those have
//    their own exact figures, and here they are often one segment's.
//  - A name given two different changes in one report says nothing about which is meant: left out,
//    unless a 10-Q goes through the same names twice, for its quarter and then for the year to date.
// A line is a name that repeats across reports. When a company renames it the line goes on, with a
// break that says so.
import { endOf, type DocBlock, type FilingDoc } from "./filingDoc";
import type { HistoryPeriod, LinePoint, LineView } from "./segmentHistory";
import type { FilingRef } from "./segments";

/** Raised when the rules read a report differently: kept figures made by older ones are read again. */
export const KPI_VERSION = 1;

export type KpiMeasure = "growth" | "amount";
export interface KpiFact {
  /** The name as the company writes it. */
  n: string;
  /** The name it says it had before. */
  was?: string;
  m: KpiMeasure;
  /** pct as a fraction; usd in dollars; count in units. */
  u: "pct" | "usd" | "count";
  v: number;
  /** The block it is in, and the sentence. */
  b: number;
  q: string;
}
export interface KpiFacts extends FilingRef {
  v: number;
  /** The report's own period: a quarter or a fiscal year. */
  p: "Q" | "Y";
  rows: KpiFact[];
}

const UP = String.raw`increased|grew|rose|improved|expanded|(?:was|were|is|are) up|up|increase|growth`;
const DOWN = String.raw`decreased|declined|fell|contracted|(?:was|were|is|are) down|down|decrease|decline`;
const MONEY = String.raw`\$\s?[\d,]+(?:\.\d+)?(?:\s(?:thousand|million|billion|trillion))?`;
const COUNT = String.raw`[\d,]+(?:\.\d+)?\s(?:thousand|million|billion|trillion)`;
const PCT = String.raw`(\d{1,4}(?:\.\d+)?)\s?%`;
const VERB = new RegExp(String.raw`\b(?:${UP}|${DOWN})\b`, "i");

/** "X increased [by] [$1.2 billion, or] 12%". */
const MOVED = new RegExp(String.raw`^(.{3,110}?)\s(${UP}|${DOWN})(?:\sby)?(?:\sapproximately)?\s(?:${MONEY},?\sor\s|${MONEY},\s)?${PCT}`, "i");
/** "X was $1.2 billion, up 12% [from a year ago]", "X was $5 million in 2025, compared to $4 million in 2024, an increase of $1 million, or 25%". */
const LEVEL = new RegExp(String.raw`^(.{3,110}?)\s(?:was|were|of|totaled|reached)\s(?:a record\s|approximately\s)?(${MONEY}|${COUNT})\b(.*)$`, "i");
const CHANGE = new RegExp(String.raw`(?:^|[\s,(])(?:an?\s|and\s|or\s)?(${UP}|${DOWN})(?:\sof)?(?:\sby)?\s(?:${MONEY},?\sor\s)?${PCT}`, "i");
const EVEN = /^(.{3,110}?)\s(?:was|were|remained)\s(?:even|flat|unchanged)\b/i;

/** On the quarter before, not the year before. */
const SEQUENTIAL = /^\W*(sequentially|from (the )?(prior|previous|preceding|first|second|third|fourth|last) quarter|from Q\d|quarter[- ]over[- ]quarter|QoQ|\(?in constant)/i;
const TO_DATE = /\b(six|nine|twelve)[- ]months?\b|\byear[- ]to[- ]date\b|\bfirst (half|six months|nine months)\b|\bYTD\b/i;
const QUARTER = /\bthree[- ]months?\b|\b(first|second|third|fourth)[- ]quarter\b|\bquarterly\b/i;

/** The statements' own lines, whatever stands before them: they have exact figures of their own. */
const STATEMENT =
  /^(total |net |consolidated |our |company |worldwide |quarterly |consolidated |interest |equity |services? |products? |gaap |non-gaap |diluted |basic |adjusted |cash |other |operating |gross |reported |comparable |currency[- ]neutral |organic )*(revenues?|sales|operating revenues?|income|profit|margins?|margin percentage|earnings( per share)?|eps|loss|(income|earnings) from operations|earnings per common share|income before .*|assets|equity|liabilities|debt|inventor(y|ies)|receivables?|capital expenditures|free cash flow|cash flows?.*|cash (provided|used).*|shares.*|headcount|tax rate)$/i;
const COST = /\b(expenses?|costs?|tax(es)?|depreciation|amortization|compensation|provision|charges?|impairment|impact|write-?offs?|dividends?|repurchases?|yield|(net )?cash (provided|used)|decrease|increase|growth|decline|exchange rates?|foreign currency|gains?|loss(es)?|net (income|earnings))\b/i;
const NOT_A_NAME = /^(this|these|those|such|it|its|they|we|which|that|there|the (increase|decrease|growth|decline|change)|as|if|while|although|because|since|when|partially|primarily|both|each|other|and|or|but|compared|driven|excluding|including|offset|results?|also)\b|\b(we|which|because|driven by|due to|compared|offset|reflect\w*|includ\w*|expect\w*|resulted|respectively|that|if|would|could|may|will)\b/i;

const SCALE: Record<string, number> = { thousand: 1e3, million: 1e6, billion: 1e9, trillion: 1e12 };
function amount(s: string): number | null {
  const m = /([\d,]+(?:\.\d+)?)(?:\s(thousand|million|billion|trillion))?/i.exec(s);
  return m ? Number(m[1].replace(/,/g, "")) * (SCALE[m[2]?.toLowerCase() ?? ""] ?? 1) : null;
}
const signOf = (verb: string) => (new RegExp(`^(?:${DOWN})$`, "i").test(verb) ? -1 : 1);
const digits = (s: string) => Math.round(Number(s) * 1e4) / 1e6;

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The name a sentence starts with, without its bullet, its dates and "our"; null when it doesn't name one thing. */
export function kpiName(raw: string): { name: string; was?: string } | null {
  let s = raw.replace(/[​ ]/g, " ").replace(/^[\s•·●▪◦–—*-]+/, "").replace(/\s+/g, " ").trim();
  let was: string | undefined;
  s = s.replace(/\s*\(formerly (?:known as )?([^)]{3,80})\)/i, (_, f: string) => ((was = f.trim()), ""));
  s = s.replace(/\s*\([^)]*\)/g, "").replace(/[“”"]/g, "").replace(/^\d+\s?(?=[A-Z])/, "");
  const time = /^(in|for|during) (the )?((first|second|third|fourth|full|current)[- ])?(quarter|year|fiscal|three months|\d{4})[^,]{0,60}, /i;
  s = s.replace(time, "").replace(/^the (firm|company)[’']s? /i, "").replace(/^((first|second|third|fourth)[- ]quarter|fiscal (year )?\d{4}|quarterly|record) ((quarterly|record) )?/i, "").replace(/ (for|in) (the )?((first|second|third|fourth|current) quarter|quarter|three months|fiscal( year)?|year|\d{4}).*$/i, "");
  // "In Latin America, unit case volume" is the same figure as "Unit case volume in Latin America".
  const place = /^In ([A-Z][^,]{2,40}), (?=[a-z])(.+)$/.exec(s);
  if (place) s = `${place[2]} in ${place[1]}`;
  s = s.replace(/^(our|the|total company|worldwide|overall) /i, "").replace(/ for (?=[A-Z])/, " in ").replace(/[,\s]+$/, "");
  const words = s.split(" ");
  if (words.length > 11 || s.length < 4 || !/[a-z]/i.test(s) || /[,:;$%]/.test(s)) return null;
  if (NOT_A_NAME.test(s) || (STATEMENT.test(s) && !/^net interest income$/i.test(s)) || COST.test(s) || VERB.test(s)) return null;
  return { name: capital(s), ...(was ? { was } : {}) };
}

export const slugOf = (name: string) =>
  name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 70);

/** Sentences of a paragraph; abbreviations don't end one. */
export const sentencesOf = (t: string): string[] =>
  t
    .replace(/\b(U\.S|Inc|Corp|vs|No|Co|Ltd)\.\s/g, "$1.\u0001")
    .split(/(?<=[.;])\s+(?=[A-Z•–(])|\s+(?=[•●▪]\s?[A-Z])/)
    .map((s) => s.replace(/\u0001/g, " ").trim());

/** What one sentence says of one thing: its change on the year before, and its level when given. */
export function readSentence(s: string): Omit<KpiFact, "b">[] {
  if (s.length < 15 || s.length > 900 || /\brespectively\b/i.test(s)) return [];
  const q = s.replace(/^[\s•·●▪–—-]+/, "");
  const out: Omit<KpiFact, "b">[] = [];
  const fact = (raw: string, growth: number | null, level: string | null) => {
    const name = kpiName(raw);
    if (!name || growth === null) return;
    const base = { n: name.name, ...(name.was ? { was: name.was } : {}), q };
    out.push({ ...base, m: "growth", u: "pct", v: growth });
    const v = level ? amount(level) : null;
    if (v !== null) out.push({ ...base, m: "amount", u: level!.includes("$") ? "usd" : "count", v });
  };
  const level = LEVEL.exec(q);
  if (level && !VERB.test(level[1])) {
    // The change on the year before, among the ones it gives ("up 21% sequentially and up 110% from a year ago").
    let rest = level[3];
    for (let i = 0; i < 4; i++) {
      const c = CHANGE.exec(rest);
      if (!c) break;
      const after = rest.slice(c.index + c[0].length);
      if (!SEQUENTIAL.test(after)) {
        fact(level[1], signOf(c[1]) * digits(c[2]), level[2]);
        break;
      }
      rest = after;
    }
    return out;
  }
  const moved = MOVED.exec(q);
  if (moved) {
    if (!SEQUENTIAL.test(q.slice(moved[0].length))) fact(moved[1], signOf(moved[2]) * digits(moved[3]), null);
    return out;
  }
  const even = EVEN.exec(q);
  if (even) fact(even[1], 0, null);
  return out;
}

/** "increased 12% in Q3 2026, and 11% for the nine months ended…": the first figure is the quarter's. */
const QUARTER_FIRST = /^[^%]{0,240}\d\s?%,? (?:in|for|during) (?:the )?(?:Q[1-4]\b|three months|(?:first|second|third|fourth) quarter)/i;

/** Which name a sentence is about when it names a whole year inside a quarter's report. */
const YEAR_NAMED = /^[^,]{0,120}\b(fiscal( year)?|full[- ]year|twelve months)\b[^,]{0,40}\b(was|were|rose|increased|grew|decreased|declined|fell|up|down)\b/i;

const YEARS = /\b(20\d\d)\b[^.]{0,25}\b(?:compared (?:with|to)|vs\.?|versus)\b[^.]{0,25}\b(20\d\d)\b/i;

/** Every such figure in a report's discussion (a press release has no sections: all of it). */
export function kpiFacts(doc: Pick<FilingDoc, "blocks" | "outline">, ref: FilingRef): KpiFacts {
  const release = !ref.form.startsWith("10-");
  const p: KpiFacts["p"] = ref.form.startsWith("10-K") ? "Y" : "Q";
  const mdna = doc.outline.find((o) => o.k === "mdna") ?? (release ? null : doc.outline.find((o) => o.k === "annualReport"));
  const [from, to] = mdna ? [mdna.b, endOf(doc, mdna)] : release ? [0, doc.blocks.length] : [0, 0];
  const year = Number(ref.reportDate.slice(0, 4));
  let other = false; // under a heading about another period
  const found: KpiFact[] = [];
  for (let b = from; b < to; b++) {
    const block: DocBlock = doc.blocks[b];
    if (block.k !== "p") {
      // People or stores at a date: the same under a heading about the year to date.
      if ((!other || p === "Q") && !release) found.push(...countRows(block, doc.blocks[b - 1], b));
      continue;
    }
    if (block.e || block.t.length < 110) {
      const compared = YEARS.exec(block.t);
      if (p === "Y" && compared) other = Number(compared[1]) < year - 1 || (Number(compared[1]) === year - 1 && Number(compared[2]) === year - 2);
      else if (p === "Q" && QUARTER.test(block.t)) other = false;
      else if (p === "Q" && (TO_DATE.test(block.t) || /\bfull[- ]year\b|\bfiscal year (ended|results)\b/i.test(block.t))) other = true;
    }
    // Several points run into one line have lost the heading that says whose they are.
    if (other || (block.t.match(/[•●▪]/g)?.length ?? 0) > 1) continue;
    for (const s of sentencesOf(block.t)) {
      if (p === "Q" && ((TO_DATE.test(s) && !QUARTER_FIRST.test(s)) || (YEAR_NAMED.test(s) && !/\bquarter\b/i.test(s)))) continue;
      for (const f of readSentence(s)) found.push({ ...f, b });
    }
  }
  return { v: KPI_VERSION, ...ref, p, rows: settle(found, p === "Q" && !release) };
}

const SAME_CHANGE = 0.0061;
const agree = (a: KpiFact, b: KpiFact) => Math.abs(a.v - b.v) <= (a.m === "growth" ? SAME_CHANGE : Math.abs(a.v) * 0.01);

/** One figure for each name: the first, when the others say the same or belong to the year to date. */
function settle(found: readonly KpiFact[], twice: boolean): KpiFact[] {
  const at = new Map<string, number[]>();
  const names = found.filter((f) => f.m === "growth").map((f) => slugOf(f.n));
  found.forEach((f, i) => {
    const k = `${slugOf(f.n)}|${f.m}`;
    (at.get(k) ?? at.set(k, []).get(k)!).push(i);
  });
  /** The report repeats a run of names: this one has the same name before or after it both times. */
  const again = (name: string) => {
    const i = names.indexOf(name);
    const j = names.indexOf(name, i + 1);
    return j > i && ((i > 0 && names[i - 1] === names[j - 1]) || (names[i + 1] !== undefined && names[i + 1] === names[j + 1]));
  };
  return [...at].flatMap(([k, list]) => {
    const first = found[list[0]];
    return list.every((i) => agree(first, found[i])) || (twice && again(k.slice(0, k.lastIndexOf("|")))) ? [first] : [];
  });
}

const NUMBER = /^\(?-?[\d,]+(?:\.\d+)?\)?$/;
const numberOf = (s: string) => {
  const t = s.replace(/[\s%]/g, "");
  if (/^[—–-]$/.test(t)) return 0;
  if (!NUMBER.test(t)) return null;
  const v = Number(t.replace(/[(),-]/g, ""));
  return /^[(-]/.test(t) ? -v : v;
};

/** Rows of a table that counts things, now against a year before, whose own arithmetic gives the change they print. */
export function countRows(grid: Extract<DocBlock, { k: "grid" }>, before: DocBlock | undefined, b: number): KpiFact[] {
  const head = grid.r.slice(0, 4).flatMap((r) => r.c.map((c) => c[0])).join(" ");
  const intro = before?.k === "p" ? before.t : "";
  const unit = /\bin (thousands|millions|billions)\b/i.exec(`${head} ${intro}`)?.[1].toLowerCase().replace(/s$/, "");
  if (!unit || /[$€£%]\s?\d|\bdollars?\b|\$/i.test(grid.r.flatMap((r) => r.c.map((c) => c[0])).filter((t) => !/%/.test(t)).join(" "))) return [];
  if (!/\bchange\b|\bvs\.?\b|\bversus\b|%/i.test(head)) return [];
  const out: KpiFact[] = [];
  let group: string | null = null;
  for (const row of grid.r) {
    const [first, ...rest] = row.c.map((c) => c[0].trim());
    if (!first || numberOf(first) !== null) continue;
    if (!rest.length) {
      group = /:$/.test(first) ? first.replace(/:$/, "") : null;
      continue;
    }
    const v = rest.map(numberOf);
    if (v.some((x) => x === null) || v.length < 3) continue;
    const n = v as number[];
    const g = n[n.length - 1] / 100;
    const [now, was] = n;
    const total = /^total\b/i.test(first);
    const label: string = first.replace(/\s*\(\w{1,2}\)/g, "").trim();
    if (was > 0 && now >= 0 && Math.abs(now / was - 1 - g) <= 0.0055 && Math.abs(g) < 5 && !COST.test(label) && label.split(" ").length <= 9) {
      const base = { n: capital(group && !total ? `${label} (${group})` : label), b, q: [intro.slice(0, 200), row.c.map((c) => c[0]).join(" | ")].filter(Boolean).join(" ") };
      out.push({ ...base, m: "growth", u: "pct", v: Math.round((now / was - 1) * 1e4) / 1e4 }, { ...base, m: "amount", u: "count", v: now * SCALE[unit] });
    }
    if (total) group = null;
  }
  return out;
}

// ---- Lines across reports ---------------------------------------------------------------------

export interface KpiPoint extends LinePoint {
  /** The sentence and its block in the report. */
  q: string;
  b: number;
}
export interface KpiView extends Omit<LineView, "points"> {
  points: (KpiPoint | null)[];
}
export interface KpiLine {
  /** "kpi:azure-revenue", "kpi:azure-revenue-amount". */
  id: `kpi:${string}`;
  measure: KpiMeasure;
  unit: KpiFact["u"];
  label: string;
  formerly: string[];
  annual: KpiView;
  quarterly: KpiView;
}

/** A name in the text is a line once this many reports give it. */
const REPEATS = 3;
const SMALL = new Set(["and", "the", "of", "in", "other", "a", "for", "products", "product", "services", "service", "total"]);
const words = (name: string) => new Set(slugOf(name).split("-").filter((w) => w && !SMALL.has(w)));
/** Every word of the shorter name is in the longer one, and both start with the same word ("Azure", "Azure and other cloud services"). */
const within = (a: Set<string>, b: Set<string>) => a.size >= 2 && [...a][0] === [...b][0] && [...a].every((w) => b.has(w));
const DAY = 86_400_000;
const near = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) <= 7 * DAY;

interface Group {
  key: string;
  measure: KpiMeasure;
  /** Newest report first. */
  at: { f: KpiFacts; row: KpiFact }[];
}

/** Every line the reports' text gives, over the statements' periods: the newest report's first. */
export function kpiLines(facts: readonly KpiFacts[], annual: readonly HistoryPeriod[], quarterly: readonly HistoryPeriod[]): KpiLine[] {
  const sorted = [...facts].sort((a, b) => (a.filed < b.filed ? 1 : a.filed > b.filed ? -1 : 0));
  const groups = new Map<string, Group>();
  for (const f of sorted)
    for (const row of f.rows) {
      const key = slugOf(row.n);
      const id = `${key}|${row.m}`;
      const g = groups.get(id) ?? groups.set(id, { key, measure: row.m, at: [] }).get(id)!;
      g.at.push({ f, row });
    }
  joinShort(groups);
  joinRenamed(groups, sorted);
  const order = new Map(sorted.map((f, i) => [f, i]));
  return [...groups.values()]
    // A press release fills in the last quarter of a line the 10-Ks and 10-Qs give; it starts none.
    .filter((g) => g.at.filter((x) => x.f.form.startsWith("10-")).length >= REPEATS && g.at.some((x) => x.row.v !== 0))
    .sort((a, b) => order.get(a.at[0].f)! - order.get(b.at[0].f)! || a.at[0].row.b - b.at[0].row.b || (a.measure === "growth" ? -1 : 1))
    .map((g): KpiLine => {
      const label = g.at[0].row.n;
      const formerly = [...new Set(g.at.map((x) => x.row.n))].filter((n) => slugOf(n).replace(/-revenue$/, "") !== g.key.replace(/-revenue$/, ""));
      return {
        id: `kpi:${g.key}${g.measure === "amount" ? "-amount" : ""}`,
        measure: g.measure,
        unit: g.at[0].row.u,
        label,
        formerly,
        annual: viewOf(g, "Y", annual),
        quarterly: viewOf(g, "Q", quarterly),
      };
    });
}

/** "Networking" and "Networking revenue" are one line. */
function joinShort(groups: Map<string, Group>) {
  for (const [id, g] of groups) {
    const long = groups.get(`${g.key}-revenue|${g.measure}`);
    if (!long) continue;
    const has = new Set(long.at.map((x) => x.f));
    long.at = [...long.at, ...g.at.filter((x) => !has.has(x.f))].sort((a, b) => (a.f.filed < b.f.filed ? 1 : -1));
    groups.delete(id);
  }
}

/** A name that stops where another that says the same thing starts is that name's past. */
function joinRenamed(groups: Map<string, Group>, reports: readonly KpiFacts[]) {
  const index = new Map(reports.map((f, i) => [f, i]));
  for (const [id, now] of groups) {
    for (;;) {
      const start = index.get(now.at.at(-1)!.f)!;
      const said = now.at.map((x) => x.row.was).filter((x): x is string => !!x).map(slugOf);
      const mine = words(now.at.at(-1)!.row.n);
      const before = [...groups].filter(([k, g]) => {
        if (k === id || g.measure !== now.measure) return false;
        const last = index.get(g.at[0].f)!;
        if (last <= start || last > start + 2) return false;
        const theirs = words(g.at[0].row.n);
        return said.includes(g.key) || within(mine, theirs) || within(theirs, mine);
      });
      if (before.length !== 1) break;
      now.at.push(...before[0][1].at);
      groups.delete(before[0][0]);
    }
  }
}

function viewOf(g: Group, p: "Y" | "Q", periods: readonly HistoryPeriod[]): KpiView {
  const points: KpiView["points"] = periods.map(() => null);
  const names: (string | null)[] = periods.map(() => null);
  for (const { f, row } of g.at) {
    if (f.p !== p) continue;
    const i = periods.findIndex((x) => near(x.end, f.reportDate));
    if (i < 0 || points[i]) continue;
    points[i] = { v: row.v, accn: f.accn, base: null, q: row.q, b: row.b };
    names[i] = row.n;
  }
  const breaks: KpiView["breaks"] = [];
  let last = -1;
  const called = (n: string) => slugOf(n).replace(/-revenue$/, "");
  points.forEach((x, i) => {
    if (!x) return;
    if (last >= 0 && called(names[last]!) !== called(names[i]!)) breaks.push({ i, accn: x.accn, why: "renamed", from: names[last]!, to: names[i]! });
    last = i;
  });
  return { points, breaks };
}
