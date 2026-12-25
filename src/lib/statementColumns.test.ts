import { describe, expect, it } from "vitest";
import type { Cell, StatementSet } from "./secFinancials";
import { backOf, lineHistory, marginOf, pickFigure, shownColumns, statementColumns } from "./statementColumns";

const cells = (...v: (number | null)[]): Cell[] => v.map((value) => ({ value }));
const annual: StatementSet = {
  periods: [2022, 2023, 2024].map((y) => ({ end: `${y}-06-30`, label: `FY${y}`, form: "10-K", accn: `0000000001-${y - 2000}-000001` })),
  lines: { revenue: cells(100, 120, 150), netIncome: cells(10, null, 30), epsDiluted: cells(1, 1.2, 1.5), capex: cells(5, 6, 15) },
};
const ends = ["2023-09-30", "2023-12-31", "2024-03-31", "2024-06-30", "2024-09-30"];
const quarterly: StatementSet = {
  periods: ends.map((end, i) => ({ end, label: `Q${i}` })),
  lines: { revenue: cells(30, 35, 40, 45, 48), netIncome: cells(6, 7, 8, 9, 10), dilutedShares: cells(20, 20, 20, 20, 20) },
};
const none: StatementSet = { periods: [], lines: {} };

describe("statement columns", () => {
  it("lists every year oldest first, each against the year before", () => {
    const c = statementColumns({ annual, quarterly: none }, "annual");
    expect(c.actual.map((x) => x.period.label)).toEqual(["FY2022", "FY2023", "FY2024"]);
    expect(c.actual[0].prev).toBeNull();
    expect(c.actual[2].prev?.revenue?.value).toBe(120);
    expect(c.ttm).toBeNull();
  });

  it("adds the last 12 months when the quarters go past the last fiscal year", () => {
    const c = statementColumns({ annual, quarterly }, "annual");
    expect(c.ttm?.cells.revenue?.value).toBe(35 + 40 + 45 + 48);
    expect(statementColumns({ annual, quarterly }, "quarterly").ttm).toBeNull();
  });

  it("compares a quarter with the same one a year earlier, not the one before", () => {
    const c = statementColumns({ annual, quarterly }, "quarterly");
    expect(c.actual[4].prev?.revenue?.value).toBe(30);
    expect(c.actual[1].prev).toBeNull();
  });

  it("keeps the last 5 years, or 20 quarters", () => {
    const long: StatementSet = { periods: Array.from({ length: 24 }, (_, i) => ({ end: `${2001 + i}-12-31`, label: String(2001 + i) })), lines: { revenue: cells(...Array.from({ length: 24 }, (_, i) => i + 1)) } };
    const c = statementColumns({ annual: long, quarterly: none }, "annual");
    expect(shownColumns(c, "annual", "5").map((x) => x.period.label)).toEqual(["2020", "2021", "2022", "2023", "2024"]);
    expect(shownColumns(c, "annual", "all")).toHaveLength(24);
    expect(shownColumns(c, "quarterly", "5")).toHaveLength(20);
  });
});

describe("the figure picked", () => {
  const c = statementColumns({ annual, quarterly }, "annual");

  it("reads a line some periods back, with its change and its share of revenue", () => {
    const f = pickFigure(c, "capex", 0, "cashflow")!;
    expect(f.column.period.label).toBe("FY2024");
    expect(f.change).toBeCloseTo(1.5); // 6 → 15
    expect(f.share).toBeCloseTo(0.1); // 15 ÷ 150
    expect(pickFigure(c, "revenue", 2, "income")!.column.period.label).toBe("FY2022");
  });

  it("gives no share for revenue itself or a per-share line", () => {
    expect(pickFigure(c, "revenue", 0, "income")!.share).toBeNull();
    expect(pickFigure(c, "epsDiluted", 0, "income")!.share).toBeNull();
  });

  it("falls back to the newest period that has the line", () => {
    expect(pickFigure(c, "netIncome", 1, "income")!.column.period.label).toBe("FY2024"); // not reported in FY2023
    expect(pickFigure(c, "revenue", 9, "income")!.column.period.label).toBe("FY2024"); // a younger company
    expect(pickFigure(statementColumns({ annual, quarterly: none }, "annual"), "revenue", "ttm", "income")!.column.period.label).toBe("FY2024");
    expect(pickFigure(c, "goodwill" as never, 0, "balance")).toBeNull();
  });

  it("names each column the way the address does", () => {
    expect(c.actual.map((x) => backOf(c, x))).toEqual([2, 1, 0]);
    expect(backOf(c, c.ttm!)).toBe("ttm");
    expect(pickFigure(c, "revenue", "ttm", "income")!.column.kind).toBe("ttm");
  });

  it("lists the line's history newest first, without the years it wasn't reported", () => {
    expect(lineHistory(c, "netIncome", "income").map((f) => [f.column.period.label, f.cell.value])).toEqual([["FY2024", 30], ["FY2022", 10]]);
    expect(lineHistory(c, "revenue", "income", 2)).toHaveLength(2);
  });
});

it("works out margins, gross profit from revenue less its cost when it isn't tagged", () => {
  const col = (o: Record<string, number>) => Object.fromEntries(Object.entries(o).map(([k, value]) => [k, { value }]));
  expect(marginOf(col({ revenue: 200, costOfRevenue: 50 }), "gross")).toBe(0.75);
  expect(marginOf(col({ revenue: 200, netIncome: 20 }), "net")).toBe(0.1);
  expect(marginOf(col({ netIncome: 20 }), "net")).toBeNull();
});
