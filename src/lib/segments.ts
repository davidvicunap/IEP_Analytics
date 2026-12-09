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
export const AXES: Record<AxisKind, string> = {
  segments: "us-gaap:StatementBusinessSegmentsAxis",
  regions: "srt:StatementGeographicalAxis",
  products: "srt:ProductOrServiceAxis",
};
const CONSOLIDATION = "srt:ConsolidationItemsAxis";
const OPERATING_SEGMENTS = "us-gaap:OperatingSegmentsMember";

/** Revenue as companies tag it, the commonest first. */
export const REVENUE_CONCEPTS = [
  "us-gaap:Revenues",
  "us-gaap:RevenueFromContractWithCustomerExcludingAssessedTax",
  "us-gaap:RevenueFromContractWithCustomerIncludingAssessedTax",
  "us-gaap:SalesRevenueNet",
  "us-gaap:RevenuesNetOfInterestExpense",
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
    const text = (s.terse || s.label || "").replace(/\s*\[Member\]$/i, "").trim();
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

const days = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 86_400_000;
const annual = (c: XbrlContext) => c.start !== null && days(c.start, c.end) >= YEAR_DAYS[0] && days(c.start, c.end) <= YEAR_DAYS[1];

/** The member a context gives on `axis`, when that's its only breakdown (operating segments aside). */
function memberOn(c: XbrlContext, axis: string): string | null {
  const m = c.dims[axis];
  if (!m || c.typed) return null;
  for (const [a, v] of Object.entries(c.dims)) if (a !== axis && !(a === CONSOLIDATION && v === OPERATING_SEGMENTS)) return null;
  return m;
}

/** A reconciling item: a context on the consolidation axis alone, other than the operating segments. */
function reconcilingOn(c: XbrlContext): string | null {
  const keys = Object.keys(c.dims);
  if (c.typed || keys.length !== 1 || keys[0] !== CONSOLIDATION || c.dims[CONSOLIDATION] === OPERATING_SEGMENTS) return null;
  return c.dims[CONSOLIDATION];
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

function breakdown(kind: AxisKind, contexts: Map<string, XbrlContext>, facts: XbrlFact[], labels: Map<string, string>, reportDate: string): AxisBreakdown | null {
  const axis = AXES[kind];
  // Revenue facts by concept, member and year end; totals and reconciling items the same way.
  const by = new Map<string, Map<string, Map<string, number>>>();
  const totals = new Map<string, Map<string, number>>();
  const recon = new Map<string, Map<string, Map<string, number>>>();
  const profit = new Map<string, Map<string, number>>();
  const put = (into: Map<string, Map<string, Map<string, number>>>, concept: string, member: string, end: string, v: number) => {
    const c = into.get(concept) ?? into.set(concept, new Map()).get(concept)!;
    c.set(member, (c.get(member) ?? new Map()).set(end, v));
  };
  for (const f of facts) {
    const c = contexts.get(f.context);
    if (!c || !annual(c) || c.end > reportDate) continue;
    if (Object.keys(c.dims).length === 0 && !c.typed) {
      if (f.concept !== PROFIT_CONCEPT) totals.set(f.concept, (totals.get(f.concept) ?? new Map()).set(c.end, f.value));
      continue;
    }
    const item = kind === "segments" && f.concept !== PROFIT_CONCEPT ? reconcilingOn(c) : null;
    if (item) {
      put(recon, f.concept, item, c.end, f.value);
      continue;
    }
    const member = memberOn(c, axis);
    if (!member) continue;
    if (f.concept === PROFIT_CONCEPT) profit.set(member, (profit.get(member) ?? new Map()).set(c.end, f.value));
    else put(by, f.concept, member, c.end, f.value);
  }
  // The concept: the company's main revenue line (the one its own totals use most), then the most members.
  const candidates = [...by.entries()].filter(([, members]) => members.size >= 2);
  if (!candidates.length) return null;
  candidates.sort(([a, ma], [b, mb]) => (totals.get(b)?.size ?? 0) - (totals.get(a)?.size ?? 0) || mb.size - ma.size);
  const [concept, members] = candidates[0];
  const ends = [...new Set([...members.values()].flatMap((m) => [...m.keys()]))].sort().slice(-3);
  const total: Vec = ends.map((e) => totals.get(concept)?.get(e) ?? null);
  const vec = (m: Map<string, number>): Vec => ends.map((e) => m.get(e) ?? null);
  const name = (m: string) => labels.get(m) ?? memberName(m);

  // Subtotals out (a line that is the sum of others), then reconciling items that only restate the members' sum.
  const lines = [...members].map(([key, m]) => ({ key, v: vec(m) }));
  const sub = subtotals(lines);
  let kept = lines.filter((l) => !sub.has(l.key));
  const memberSum: Vec = ends.map((_, i) => (kept.every((l) => l.v[i] !== null) ? kept.reduce((a, l) => a + l.v[i]!, 0) : null));
  const items = [...(recon.get(concept) ?? new Map<string, Map<string, number>>())].map(([key, m]) => ({ key, v: vec(m) })).filter((r) => !addsUp([r.v], memberSum) && !addsUp([r.v], total));
  let all = [...kept, ...items];
  // Still more than the total: keep the most lines that add up to it, or say they overlap.
  const latest = ends.length - 1;
  const sumNow = all.reduce((a, l) => a + (l.v[latest] ?? 0), 0);
  let overlap = false;
  if (total[latest] !== null && sumNow > total[latest]! * (1 + ADDS_UP)) {
    const fit = addingUp(all, total);
    if (fit) all = all.filter((l) => fit.includes(l.key));
    else overlap = true;
  }
  kept = all.filter((l) => members.has(l.key));
  const keptItems = all.filter((l) => !members.has(l.key));
  if (kept.length < 2) return null;
  const rows: AxisRow[] = [
    ...kept
      .map((l) => ({ member: l.key, label: name(l.key), revenue: l.v, profit: kind === "segments" ? vec(profit.get(l.key) ?? new Map()) : ends.map(() => null), reconciling: false }))
      .sort((a, b) => (b.revenue.at(-1) ?? -Infinity) - (a.revenue.at(-1) ?? -Infinity)),
    ...keptItems.map((l) => ({ member: l.key, label: name(l.key), revenue: l.v, profit: ends.map(() => null), reconciling: true })),
  ];
  return {
    kind,
    concept,
    years: ends.map((e) => `FY${e.slice(0, 4)}`),
    ends,
    total,
    rows,
    rest: ends.map((_, i) => (total[i] === null || overlap ? null : total[i]! - rows.reduce((a, r) => a + (r.revenue[i] ?? 0), 0))),
    dropped: [...members.keys()].filter((m) => !kept.some((l) => l.key === m)).map(name),
    overlap,
  };
}

/** Every breakdown a 10-K's instance gives (segments, regions, product lines) for its last three years. */
export function segmentReport(instance: string, labelXml: string, filing: FilingRef): SegmentReport {
  const contexts = parseContexts(instance);
  const facts = parseFacts(instance, CONCEPTS);
  const labels = parseLabels(labelXml);
  return {
    ...filing,
    breakdowns: AXIS_KINDS.map((k) => breakdown(k, contexts, facts, labels, filing.reportDate)).filter((b): b is AxisBreakdown => b !== null),
  };
}
