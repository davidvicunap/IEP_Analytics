// Segments, regions and product lines from a 10-K's own XBRL instance: the SEC's company facts
// leave out every figure tagged with a dimension, so revenue by segment is only in the filing.
// Pure: the caller fetches the instance and the label linkbase (or the schema that embeds it).
//
// An instance holds contexts (a period, and for a breakdown the axis and member it belongs to)
// and facts that point at them. A breakdown is the facts of one revenue concept on contexts with
// one axis (newer filings pair a segment with "operating segments" on the consolidation axis),
// over the filing's yearly periods. Labels are the company's own (its short label when it has one).

export type AxisKind = "segments" | "regions" | "products";
export const AXIS_KINDS: AxisKind[] = ["segments", "regions", "products"];
/** The axis of each breakdown by its local name: the taxonomy moved some of them from us-gaap to srt in 2018. */
const AXIS_NAMES: Record<string, AxisKind | "consolidation" | "part" | "partSales"> = {
  StatementBusinessSegmentsAxis: "segments",
  // The parts a company reports inside a segment (Nike's regions inside the Nike brand).
  SubsegmentsAxis: "part",
  SubsegmentsConsolidationItemsAxis: "partSales",
  StatementGeographicalAxis: "regions",
  ProductOrServiceAxis: "products",
  ProductsAndServicesAxis: "products",
  ConsolidationItemsAxis: "consolidation",
};
const axisOf = (axis: string) => (/^(us-gaap|srt):/.test(axis) ? AXIS_NAMES[local(axis)] : undefined);
const OPERATING_SEGMENTS = "OperatingSegmentsMember";
/** Sales to customers, without what one segment sells to another (Caterpillar gives both). */
const OUTSIDE_SALES = "ReportableSubsegmentsMember";
/** "us-gaap:NorthAmericaMember" and "srt:NorthAmericaMember" are the same member; a country keeps its prefix ("country:US"). */
export const local = (name: string) => (name.startsWith("country:") ? name : name.slice(name.indexOf(":") + 1));

/** Revenue as companies tag it, the commonest first. */
export const REVENUE_CONCEPTS = [
  "us-gaap:Revenues",
  "us-gaap:RevenueFromContractWithCustomerExcludingAssessedTax",
  "us-gaap:RevenueFromContractWithCustomerIncludingAssessedTax",
  "us-gaap:SalesRevenueNet",
  "us-gaap:RevenuesNetOfInterestExpense",
  // Before the 2018 revenue standard: goods, services and advertising each had a line of their own.
  "us-gaap:SalesRevenueGoodsNet",
  "us-gaap:SalesRevenueServicesNet",
  "us-gaap:AdvertisingRevenue",
];
export const PROFIT_CONCEPT = "us-gaap:OperatingIncomeLoss";
export const CONCEPTS = new Set([...REVENUE_CONCEPTS, PROFIT_CONCEPT]);

/** A fiscal year: 52 or 53 weeks, or a calendar year. */
const YEAR_DAYS = [340, 380] as const;
/** The rows of a breakdown add up to the total within this share of it. */
const ADDS_UP = 0.005;
/** Above this many members, no search for the ones that add up (2^n subsets). */
const MAX_SEARCH = 18;

export interface XbrlContext {
  start: string | null;
  end: string;
  dims: Record<string, string>;
  /** A typed dimension (a free value, not a member): never part of a breakdown. */
  typed: boolean;
}

export interface XbrlFact {
  concept: string;
  context: string;
  value: number;
}

const attr = (s: string, name: string) => new RegExp(`\\b${name}="([^"]*)"`).exec(s)?.[1] ?? null;

export function parseContexts(xml: string): Map<string, XbrlContext> {
  const out = new Map<string, XbrlContext>();
  for (const m of xml.matchAll(/<(?:[\w-]+:)?context\b([^>]*)>([\s\S]*?)<\/(?:[\w-]+:)?context>/g)) {
    const id = attr(m[1], "id");
    const body = m[2];
    const end = /<(?:[\w-]+:)?(?:endDate|instant)>\s*([^<\s]+)\s*</.exec(body)?.[1];
    if (!id || !end) continue;
    const start = /<(?:[\w-]+:)?startDate>\s*([^<\s]+)\s*</.exec(body)?.[1] ?? null;
    const dims: Record<string, string> = {};
    for (const d of body.matchAll(/<(?:[\w-]+:)?explicitMember\b([^>]*)>\s*([^<\s]+)\s*</g)) {
      const axis = attr(d[1], "dimension");
      if (axis) dims[axis] = d[2];
    }
    out.set(id, { start, end, dims, typed: /typedMember\b/.test(body) });
  }
  return out;
}

/** Facts of the given concepts ("prefix:Name"); nil and non-numeric ones are left out. */
export function parseFacts(xml: string, concepts: ReadonlySet<string>): XbrlFact[] {
  const out: XbrlFact[] = [];
  for (const m of xml.matchAll(/<([\w-]+:[\w-]+)\b([^>]*?)(\/?)>([^<]*)/g)) {
    if (m[3] === "/" || !concepts.has(m[1])) continue;
    const context = attr(m[2], "contextRef");
    const value = Number(m[4].trim());
    if (!context || m[4].trim() === "" || !Number.isFinite(value)) continue;
    out.push({ concept: m[1], context, value });
  }
  return out;
}

/**
 * The company's names for its elements ("msft:IntelligentCloudMember" → "Intelligent Cloud"),
 * from a label linkbase or a schema that embeds one: its short (terse) label when it gives one,
 * else its standard label, without the " [Member]" the standard labels end with.
 */
export function parseLabels(xml: string): Map<string, string> {
  const locs = new Map<string, string>();
  for (const m of xml.matchAll(/<(?:[\w-]+:)?loc\b([^>]*)\/?>/g)) {
    const href = attr(m[1], "xlink:href");
    const label = attr(m[1], "xlink:label");
    const frag = href?.split("#")[1];
    if (label && frag) locs.set(label, frag.replace("_", ":"));
  }
  const texts = new Map<string, { role: string; text: string }[]>();
  for (const m of xml.matchAll(/<(?:[\w-]+:)?label\b([^>]*)>([^<]*)<\/(?:[\w-]+:)?label>/g)) {
    const label = attr(m[1], "xlink:label");
    if (!label) continue;
    const role = attr(m[1], "xlink:role")?.split("/").at(-1) ?? "label";
    texts.set(label, [...(texts.get(label) ?? []), { role, text: decode(m[2]).trim() }]);
  }
  const found = new Map<string, { terse?: string; label?: string }>();
  for (const m of xml.matchAll(/<(?:[\w-]+:)?labelArc\b([^>]*)\/?>/g)) {
    const el = locs.get(attr(m[1], "xlink:from") ?? "");
    const to = texts.get(attr(m[1], "xlink:to") ?? "");
    if (!el || !to) continue;
    const slot = found.get(el) ?? {};
    for (const t of to) {
      if (t.role === "terseLabel") slot.terse ??= t.text;
      else if (t.role === "label") slot.label ??= t.text;
    }
    found.set(el, slot);
  }
  const out = new Map<string, string>();
  for (const [el, s] of found) {
    // Without the footnote mark some tables leave on a name ("Taiwan (3)").
    const text = (s.terse || s.label || "").replace(/\s*\[Member\]$/i, "").replace(/(\s*\(\d{1,2}\))+$/, "").trim();
    if (text) out.set(el, text);
  }
  return out;
}

const decode = (s: string) =>
  s.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);/gi, (all, e: string) =>
    e === "amp" ? "&" : e === "lt" ? "<" : e === "gt" ? ">" : e === "quot" ? '"' : e === "apos" ? "'" : e[1].toLowerCase() === "x" ? String.fromCodePoint(parseInt(e.slice(2), 16)) : String.fromCodePoint(Number(e.slice(1))),
  );

/** "msft:MorePersonalComputingMember" → "More Personal Computing", when the filing gives no label. */
export function memberName(member: string): string {
  const local = member.split(":").at(-1) ?? member;
  return local
    .replace(/Member$/, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .trim();
}

export interface AxisRow {
  member: string;
  label: string;
  /** By year, oldest first, as `years`. */
  revenue: (number | null)[];
  /** Operating income by year, for segments when the filing gives it. */
  profit: (number | null)[];
  /** Not a segment: corporate, eliminations or another item between the segments and the total. */
  reconciling: boolean;
}

export interface AxisBreakdown {
  kind: AxisKind;
  /** The revenue concept the rows and the total are in. */
  concept: string;
  /** "FY2026", oldest first. */
  years: string[];
  ends: string[];
  /** The company's total revenue in the same concept, by year. */
  total: (number | null)[];
  /** Members first, largest first by the latest year; reconciling items after them. */
  rows: AxisRow[];
  /** Total − the rows (what no line names), by year; null without a total or when the rows overlap. */
  rest: (number | null)[];
  /** Lines left out: subtotals of other lines, or a second way of cutting the same revenue. */
  dropped: string[];
  /** The rows add up to more than the total and no set of them adds up to it: they overlap. */
  overlap: boolean;
}

export interface FilingRef {
  accn: string;
  form: string;
  filed: string;
  reportDate: string;
}

export interface SegmentReport extends FilingRef {
  breakdowns: AxisBreakdown[];
}

/** What a figure belongs to: a member of a breakdown, an item between the segments and the total, or the total. */
export type RowOf = AxisKind | "item" | "total";
export interface SegmentRow {
  of: RowOf;
  /** The member's local name ("IntelligentCloudMember"); empty for the total. */
  m: string;
  /** The concept: an index in CONCEPT_LIST. */
  c: number;
  s: string;
  e: string;
  v: number;
}

/** Raised when what's kept of a filing changes shape: older rows are read again. */
export const FACTS_VERSION = 2;
export const CONCEPT_LIST = [...REVENUE_CONCEPTS, PROFIT_CONCEPT];
const PROFIT = CONCEPT_LIST.length - 1;

/** Every revenue and operating-income figure a 10-K or 10-Q breaks down, for any period it gives. */
export interface SegmentFacts extends FilingRef {
  v: typeof FACTS_VERSION;
  rows: SegmentRow[];
  /** The company's names for its members, by local name (only those the filing's labels were read for). */
  names: Record<string, string>;
}

const days = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 86_400_000;
const annual = (r: SegmentRow) => days(r.s, r.e) >= YEAR_DAYS[0] && days(r.s, r.e) <= YEAR_DAYS[1];

/** What a context breaks down, when it's one thing: a member (operating segments aside), an item, or the total. */
function rowOf(c: XbrlContext): { of: RowOf; m: string; within?: string } | null {
  if (c.typed) return null;
  let member: { of: AxisKind; m: string } | null = null;
  let second: { of: AxisKind; m: string } | null = null;
  let item: string | null = null;
  const part = Object.entries(c.dims).find(([axis]) => axisOf(axis) === "part")?.[1];
  for (const [axis, v] of Object.entries(c.dims)) {
    const kind = axisOf(axis);
    if (!kind) return null;
    if (kind === "partSales") {
      if (local(v) !== OUTSIDE_SALES) return null;
    } else if (kind === "consolidation") {
      if (local(v) !== OPERATING_SEGMENTS) item = local(v);
    } else if (kind === "part" || (kind === "segments" && part)) {
      if (kind === "part") member = member ? null : { of: "segments", m: local(v) };
      if (kind === "part" && !member) return null;
    } else if (!member) member = { of: kind, m: local(v) };
    else if (!second) second = { of: kind, m: local(v) };
    else return null;
  }
  if (item) return member ? null : { of: "item", m: item };
  if (!member) return Object.keys(c.dims).length ? null : { of: "total", m: "" };
  if (!second) return member;
  // A product line given inside its segment (Alphabet's ads inside Google Services).
  const [p, g] = member.of === "products" ? [member, second] : [second, member];
  return p.of === "products" && g.of === "segments" ? { ...p, within: g.m } : null;
}

/** The figures worth keeping from a filing's instance, with the names its labels give their members. */
export function segmentFacts(instance: string, labelXml: string | null, filing: FilingRef): SegmentFacts {
  const contexts = parseContexts(instance);
  const rows: (SegmentRow & { within?: string })[] = [];
  const seen = new Set<string>();
  for (const f of parseFacts(instance, CONCEPTS)) {
    const c = contexts.get(f.context);
    if (!c?.start || c.end > filing.reportDate) continue;
    const of = rowOf(c);
    if (!of) continue;
    const row = { ...of, c: CONCEPT_LIST.indexOf(f.concept), s: c.start, e: c.end, v: f.value };
    const key = `${row.of}|${row.m}|${row.within ?? ""}|${row.c}|${row.s}|${row.e}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push(row);
  }
  // A product inside a segment counts when that's the only way the filing gives it, and in one segment only.
  const alone = new Set(rows.filter((r) => r.of === "products" && !r.within).map((r) => r.m));
  const homes = new Map<string, Set<string>>();
  for (const r of rows) if (r.within) homes.set(r.m, (homes.get(r.m) ?? new Set()).add(r.within));
  const kept = rows.filter((r) => !r.within || (!alone.has(r.m) && homes.get(r.m)!.size === 1)).map(({ within: _within, ...r }) => r);
  const labels = labelXml ? parseLabels(labelXml) : new Map<string, string>();
  const byLocal = new Map([...labels].map(([k, v]) => [local(k), v]));
  const names: Record<string, string> = {};
  for (const r of kept) if (r.m && byLocal.has(r.m)) names[r.m] = byLocal.get(r.m)!;
  return { v: FACTS_VERSION, ...filing, rows: kept, names };
}

type Vec = (number | null)[];

/**
 * Whether `parts` add up to `target` (within 0.5%) in every year where all of them have a figure;
 * at least one such year. Matching every year, not just the latest, keeps a coincidence out.
 */
export function addsUp(parts: Vec[], target: Vec): boolean {
  let years = 0;
  for (let i = 0; i < target.length; i++) {
    if (target[i] === null || parts.some((p) => p[i] === null)) continue;
    const sum = parts.reduce((a, p) => a + p[i]!, 0);
    if (Math.abs(sum - target[i]!) > ADDS_UP * Math.abs(target[i]!)) return false;
    years++;
  }
  return years > 0;
}

function* subsets(n: number, min: number): Generator<number[]> {
  for (let mask = 1; mask < 1 << n; mask++) {
    const idx: number[] = [];
    for (let i = 0; i < n; i++) if (mask & (1 << i)) idx.push(i);
    if (idx.length >= min) yield idx;
  }
}

/** Lines that equal the sum of two or more of the others in every year (a subtotal), largest first. */
export function subtotals(rows: { key: string; v: Vec }[]): Set<string> {
  const out = new Set<string>();
  if (rows.length > MAX_SEARCH - 4) return out;
  const bySize = [...rows].sort((a, b) => Math.abs(b.v.at(-1) ?? 0) - Math.abs(a.v.at(-1) ?? 0));
  for (const r of bySize) {
    const others = rows.filter((o) => o !== r && !out.has(o.key));
    for (const idx of subsets(others.length, 2)) {
      if (addsUp(idx.map((i) => others[i].v), r.v)) {
        out.add(r.key);
        break;
      }
    }
  }
  return out;
}

/** The most lines that add up to the total in every year, when all of them come to more; null when none do. */
export function addingUp(rows: { key: string; v: Vec }[], total: Vec): string[] | null {
  if (rows.length > MAX_SEARCH) return null;
  let best: number[] | null = null;
  for (const idx of subsets(rows.length, 1)) if ((!best || idx.length > best.length) && addsUp(idx.map((i) => rows[i].v), total)) best = idx;
  return best && best.map((i) => rows[i].key);
}

type Line = { key: string; v: Vec };

export interface Selection {
  /** The revenue concept the lines and the total are in: an index in CONCEPT_LIST. */
  concept: number;
  ends: string[];
  members: Line[];
  items: Line[];
  total: Vec;
  dropped: string[];
  overlap: boolean;
}

/** A breakdown that names less than this share of the revenue isn't one. */
const MIN_COVER = 0.5;
const sumAt = (lines: Line[], i: number) => lines.reduce((a, l) => a + (l.v[i] ?? 0), 0);

/** The lines that belong together among `lines`: no subtotals, and only the items that lead to the total. */
function together(lines: Line[], recon: Line[], total: Vec): { members: Line[]; items: Line[]; overlap: boolean; closes: boolean } {
  const latest = total.length - 1;
  const closes = (all: Line[]) => total[latest] !== null && Math.abs(sumAt(all, latest) - total[latest]!) <= ADDS_UP * Math.abs(total[latest]!);
  const sub = subtotals(lines);
  let members = lines.filter((l) => !sub.has(l.key));
  // An item that only restates the members' sum or the total says nothing.
  const memberSum: Vec = total.map((_, i) => (members.every((l) => l.v[i] !== null) ? sumAt(members, i) : null));
  let items = recon.filter((r) => !addsUp([r.v], memberSum) && !addsUp([r.v], total));
  let overlap = false;
  if (!closes([...members, ...items]) && items.length > 0 && items.length <= MAX_SEARCH) {
    // Some items sum others up: keep the ones that take the segments to the total.
    for (const idx of [[], ...subsets(items.length, 1)]) {
      const some = idx.map((i) => items[i]);
      if (closes([...members, ...some]) && addsUp([...members, ...some].map((l) => l.v), total)) {
        items = some;
        break;
      }
    }
  }
  const all = [...members, ...items];
  if (total[latest] !== null && sumAt(all, latest) > total[latest]! * (1 + ADDS_UP)) {
    // More than the total: keep the most lines that add up to it, or say they overlap.
    const fit = addingUp(all, total);
    if (fit) {
      members = members.filter((l) => fit.includes(l.key));
      items = items.filter((l) => fit.includes(l.key));
    } else overlap = true;
  }
  return { members, items, overlap, closes: closes([...members, ...items]) };
}

/**
 * The lines of one breakdown that belong together, over the given period ends (oldest first; its
 * last three by default): in the revenue concept whose lines add up to the company's revenue,
 * without subtotals or a second way of cutting the same revenue. Null when there's no breakdown.
 */
export function selectLines(kind: AxisKind, rows: readonly SegmentRow[], ends?: string[]): Selection | null {
  const by = new Map<number, Map<string, Map<string, number>>>();
  const totals = new Map<number, Map<string, number>>();
  const recon = new Map<number, Map<string, Map<string, number>>>();
  const put = (into: Map<number, Map<string, Map<string, number>>>, r: SegmentRow) => {
    const c = into.get(r.c) ?? into.set(r.c, new Map()).get(r.c)!;
    c.set(r.m, (c.get(r.m) ?? new Map()).set(r.e, r.v));
  };
  for (const r of rows) {
    if (r.c === PROFIT) continue;
    if (r.of === "total") totals.set(r.c, (totals.get(r.c) ?? new Map()).set(r.e, r.v));
    else if (r.of === "item") {
      if (kind === "segments") put(recon, r);
    } else if (r.of === kind) put(by, r);
  }
  const options: (Selection & { closes: boolean; known: number })[] = [];
  for (const [concept, members] of by) {
    if (members.size < 2) continue;
    const at = ends ?? [...new Set([...members.values()].flatMap((m) => [...m.keys()]))].sort().slice(-3);
    const vec = (m: Map<string, number>): Vec => at.map((e) => m.get(e) ?? null);
    const lines = [...members].map(([key, m]) => ({ key, v: vec(m) }));
    const items = [...(recon.get(concept) ?? new Map<string, Map<string, number>>())].map(([key, m]) => ({ key, v: vec(m) }));
    const total: Vec = at.map((e) => totals.get(concept)?.get(e) ?? null);
    // Some filings put their revenue by country on the segments axis too: the segments come first.
    const own = kind === "segments" ? lines.filter((l) => !l.key.startsWith("country:")) : lines;
    const alone = own.length > 1 && own.length < lines.length ? together(own, items, total) : null;
    const pick = alone?.closes ? alone : together(lines, items, total);
    const now = total.at(-1);
    if (pick.members.length < 2 || (now != null && sumAt(pick.members, at.length - 1) < MIN_COVER * now)) continue;
    options.push({ concept, ends: at, total, ...pick, dropped: [...members.keys()].filter((m) => !pick.members.some((l) => l.key === m)), known: totals.get(concept)?.size ?? 0 });
  }
  // The concept that adds up to the revenue; then the one the company's own totals use most, then the most lines.
  options.sort((a, b) => Number(b.closes) - Number(a.closes) || (a.closes ? b.members.length - a.members.length : 0) || b.known - a.known || b.members.length - a.members.length);
  return options[0] ?? null;
}

function breakdown(kind: AxisKind, facts: SegmentFacts): AxisBreakdown | null {
  const years = facts.rows.filter(annual);
  const pick = selectLines(kind, years);
  if (!pick) return null;
  const { ends, total, overlap } = pick;
  const name = (m: string) => facts.names[m] ?? memberName(m);
  const profit = (m: string): Vec => ends.map((e) => (kind === "segments" ? (years.find((r) => r.of === kind && r.m === m && r.c === PROFIT && r.e === e)?.v ?? null) : null));
  const rows: AxisRow[] = [
    ...pick.members
      .map((l) => ({ member: l.key, label: name(l.key), revenue: l.v, profit: profit(l.key), reconciling: false }))
      .sort((a, b) => (b.revenue.at(-1) ?? -Infinity) - (a.revenue.at(-1) ?? -Infinity)),
    ...pick.items.map((l) => ({ member: l.key, label: name(l.key), revenue: l.v, profit: ends.map(() => null), reconciling: true })),
  ];
  return {
    kind,
    concept: CONCEPT_LIST[pick.concept],
    years: ends.map((e) => `FY${e.slice(0, 4)}`),
    ends,
    total,
    rows,
    rest: ends.map((_, i) => (total[i] === null || overlap ? null : total[i]! - rows.reduce((a, r) => a + (r.revenue[i] ?? 0), 0))),
    dropped: pick.dropped.map(name),
    overlap,
  };
}

/** Every breakdown a 10-K gives (segments, regions, product lines) for its last three years. */
export function segmentReport(facts: SegmentFacts): SegmentReport {
  const { accn, form, filed, reportDate } = facts;
  return { accn, form, filed, reportDate, breakdowns: AXIS_KINDS.map((k) => breakdown(k, facts)).filter((b): b is AxisBreakdown => b !== null) };
}
