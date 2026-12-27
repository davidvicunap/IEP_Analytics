// The line a few typed words name: "azure growth", "latin america", "data center". Every word has to
// be in the line's name (or be a word for growth); among those, the shortest name that says the most
// of it wins. Pure.
export interface NamedLine<T extends string> {
  id: T;
  /** Its name, its older names and the words for its kind. */
  text: string;
  /** Its figures are changes already. */
  change: boolean;
}

const plain = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
const GROWTH = new Set(["growth", "crecimiento", "change", "cambio", "variacion"]);
const SMALL = new Set(["and", "y", "the", "of", "de", "del", "la", "el", "los", "las", "in", "en"]);

/** `asChange`: growth was asked of a line that gives amounts, so it should read as change. */
export function findLine<T extends string>(asked: string, lines: readonly NamedLine<T>[]): { id: T; asChange: boolean } | null {
  const words = plain(asked).split(" ").filter((w) => w && !SMALL.has(w));
  const wantsGrowth = words.some((w) => GROWTH.has(w));
  const names = words.filter((w) => !GROWTH.has(w));
  if (!names.length) return null;
  let best: { id: T; asChange: boolean; score: number } | null = null;
  lines.forEach((l, i) => {
    const has = plain(l.text).split(" ");
    let score = 0;
    for (const w of names) {
      if (has.includes(w)) score += 4;
      else if (w.length >= 3 && has.some((x) => x.startsWith(w))) score += 2;
      else return;
    }
    // A growth line when growth is asked, an amount when it isn't; then the shorter name, then the order given.
    if (l.change === wantsGrowth) score += 3;
    score -= new Set(has).size * 0.05 + i * 0.0001;
    if (!best || score > best.score) best = { id: l.id, asChange: wantsGrowth && !l.change, score };
  });
  return best && { id: (best as { id: T }).id, asChange: (best as { asChange: boolean }).asChange };
}
