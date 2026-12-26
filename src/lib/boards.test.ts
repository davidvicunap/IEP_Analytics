import { describe, expect, it } from "vitest";
import { addChart, boardOf, chartKey, insertChart, linesOfSaved, markSeen, MAX_BOARDS, MAX_CHARTS, moveChart, newSince, parseBoards, removeChart, renameBoard, type Board, type SavedChart } from "./boards";
import { readVs, type Series } from "./metricSeries";
import { newestEnds, newestPoint, savedFrom } from "./savedChart";

const chart = (over: Partial<SavedChart> = {}): SavedChart => ({ symbol: "MSFT", line: "revenue", vs: "KO", per: "annual", years: "10", mode: "values", label: "Revenue", seen: "2026-06-30,2025-12-31", ...over });
const boards: Board[] = [{ name: "Cloud", charts: [chart(), chart({ line: "roic", vs: "" })] }];
const added = (r: ReturnType<typeof addChart>) => ("boards" in r ? r.boards : r.full);

describe("a board of saved charts", () => {
  it("reads back what it wrote, and only that", () => {
    expect(parseBoards(JSON.parse(JSON.stringify(boards)))).toEqual(boards);
    expect(parseBoards("x")).toEqual([]);
    expect(
      parseBoards([
        { name: "  My   charts ", charts: [chart(), chart(), { ...chart(), line: "<script>" }, { ...chart(), symbol: "../x" }, null, chart({ seen: "yesterday" as string, line: "roe", per: "x" as "ttm" })] },
        { name: "My charts", charts: [chart({ line: "roa" })] },
        { name: "", charts: [] },
      ]),
    ).toEqual([{ name: "My charts", charts: [chart(), chart({ line: "roe", seen: "" }), chart({ line: "roa" })] }]);
  });

  it("keeps a chart once, and says when it's full", () => {
    expect(added(addChart(boards, "Cloud", chart({ label: "Ingresos", seen: "" })))).toEqual(boards);
    expect(added(addChart(boards, " New  one", chart()))).toMatchObject([{ name: "Cloud" }, { name: "New one", charts: [chart()] }]);
    const lots = Array.from({ length: MAX_CHARTS }, (_, i) => chart({ symbol: `A${String.fromCharCode(65 + i)}` }));
    expect(added(addChart([{ name: "Cloud", charts: lots }], "Cloud", chart()))).toBe("board");
    expect(added(addChart(Array.from({ length: MAX_BOARDS }, (_, i) => ({ name: `b${i}`, charts: [] })), "one more", chart()))).toBe("boards");
  });

  it("takes a chart off, puts it back in its place, and moves it", () => {
    const [a, b] = boards[0].charts;
    const less = removeChart(boards, "Cloud", chartKey(a));
    expect(less[0].charts).toEqual([b]);
    expect(insertChart(less, "Cloud", a, 0)).toEqual(boards);
    expect(insertChart(boards, "Cloud", a, 0)).toEqual(boards);
    expect(moveChart(boards, "Cloud", chartKey(a), 1)[0].charts).toEqual([b, a]);
    expect(moveChart(boards, "Cloud", chartKey(a), -1)).toEqual(boards);
    expect(boardOf(boards, chartKey(b))).toBe("Cloud");
    expect(boardOf(less, chartKey(a))).toBeNull();
  });

  it("takes a new name, unless another board has it", () => {
    const two = [...boards, { name: "Banks", charts: [] }];
    expect(renameBoard(two, "Cloud", " Software ")?.map((b) => b.name)).toEqual(["Software", "Banks"]);
    expect(renameBoard(two, "Cloud", "Banks")).toBeNull();
    expect(renameBoard(two, "Cloud", "  ")).toBeNull();
    expect(renameBoard(two, "Cloud", "Cloud")).toEqual(two);
  });

  it("draws what was saved", () => {
    expect(linesOfSaved(chart({ vs: "KO,,~netIncome" })).map((l) => [l.symbol, l.line, l.slot])).toEqual([["MSFT", "revenue", 0], ["KO", "revenue", 1], ["MSFT", "netIncome", 3]]);
  });
});

describe("what's new on a board", () => {
  it("marks the lines with a period you hadn't seen, not the first time and not while one loads", () => {
    expect(newSince("2026-06-30,2025-12-31", ["2026-06-30", "2026-12-31"])).toEqual([1]);
    expect(newSince("", ["2026-06-30"])).toEqual([]);
    expect(newSince("2026-06-30", [null])).toEqual([]);
  });

  it("remembers a look; a line that didn't load keeps what it had, and nothing changed writes nothing", () => {
    const key = chartKey(chart());
    expect(markSeen(boards, "Cloud", key, ["2026-06-30", "2026-12-31"])![0].charts[0].seen).toBe("2026-06-30,2026-12-31");
    expect(markSeen(boards, "Cloud", key, [null, "2026-12-31"])![0].charts[0].seen).toBe("2026-06-30,2026-12-31");
    expect(markSeen(boards, "Cloud", key, ["2026-06-30", null])).toBeNull();
  });
});

it("a chart on screen is saved with its reading and its newest periods", () => {
  const s = { points: [{ end: "2025-06-30", value: 1 }, { end: "2026-06-30", value: 2 }, { end: "2026-09-30", value: null }] } as unknown as Series;
  expect(newestPoint(s)?.end).toBe("2026-06-30");
  const ends = newestEnds([{ status: "ok", series: s }, { status: "loading" }]);
  expect(ends).toEqual(["2026-06-30", null]);
  expect(savedFrom("MSFT", { line: "revenue", vs: readVs("KO") }, { per: "annual", years: "10", mode: "values" }, "Revenue", ends)).toEqual(chart({ seen: "2026-06-30," }));
});
