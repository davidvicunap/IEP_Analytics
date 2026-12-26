// A 10-K's risk factors against the year before: the title of each risk, and which ones are new,
// reworded or gone. Pure; checked by hand on real filings.

type Titled = { k: "p"; t: string; e?: true; h?: number } | { k: "table" | "grid" };

/** A block's risk title: an emphasized paragraph, or the emphasized sentence a paragraph opens with. */
export function riskTitle(b: Titled): string | null {
  if (b.k !== "p") return null;
  const t = b.e ? b.t : b.h ? b.t.slice(0, b.h).trim() : "";
  if (t.length < (b.e ? 50 : 25) || t.length > 700 || CATEGORY.test(t) || INTRO.test(t) || /^[a-z]/.test(t) || (!b.e && !/[.!?]["”’)]?$/.test(t))) return null;
  return t;
}

/** The individual risk titles in a Risk factors section. Category headings ("Risks Related to Our Business") are left out. */
export const riskTitles = (blocks: readonly Titled[]): string[] => blocks.flatMap((b) => riskTitle(b) ?? []);

const INTRO = /^the (?:following|above)\b/i;
const CATEGORY = /^[^.]{0,110}\brisks?$|^(?:(?:general|other|additional|summary\s+of)\s+)?risks?\s+(?:factors?\s+)?(?:related|relating|associated|regarding|pertaining|concerning|specific|inherent|in connection)\b[^.]{0,110}$/i;

const STOP = new Set(["the", "and", "our", "for", "with", "that", "may", "could", "can", "are", "its", "from", "has", "have", "been", "which", "will", "these", "this", "other", "such", "not", "including", "into", "any", "their", "also", "more"]);

export function words(s: string): Set<string> {
  return new Set(
    s
      .toLowerCase()
      .replace(/[’‘`]/g, "'")
      .replace(/[^a-z0-9']+/g, " ")
      .split(" ")
      .filter((w) => w.length >= 3 && !STOP.has(w)),
  );
}

/**
 * How alike two titles are, 0-1: the average of the share of all their words they have in
 * common and the share of the shorter one's words found in the other (so a title that only
 * gained a clause still counts as the same risk, reworded).
 */
export function similarity(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return a.size === b.size ? 1 : 0;
  let both = 0;
  for (const w of a) if (b.has(w)) both++;
  return (both / (a.size + b.size - both) + both / Math.min(a.size, b.size)) / 2;
}

const norm = (s: string) => s.toLowerCase().replace(/[’‘`]/g, "'").replace(/[^a-z0-9]+/g, " ").trim();
export const REWORDED = 0.55;

export interface RiskDiff {
  added: string[];
  removed: string[];
  changed: { now: string; before: string }[];
  same: number;
  total: number; // titles this year
  totalBefore: number;
}

/**
 * This year's risk titles against last year's: identical (ignoring punctuation and case),
 * reworded (most of the words in common) or new; last year's left unmatched were removed.
 */
export function compareRisks(now: string[], before: string[]): RiskDiff {
  const used = new Set<number>();
  const beforeNorm = before.map(norm);
  const beforeWords = before.map(words);
  const diff: RiskDiff = { added: [], removed: [], changed: [], same: 0, total: now.length, totalBefore: before.length };
  const pending: number[] = [];
  now.forEach((t, i) => {
    const j = beforeNorm.findIndex((b, k) => !used.has(k) && b === norm(t));
    if (j >= 0) {
      used.add(j);
      diff.same++;
    } else pending.push(i);
  });
  // Best matches first, so a title doesn't take the partner a closer one needs.
  const pairs: { i: number; j: number; s: number }[] = [];
  for (const i of pending) {
    const w = words(now[i]);
    beforeWords.forEach((bw, j) => {
      if (used.has(j)) return;
      const s = similarity(w, bw);
      if (s >= REWORDED) pairs.push({ i, j, s });
    });
  }
  pairs.sort((a, b) => b.s - a.s);
  const matched = new Map<number, number>();
  for (const p of pairs) {
    if (matched.has(p.i) || used.has(p.j)) continue;
    matched.set(p.i, p.j);
    used.add(p.j);
  }
  for (const i of pending) {
    const j = matched.get(i);
    if (j === undefined) diff.added.push(now[i]);
    else diff.changed.push({ now: now[i], before: before[j] });
  }
  diff.removed = before.filter((_, j) => !used.has(j));
  return diff;
}
