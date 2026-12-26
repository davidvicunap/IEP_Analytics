import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { carried, createStepper, modernSearch, neighbor, numbersHref, readDesk, recentRows, SETTLE_MS, statementOf, swipeStep, switchHref, symbolOf, viewOf } from "./desk";

describe("what an address opens", () => {
  it("opens on the chart, and Numbers on the income statement", () => {
    expect(readDesk("")).toMatchObject({ tab: "chart", per: "annual", years: "10", mode: "values", line: null, back: 0, doc: null, other: null });
    expect(readDesk("?tab=numbers")).toMatchObject({ tab: "numbers", numbers: "income" });
    expect(readDesk("?tab=filings")).toMatchObject({ tab: "filings", filings: "watch" });
    expect(readDesk("?tab=numbers&view=dcf")).toMatchObject({ numbers: "dcf" });
  });

  it("reads how the statement is shown, the figure picked and the report open", () => {
    expect(readDesk("?tab=numbers&view=cashflow&per=quarterly&yrs=5&as=growth&line=capex&back=2")).toMatchObject({
      numbers: "cashflow", per: "quarterly", years: "5", mode: "growth", line: "capex", back: 2,
    });
    expect(readDesk("?line=revenue&back=ttm")).toMatchObject({ line: "revenue", back: "ttm" });
    expect(readDesk("?doc=0000950170-26-012345").doc).toEqual({ kind: null, accn: "0000950170-26-012345" });
    expect(readDesk("?doc=10-Q&s=mdna_s253&at=271.4.3")).toMatchObject({ doc: { kind: "10-Q", accn: null }, section: "mdna_s253", at: { block: 271, row: 4, cell: 3 } });
    expect(readDesk("?tab=numbers&view=compare&with=ko")).toMatchObject({ numbers: "compare", other: "KO" });
  });

  it("reads the chart above a table, the last 12 months and the breakdown asked for", () => {
    expect(readDesk("?tab=numbers&view=ratios&per=ttm&m=roic&vs=KO,,~roe")).toMatchObject({ numbers: "ratios", per: "ttm", chart: { line: "roic", vs: [{ symbol: "KO", line: null }, null, { symbol: null, line: "roe" }] } });
    expect(readDesk("?tab=numbers&view=segments&by=regions&line=segments:Cloud&back=3")).toMatchObject({ numbers: "segments", by: "regions", line: "segments:Cloud", back: 3 });
    expect(readDesk("?tab=numbers&view=segments&find=azure+growth").find).toBe("azure growth");
    expect(readDesk("?tab=numbers&m=nope&by=planets").chart).toBeNull();
    expect(readDesk("?tab=numbers&m=nope&by=planets").by).toBeNull();
  });

  it("writes the address that opens a line where its table is", () => {
    expect([viewOf("capex"), viewOf("roic"), viewOf("segments:Cloud"), viewOf("kpi:azure-revenue")]).toEqual(["cashflow", "ratios", "segments", "segments"]);
    const href = numbersHref("BRK-B", { chart: { line: "roic", vs: [{ symbol: "KO", line: null }] }, line: "roic", back: 2, per: "ttm", years: "10", mode: "values" });
    expect(href).toBe("/stock/BRK-B?tab=numbers&view=ratios&per=ttm&m=roic&vs=KO&line=roic&back=2");
    expect(readDesk(href.slice(href.indexOf("?")))).toMatchObject({ numbers: "ratios", per: "ttm", chart: { line: "roic" }, line: "roic", back: 2 });
  });

  it("ignores what it doesn't know", () => {
    expect(readDesk("?tab=nope&view=nope&line=nope&back=-1&doc=../x&with=1NOPE&per=x&yrs=7&as=z")).toEqual(readDesk(""));
    // A filings view isn't a Numbers view, and the other way round.
    expect(readDesk("?tab=numbers&view=insiders").numbers).toBe("income");
    expect(readDesk("?tab=filings&view=dcf").filings).toBe("watch");
  });

  it("knows which statement a line is in", () => {
    expect([statementOf("capex"), statementOf("revenue"), statementOf("equity")]).toEqual(["cashflow", "income", "balance"]);
  });
});

describe("addresses from before the desk", () => {
  it.each([
    ["?tab=chart", ""],
    ["?tab=overview", ""],
    ["?tab=business", "tab=numbers&view=highlights"],
    ["?tab=business&view=income", "tab=numbers&view=income"],
    ["?tab=business&view=management", "tab=numbers&view=management"],
    ["?tab=business&view=statements", "tab=numbers&view=income"],
    ["?tab=business&view=summary", "tab=numbers&view=highlights"],
    ["?tab=fundamentals", "tab=numbers&view=highlights"],
    ["?tab=financials", "tab=numbers&view=income"],
    ["?tab=valuation", "tab=numbers&view=comps"],
    ["?tab=valuation&view=dcf", "tab=numbers&view=dcf"],
    ["?tab=insiders", "tab=filings&view=insiders"],
    ["?tab=news", "tab=filings"],
  ])("%s becomes %s", (old, now) => {
    expect(modernSearch(old)).toBe(now);
    expect(readDesk(old)).toEqual(readDesk(now));
  });

  it("leaves current addresses alone", () => {
    for (const s of ["", "?tab=numbers&view=income", "?tab=filings&view=watch", "?tab=research"]) expect(modernSearch(s)).toBeNull();
  });
});

describe("switching company", () => {
  it("keeps the view, how it reads and the figure picked", () => {
    const search = "?tab=numbers&view=cashflow&per=quarterly&yrs=5&as=common&line=capex&back=1";
    expect(switchHref("KO", "/stock/MSFT", search)).toBe(`/stock/KO${search}`);
    expect(switchHref("KO", "/stock/MSFT", "")).toBe("/stock/KO");
    expect(switchHref("BRK-B", "/stock/KO", "?tab=research")).toBe("/stock/BRK-B?tab=research");
  });

  it("keeps a metric's chart and who it's compared with; another company's own lines stay behind", () => {
    expect(switchHref("KO", "/stock/MSFT", "?tab=numbers&view=income&m=revenue&vs=NVDA")).toBe("/stock/KO?tab=numbers&view=income&m=revenue&vs=NVDA");
    expect(carried("?tab=numbers&view=segments&m=segments%3ACloud&line=segments%3ACloud&back=1&find=azure")).toBe("tab=numbers&view=segments");
  });

  it("opens the next company's own latest report, not the last one's filing", () => {
    expect(carried("?tab=filings&doc=10-Q_0000950170-26-012345&s=mdna_s253&at=271.4.3")).toBe("tab=filings&doc=10-Q&s=mdna");
    expect(carried("?doc=release&s=s12")).toBe("doc=release"); // a heading only that report has
    // From when only 10-Ks opened here.
    expect(carried("?tab=filings&doc=0000950170-26-012345&s=risks")).toBe("tab=filings&doc=10-K&s=risks");
    expect(switchHref("KO", "/stock/MSFT/report", "?s=mdna&accn=0000950170-26-012345")).toBe("/stock/KO/report?s=mdna");
  });

  it("drops what it doesn't know and updates old addresses", () => {
    expect(carried("?tab=valuation&view=dcf&utm_source=x")).toBe("tab=numbers&view=dcf");
  });

  it("from any other page opens the company's first view", () => {
    expect(switchHref("KO", "/screener", "?cs=8")).toBe("/stock/KO");
    expect(switchHref("KO")).toBe("/stock/KO");
  });

  it("reads the company from the path", () => {
    expect([symbolOf("/stock/msft"), symbolOf("/stock/MSFT/report"), symbolOf("/"), symbolOf("/stock/MSFT/other")]).toEqual(["MSFT", "MSFT", null, null]);
  });
});

describe("moving through the list", () => {
  const list = ["MSFT", "NVDA", "KO"];
  it("goes to the next or the one before, and holds at the ends", () => {
    expect(neighbor(list, "MSFT", 1)).toBe("NVDA");
    expect(neighbor(list, "NVDA", -1)).toBe("MSFT");
    expect(neighbor(list, "KO", 1)).toBeNull();
    expect(neighbor(list, "MSFT", -1)).toBeNull();
  });
  it("starts at the first from a company that isn't listed; nothing without a list", () => {
    expect(neighbor(list, "ORCL", 1)).toBe("MSFT");
    expect(neighbor(list, null, -1)).toBe("MSFT");
    expect(neighbor([], "KO", 1)).toBeNull();
  });

  it("reads a sideways swipe, not a scroll, a tap or a slow drag", () => {
    expect(swipeStep(-90, 10, 200)).toBe(1);
    expect(swipeStep(90, -20, 200)).toBe(-1);
    expect(swipeStep(-90, 60, 200)).toBeNull();
    expect(swipeStep(-40, 0, 200)).toBeNull();
    expect(swipeStep(-200, 0, 900)).toBeNull();
  });
});

describe("recently viewed, below your companies", () => {
  it("leaves out your own and keeps its order while you move through it", () => {
    const first = recentRows([], ["ORCL", "MSFT", "PEP"], ["MSFT"], "ORCL");
    expect(first).toEqual(["ORCL", "PEP"]);
    // Opening PEP puts it first in "viewed"; the rows on screen stay where they were.
    expect(recentRows(first, ["PEP", "ORCL", "MSFT"], ["MSFT"], "PEP")).toEqual(["ORCL", "PEP"]);
  });
  it("a new company joins at the top; one you start following leaves", () => {
    expect(recentRows(["ORCL", "PEP"], ["JPM", "ORCL", "PEP"], [], "JPM")).toEqual(["JPM", "ORCL", "PEP"]);
    expect(recentRows(["JPM", "ORCL"], [], ["JPM"], "JPM")).toEqual(["ORCL"]);
  });
  it("shows five at most, always with the one on screen", () => {
    const many = ["A", "B", "C", "D", "E", "F"];
    expect(recentRows(many, [], [], "A")).toEqual(["A", "B", "C", "D", "E"]);
    expect(recentRows(many, [], [], "F")).toEqual(["A", "B", "C", "D", "F"]);
  });
});

describe("only the company you stop on is opened", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const list = ["MSFT", "NVDA", "KO", "JPM"];

  it("a run of presses opens the last one, once", () => {
    const open = vi.fn();
    const s = createStepper(open);
    expect(s.step(list, "MSFT", 1)).toBe("NVDA");
    vi.advanceTimersByTime(SETTLE_MS - 50);
    expect(s.step(list, "MSFT", 1)).toBe("KO");
    vi.advanceTimersByTime(SETTLE_MS - 50);
    expect(s.step(list, "MSFT", 1)).toBe("JPM");
    expect(s.step(list, "MSFT", 1)).toBeNull(); // the end holds, and JPM still opens
    expect(open).not.toHaveBeenCalled();
    vi.advanceTimersByTime(SETTLE_MS);
    expect(open.mock.calls).toEqual([["JPM"]]);
    expect(s.pending).toBeNull();
  });

  it("coming back to where you were opens nothing; cancelling neither", () => {
    const open = vi.fn();
    const s = createStepper(open);
    s.step(list, "NVDA", 1);
    s.step(list, "NVDA", -1);
    vi.advanceTimersByTime(SETTLE_MS);
    s.step(list, "NVDA", 1);
    s.cancel();
    vi.advanceTimersByTime(SETTLE_MS);
    expect(open).not.toHaveBeenCalled();
  });
});
