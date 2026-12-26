// A stored report: its text in blocks, its outline, and where each tagged figure sits. Types and
// the pure helpers the browser needs: find a section, a figure or a word. Made on the server by
// filingDocBuild.ts, kept in filing_docs, and read whole, so moving around in it is instant.
import { isRelease } from "./filingEvents";
import type { Filing } from "./filingsShared";

/** The parser's version: a stored report made by an older one is read again. */
export const DOC_VERSION = 1;

/** A table cell: its text, the column it starts in, and how many it covers (one unless said). */
export type DocCell = [text: string, col: number] | [text: string, col: number, span: number];
export interface DocRow {
  c: DocCell[];
  /** Bold: a total or a heading inside the table. */
  e?: true;
}
export type DocBlock =
  /** e: the whole paragraph is bold, italic or underlined (a title). h: only its first h characters are (a title run into its text). */
  | { k: "p"; t: string; e?: true; h?: number }
  | { k: "grid"; w: number; r: DocRow[] };

/** Sections every company's report has, so the next company opens at the same one. */
export const KNOWN_SECTIONS = [
  "business", "risks", "staff", "cyber", "properties", "legal", "mine", "market", "mdna", "marketRisk", "statements", "accountants", "controls",
  "other", "foreign", "directors", "pay", "ownership", "related", "fees", "exhibits", "summary", "buybacks", "defaults",
  "release", "commentary", "cover", "annualReport",
] as const;
export type KnownSection = (typeof KNOWN_SECTIONS)[number];
export const isKnownSection = (k: string): k is KnownSection => (KNOWN_SECTIONS as readonly string[]).includes(k);

export interface OutlineEntry {
  /** Its name in the address: a known section, or "s" and its block for the report's own headings. */
  k: string;
  /** The heading as filed (known sections are named in the reader's language instead). */
  t: string;
  /** 0: a document of its own (a press release attached to an 8-K); 1: a section; 2: inside one. */
  l: 0 | 1 | 2;
  /** The block it starts at. */
  b: number;
}

/** A tagged figure: concept, period (index in `periods`), value, block, and where in it: row and cell of a table, or first and last character of a paragraph. */
export type DocFact = [concept: string, period: number, value: number, block: number, x: number, y: number];

export interface FilingDoc {
  v: number;
  blocks: DocBlock[];
  outline: OutlineEntry[];
  /** [start, end] of a span, or [null, date] of a balance. */
  periods: [string | null, string][];
  facts: DocFact[];
  /** The files it was read from, with the block each starts at: the report, or an 8-K and its press release. */
  files: { name: string; type: string; b: number }[];
  /** Set when it was too long to keep whole: the text stops there. */
  cut?: true;
}

// ---- Which reports open here ------------------------------------------------------------------

/** What someone asks for by name: the latest of each. */
export const DOC_KINDS = ["10-K", "10-Q", "release", "8-K", "proxy"] as const;
export type DocKind = (typeof DOC_KINDS)[number];
export const isDocKind = (s: string | null | undefined): s is DocKind => !!s && (DOC_KINDS as readonly string[]).includes(s);


/** Forms the reader opens; the rest (ownership notices, registrations…) stay at the SEC. */
export const readable = (f: Pick<Filing, "form" | "primaryDocument">): boolean => /\.html?$/i.test(f.primaryDocument) && /^(10-K|10-KT|10-Q|10-QT|8-K|6-K|20-F|40-F|DEF 14A|DEFA14A|DEFM14A|DEF 14C|PRE 14A|NT 10-K|NT 10-Q|ARS)(\/A)?$/.test(f.form);

/** What a filing is, for the next company to open the same. */
export function kindOf(f: Pick<Filing, "form" | "items">): DocKind | null {
  if (/^(10-K|10-KT|20-F|40-F)(\/A)?$/.test(f.form)) return "10-K";
  if (/^10-QT?(\/A)?$/.test(f.form)) return "10-Q";
  if (isRelease(f)) return "release";
  if (/^(8-K|6-K)(\/A)?$/.test(f.form)) return "8-K";
  if (/^(DEF|PRE|DEFA|DEFM) ?14[AC]$/.test(f.form)) return "proxy";
  return null;
}

const LATEST: Record<DocKind, (f: Filing) => boolean> = {
  "10-K": (f) => /^(10-K|20-F|40-F)$/.test(f.form),
  "10-Q": (f) => f.form === "10-Q",
  release: isRelease,
  "8-K": (f) => /^(8-K|6-K)$/.test(f.form),
  proxy: (f) => f.form === "DEF 14A" || f.form === "DEF 14C",
};

/** The newest filing of a kind (the list is newest first). Amendments are left out: they rarely hold the whole report. */
export const latestOf = (filings: readonly Filing[], kind: DocKind): Filing | null => filings.find((f) => LATEST[kind](f) && readable(f)) ?? null;

/** A report as the address names it: the newest of a kind, one filing, or one filing and its kind (so the next company opens its own). */
export interface DocName {
  kind: DocKind | null;
  accn: string | null;
}

const ACCN = /^\d{10}-\d{2}-\d{6}$/;

/** `10-Q`, `0001193125-26-436133` or `10-Q_0001193125-26-436133`. */
export function readDocName(s: string | null | undefined): DocName | null {
  if (!s) return null;
  const [a, b] = s.split("_");
  const accn = [a, b].find((x) => x && ACCN.test(x)) ?? null;
  const kind = isDocKind(a) ? a : null;
  return accn || kind ? { kind, accn } : null;
}
export const docName = ({ kind, accn }: DocName): string => [kind, accn].filter(Boolean).join("_");
export const nameOf = (f: Pick<Filing, "accn" | "form" | "items">): string => docName({ kind: kindOf(f), accn: f.accn });

/** A place in the outline as the address writes it: the section every company has, then the heading inside it (`mdna_s253`). */
export function sectionName(doc: Pick<FilingDoc, "outline">, entry: OutlineEntry): string {
  if (entry.l < 2) return entry.k;
  const parent = entryAt(doc.outline, entry.b, 1);
  return parent && parent !== entry ? `${parent.k}_${entry.k}` : entry.k;
}
/** The entry a name leads to: the heading when this report has it, else its section. */
export function readSection(doc: Pick<FilingDoc, "outline">, s: string | null): OutlineEntry | null {
  if (!s) return null;
  for (const k of s.split("_").reverse()) {
    const hit = doc.outline.find((o) => o.k === k);
    if (hit) return hit;
  }
  return null;
}
/** What of a section's name another company can use. */
export const sharedSection = (s: string | null): string | null => s?.split("_").find(isKnownSection) ?? null;

/** Where a report opens when nobody said: past the cover, at the business (10-K), the discussion of the quarter (10-Q) or the proxy's own summary. */
export function openingEntry(doc: Pick<FilingDoc, "outline">, form: string): OutlineEntry | null {
  const first = /^10-K/.test(form) ? "business" : /^10-Q/.test(form) ? "mdna" : null;
  const summary = /^DEF/.test(form) ? doc.outline.find((o) => /^(\d{4} )?proxy (statement )?summary\b/i.test(o.t)) : null;
  return summary || (first && doc.outline.find((o) => o.k === first)) || (/^(8-K|6-K)/.test(form) ? null : (doc.outline[0] ?? null));
}

// ---- Finding things in it ---------------------------------------------------------------------

/** The outline entry a block belongs to: the last one that starts at or before it. */
export function entryAt(outline: readonly OutlineEntry[], block: number, level: 0 | 1 | 2 = 2): OutlineEntry | null {
  let hit: OutlineEntry | null = null;
  for (const o of outline) {
    if (o.b > block) break;
    if (o.l <= level) hit = o;
  }
  return hit;
}

/** Where an entry's text stops: at the next one of its level or above. */
export function endOf(doc: Pick<FilingDoc, "outline" | "blocks">, entry: OutlineEntry): number {
  const i = doc.outline.indexOf(entry);
  return doc.outline.slice(i + 1).find((o) => o.l <= entry.l && o.b > entry.b)?.b ?? doc.blocks.length;
}

/** A section's blocks, its heading included; none when the report doesn't have it. */
export function sectionBlocks(doc: Pick<FilingDoc, "outline" | "blocks">, key: string): DocBlock[] {
  const o = doc.outline.find((x) => x.k === key);
  return o ? doc.blocks.slice(o.b, endOf(doc, o)) : [];
}

/** The paragraphs among some blocks (tables left out). */
export const paragraphs = (blocks: readonly DocBlock[]): string[] => blocks.flatMap((b) => (b.k === "p" ? [b.t] : []));

/** A section's paragraphs without its heading, or null when the report doesn't have the section. */
export function sectionText(doc: Pick<FilingDoc, "outline" | "blocks">, key: string): string[] | null {
  const t = paragraphs(sectionBlocks(doc, key).slice(1));
  return t.length ? t : null;
}

export const cellText = (r: DocRow): string => r.c.map((c) => c[0]).join(" ");
export const blockText = (b: DocBlock): string => (b.k === "p" ? b.t : b.r.map(cellText).join(" "));

export interface Hit {
  block: number;
  /** The table row it is in. */
  row: number | null;
  /** The words around it, and where the match is in them. */
  before: string;
  match: string;
  after: string;
}

const AROUND = 60;
export const MAX_HITS = 200;

/** Lower case with straight quotes and plain dashes, the same length as the original, so positions hold. */
export const fold = (s: string) => s.toLowerCase().replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-").replace(/ /g, " ");

/** Every place the words appear, in order. A table answers with its row. */
export function searchDoc(doc: Pick<FilingDoc, "blocks">, query: string, max = MAX_HITS): { hits: Hit[]; more: boolean } {
  const q = fold(query.trim().replace(/\s+/g, " "));
  const hits: Hit[] = [];
  if (q.length < 2) return { hits, more: false };
  const add = (text: string, block: number, row: number | null, every: boolean): boolean => {
    const t = fold(text);
    for (let at = t.indexOf(q); at >= 0; at = t.indexOf(q, at + q.length)) {
      if (hits.length >= max) return false;
      const from = Math.max(0, at - AROUND);
      const to = Math.min(text.length, at + q.length + AROUND);
      hits.push({
        block,
        row,
        before: (from > 0 ? "…" : "") + text.slice(from ? text.indexOf(" ", from) + 1 || from : 0, at),
        match: text.slice(at, at + q.length),
        after: text.slice(at + q.length, to < text.length ? Math.max(at + q.length, text.lastIndexOf(" ", to)) : to) + (to < text.length ? "…" : ""),
      });
      if (!every) break;
    }
    return true;
  };
  for (let i = 0; i < doc.blocks.length; i++) {
    const b = doc.blocks[i];
    if (b.k === "p") {
      if (!add(b.t, i, null, true)) return { hits, more: true };
    } else {
      for (let r = 0; r < b.r.length; r++) if (!add(cellText(b.r[r]), i, r, false)) return { hits, more: true };
    }
  }
  return { hits, more: false };
}

/** A place in the report, as the address names it: a block, or a row (and cell) of a table. */
export interface Place {
  block: number;
  row: number | null;
  cell: number | null;
}

export const placeText = (p: Place): string => [p.block, p.row, p.cell].filter((x) => x !== null).join(".");
export function readPlace(s: string | null): Place | null {
  const m = s ? /^(\d{1,6})(?:\.(\d{1,4})(?:\.(\d{1,3}))?)?$/.exec(s) : null;
  return m ? { block: Number(m[1]), row: m[2] === undefined ? null : Number(m[2]), cell: m[3] === undefined ? null : Number(m[3]) } : null;
}
