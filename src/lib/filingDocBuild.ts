// From a filing's HTML to the report we keep (filingDoc.ts): readable blocks, an outline from its
// items, its own table of contents and its headings, and the place of every figure it tags.
// Pure and server-side; checked on real 10-Ks, 10-Qs, press releases and proxies.
import { readHtml, type HtmlBlock, type HtmlDoc } from "./filingHtml";
import { DOC_VERSION, type DocBlock, type DocFact, type FilingDoc, type KnownSection, type OutlineEntry } from "./filingDoc";

/** A file of the filing: its name at the SEC, its type ("10-Q", "EX-99.1") and its HTML. */
export interface SourceFile {
  name: string;
  type: string;
  html: string;
}

/** Text kept per report: beyond this the end is dropped and the reader says so. */
export const MAX_CHARS = 3_000_000;

// ---- Items ------------------------------------------------------------------------------------

const ANNUAL: Record<string, KnownSection> = {
  "1": "business", "1a": "risks", "1b": "staff", "1c": "cyber", "2": "properties", "3": "legal", "4": "mine", "5": "market", "7": "mdna", "7a": "marketRisk",
  "8": "statements", "9": "accountants", "9a": "controls", "9b": "other", "9c": "foreign", "10": "directors", "11": "pay", "12": "ownership", "13": "related", "14": "fees", "15": "exhibits", "16": "summary",
};
const QUARTERLY: Record<string, KnownSection>[] = [
  { "1": "statements", "2": "mdna", "3": "marketRisk", "4": "controls" },
  { "1": "legal", "1a": "risks", "2": "buybacks", "3": "defaults", "4": "mine", "5": "other", "6": "exhibits" },
];

const ITEM = /^(?:part\s+(iv|i{1,3})\s*[,.:\-–—]?\s*)?items?[\s ]*(\d{1,2}[a-d]?)\b\s*[.:\-–—]?\s*(.*)$/i;
/** "Item 9.01(d). Financial Statements and Exhibits": some forms name the paragraph too, which isn't part of the title. */
const ITEM_8K = /^item[\s ]*(\d\.\d\d)\b\s*[.:\-–—]?\s*(?:\([a-z]\)\s*[.:]?\s*)?(.*)$/i;

/** The item a short heading line announces ("1a" for "Item 1A. Risk Factors"), or null for a reference inside a sentence. */
function itemLine(b: HtmlBlock): { item: string; rest: string } | null {
  if (b.k !== "p" || b.t.length > 180) return null;
  const m = ITEM.exec(b.t);
  if (!m) return null;
  const rest = m[3];
  // "Item 7 of this report…" inside a sentence is a reference, and "Item 1B, 1C" a page header.
  if (/^,/.test(rest) || /^(of|in|to|and|or|for|under|this|above|below|herein)\b/i.test(rest) || /\b(see|refer)\b/i.test(rest.slice(0, 40))) return null;
  return { item: m[2].toLowerCase(), rest };
}

const PARTS = [/^(?:(?:consolidated |condensed |unaudited |interim )*financial (?:statements|information)|management[’']?s discussion|quantitative and|controls and)/i, /^(?:legal|risk factors|unregistered|issuer purchases|defaults|mine safety|other information|exhibits)/i];
const rank = (item: string) => Number.parseInt(item, 10) * 10 + (/[a-d]$/.test(item) ? item.charCodeAt(item.length - 1) - 96 : 0);
const chars = (b: HtmlBlock) => (b.k === "p" ? b.t.length : b.rows.reduce((n, r) => n + r.cells.reduce((m, c) => m + c.t.length, 0), 0));

interface Found {
  key: string;
  title: string;
  level: 0 | 1 | 2;
  block: number;
}

/**
 * Where each item starts. The table of contents names them all too: that is the run of item lines
 * with next to nothing between them near the start (or a cross-reference index anywhere), so an
 * item starts at the line followed by the most text before the next one, and the items found
 * must come in order (a 10-Q may print its statements, Item 1, last in Part I: banks do).
 */
function items(blocks: readonly HtmlBlock[], quarterly: boolean, names: Names): Found[] {
  const upTo: number[] = [0];
  for (const b of blocks) upTo.push(upTo[upTo.length - 1] + chars(b));
  const lines: { b: number; item: string; rest: string; part: number }[] = [];
  let part = 0;
  blocks.forEach((b, i) => {
    if (b.k === "p" && b.t.length < 80) {
      const p = /^part\s+(iv|i{1,3})\b/i.exec(b.t);
      if (p) part = p[1].toLowerCase() === "i" ? 0 : 1;
    }
    const it = itemLine(b);
    // Both parts of a 10-Q have an Item 1 and an Item 2, and "Part I" isn't always printed again: the title tells.
    const told = it && quarterly ? PARTS.findIndex((re) => re.test(it.rest)) : -1;
    if (told >= 0) part = told;
    // Page headers repeat the item they are in: only its first line counts.
    const before = lines[lines.length - 1];
    if (it && !(before && before.item === it.item && before.part === part && upTo[i] - upTo[before.b] > 400)) lines.push({ b: i, ...it, part });
  });
  const best = new Map<string, { b: number; size: number; rest: string; item: string; part: number }>();
  lines.forEach((l, j) => {
    const next = lines.slice(j + 1).find((x) => x.item !== l.item || (quarterly && x.part !== l.part));
    const size = upTo[next ? next.b : blocks.length] - upTo[l.b + 1];
    const id = quarterly ? `${l.part}:${l.item}` : l.item;
    const had = best.get(id);
    if (!had || size > had.size) best.set(id, { b: l.b, size, rest: l.rest, item: l.item, part: l.part });
  });
  // In order: an item out of place (a cross-reference with text after it) is dropped.
  const inDoc = [...best.values()].sort((a, b) => a.b - b.b);
  const heaviest = (statementsLast: boolean) => {
    const order = (x: { item: string; part: number }) => (quarterly ? x.part * 1000 : 0) + (statementsLast && x.part === 0 && x.item === "1" ? 900 : rank(x.item));
    const weight: number[] = [];
    const from: number[] = [];
    inDoc.forEach((x, i) => {
      weight[i] = x.size + 1;
      from[i] = -1;
      for (let j = 0; j < i; j++) if (order(inDoc[j]) < order(x) && weight[j] + x.size + 1 > weight[i]) [weight[i], from[i]] = [weight[j] + x.size + 1, j];
    });
    const all = Math.max(...weight);
    const run: typeof inDoc = [];
    for (let i = weight.indexOf(all); i >= 0; i = from[i]) run.unshift(inDoc[i]);
    return { all, run };
  };
  if (!inDoc.length) return [];
  const usual = heaviest(false);
  const last = quarterly ? heaviest(true) : usual;
  const kept = (last.all > usual.all ? last : usual).run;
  const keyOf = (x: (typeof inDoc)[number]) => (quarterly ? QUARTERLY[x.part]?.[x.item] : ANNUAL[x.item]);
  return kept
    .map((x) => {
      // The title is on the line, or on the next one ("Item 1A." then "Risk Factors").
      const next = blocks[x.b + 1];
      const title = clean(bareTitle(x.rest || (next?.k === "p" && next.t.length < 160 ? next.t : "")), names);
      return { key: keyOf(x) ?? `item-${x.item}`, title: title || `Item ${x.item.toUpperCase()}`, level: 1 as const, block: x.b, size: x.size };
    })
    .filter((x) => !/^\W*reserved\W*$/i.test(x.title) || x.size > 400)
    .map(({ size: _, ...x }) => x);
}

/** "Part I. Item 1A. Risk Factors" → "Risk Factors". */
const bareTitle = (t: string) => t.replace(/^(?:part\s+(?:iv|i{1,3})\b\s*[.,:–—-]?\s*)?(?:items?\s*\d{1,2}[a-d]?\b\s*[.:–—-]?\s*)?/i, "");
const letters = (t: string) => t.toLowerCase().replace(/[^a-z]/g, "");

// ---- Headings ---------------------------------------------------------------------------------

const KEEP = new Set(["SEC", "GAAP", "EPS", "CEO", "CFO", "CEOS", "AI", "ESG", "LLC", "NVIDIA", "IBM", "II", "III", "IV", "U.S.", "US", "UK", "EU", "ADS", "IT", "R&D", "MD&A", "FDA", "TSR", "HR", "NYSE", "NASDAQ", "PSU", "RSU", "LTI", "NEO", "NEOS", "Q&A", "FAQ", "FAQS"]);

/** Words the report never writes in lower case, as it writes them: "Coca-Cola", "Azure". */
type Names = (word: string) => string | null;
const NO_NAMES: Names = () => null;

function namesIn(blocks: readonly HtmlBlock[]): Names {
  let known: Map<string, string | null> | null = null;
  return (word) => {
    if (!known) {
      known = new Map();
      for (const b of blocks) {
        if (b.k !== "p" || b.e || b.t.length < 60) continue;
        for (const w of b.t.match(/[A-Za-z][A-Za-z-]+/g) ?? []) {
          const low = w.toLowerCase();
          if (w === low) known.set(low, null);
          else if (!known.has(low) && w !== w.toUpperCase()) known.set(low, w);
        }
      }
    }
    return known.get(word) ?? null;
  };
}

/** A heading as we show it: single spaces, no page number or leader dots after it, capitals turned to a sentence. */
export function clean(t: string, names: Names = NO_NAMES): string {
  let s = t.replace(/\s+/g, " ").replace(/\s*[.…]{3,}\s*\d*$/, "").replace(/\s+\d{1,3}$/, (m) => (/(note|item|proposal|part|section|annex|fiscal|quarter|q)\s+\d{1,3}$/i.test(t) || Number(m) > 200 ? m : "")).trim();
  // "Balance Sheets as of June 30, 2026 and 2025": the dates are in the table's header.
  s = s.replace(/^(.*\b(?:statements?|sheets?|operations|income|schedule|accounts)\b.*?)[\s—–-]+(?:for|as of|at)\s+(?:the\s+)?(?:fiscal|three|six|nine|twelve|years?|quarters?|periods?|january|february|march|april|may|june|july|august|september|october|november|december)\b.*$/i, "$1");
  const only = s.replace(/[^A-Za-z]/g, "");
  if (only.length > 3 && (only === only.toUpperCase() || (only.length > 12 && (only.match(/[A-Z]/g) ?? []).length > only.length * 0.4))) {
    s = s
      .split(" ")
      .map((w, i) => {
        const bare = w.replace(/^[^A-Z0-9]+|[^A-Z0-9.]+$/g, "").replace(/[’']S$/, "").replace(/\.$/, (d) => (/\..*\.$/.test(w) ? d : ""));
        if (KEEP.has(bare) || /\d/.test(bare)) return w.replace(/([’'])S\b/, "$1s");
        const name = names(bare.toLowerCase());
        const low = name ? w.replace(bare, name).replace(/([’'])S\b/, "$1s") : w.toLowerCase().split("-").map((x) => (KEEP.has(x.toUpperCase()) && x.length > 2 ? x.toUpperCase() : x)).join("-");
        return i === 0 ? low.replace(/[a-z]/i, (c) => c.toUpperCase()) : low;
      })
      .join(" ");
  }
  return s.length > 140 ? `${s.slice(0, 137).trimEnd()}…` : s;
}

const heading = (b: HtmlBlock): b is Extract<HtmlBlock, { k: "p" }> =>
  b.k === "p" && b.e && b.t.length >= 3 && b.t.length <= 120 && /[A-Za-z]{3}/.test(b.t) && !/^[(•*]/.test(b.t) && !/\$\s?\d/.test(b.t) && !/[.;,]$/.test(b.t.replace(/\b(Inc|Corp|Co|Ltd|U\.S)\.$/, "")) && !/^(page|table of contents)\b/i.test(b.t);
const lookOf = (b: Extract<HtmlBlock, { k: "p" }>) => `${b.look}${b.t === b.t.toUpperCase() ? "A" : ""}`;

/** How much a look stands out: its size, then capitals, then bold. */
const standing = (look: string) => (Number.parseFloat(look) || 0) * 4 + (look.endsWith("A") ? 9 : 0) + (look.includes("b") ? 3 : 0) + (look.includes("u") ? 1 : 0);

/**
 * The headings of one rank inside a stretch of text: of the looks that come back, the one that
 * stands out most (a report prints its ranks in the same type each time).
 */
function byLook(blocks: readonly HtmlBlock[], from: number, to: number, min = 2, max = 60): number[] {
  const groups = new Map<string, number[]>();
  for (let i = from; i < to; i++) {
    const b = blocks[i];
    if (!heading(b)) continue;
    const l = lookOf(b);
    const g = groups.get(l) ?? [];
    // Two lines of one title count once.
    if (g[g.length - 1] !== i - 1) g.push(i);
    groups.set(l, g);
  }
  return [...groups].filter(([, g]) => g.length >= min && g.length <= max).sort((x, y) => standing(y[0]) - standing(x[0]))[0]?.[1] ?? [];
}

const NOTE = /^(?:note\s+\d{1,2}\b|\d{1,2}\.\s+[A-Z])/i;

/** Inside the statements: each note, by its number (the longest run of them that counts up from 1). */
const notes = (blocks: readonly HtmlBlock[], from: number, to: number): number[] => {
  const runs: { at: number[]; n: number }[] = [];
  for (let i = from; i < to; i++) {
    const b = blocks[i];
    if (b.k !== "p" || !b.e || b.t.length > 160 || !NOTE.test(b.t) || /continued\)?$/i.test(b.t)) continue;
    const k = Number(/\d{1,2}/.exec(b.t)![0]);
    if (k === 1) runs.push({ at: [i], n: 1 });
    else {
      const run = runs[runs.length - 1] ?? runs[runs.push({ at: [], n: 0 }) - 1];
      if (k > run.n && k <= run.n + 3) {
        run.at.push(i);
        run.n = k;
      }
    }
  }
  const best = runs.sort((x, y) => y.at.length - x.at.length)[0];
  return best && best.at.length >= 2 ? best.at : [];
};

/** What the report's own table of contents points to: titled places as written, back links left out. */
function contents(doc: HtmlDoc, index: Map<HtmlBlock, number>): Map<number, string> {
  const said = new Map<string, string[]>();
  for (const l of doc.links) said.set(l.to, [...(said.get(l.to) ?? []), l.t]);
  const out = new Map<number, string>();
  for (const [to, texts] of said) {
    const at = doc.anchors.get(to);
    const b = at ? index.get(at) : undefined;
    if (b === undefined) continue;
    if (texts.some((t) => /^(table\s*of(\s*contents)?|index|contents|back to (top|contents))$/i.test(t))) continue;
    // The page number ends the line; other numbers are part of the title ("Information About the 202", "6", "Meeting").
    const page = /^(\d{1,3}|[A-Z]-\d{1,3})$/;
    let last = texts.length;
    while (last > 0 && page.test(texts[last - 1])) last--;
    const words = texts.slice(0, last).filter((t) => t && !/^((on )?pages?\s*\d+.*|(part|item)\s*[\divxabc]+\.?)$/i.test(t));
    const numbered = last < texts.length;
    if (!words.length && !numbered && !texts.some((t) => /^(part|item)\b/i.test(t))) continue; // "see page 99": a reference, not the outline
    // A title split over several links is joined; one written twice counts once.
    let title = "";
    for (const w of words) {
      if (letters(w).length > 5 && letters(title).includes(letters(w))) continue;
      title = title.length > 5 && letters(w).includes(letters(title)) ? w : `${title} ${w}`.trim();
    }
    title = title.replace(/\s+([,.;:])/g, "$1");
    if (!/[A-Za-z]{3}/.test(title)) title = "";
    if (title) {
      // The heading itself reads better than the link to it (no lost spaces or digits).
      const key = letters(bareTitle(title)).slice(0, 14);
      const hit = [0, 1, 2].map((k) => doc.blocks[b + k]).find((x) => x?.k === "p" && x.t.length <= 140 && key.length >= 6 && letters(bareTitle(x.t)).startsWith(key));
      if (hit?.k === "p" && letters(hit.t) === letters(title)) title = respaced(title, hit.t);
      else if (hit?.k === "p" && hit.t.length >= title.length - 2) {
        if (title === title.toUpperCase()) title = hit.t.toUpperCase();
        else if ((hit.t.match(/[A-Z]/g) ?? []).length < letters(hit.t).length / 2) title = hit.t;
      }
    } else {
      // Only the page number is a link: the title is what's printed there.
      for (let i = b; i < b + 4 && !title; i++) {
        const x = doc.blocks[i];
        if (x?.k === "p" && x.t.length <= 140 && /[A-Za-z]{4}/.test(x.t) && !/^(part\s+[iv]+|.*\b(inc|corp|corporation|company|co)\.?|table of contents)$/i.test(x.t)) title = x.t;
      }
    }
    const line = doc.blocks[b];
    if (/^(financial|other) information$/i.test(title) || (line?.k === "p" && /^part\s+[iv]+\W+(financial|other) information$/i.test(line.t))) continue; // a part's title, over its items
    title = bareTitle(title).replace(/\s+page$/i, "") || title;
    if (title && !out.has(b)) out.set(b, title);
  }
  return out;
}

/**
 * Many 10-Ks leave a line in Item 8 ("see Item 15") and print the statements with the exhibits:
 * the outline's statements are where the tagged figures are.
 */
function statementsElsewhere(doc: HtmlDoc, found: Found[]) {
  const top = found.filter((f) => f.level === 1).sort((a, b) => a.block - b.block);
  const stub = top.find((f) => f.key === "statements");
  const tags = (f: Found) => doc.blocks.slice(f.block, top[top.indexOf(f) + 1]?.block).reduce((n, b) => n + (b.k === "p" ? b.marks.length : b.rows.reduce((m, r) => m + r.cells.reduce((q, c) => q + c.marks.length, 0), 0)), 0);
  if (!stub || tags(stub) > 20) return;
  const real = top.find((f) => f !== stub && tags(f) > 100);
  const inside = real && found.filter((f) => f.level === 2 && f.block > real.block).sort((a, b) => a.block - b.block);
  if (!real || !inside?.length || (top[top.indexOf(real) + 1] && inside[0].block > top[top.indexOf(real) + 1].block)) return;
  stub.key = "item-8";
  found.push({ key: "statements", title: "Financial statements", level: 1, block: inside[0].block });
  found.splice(found.indexOf(inside[0]), 1);
}

/** A link's words with the spacing of the heading it leads to: "Corpo ra te Results" is how the markup splits them. */
function respaced(title: string, heading: string): string {
  // The same letters `letters` compares: a number only the heading has ("1. Board of Directors") stays as it is.
  const from = [...title].filter((c) => letters(c));
  let i = 0;
  return [...heading].map((c) => (letters(c) ? (from[i++] ?? c) : c)).join("");
}

const DISCUSSION = /^(the following is )?management[’']?s discussion and analysis\b/i;
const STATEMENTS = /^((audited |condensed )?consolidated )?(financial statements|statements? of (income|operations|earnings))\b|^management[’']?s report on internal|^reports? of independent/i;

/**
 * Banks print their annual report inside the form: Item 7 only says where the discussion is.
 * The section then starts at the discussion itself, and the statements where it ends.
 */
function discussionElsewhere(doc: HtmlDoc, found: Found[], size: (a: number, b: number) => number) {
  const inOrder = () => found.sort((a, b) => a.block - b.block);
  const top = inOrder().filter((f) => f.level === 1);
  const stub = top.find((f) => f.key === "mdna");
  if (stub && size(stub.block, top[top.indexOf(stub) + 1]?.block ?? doc.blocks.length) > 2_500) return;
  const parts = found.filter((f) => f.level === 2);
  // (Some print the title at the top of every page: it is dropped from the text, and the contents still point at it.)
  const titled = new Set(parts.filter((f) => DISCUSSION.test(f.title)).map((f) => f.block));
  for (let i = 0; i < doc.blocks.length; i++) {
    const b = doc.blocks[i];
    if (!(titled.has(i) || (b.k === "p" && DISCUSSION.test(b.t))) || (stub && (i === stub.block || i === stub.block + 1))) continue;
    const near = parts.find((f) => f.block >= i - 2 && f.block <= i + 3);
    const start = Math.min(i, near?.block ?? i);
    const stop = parts.find((f) => f.block > start && STATEMENTS.test(f.title));
    if (!near || !stop || size(start, stop.block) < 40_000) continue;
    const old = top.find((f) => f.key === "statements");
    if (old) Object.assign(old, /^item\b/i.test((doc.blocks[old.block] as { t?: string }).t ?? "") ? { key: "item-8" } : { key: "", title: "Financial highlights" });
    if (stub) stub.key = "item-7";
    found.push({ key: "mdna", title: "Management’s discussion and analysis", level: 1, block: start }, { key: "statements", title: "Financial statements", level: 1, block: stop.block });
    for (const f of [start, stop.block].flatMap((at) => found.filter((x) => x.level === 2 && x.block === at))) found.splice(found.indexOf(f), 1);
    return;
  }
}

/** Sections by their usual titles, for reports that never write "Item 7": GE, Intel, Citigroup. */
const TITLES: [KnownSection, RegExp][] = [
  ["business", /^(?:about\s+\S.{0,40}|(?:our |description of |general )?business(?: overview)?|(?:company )?overview|our (?:company|strategy))$/i],
  ["risks", /^risk factors$/i],
  ["cyber", /^cybersecurity$/i],
  ["properties", /^properties$/i],
  ["legal", /^legal proceedings$/i],
  ["mdna", /^management[’']?s discussion and analysis\b/i],
  ["marketRisk", /^quantitative and qualitative disclosures? about market risk$/i],
  ["controls", /^controls and procedures$/i],
  ["statements", /^(?:(?:consolidated |condensed )*financial statements\b|(?:consolidated |condensed )*statements? of (?:earnings|income|operations)$)/i],
  ["exhibits", /^exhibits\b/i],
];
/** Titles that end a section without being one we know. */
const APART = /^(?:signatures?|form 10-[kq] cross.?reference|directors, executive|forward-looking statements|key terms|glossary)\b/i;

/** The report's own headings with the usual sections named and the rest inside them. Leaves them as they are when the discussion can't be told. */
function nameSections(doc: HtmlDoc, found: Found[], quarterly: boolean) {
  const { blocks } = doc;
  const taken = new Set<string>();
  found.sort((a, b) => a.block - b.block);
  const known = (t: string) => TITLES.find(([k, re]) => !taken.has(k) && !(quarterly && k === "business") && re.test(t.replace(/[.:\s]+$/, "")))?.[0];
  // A contents line that links only its page number lands on the text under the title.
  for (const f of found) {
    const above = blocks[f.block - 1];
    if (above?.k === "p" && above.t.length < 80 && known(above.t) && !found.some((x) => x.block === f.block - 1)) Object.assign(f, { block: f.block - 1, title: clean(above.t) });
    // A page that opens with its running header: the section starts at its title.
    const below = blocks[f.block + 1];
    if (blocks[f.block].k !== "p" && below?.k === "p" && known(f.title) && letters(below.t) === letters(f.title) && !found.some((x) => x.block === f.block + 1)) f.block++;
  }
  const main = found.flatMap((f) => {
    const key = known(f.title);
    if (key) taken.add(key);
    return key ? [{ f, key }] : [];
  });
  if (!taken.has("mdna") || main.length < 3) return;
  for (const { f, key } of main) f.key = key;
  let inside = false;
  for (const f of found) {
    if (f.key || APART.test(f.title)) inside = !!f.key;
    else if (inside) f.level = 2;
  }
}

/** Text long enough to need headings of its own. */
const LONG = 12_000;

/** The outline of one document. */
function outlineOf(doc: HtmlDoc, form: string): Found[] {
  const { blocks } = doc;
  const index = new Map(blocks.map((b, i) => [b, i]));
  const size = (a: number, b: number) => blocks.slice(a, b).reduce((n, x) => n + chars(x), 0);
  const toc = contents(doc, index);
  const names = namesIn(blocks);
  const out: Found[] = [];
  const add = (block: number, level: 1 | 2, title?: string) => {
    const b = blocks[block];
    const t = title ?? (b.k === "p" ? clean(b.t, names) : "");
    if (t && !/^\W*reserved\W*$/i.test(t) && !out.some((o) => o.block === block)) out.push({ key: "", title: t, level, block });
  };

  if (/^8-K/.test(form)) {
    blocks.forEach((b, i) => {
      const m = b.k === "p" && b.t.length < 200 ? ITEM_8K.exec(b.t) : null;
      const next = blocks[i + 1];
      if (m) out.push({ key: `item-${m[1]}`, title: clean(m[2] || (next?.k === "p" && next.t.length < 160 ? next.t : "")) || `Item ${m[1]}`, level: 1, block: i });
    });
    return out;
  }
  const quarterly = /^10-Q/.test(form);
  const main = quarterly || /^(10-K|20-F)/.test(form) ? items(blocks, quarterly, names) : [];
  if (main.length >= 3) {
    out.push(...main);
    main.forEach((m, i) => {
      const end = main[i + 1]?.block ?? blocks.length;
      // (The place right before the next item is that item's own.)
      const following = main[i + 1] ? letters(main[i + 1].title) : "";
      for (const [b, t] of toc) if (b > m.block + 1 && b < end && !(b >= end - 3 && letters(t) === following) && !(b <= m.block + 4 && letters(clean(t)) === letters(m.title))) add(b, 2, clean(t, names));
      if (m.key === "statements" || m.key === "exhibits") {
        const start = [...toc].find(([b, t]) => b > m.block && b < end && /^notes to\b/i.test(t))?.[0];
        const numbered = notes(blocks, start ?? m.block + 1, end);
        for (const b of numbered) add(b, 2);
        // Notes without a number in the title: the headings after "Notes to…".
        if (!numbered.length && start && size(start, end) > LONG) for (const b of byLook(blocks, start + 1, end)) add(b, 2);
      }
      // A long section without places of its own in the contents: its headings.
      if (!out.some((o) => o.level === 2 && o.block > m.block && o.block < end) && size(m.block, end) > LONG) for (const b of byLook(blocks, m.block + 2, end)) add(b, 2);
    });
    statementsElsewhere(doc, out);
    discussionElsewhere(doc, out, size);
  } else if (toc.size >= 5) {
    // A proxy prints its chapters in capitals and their parts in plain type.
    const caps = (t: string) => t.length > 3 && t === t.toUpperCase();
    const ranked = [...toc.values()].filter(caps).length >= 3 && toc.size > 12;
    for (const [b, t] of toc) add(b, ranked && !caps(t) ? 2 : 1, clean(t, names));
    if (/^10-[KQ]/.test(form)) nameSections(doc, out, quarterly);
  } else {
    for (const b of byLook(blocks, 0, blocks.length)) add(b, 1);
  }
  return out;
}

// ---- Figures ----------------------------------------------------------------------------------

const attrOf = (attrs: string, name: string) => new RegExp(`\\s${name}\\s*=\\s*"([^"]*)"`, "i").exec(` ${attrs}`)?.[1] ?? null;

/** The filing's periods by context, for the whole company only (a segment's figure has its own context). */
export function contextsOf(html: string): Map<string, [string | null, string]> {
  const out = new Map<string, [string | null, string]>();
  for (const m of html.matchAll(/<(?:[\w-]+:)?context\b[^>]*\sid\s*=\s*"([^"]+)"[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?context>/gi)) {
    const body = m[2];
    if (/<(?:[\w-]+:)?(segment|scenario)\b/i.test(body)) continue;
    const day = (tag: string) => new RegExp(`<(?:[\\w-]+:)?${tag}\\b[^>]*>\\s*(\\d{4}-\\d{2}-\\d{2})`, "i").exec(body)?.[1] ?? null;
    const at = day("instant");
    const end = day("endDate");
    if (at) out.set(m[1], [null, at]);
    else if (end) out.set(m[1], [day("startDate"), end]);
  }
  return out;
}

/** The number a tag stands for: what is printed, its scale and its sign. */
export function factValue(attrs: string, text: string): number | null {
  if (/xsi:nil\s*=\s*"true"/i.test(attrs)) return null;
  const format = attrOf(attrs, "format") ?? "";
  if (/zero|nocontent/i.test(format)) return 0;
  const t = text.replace(/[\s$€£,]/g, "");
  if (!/^\(?\d*\.?\d+\)?$/.test(t)) return null;
  const n = Number(t.replace(/[()]/g, "")) * 10 ** Number(attrOf(attrs, "scale") ?? 0);
  // Decimal scaling leaves tails like 17.950000000000003.
  const v = Number(n.toPrecision(15));
  return Number.isFinite(v) ? (attrOf(attrs, "sign") === "-" ? -v : v) : null;
}

// ---- The report -------------------------------------------------------------------------------

const pageLine = (t: string) => /^(\d{1,3}|[A-Z]-\d{1,3}|table of contents|index)$/i.test(t);
const partLine = (t: string) => /^(part\s+(iv|i{1,3})\.?\s*)?(items?\s*\d{1,2}[a-d]?(\s*[,&]\s*\d{1,2}[a-d]?)*\.?)?$/i.test(t);

const itemNumber = (t: string) => /^(?:part\s+[iv]+\.?\s*)?items?\s*(\d{1,2}[a-d]?)\b/i.exec(t)?.[1].toLowerCase() ?? null;

const fileKey = (type: string, first: boolean): KnownSection => (/^EX-99/i.test(type) ? (first ? "release" : "commentary") : /^EX-13/i.test(type) ? "annualReport" : "cover");

/** One report from its files: the main document alone, or an 8-K's press release first and the form after it. */
export function buildDoc(files: readonly SourceFile[], form: string): FilingDoc {
  const out: FilingDoc = { v: DOC_VERSION, blocks: [], outline: [], periods: [], facts: [], files: [] };
  const periodAt = new Map<string, number>();
  const used = new Set<string>();
  let total = 0;
  files.forEach((file, n) => {
    if (out.cut) return;
    const html = readHtml(file.html);
    const exhibit = /^EX-/i.test(file.type);
    const line = (i: number) => (html.blocks[i]?.k === "p" ? (html.blocks[i] as { t: string }).t : "");
    // A page that opens with "Item 2" above "ITEM 2. MANAGEMENT'S DISCUSSION…": the section starts at its title.
    const found = outlineOf(html, exhibit ? "" : form).map((f) => (partLine(line(f.block)) && itemNumber(line(f.block)) !== null && !partLine(line(f.block + 1)) && itemNumber(line(f.block)) === itemNumber(line(f.block + 1)) ? { ...f, block: f.block + 1 } : f));
    const starts = new Set(found.map((f) => f.block));
    // Page numbers and the "PART I / Item 1" lines each page repeats aren't part of the text.
    const times = new Map<string, number>();
    for (const b of html.blocks) if (b.k === "p" && partLine(b.t)) times.set(b.t, (times.get(b.t) ?? 0) + 1);
    const keep = html.blocks.map((b, i) => {
      if (b.k !== "p" || starts.has(i)) return true;
      if (pageLine(b.t)) return false;
      if (!partLine(b.t)) return true;
      return times.get(b.t) === 1 && !starts.has(i - 1) && !starts.has(i + 1);
    });
    const base = out.blocks.length;
    const at: number[] = []; // each block's place in the report
    const contexts = html.facts.length ? contextsOf(file.html) : new Map<string, [string | null, string]>();
    const fact = (i: number, block: number, x: number, y: number) => {
      const f = html.facts[i];
      const name = attrOf(f.attrs, "name") ?? "";
      const concept = /^(?:us-gaap|ifrs-full):(.+)$/.exec(name)?.[1];
      const period = contexts.get(attrOf(f.attrs, "contextRef") ?? "");
      if (!concept || !period) return;
      const v = factValue(f.attrs, f.text);
      if (v === null) return;
      const key = period.join("/");
      if (!periodAt.has(key)) {
        periodAt.set(key, out.periods.length);
        out.periods.push(period);
      }
      out.facts.push([concept, periodAt.get(key)!, v, block, x, y] satisfies DocFact);
    };
    for (let i = 0; i < html.blocks.length; i++) {
      at[i] = out.blocks.length;
      if (!keep[i]) continue;
      const b = html.blocks[i];
      total += chars(b);
      if (total > MAX_CHARS) {
        out.cut = true;
        break;
      }
      const here = out.blocks.length;
      if (b.k === "p") {
        out.blocks.push(b.e ? { k: "p", t: b.t, e: true } : b.lead ? { k: "p", t: b.t, h: b.lead } : { k: "p", t: b.t });
        for (const m of b.marks) fact(m.i, here, m.s, m.e);
      } else {
        const block: DocBlock = { k: "grid", w: b.cols, r: b.rows.map((r) => ({ c: r.cells.map((c) => (c.n > 1 ? [c.t, c.c, c.n] : [c.t, c.c])), ...(r.e ? { e: true as const } : {}) })) };
        out.blocks.push(block);
        b.rows.forEach((r, x) => r.cells.forEach((c, y) => c.marks.forEach((m) => fact(m.i, here, x, y))));
      }
    }
    if (out.blocks.length === base) return;
    out.files.push({ name: file.name, type: file.type, b: base });
    const entry = (e: Omit<OutlineEntry, "k"> & { k: string }) => {
      const last = out.outline[out.outline.length - 1];
      if (last && last.l === e.l && last.b >= e.b - 1 && letters(last.t) === letters(e.t)) return; // the same title twice
      let k = e.k || `s${e.b}`;
      if (used.has(k)) k = `s${e.b}`;
      if (used.has(k)) return;
      used.add(k);
      out.outline.push({ ...e, k });
    };
    if (files.length > 1) entry({ k: n === 0 || exhibit ? fileKey(file.type, n === 0) : "cover", t: exhibit ? clean(firstHeading(html.blocks) ?? file.type) : form, l: 0, b: base });
    for (const f of found.sort((a, b) => a.block - b.block)) if (at[f.block] !== undefined && at[f.block] < out.blocks.length) entry({ k: f.key, t: f.title, l: f.level, b: at[f.block] });
  });
  return out;
}

const firstHeading = (blocks: readonly HtmlBlock[]) => blocks.slice(0, 12).find(heading)?.t;
