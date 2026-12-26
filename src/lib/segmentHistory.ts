// Ten years of a company's segments, regions and product lines, joined from what each 10-K and 10-Q
// gave at the time (lib/segments.ts). Pure: the caller reads the filings (lib/segmentsData.ts).
//
// Companies redraw their lines. A report restates the year before on its new lines, so two filings
// that give the same period say whether they are measured the same way:
//  - A line is the same line across filings by its member, by its label, or, when the company
//    renames it, by the figures it repeats.
//  - Two filings whose shared period agrees within 1% are on one basis. When it doesn't, a new basis
//    starts with the later filing, and nothing before it is measured the same way.
//  - A period shows its newest figure on the basis of the periods after it. Where that basis has no
//    figure, the older one goes on and a break marks the place, with the period both of them give.
//  - Growth compares with the year before on the same basis, never across a break.
//  - A fourth quarter is the year less its first nine months, both on one basis; a quarter given only
//    as a running total is the difference of two totals from filings on one basis. When the difference
//    leaves negative sales, the totals weren't measured the same way, and the quarter stays empty.
import { AXIS_KINDS, CONCEPT_LIST, memberName, PROFIT_CONCEPT, selectLines, type AxisKind, type SegmentFacts } from "./segments";

/** Two figures for one period are the same measure within this share. */
export const SAME_BASIS = 0.01;
/** A renamed line repeats its old figures to within this share. */
const SAME_FIGURE = 0.0005;
const DAY = 86_400_000;
const span = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / DAY;
const near = (a: string, b: string, days = 7) => Math.abs(Date.parse(a) - Date.parse(b)) <= days * DAY;

/** A statement's period, as the financial statements name it ("FY2026", "Q3 FY2026"). */
export interface HistoryPeriod {
  end: string;
  start?: string;
  label: string;
}

export type LineKind = AxisKind | "profit";
export const LINE_KINDS: LineKind[] = [...AXIS_KINDS, "profit"];

export interface LinePoint {
  v: number;
  /** The filing the figure comes from (for a difference, the filing that closes the period). */
  accn: string;
  how?: "fy_minus_9m" | "ytd_difference";
  /** The year before, on the same basis; null when no filing gives it. */
  base: number | null;
}

/**
 * Where a line isn't measured the same way before and after: between period `i - 1` and period `i`.
 * `restated`: a period both sides give, and what each says (`was` before, `now` since). `renamed`: the
 * company gives it another name, and says nothing about whether it still counts the same things.
 */
export type LineBreak = {
  i: number;
  /** The first filing on the new side. */
  accn: string;
} & ({ why: "restated"; period: string; was: number; now: number } | { why: "renamed"; from: string; to: string });

export interface LineView {
  points: (LinePoint | null)[];
  breaks: LineBreak[];
}

export interface SegmentLine {
  /** "segments:IntelligentCloudMember": stable across filings while the company keeps the member. */
  id: string;
  kind: LineKind;
  member: string;
  label: string;
  /** Names it had before, newest first. */
  formerly: string[];
  /** Corporate, eliminations or another item between the segments and the total. */
  item: boolean;
  annual: LineView;
  quarterly: LineView;
}

/**
 * The twelve months to each quarter: the sum of its four quarters, when they follow each other on
 * one basis. The year before is summed the same way, from what those quarters compare with.
 */
export function rolling(v: LineView, periods: readonly HistoryPeriod[]): LineView {
  const joined = (i: number) => i >= 3 && [i - 2, i - 1, i].every((j) => { const d = span(periods[j - 1].end, periods[j].end); return d >= 80 && d <= 100; });
  const points = v.points.map((p, i): LinePoint | null => {
    if (!p || !joined(i) || v.breaks.some((b) => b.i > i - 3 && b.i <= i)) return null;
    const four = v.points.slice(i - 3, i + 1);
    if (!four.every((x): x is LinePoint => x !== null)) return null;
    const bases = four.map((x) => x.base);
    return { v: four.reduce((s, x) => s + x.v, 0), accn: p.accn, base: bases.every((b): b is number => b !== null) ? bases.reduce((s, b) => s + b, 0) : null };
  });
  // The first twelve months on the new basis start with the quarter it changed.
  return { points, breaks: v.breaks.filter((b) => b.i + 3 < v.points.length).map((b) => ({ ...b, i: b.i + 3 })) };
}

export interface SegmentHistory {
  annual: { periods: HistoryPeriod[] };
  quarterly: { periods: HistoryPeriod[] };
  lines: SegmentLine[];
}

type Slot = "Y" | "Q" | "H" | "N";
/** What a filing gives for a line: "Q|2" = the third quarter shown, "Y|0" = the first year shown. */
type Values = Map<string, number>;

interface FilingRows {
  f: SegmentFacts;
  /** By breakdown and member. */
  values: Map<LineKind, Map<string, Values>>;
}

interface Line {
  kind: LineKind;
  members: Set<string>;
  labels: Set<string>;
  /** Its names, newest first, and how many filings use each. */
  names: { name: string; n: number }[];
  member: string;
  item: boolean;
  /** Oldest filing first. */
  at: { f: SegmentFacts; values: Values }[];
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const close = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol * Math.max(Math.abs(a), Math.abs(b));

/** Which period of the statements a figure covers, by its dates; null when none. */
function slotter(annual: HistoryPeriod[], quarterly: HistoryPeriod[]) {
  const cache = new Map<string, string | null>();
  const find = (s: string, e: string): string | null => {
    const d = span(s, e);
    if (d >= 340 && d <= 380) {
      const i = annual.findIndex((p) => near(p.end, e));
      return i < 0 ? null : `Y|${i}`;
    }
    const slot: Slot | null = d >= 80 && d <= 100 ? "Q" : d >= 170 && d <= 195 ? "H" : d >= 260 && d <= 290 ? "N" : null;
    const i = slot ? quarterly.findIndex((p) => near(p.end, e)) : -1;
    if (i < 0) return null;
    // Running totals only from the start of the fiscal year (some filings also give the last six months).
    if (slot === "H" && quarterOf(quarterly[i]) !== 2) return null;
    if (slot === "N" && quarterOf(quarterly[i]) !== 3) return null;
    return `${slot}|${i}`;
  };
  return (s: string, e: string) => {
    const k = `${s}|${e}`;
    if (!cache.has(k)) cache.set(k, find(s, e));
    return cache.get(k)!;
  };
}

const quarterOf = (p: HistoryPeriod) => Number(/^Q(\d)/.exec(p.label)?.[1] ?? 0);

/** Corporate and eliminations, however a filing tags them: items between the segments and the total, not segments. */
const ITEMS: Record<string, string> = {
  CorporateNonSegmentMember: "CorporateNonSegmentMember",
  CorporateMember: "CorporateNonSegmentMember",
  IntersegmentEliminationMember: "IntersegmentEliminationMember",
  ConsolidationEliminationsMember: "IntersegmentEliminationMember",
  EliminationsMember: "IntersegmentEliminationMember",
};

const isItem = (m: string) => m in ITEMS || /eliminat|reconcil|intersegment/i.test(m);

/** A filing's figures by line, in the revenue concept its breakdown uses, with subtotals and second cuts left out. */
function rowsOf(f: SegmentFacts, slot: (s: string, e: string) => string | null): FilingRows {
  const values: FilingRows["values"] = new Map();
  const put = (kind: LineKind, m: string, key: string, v: number) => {
    const k = values.get(kind) ?? values.set(kind, new Map()).get(kind)!;
    const l = k.get(m) ?? k.set(m, new Map()).get(m)!;
    if (!l.has(key)) l.set(key, v);
  };
  const main = f.form.startsWith("10-K") ? "Y" : null;
  for (const kind of AXIS_KINDS) {
    // The periods that decide which lines belong together: the year of a 10-K; of a 10-Q its quarter, or its running total.
    const inSlot = (s: Slot) => f.rows.filter((r) => slot(r.s, r.e)?.startsWith(s));
    const pick = main ? selectLines(kind, inSlot("Y")) : (selectLines(kind, inSlot("Q")) ?? selectLines(kind, inSlot("N")) ?? selectLines(kind, inSlot("H")));
    if (!pick) continue;
    const members = new Set(pick.members.map((l) => l.key));
    const items = new Set(pick.items.map((l) => l.key));
    for (const r of f.rows) {
      const key = slot(r.s, r.e);
      if (!key) continue;
      const item = kind === "segments" && (r.of === "item" || isItem(r.m));
      const line = item ? `item:${ITEMS[r.m] ?? r.m}` : r.m;
      if (r.c === pick.concept && ((r.of === kind && members.has(r.m)) || (item && items.has(r.m)))) put(kind, line, key, r.v);
      const profit = kind === "segments" && CONCEPT_LIST[r.c] === PROFIT_CONCEPT;
      if (profit && r.of === "segments" && members.has(r.m)) put("profit", line, key, r.v);
    }
  }
  return { f, values };
}

/** A filing's figures with the quarters its own running totals imply: Q2's report gives Q1 as six months less Q2. */
function implied(values: Values): Values {
  const out = new Map(values);
  for (const [k, v] of values) {
    const [slot, i] = k.split("|");
    const n = Number(i);
    const q = values.get(`Q|${n}`);
    if (slot === "H" && q !== undefined && !out.has(`Q|${n - 1}`)) out.set(`Q|${n - 1}`, v - q);
    if (slot === "N" && q !== undefined && !out.has(`H|${n - 1}`)) out.set(`H|${n - 1}`, v - q);
  }
  return out;
}

/** The newest period two sets of figures share, and both figures. */
function shared(a: Values, b: Values): { key: string; a: number; b: number } | null {
  let best: { key: string; a: number; b: number; i: number } | null = null;
  for (const [key, v] of a) {
    const w = b.get(key);
    if (w === undefined || (v === 0 && w === 0)) continue;
    const i = Number(key.split("|")[1]);
    if (!best || i > best.i) best = { key, a: v, b: w, i };
  }
  return best && { key: best.key, a: best.a, b: best.b };
}

/** A name a company drops and uses again years later is another line. */
const GAP_DAYS = 550;

/** One line per thing the company measures, across its filings: by member or label first, then by the figures a renamed line repeats. */
function identify(filings: FilingRows[]): Line[] {
  const lines: Line[] = [];
  for (const { f, values } of filings) {
    for (const [kind, members] of values) {
      const mine = lines.filter((l) => l.kind === kind && (l.member.startsWith("country:") || span(f.filed, l.at[0].f.filed) <= GAP_DAYS));
      const taken = new Set<Line>();
      const label = (m: string) => f.names[m.replace(/^item:/, "")] ?? null;
      const join = (l: Line, m: string) => {
        taken.add(l);
        l.members.add(m);
        const name = label(m);
        if (name) {
          l.labels.add(norm(name));
          const had = l.names.find((n) => norm(n.name) === norm(name));
          if (had) had.n++;
          else l.names.push({ name, n: 1 });
        }
        l.at.unshift({ f, values: members.get(m)! });
      };
      const rest = [...members.keys()].filter((m) => {
        const l = mine.find((x) => !taken.has(x) && x.members.has(m));
        if (l) join(l, m);
        return !l;
      });
      for (const m of rest) {
        const name = label(m);
        const l = name === null ? undefined : mine.find((x) => !taken.has(x) && x.item === m.startsWith("item:") && x.labels.has(norm(name)));
        if (l) join(l, m);
        else {
          const fresh: Line = { kind, members: new Set(), labels: new Set(), names: [], member: m, item: m.startsWith("item:"), at: [] };
          lines.push(fresh);
          join(fresh, m);
        }
      }
    }
  }
  return renamed(lines);
}

/**
 * Joins a line that ends with the one that takes over its figures under another name: no filing
 * gives both, and the later one repeats at least two of the earlier one's figures and changes none.
 */
function renamed(lines: Line[]): Line[] {
  const out = [...lines];
  for (const later of lines) {
    for (;;) {
      if (!out.includes(later)) break;
      const start = later.at[0].f.filed;
      const before = out.filter((x) => x !== later && x.kind === later.kind && x.item === later.item && x.at.at(-1)!.f.filed < start && span(x.at.at(-1)!.f.filed, start) <= GAP_DAYS && repeats(x, later));
      if (before.length !== 1) break;
      const [x] = before;
      later.at.unshift(...x.at);
      for (const m of x.members) later.members.add(m);
      for (const n of x.names) if (!later.names.some((y) => norm(y.name) === norm(n.name))) later.names.push(n);
      out.splice(out.indexOf(x), 1);
    }
  }
  return out;
}

function repeats(before: Line, later: Line): boolean {
  // The earlier line's last word on each period against the later one's first.
  const was = new Map(before.at.flatMap((x) => [...x.values]));
  const now = new Map([...later.at].reverse().flatMap((x) => [...x.values]));
  let hits = 0;
  for (const [k, v] of was) {
    const w = now.get(k);
    if (w === undefined || v === 0) continue;
    if (!close(v, w, SAME_FIGURE)) return false;
    hits++;
  }
  return hits >= 2;
}

interface Basis {
  accn: string;
  /** The figure that showed the change: a period the filing gives differently from the basis before. */
  sign: { key: string; was: number; now: number } | null;
  /** Newest filing's figure for each period this basis gives, and the filing. */
  values: Map<string, { v: number; accn: string }>;
}

/** Groups a line's filings, oldest first, into bases: a new one starts where a filing disagrees with the current one. */
function basesOf(line: Line): Basis[] {
  const out: Basis[] = [];
  let current: { values: Values }[] = [];
  for (const { f, values } of line.at) {
    const full = implied(values);
    let sign: Basis["sign"] = null;
    for (let i = current.length - 1; i >= 0; i--) {
      const s = shared(full, current[i].values);
      if (!s) continue;
      if (!close(s.a, s.b, SAME_BASIS)) sign = { key: s.key, was: s.b, now: s.a };
      break;
    }
    if (!out.length || sign) {
      out.push({ accn: f.accn, sign, values: new Map() });
      current = [];
    }
    current.push({ values: full });
    const basis = out[out.length - 1];
    // Later filings replace earlier ones; what a filing states replaces what another implies.
    for (const [k, v] of full) if (values.has(k) || !basis.values.has(k)) basis.values.set(k, { v, accn: f.accn });
  }
  return out;
}

type Reading = { v: number; accn: string; how?: LinePoint["how"] };

function yearly(b: Basis, i: number): Reading | null {
  return b.values.get(`Y|${i}`) ?? null;
}

/** A quarter on one basis: as given, or from the running totals and the year. */
function quarter(b: Basis, i: number, quarterly: HistoryPeriod[], annual: HistoryPeriod[]): Reading | null {
  const given = b.values.get(`Q|${i}`);
  if (given || !quarterly[i]) return given ?? null;
  const n = quarterOf(quarterly[i]);
  const half = b.values.get(`H|${i - (n - 2)}`);
  if (n === 2) {
    const q1 = b.values.get(`Q|${i - 1}`);
    const h = b.values.get(`H|${i}`);
    return h && q1 ? { v: h.v - q1.v, accn: h.accn, how: "ytd_difference" } : null;
  }
  if (n === 3) {
    const nine = b.values.get(`N|${i}`);
    return nine && half ? { v: nine.v - half.v, accn: nine.accn, how: "ytd_difference" } : null;
  }
  if (n !== 4) return null;
  const y = annual.findIndex((p) => near(p.end, quarterly[i].end));
  const year = y < 0 ? undefined : b.values.get(`Y|${y}`);
  if (!year) return null;
  const nine = b.values.get(`N|${i - 1}`);
  if (nine) return { v: year.v - nine.v, accn: year.accn, how: "fy_minus_9m" };
  const three = [1, 2, 3].map((k) => quarter(b, i - k, quarterly, annual));
  return three.every((q) => q !== null) ? { v: year.v - three.reduce((a, q) => a + q!.v, 0), accn: year.accn, how: "fy_minus_9m" } : null;
}

/** Sales can't be negative: a difference that says so mixes two ways of counting. */
const possible = (r: Reading | null, sales: boolean) => (r && r.how && sales && r.v < 0 ? null : r);

/** Whether the period a year before `i` is `back` periods earlier (no gap in the list). */
const yearBefore = (periods: HistoryPeriod[], i: number, back: number) => {
  if (i < back) return false;
  const d = span(periods[i - back].end, periods[i].end);
  return d > 340 && d < 390;
};

function view(bases: Basis[], periods: HistoryPeriod[], back: number, read: (b: Basis, i: number) => Reading | null, name: (key: string) => string): LineView {
  const points: LineView["points"] = periods.map(() => null);
  const breaks: LineBreak[] = [];
  let at = -1; // the basis in use, from the newest period back
  let from = -1; // the last period it gave
  for (let i = periods.length - 1; i >= 0; i--) {
    let r = at >= 0 ? read(bases[at], i) : null;
    if (!r) {
      for (let b = (at < 0 ? bases.length : at) - 1; b >= 0 && !r; b--) {
        r = read(bases[b], i);
        if (!r) continue;
        if (at >= 0) {
          // Both bases may still agree on these periods (only the quarters moved): then the line goes on.
          const meet = meeting(bases[b], bases[at], periods, read);
          const sign = bases[at].sign;
          if (meet) {
            if (!close(meet.was, meet.now, SAME_BASIS)) breaks.unshift({ i: from, why: "restated", ...meet, accn: bases[at].accn });
          } else if (sign) breaks.unshift({ i: from, why: "restated", period: name(sign.key), was: sign.was, now: sign.now, accn: bases[at].accn });
        }
        at = b;
      }
    }
    if (!r) continue;
    from = i;
    points[i] = { v: r.v, accn: r.accn, ...(r.how ? { how: r.how } : {}), base: yearBefore(periods, i, back) ? (read(bases[at], i - back)?.v ?? null) : null };
  }
  return { points, breaks };
}

/** The newest period both bases give, and what each says. */
function meeting(before: Basis, since: Basis, periods: HistoryPeriod[], read: (b: Basis, i: number) => Reading | null): { period: string; was: number; now: number } | null {
  for (let i = periods.length - 1; i >= 0; i--) {
    const a = read(before, i);
    const b = read(since, i);
    if (a && b) return { period: periods[i].label, was: a.v, now: b.v };
  }
  return null;
}

/**
 * Every line the filings give, over the statements' periods: lines in the newest report first, by
 * size, then the ones the company no longer reports.
 */
export function segmentHistory(facts: readonly SegmentFacts[], annual: readonly HistoryPeriod[], quarterly: readonly HistoryPeriod[]): SegmentHistory {
  const years = annual.map(({ end, start, label }) => ({ end, start, label }));
  const quarters = quarterly.map(({ end, start, label }) => ({ end, start, label }));
  const slot = slotter(years, quarters);
  const filings = [...facts].sort((a, b) => (a.filed === b.filed ? (a.reportDate < b.reportDate ? 1 : -1) : a.filed < b.filed ? 1 : -1)).map((f) => rowsOf(f, slot));
  const name = (key: string) => {
    const [s, i] = key.split("|");
    return s === "Y" ? years[Number(i)].label : s === "Q" ? quarters[Number(i)].label : `${s === "H" ? "6M" : "9M"} ${quarters[Number(i)].label.replace(/^Q\d /, "")}`;
  };
  const lines = identify(filings).map((l): SegmentLine => {
    const bases = basesOf(l);
    const member = l.member.replace(/^item:/, "");
    // A name only one filing gives is a slip in its labels, unless it's the only one.
    const label = l.names[0]?.name ?? memberName(member);
    const sales = l.kind !== "profit" && !l.item;
    const formerly = l.names.slice(1).filter((n) => n.n > 1).map((n) => n.name);
    return {
      id: `${l.kind}:${member}`,
      kind: l.kind,
      member,
      label,
      formerly,
      item: l.item,
      annual: view(bases, years, 1, yearly, name),
      quarterly: view(bases, quarters, 4, (b, i) => possible(quarter(b, i, quarters, years), sales), name),
    };
  });
  const last = (v: LineView) => v.points.findLastIndex((p) => p !== null);
  const size = (l: SegmentLine) => l.annual.points.findLast((p) => p !== null)?.v ?? l.quarterly.points.findLast((p) => p !== null)?.v ?? 0;
  const known = lines.filter((l) => last(l.annual) >= 0 || last(l.quarterly) >= 0);
  known.sort((a, b) => LINE_KINDS.indexOf(a.kind) - LINE_KINDS.indexOf(b.kind) || Number(a.item) - Number(b.item) || last(b.quarterly) - last(a.quarterly) || last(b.annual) - last(a.annual) || size(b) - size(a));
  return { annual: { periods: years }, quarterly: { periods: quarters }, lines: known };
}
