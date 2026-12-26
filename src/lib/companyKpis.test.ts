import { gunzipSync } from "node:zlib";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { KPI_VERSION, countRows, kpiFacts, kpiLines, kpiName, readSentence, type KpiFacts } from "./companyKpis";
import type { DocBlock, FilingDoc } from "./filingDoc";
import type { HistoryPeriod } from "./segmentHistory";

const says = (s: string) => readSentence(s).map((f) => [f.n, f.m, f.u, f.v]);

describe("what one sentence says", () => {
  it("a change on the year before, up, down or even", () => {
    expect(says("Azure and other cloud services revenue increased 41%.")).toEqual([["Azure and other cloud services revenue", "growth", "pct", 0.41]]);
    expect(says("• Xbox hardware revenue decreased 29% driven by lower volume of consoles sold.")).toEqual([["Xbox hardware revenue", "growth", "pct", -0.29]]);
    expect(says("Search advertising revenue increased $1.2 billion or 9%.")).toEqual([["Search advertising revenue", "growth", "pct", 0.09]]);
    expect(says("Unit case volume in Latin America was even.")).toEqual([["Unit case volume in Latin America", "growth", "pct", 0]]);
  });
  it("a level too, when the same sentence gives it", () => {
    expect(says("Data Center revenue was $107.6 billion, up 110% from a year ago.")).toEqual([
      ["Data Center revenue", "growth", "pct", 1.1],
      ["Data Center revenue", "amount", "usd", 107.6e9],
    ]);
  });
  it("on the year before, not on the quarter before", () => {
    expect(says("Data Center revenue was $30.8 billion, up 17% from the previous quarter and up 112% from a year ago.")[0]).toEqual(["Data Center revenue", "growth", "pct", 1.12]);
    expect(says("Gaming revenue increased 14% sequentially.")).toEqual([]);
  });
  it("leaves out what can't be told apart, the statements' own lines and costs", () => {
    expect(says("Revenue for Compute and Networking increased 12% and 30%, respectively.")).toEqual([]);
    expect(says("Total revenue increased 17%.")).toEqual([]);
    expect(says("Operating income increased 21%.")).toEqual([]);
    expect(says("Research and development expenses increased 10%.")).toEqual([]);
    expect(says("This increased 12% as customers moved.")).toEqual([]);
  });
  it("keeps the whole sentence as its source", () => {
    const s = "LinkedIn revenue increased 11% with growth across all lines of business.";
    expect(readSentence(s)[0].q).toBe(s);
  });
});

it("names one thing the same way however the sentence puts it", () => {
  expect(kpiName("In Latin America, unit case volume")?.name).toBe("Unit case volume in Latin America");
  expect(kpiName("Our Microsoft Cloud revenue")?.name).toBe("Microsoft Cloud revenue");
  expect(kpiName("Azure revenue (formerly Azure and other cloud services revenue)")).toEqual({ name: "Azure revenue", was: "Azure and other cloud services revenue" });
  expect(kpiName("These results")).toBeNull();
});

const p = (t: string): DocBlock => ({ k: "p", t }) as DocBlock;
const report = (texts: string[]): Pick<FilingDoc, "blocks" | "outline"> => ({ blocks: texts.map(p), outline: [{ k: "mdna", t: "MD&A", b: 0, l: 1 }] as unknown as FilingDoc["outline"] });
const ref = (accn: string, form: string, filed: string, reportDate: string) => ({ accn, form, filed, reportDate });

describe("what a report says", () => {
  it("only of its own period: no running totals in a 10-Q", () => {
    const f = kpiFacts(report(["Three months ended September 30, 2026", "Azure revenue increased 48%.", "Nine months ended September 30, 2026", "Azure revenue increased 44%."]), ref("q", "10-Q", "2026-10-28", "2026-09-30"));
    expect(f.p).toBe("Q");
    expect(f.rows.map((r) => [r.n, r.v, r.b])).toEqual([["Azure revenue", 0.48, 1]]);
  });
  it("nothing of a name it gives two different changes", () => {
    expect(kpiFacts(report(["Azure revenue increased 48%.", "Something else.", "Azure revenue increased 12%."]), ref("k", "10-K", "2026-07-28", "2026-06-30")).rows).toEqual([]);
  });
});

it("counts people or stores from a table only when its own arithmetic holds", () => {
  const grid = (rows: string[][]) => ({ k: "grid", r: rows.map((r) => ({ c: r.map((t, i) => [t, i]) })) }) as unknown as Extract<DocBlock, { k: "grid" }>;
  const head = ["(in thousands)", "2026", "2025", "Change"];
  expect(countRows(grid([head, ["Medicare Advantage", "8,445", "7,845", "8%"]]), undefined, 4).map((f) => [f.n, f.m, f.v])).toEqual([["Medicare Advantage", "growth", 0.0765], ["Medicare Advantage", "amount", 8_445_000]]);
  expect(countRows(grid([head, ["Medicare Advantage", "8,445", "7,845", "20%"]]), undefined, 4)).toEqual([]);
  expect(countRows(grid([head, ["Revenue", "$8,445", "$7,845", "8%"]]), undefined, 4)).toEqual([]); // dollars are tagged
});

describe("lines across reports", () => {
  const years: HistoryPeriod[] = [2023, 2024, 2025, 2026].map((y) => ({ start: `${y - 1}-07-01`, end: `${y}-06-30`, label: `FY${y}` }));
  const k = (y: number, rows: [string, number, string?][]): KpiFacts => ({ v: KPI_VERSION, ...ref(`k${y}`, "10-K", `${y}-07-28`, `${y}-06-30`), p: "Y", rows: rows.map(([n, v, was], b) => ({ n, v, m: "growth", u: "pct", b, q: `${n} rose.`, ...(was ? { was } : {}) })) });

  it("a name is a line once three reports give it", () => {
    const lines = kpiLines([k(2026, [["Azure revenue", 0.41], ["Copilot seats", 0.9]]), k(2025, [["Azure revenue", 0.34], ["Copilot seats", 0.5]]), k(2024, [["Azure revenue", 0.3]])], years, []);
    expect(lines.map((l) => l.id)).toEqual(["kpi:azure-revenue"]);
    expect(lines[0].annual.points.map((x) => x?.v ?? null)).toEqual([null, 0.3, 0.34, 0.41]);
    expect(lines[0].annual.points[3]).toMatchObject({ accn: "k2026", q: "Azure revenue rose.", b: 0 });
  });

  it("follows a renamed line, and marks where the name changed", () => {
    const [l] = kpiLines([k(2026, [["Azure revenue", 0.41, "Azure and other cloud services revenue"]]), k(2025, [["Azure and other cloud services revenue", 0.34]]), k(2024, [["Azure and other cloud services revenue", 0.3]])], years, []);
    expect(l).toMatchObject({ label: "Azure revenue", formerly: ["Azure and other cloud services revenue"] });
    expect(l.annual.breaks).toEqual([{ i: 3, accn: "k2026", why: "renamed", from: "Azure and other cloud services revenue", to: "Azure revenue" }]);
  });
});

it("reads the recorded reports the way they were recorded", () => {
  const facts = JSON.parse(gunzipSync(readFileSync("demo/sec-sample/kpis/CIK0000789019.json.gz")).toString("utf8")) as KpiFacts[];
  expect(facts.every((f) => f.v === KPI_VERSION)).toBe(true);
  // Microsoft's own words in its 10-K for the year ended June 30, 2026.
  const azure = facts.find((f) => f.form === "10-K" && f.reportDate === "2026-06-30")!.rows.find((r) => /^Azure/.test(r.n))!;
  expect(azure).toMatchObject({ v: 0.41, q: "Azure and other cloud services revenue increased 41%." });
  // Every figure's sentence says the figure, or it's a table row that adds up to it.
  for (const f of facts) for (const r of f.rows) if (r.m === "growth" && r.v !== 0 && !r.q.includes(" | ")) expect(r.q, r.n).toContain(`${+(Math.abs(r.v) * 100).toFixed(2)}`);
});
