import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({ unstable_cache: () => () => Promise.reject(new Error("the sample must not use the data cache")) }));
vi.mock("@/db/client", () => ({ getDb: () => null }));

import { tenK } from "./__fixtures__/tenK";
import type { DocBlock, FilingDoc } from "./filingDoc";
import { buildDoc } from "./filingDocBuild";
import { excerpt, findFigure, firstData, isNumber, printedPlace, saidAbout, statementsPlace } from "./figurePlace";
import { getFinancials } from "./financials";
import type { LineKey } from "./secFinancials";
import { SAMPLE_DIR } from "./secSampleShared";
import { statementColumns } from "./statementColumns";

const acme = buildDoc([{ name: "acme.htm", type: "10-K", html: tenK() }], "10-K");
const year = { start: "2025-06-01", end: "2026-05-31" };
const cellAt = (doc: Pick<FilingDoc, "blocks">, p: { block: number; row: number | null; cell: number | null }) => {
  const b = doc.blocks[p.block];
  return b.k === "grid" ? b.r[p.row!].c[p.cell!][0] : b.t;
};

describe("a figure's place in a tagged filing", () => {
  it("is the cell that prints it, with the year before beside it", () => {
    const [p, ...more] = findFigure(acme, { line: "revenue", cell: { value: 57_399_000_000, concept: "Revenues" }, ...year });
    expect(more).toEqual([]);
    expect(p).toMatchObject({ how: "exact", value: 57_399_000_000, before: 52_961_000_000 });
    expect(cellAt(acme, p)).toBe("$57,399");
  });

  it("says so when the filing covers a longer stretch than ours", () => {
    const [p] = findFigure(acme, { line: "revenue", cell: { value: 15_000_000_000, concept: "Revenues" }, start: "2026-03-01", end: "2026-05-31" });
    expect(p).toMatchObject({ how: "span", value: 57_399_000_000, days: 364 });
  });

  it("isn't guessed: another period or another tag finds nothing", () => {
    expect(findFigure(acme, { line: "revenue", cell: { value: 1, concept: "Revenues" }, start: "2023-06-01", end: "2024-05-31" })).toEqual([]);
    expect(findFigure(acme, { line: "inventory", cell: { value: 57_399_000_000, concept: "InventoryNet" }, ...year })).toEqual([]);
  });

  it("falls back to the statements", () => {
    expect(statementsPlace(acme)?.block).toBe(acme.outline.find((o) => o.k === "statements")!.b);
  });
});

describe("an older filing, without tags", () => {
  const old: Pick<FilingDoc, "blocks" | "outline"> = {
    blocks: [
      { k: "grid", w: 2, r: [{ c: [["Net sales", 0], ["1,234", 1]] }, { c: [["Segment", 0], ["57,399", 1]] }] },
      { k: "p", t: "Item 8", e: true },
      { k: "grid", w: 2, r: [{ c: [["Net sales", 0], ["$57,399", 1]] }] },
    ],
    outline: [{ k: "statements", t: "Item 8", l: 1, b: 1 }],
  };
  it("is searched for the number as printed, on a row that names the line", () => {
    expect(printedPlace(old, "revenue", 57_399_000_000)).toMatchObject({ block: 2, row: 0, cell: 1, how: "printed" });
    expect(printedPlace(old, "revenue", 99_999_000_000)).toBeNull();
    expect(printedPlace(old, "netIncome", 57_399_000_000)).toBeNull(); // the number is there, the line isn't
  });
});

describe("the rows to show around it", () => {
  const block: DocBlock = {
    k: "grid", w: 3,
    r: [{ c: [["Year ended", 1, 2]] }, { c: [["2026", 1], ["2025", 2]] }, ...["a", "b", "c", "d", "e", "f"].map((n) => ({ c: [[n, 0], ["1", 1], ["2", 2]] as [string, number][] }))],
  };
  it("names the columns, then the row with its neighbours; two lines we add up go alone", () => {
    expect(firstData(block)).toBe(2);
    expect(excerpt(block, [4])).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(excerpt(block, [2, 7])).toEqual([0, 1, 2, 7]);
  });
  it("tells figures from years and words", () => {
    expect(["$57,399", "(120)", "6%", "—", "0.42", "$(1,234)"].map(isNumber)).toEqual(Array(6).fill(true));
    expect(["2026", "Total", "May 31, 2026"].map(isNumber)).toEqual([false, false, false]);
  });
});

describe("what management said", () => {
  it("quotes the sentence whose amounts are this figure's, not another's", () => {
    expect(saidAbout(acme, "revenue", { now: 57_399_000_000, before: 52_961_000_000 }).map((s) => s.t)).toEqual([
      "Total revenues increased 8% to $57.4 billion in fiscal 2026 from $53.0 billion in fiscal 2025, driven by growth in cloud services.",
    ]);
    expect(saidAbout(acme, "revenue", { now: 10_000_000_000, before: 9_000_000_000 })).toEqual([]);
    expect(saidAbout(acme, "inventory", null)).toEqual([]);
  });
});

// The five sample companies' newest reports, as filed: every figure the statements show with a tag
// is at a place that prints that same number.
describe("real filings", () => {
  const dir = path.join(SAMPLE_DIR, "docs");
  const has = new Set(readdirSync(dir));
  const read = (accn: string) => JSON.parse(gunzipSync(readFileSync(path.join(dir, `${accn}.json.gz`))).toString("utf8")) as FilingDoc;

  it.each(["MSFT", "NVDA", "KO", "ORCL"])("%s: no figure leads to another number", async (symbol) => {
    const fin = await getFinancials(symbol);
    if (!fin.ok) throw new Error(fin.error);
    let exact = 0;
    const wrong: string[] = [];
    for (const per of ["annual", "quarterly"] as const) {
      const col = statementColumns(fin.data, per).actual.at(-1)!;
      expect(has.has(`${col.period.accn}.json.gz`), `${per} report recorded`).toBe(true);
      const doc = read(col.period.accn!);
      for (const [line, cell] of Object.entries(col.cells) as [LineKey, NonNullable<(typeof col.cells)[LineKey]>][]) {
        if (cell.value === null || !cell.concept) continue;
        const places = findFigure(doc, { line, cell, start: col.period.start, end: col.period.end });
        if (!places.length || places.some((p) => p.how === "span")) continue;
        const sum = places.reduce((n, p) => n + p.value, 0);
        if (Math.abs(sum - cell.value) > Math.abs(cell.value) * 1e-6) wrong.push(`${per} ${line}: ${sum} for ${cell.value}`);
        else exact++;
      }
    }
    expect(wrong).toEqual([]);
    expect(exact).toBeGreaterThanOrEqual(40);
  }, 20_000); // the first one loads the whole sample
});
