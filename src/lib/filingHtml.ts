// A filing's HTML turned into readable blocks: paragraphs (with whether they are a title) and
// tables with their columns kept, plus what a report's own markup says about them: which figures
// are tagged (inline XBRL), where its table of contents points, and how each title looks. Pure
// and server-side: the reader, the filing watch and the promises all read reports through here.

const NAMED: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ensp: " ", emsp: " ", thinsp: " ",
  rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", sbquo: "‚", bdquo: "„", mdash: "—", ndash: "–", minus: "−",
  bull: "•", middot: "·", hellip: "…", reg: "®", trade: "™", copy: "©", sect: "§", para: "¶", deg: "°",
  frac12: "½", frac14: "¼", frac34: "¾", times: "×", divide: "÷", euro: "€", pound: "£", yen: "¥", cent: "¢",
  eacute: "é", egrave: "è", aacute: "á", oacute: "ó", iacute: "í", uacute: "ú", ntilde: "ñ", uuml: "ü", ouml: "ö", auml: "ä", ccedil: "ç",
  dagger: "†", Dagger: "‡", prime: "′", Prime: "″", zwsp: "", shy: "",
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return "";
      if (code === 160 || code === 8199 || code === 8239) return " ";
      if (code === 8203 || code === 173) return "";
      return String.fromCodePoint(code);
    }
    return NAMED[e] ?? NAMED[e.toLowerCase()] ?? m;
  });
}

const BLOCK = new Set(["p", "div", "br", "li", "ul", "ol", "h1", "h2", "h3", "h4", "h5", "h6", "section", "article", "blockquote", "hr", "center", "dl", "dt", "dd", "pre"]);
const SKIP = new Set(["script", "style", "head", "title", "ix:header", "noscript", "xml"]);
const VOID = new Set(["br", "hr", "img", "meta", "link", "input", "col", "area", "base", "wbr"]);
const CLASSIC_EMPHASIS: Record<string, "b" | "i" | "u"> = { b: "b", strong: "b", i: "i", em: "i", u: "u" };

// ---- What comes out ---------------------------------------------------------------------------

/** A tagged figure's place in a text: which one, and its first and last character. */
export interface Mark {
  i: number;
  s: number;
  e: number;
}

export interface HtmlCell {
  t: string;
  /** The first of the table's columns it covers, and how many. */
  c: number;
  n: number;
  marks: Mark[];
}

export interface HtmlRow {
  cells: HtmlCell[];
  /** Every cell in it is bold, italic or underlined. */
  e: boolean;
}

export type HtmlBlock =
  | { k: "p"; t: string; e: boolean; /** How its first emphasized words look, to tell titles of one rank from another. */ look: string; marks: Mark[]; /** How many characters its emphasized opening takes ("**We may lose key employees.** Our success…"), when the rest is plain. */ lead?: number }
  | { k: "table"; rows: HtmlRow[]; cols: number };

/** A figure tagged in the document, as its tag gives it (the text it holds is read at its mark). */
export interface HtmlFact {
  attrs: string;
  text: string;
}

export interface HtmlDoc {
  blocks: HtmlBlock[];
  facts: HtmlFact[];
  /** Links inside the document, in order: where they go and what they say. */
  links: { to: string; t: string }[];
  /** The block each link target sits at (or right before). */
  anchors: Map<string, HtmlBlock>;
}

// ---- Collecting text --------------------------------------------------------------------------

// Tagged figures travel with the text as private-use characters (start, number, end), so they
// come through joining and cleaning in the right place; they never reach the output.
const START = "\uE000";
const END = "\uE001";
const DIGIT = 0xe010;
const RESERVED = /[\uE000-\uE019]/g;
const HAS_MARK = /[\uE000\uE001]/;
const startMark = (i: number) => START + String(i).replace(/\d/g, (d) => String.fromCharCode(DIGIT + Number(d)));

/** The text without marks, its white space collapsed, and where each mark was. */
function unmark(raw: string): { t: string; marks: Mark[] } {
  if (!HAS_MARK.test(raw)) return { t: raw.replace(/\s+/g, " ").trim(), marks: [] };
  let t = "";
  const marks: Mark[] = [];
  const open: number[] = [];
  for (let k = 0; k < raw.length; k++) {
    const ch = raw[k];
    if (ch === START) {
      let n = 0;
      while (raw.charCodeAt(k + 1) >= DIGIT && raw.charCodeAt(k + 1) < DIGIT + 10) n = n * 10 + raw.charCodeAt(++k) - DIGIT;
      open.push(marks.length);
      marks.push({ i: n, s: t.length, e: t.length });
    } else if (ch === END) {
      const m = open.pop();
      if (m !== undefined) marks[m].e = t.length;
    } else if (/\s/.test(ch)) {
      if (t && !t.endsWith(" ")) t += " ";
    } else t += ch;
  }
  for (const m of open) marks[m].e = t.length;
  t = t.trimEnd();
  for (const m of marks) {
    if (t[m.s] === " ") m.s++;
    m.e = Math.min(m.e, t.length);
    if (t[m.e - 1] === " ") m.e--;
  }
  return { t, marks: marks.filter((m) => m.e > m.s) };
}

/** A paragraph being collected: text runs, each emphasized or not. */
class Para {
  runs: { t: string; e: boolean; look: string; size: string }[] = [];
  add(t: string, e: boolean, look = "", size = "") {
    if (t) this.runs.push({ t, e, look, size });
  }
  /** The type size of all its words, or "" when they mix. */
  size(): string {
    const all = new Set(this.runs.filter((r) => /[\p{L}\p{N}]/u.test(r.t.replace(RESERVED, ""))).map((r) => r.size));
    return all.size === 1 ? [...all][0] : "";
  }
  take(): { t: string; e: boolean; look: string; marks: Mark[]; lead?: number } | null {
    const { t, marks } = unmark(this.runs.map((r) => r.t).join(""));
    const plain = this.runs.filter((r) => !r.e).map((r) => r.t).join("").replace(RESERVED, "").replace(/[\s .:;,•·–—-]/g, "");
    const look = this.runs.find((r) => r.e && r.t.trim())?.look ?? "";
    const e = plain.length === 0;
    let n = 0;
    while (n < this.runs.length && (this.runs[n].e || !/[\p{L}\p{N}]/u.test(this.runs[n].t.replace(RESERVED, "")))) n++;
    const opening = e || !look ? "" : unmark(this.runs.slice(0, n).map((r) => r.t).join("")).t;
    this.runs = [];
    return t ? { t, e, look, marks, ...(/[A-Za-z]{3}/.test(opening) && opening.length < t.length && t.startsWith(opening) ? { lead: opening.length } : {}) } : null;
  }
}

interface RawCell {
  t: string;
  e: boolean;
  /** The grid columns it covers, both included. */
  a: number;
  b: number;
  marks: Mark[];
}

const shift = (marks: Mark[], by: number) => marks.map((m) => ({ ...m, s: m.s + by, e: m.e + by }));

/** Joins "$" with its number and ")" or "%" with the one before, and drops blanks. */
function joinCells<T extends { t: string; b: number; marks: Mark[] }>(cells: T[]): T[] {
  const out: T[] = [];
  for (const c of cells) {
    if (!c.t) continue;
    const prev = out[out.length - 1];
    if (prev && (/^[$€£]$/.test(prev.t) || /^(\)|%|\)%|%\))$/.test(c.t))) out[out.length - 1] = { ...prev, t: `${prev.t}${c.t}`, b: c.b, marks: [...prev.marks, ...shift(c.marks, prev.t.length)] };
    else out.push(c);
  }
  return out;
}

/** Cleans a financial table's cells: drops blanks, joins "$" with its number and ")" or "%" with the one before. */
export function cleanRow(cells: string[]): string[] {
  return joinCells(cells.map((t) => ({ t: t.replace(/\s+/g, " ").trim(), b: 0, marks: [] }))).map((c) => c.t);
}

/**
 * The table's real columns: filings lay a figure out over several grid columns ("$", the number,
 * ")") with empty ones between, and their headers span them. The narrowest cells define the
 * columns; a wider one covers those it sits over.
 */
function columnsOf(rows: RawCell[][]): { cells: HtmlCell[][]; cols: number } {
  const groups: { a: number; b: number }[] = [];
  const over = (c: RawCell) => groups.filter((g) => g.a <= c.b && g.b >= c.a);
  for (const c of rows.flat().sort((x, y) => x.b - x.a - (y.b - y.a) || x.a - y.a)) {
    const hit = over(c);
    if (hit.length === 0) groups.push({ a: c.a, b: c.b });
    else if (hit.length === 1) {
      hit[0].a = Math.min(hit[0].a, c.a);
      hit[0].b = Math.max(hit[0].b, c.b);
    }
  }
  groups.sort((x, y) => x.a - y.a);
  return {
    cols: groups.length,
    cells: rows.map((r) => {
      let from = 0;
      return r.map((c) => {
        // Two cells of one row never share a column, whatever the grid says.
        let first = groups.findIndex((g) => g.a <= c.b && g.b >= c.a);
        let last = groups.length - 1;
        while (last > first && !(groups[last].a <= c.b && groups[last].b >= c.a)) last--;
        first = Math.min(Math.max(first, from), groups.length - 1);
        last = Math.max(first, last);
        from = last + 1;
        return { t: c.t, c: first, n: last - first + 1, marks: c.marks };
      });
    }),
  };
}

// ---- HTML → blocks ----------------------------------------------------------------------------

interface Frame {
  name: string;
  bold: boolean;
  italic: boolean;
  under: boolean;
  hidden: boolean;
  /** Type size as written ("10pt"), for a title's look. */
  size: string;
  /** A tagged figure opened here, to be closed with it. */
  fact?: number;
  link?: string;
}

const attr = (attrs: string, name: string): string | null => {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(attrs);
  return m ? (m[1] ?? m[2] ?? "") : null;
};
const styleOf = (attrs: string): string => (attrs.includes("style") || attrs.includes("STYLE") ? (attr(attrs, "style") ?? "").toLowerCase() : "");

/**
 * Reads a filing's HTML. Hidden content (the inline-XBRL header), scripts and styles are
 * skipped. Tables used for layout (bullets, a heading split in two cells) become paragraphs;
 * tables of figures stay tables.
 */
export function readHtml(source: string): HtmlDoc {
  // Some exhibits keep the SEC's own envelope: "<TYPE>EX-99.1<SEQUENCE>2<FILENAME>…<TEXT>", then the document.
  const html = source.replace(/^\s*<DOCUMENT>[\s\S]{0,2000}?<TEXT>/i, "");
  const blocks: HtmlBlock[] = [];
  const facts: HtmlFact[] = [];
  const links: HtmlDoc["links"] = [];
  const anchors: HtmlDoc["anchors"] = new Map();
  const targets = new Set<string>();
  for (const m of html.matchAll(/\bhref\s*=\s*["']#([^"']+)["']/gi)) targets.add(m[1]);
  let waiting: string[] = []; // targets passed since the last block

  const stack: Frame[] = [{ name: "#root", bold: false, italic: false, under: false, hidden: false, size: "" }];
  let skipping: string | null = null; // inside <script>, <style>, <ix:header>…
  const para = new Para();
  // Tables: only the outermost one is tracked; nested ones are read as text inside its cells.
  let depth = 0;
  let rows: RawCell[][] = [];
  let cell: { p: Para; a: number; b: number } | null = null;
  let col = 0;
  let spans: { a: number; b: number; left: number }[] = []; // cells reaching down from rows above

  const top = () => stack[stack.length - 1];
  const push = (b: HtmlBlock) => {
    blocks.push(b);
    for (const id of waiting) if (!anchors.has(id)) anchors.set(id, b);
    waiting = [];
  };
  const sized: { b: Extract<HtmlBlock, { k: "p" }>; size: string }[] = [];
  const flush = () => {
    const size = para.size();
    const p = para.take();
    if (!p) return;
    const b = { k: "p" as const, ...p };
    sized.push({ b, size });
    push(b);
  };
  const endCell = () => {
    if (!cell) return;
    const c = cell.p.take();
    rows[rows.length - 1]?.push({ t: c?.t ?? "", e: c?.e ?? false, a: cell.a, b: cell.b, marks: c?.marks ?? [] });
    cell = null;
  };
  const startRow = () => {
    endCell();
    spans = spans.map((s) => ({ ...s, left: s.left - 1 })).filter((s) => s.left > 0);
    rows.push([]);
    col = 0;
  };
  const startCell = (attrs: string) => {
    if (!rows.length) startRow();
    for (let s = spans.find((x) => x.a <= col && x.b >= col); s; s = spans.find((x) => x.a <= col && x.b >= col)) col = s.b + 1;
    const wide = Math.min(200, Math.max(1, Number(attr(attrs, "colspan")) || 1));
    const tall = Math.min(200, Math.max(1, Number(attr(attrs, "rowspan")) || 1));
    cell = { p: new Para(), a: col, b: col + wide - 1 };
    if (tall > 1) spans.push({ a: col, b: col + wide - 1, left: tall });
    col += wide;
  };
  const endTable = () => {
    endCell();
    const kept = rows.map((r) => ({ cells: joinCells(r), e: r.filter((c) => c.t).every((c) => c.e) })).filter((r) => r.cells.length > 0);
    rows = [];
    spans = [];
    if (!kept.length) return;
    const all = kept.flatMap((r) => r.cells.map((c) => c.t)).join(" ");
    const digits = (all.match(/\d/g) ?? []).length;
    const layout = kept.every((r) => r.cells.length <= 2) && digits / Math.max(1, all.length) < 0.12;
    if (layout) {
      for (const r of kept) {
        let t = "";
        const marks: Mark[] = [];
        for (const c of r.cells) {
          if (t) t += " ";
          marks.push(...shift(c.marks, t.length));
          t += c.t;
        }
        push({ k: "p", t, e: r.e, look: "", marks });
      }
      return;
    }
    const grid = columnsOf(kept.map((r) => r.cells));
    push({ k: "table", cols: grid.cols, rows: kept.map((r, i) => ({ cells: grid.cells[i], e: r.e })) });
  };
  const add = (t: string) => {
    const f = top();
    const e = f.bold || f.italic || f.under;
    const look = e ? `${f.size}${f.bold ? "b" : ""}${f.italic ? "i" : ""}${f.under ? "u" : ""}` : "";
    if (depth > 0) {
      if (!cell) {
        if (!t.trim()) return; // between two cells
        startCell("");
      }
      cell!.p.add(t, e, look);
    } else para.add(t, e, look, f.size);
  };
  const text = (raw: string) => {
    if (top().hidden || skipping) return;
    const t = decodeEntities(raw).replace(RESERVED, "");
    if (!t) return;
    add(t);
    for (let i = stack.length - 1; i > 0; i--) {
      if (stack[i].fact !== undefined) facts[stack[i].fact!].text += t;
      if (stack[i].link !== undefined) links[links.length - 1].t += t;
    }
  };

  const TAG = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<!(?:[^>])*>|<\?[^>]*>|<(\/?)([a-zA-Z][\w:.-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
  let last = 0;
  for (let m = TAG.exec(html); m; m = TAG.exec(html)) {
    if (m.index > last) text(html.slice(last, m.index));
    last = TAG.lastIndex;
    const name = m[2]?.toLowerCase();
    if (!name) continue; // comment, doctype, processing instruction
    const closing = m[1] === "/";
    const attrs = m[3];

    if (skipping) {
      if (closing && name === skipping) skipping = null;
      continue;
    }
    if (!closing && SKIP.has(name)) {
      if (!/\/\s*$/.test(attrs)) skipping = name;
      continue;
    }

    if (name === "table") {
      if (closing) {
        if (depth > 0 && --depth === 0) endTable();
      } else {
        if (depth === 0) {
          flush();
          rows = [];
          spans = [];
          cell = null;
        }
        depth++;
      }
    } else if (depth === 1 && (name === "tr" || name === "td" || name === "th")) {
      if (!closing && name === "tr") startRow();
      else if (!closing) {
        endCell();
        startCell(attrs);
      } else if (name !== "tr") endCell();
    } else if (depth > 0 && (BLOCK.has(name) || name === "tr" || name === "td" || name === "th")) {
      (cell as { p: Para } | null)?.p.add(" ", top().bold);
    } else if (depth === 0 && BLOCK.has(name)) {
      flush();
    }

    // A place the document's own links point to: the next block starts there.
    if (!closing && targets.size) {
      const id = attrs.includes("id=") || attrs.includes("ID=") ? attr(attrs, "id") : null;
      if (id && targets.has(id)) waiting.push(id);
      const named = name === "a" ? attr(attrs, "name") : null;
      if (named && targets.has(named)) waiting.push(named);
    }

    if (VOID.has(name) || /\/\s*$/.test(attrs)) continue;
    if (closing) {
      // Pop to the matching element; a stray closing tag is ignored.
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].name === name) {
          for (let j = stack.length - 1; j >= i; j--) if (stack[j].fact !== undefined && !stack[j].hidden) add(END);
          stack.length = i;
          break;
        }
      }
      continue;
    }
    const parent = top();
    const style = styleOf(attrs);
    const weight = /font-weight\s*:\s*([a-z0-9]+)/.exec(style)?.[1];
    const fontStyle = /font-style\s*:\s*([a-z]+)/.exec(style)?.[1];
    const deco = /text-decoration(?:-line)?\s*:\s*([a-z\s-]+)/.exec(style)?.[1];
    const classic = CLASSIC_EMPHASIS[name];
    const frame: Frame = {
      name,
      bold: weight ? weight === "bold" || weight === "bolder" || Number(weight) >= 600 : classic === "b" || parent.bold,
      italic: fontStyle ? fontStyle === "italic" || fontStyle === "oblique" : classic === "i" || parent.italic,
      under: deco ? deco.includes("underline") : classic === "u" || parent.under,
      hidden: parent.hidden || /display\s*:\s*none/.test(style),
      size: /font-size\s*:\s*([\d.]+[a-z%]*)/.exec(style)?.[1] ?? parent.size,
    };
    stack.push(frame);
    if (name === "ix:nonfraction" && !frame.hidden) {
      frame.fact = facts.length;
      facts.push({ attrs, text: "" });
      add(startMark(frame.fact));
    } else if (name === "a" && targets.size) {
      const to = /(?:^|\s)href\s*=\s*["']#([^"']+)["']/i.exec(attrs)?.[1];
      if (to) {
        frame.link = to;
        links.push({ to, t: "" });
      }
    }
  }
  if (last < html.length) text(html.slice(last));
  if (depth > 0) endTable();
  flush();
  titlesBySize(sized);
  const kept = dropRunningLines(blocks);
  // A place whose first line was a page header starts at the next line that stayed.
  const stays = new Set(kept);
  const next = new Map<HtmlBlock, HtmlBlock>();
  let after: HtmlBlock | undefined;
  for (let i = blocks.length - 1; i >= 0; i--) {
    if (stays.has(blocks[i])) after = blocks[i];
    else if (after) next.set(blocks[i], after);
  }
  for (const [id, b] of anchors) if (!stays.has(b)) {
    const to = next.get(b);
    if (to) anchors.set(id, to);
    else anchors.delete(id);
  }
  return { blocks: kept, facts, links: links.map((l) => ({ to: l.to, t: l.t.replace(/\s+/g, " ").trim() })), anchors };
}

/** Some reports (Intel's) set their titles larger than the text instead of bold: a short line in a size the text hardly uses. */
function titlesBySize(lines: { b: Extract<HtmlBlock, { k: "p" }>; size: string }[]) {
  const used = new Map<string, number>();
  let all = 0;
  for (const { b, size } of lines) {
    used.set(size, (used.get(size) ?? 0) + b.t.length);
    all += b.t.length;
  }
  used.delete("");
  const body = [...used].sort((x, y) => y[1] - x[1])[0]?.[0];
  if (!body) return;
  const unit = (s: string) => s.replace(/[\d.]+/, "");
  for (const { b, size } of lines)
    if (!b.e && b.t.length <= 200 && size && unit(size) === unit(body) && Number.parseFloat(size) >= Number.parseFloat(body) * 1.2 && used.get(size)! < all * 0.1 && /[A-Za-z]{3}/.test(b.t)) {
      b.e = true;
      b.look = size;
      delete b.lead;
    }
}

const ITEM_LINE = /^(?:part\s+[iv]+\s*[,.:\-–—]?\s*)?item[\s ]*\d{1,2}[a-d]?\b/i;

/** Page headers and footers ("Microsoft Corporation | 2026 Form 10-K | 19", "Table of Contents"): short lines repeated on many pages. */
function dropRunningLines(blocks: HtmlBlock[]): HtmlBlock[] {
  const key = (t: string) => t.replace(/\d+/g, "#");
  const counts = new Map<string, number>();
  for (const b of blocks) if (b.k === "p" && b.t.length <= 100) counts.set(key(b.t), (counts.get(key(b.t)) ?? 0) + 1);
  return blocks.filter((b) => !(b.k === "p" && b.t.length <= 100 && (counts.get(key(b.t)) ?? 0) >= 4 && !ITEM_LINE.test(b.t)));
}

