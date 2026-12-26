import { describe, expect, it } from "vitest";
import { commandsFor, hrefFor, lineAsked, normalize, parse, type Command, type Context } from "./commands";

const ctx = (over: Partial<Context> = {}): Context => ({ recent: [], following: [], results: [], ...over });
const hrefs = (cs: Command[]) => cs.map((c) => (c.type === "stock" || c.type === "doc" || c.type === "figure" || c.type === "line" ? hrefFor(c) : c.type === "page" ? `page:${c.page}` : c.type === "setting" ? `set:${c.setting}` : c.type === "shortcuts" ? "shortcuts" : `${c.on ? "follow" : "unfollow"}:${c.symbol}`));

describe("reading a line", () => {
  it("ignores case and accents", () => {
    expect(normalize("  ORCL   Valoración ")).toBe("orcl valoracion");
  });

  it("finds the section and the company in any order, in both languages", () => {
    expect(parse("orcl valoración")).toMatchObject({ section: "comps", rest: "orcl" });
    expect(parse("dcf msft")).toMatchObject({ section: "dcf", rest: "msft" });
    expect(parse("insiders oracle")).toMatchObject({ section: "insiders", rest: "oracle" });
    expect(parse("13f ko")).toMatchObject({ section: "institutions", rest: "ko" });
    expect(parse("NVDA estados")).toMatchObject({ section: "income", rest: "nvda" });
    expect(parse("seguir ko")).toMatchObject({ action: "follow", rest: "ko" });
    expect(parse("orcl")).toMatchObject({ section: null, action: null, rest: "orcl" });
  });

  it("prefers whole keywords to abbreviations, and keeps a lone abbreviation open to being a ticker", () => {
    expect(parse("dis dcf")).toMatchObject({ section: "dcf", rest: "dis" });
    expect(parse("val msft")).toMatchObject({ section: "comps", rest: "msft" });
    expect(parse("dis")).toEqual({ section: "dcf", action: null, doc: null, figure: null, rest: "", alt: "dis" });
    expect(parse("news").alt).toBeUndefined();
  });

  it("keeps a ticker beside an action, even one that starts a section word", () => {
    expect(parse("follow dis")).toMatchObject({ action: "follow", section: null, rest: "dis" });
    expect(parse("dis seguir")).toMatchObject({ action: "follow", section: null, rest: "dis" });
    expect(hrefs(commandsFor("follow dis", ctx({ symbol: "MSFT" })))).toEqual(["follow:DIS"]);
  });
});

describe("commands for a line", () => {
  it("suggests the stock on screen, recent stocks and main pages with nothing typed", () => {
    expect(hrefs(commandsFor("", ctx({ symbol: "ORCL", recent: ["MSFT", "KO"] })))).toEqual([
      "/stock/ORCL?tab=numbers&view=income",
      "/stock/ORCL?tab=numbers&view=comps",
      "/stock/ORCL?tab=filings&view=insiders",
      "/stock/ORCL?tab=research",
      "/stock/MSFT",
      "/stock/KO",
      "page:screener",
      "page:research",
    ]);
  });

  it("opens a typed ticker at once and adds search matches, followed stocks first", () => {
    const results = [
      { symbol: "COKE", name: "Coca-Cola Consolidated" },
      { symbol: "KO", name: "The Coca-Cola Company" },
    ];
    expect(hrefs(commandsFor("coca valoracion", ctx({ results, following: ["KO"] })))).toEqual(["/stock/KO?tab=numbers&view=comps", "/stock/COKE?tab=numbers&view=comps"]);
    expect(hrefs(commandsFor("orcl", ctx()))).toEqual(["/stock/ORCL"]);
  });

  it("uses the stock on screen when only a section or an action is typed", () => {
    expect(hrefs(commandsFor("dcf", ctx({ symbol: "MSFT" })))).toEqual(["/stock/MSFT?tab=numbers&view=dcf"]);
    expect(hrefs(commandsFor("seguir", ctx({ symbol: "KO" })))).toEqual(["follow:KO"]);
    expect(hrefs(commandsFor("dejar de seguir ko", ctx()))).toEqual(["unfollow:KO"]);
    expect(hrefs(commandsFor("de", ctx()))).toEqual(["/stock/DE"]); // alone, a little word is a ticker (Deere)
    expect(hrefs(commandsFor("comparar", ctx({ symbol: "MSFT" })))).toEqual(["/stock/MSFT?tab=numbers&view=compare"]);
  });

  it("reads a lone abbreviation as the company once the search finds one, and as the section until then", () => {
    expect(hrefs(commandsFor("dis", ctx({ symbol: "MSFT" })))).toEqual(["/stock/MSFT?tab=numbers&view=dcf", "/stock/DIS"]);
    const results = [{ symbol: "DIS", name: "Walt Disney Co" }];
    expect(hrefs(commandsFor("dis", ctx({ symbol: "MSFT", results })))).toEqual(["/stock/DIS", "/stock/MSFT?tab=numbers&view=dcf"]);
  });

  it("opens a company in the view on screen, unless a view was named", () => {
    const at = (q: string) => commandsFor(q, ctx({ symbol: "MSFT" }))[0] as Extract<Command, { type: "stock" }>;
    expect(hrefFor(at("ko"), "/stock/MSFT", "?tab=numbers&view=cashflow&line=capex&back=2")).toBe("/stock/KO?tab=numbers&view=cashflow&line=capex&back=2");
    expect(hrefFor(at("ko insiders"), "/stock/MSFT", "?tab=numbers&view=cashflow")).toBe("/stock/KO?tab=filings&view=insiders");
    expect(hrefFor(at("ko grafico"), "/stock/MSFT", "?tab=research")).toBe("/stock/KO");
    expect(hrefFor(at("ko"), "/screener", "?cs=8")).toBe("/stock/KO");
  });

  it("sends news words to the filings list, where the SEC releases are", () => {
    expect(hrefs(commandsFor("msft noticias", ctx()))).toEqual(["/stock/MSFT?tab=filings&view=filings"]);
  });

  it("opens a report by any of its names, in both languages", () => {
    const opens = (q: string) => commandsFor(q, ctx())[0];
    for (const q of ["nvda 10-q", "10q nvda", "nvda 10 q", "nvda quarterly report", "informe trimestral de nvda", "nvda trimestral"]) expect(opens(q), q).toMatchObject({ type: "doc", symbol: "NVDA", doc: "10-Q" });
    for (const q of ["ko 10-k", "ko annual report", "leer ko", "informe anual ko"]) expect(opens(q), q).toMatchObject({ type: "doc", symbol: "KO", doc: "10-K" });
    for (const q of ["ko press release", "nota de prensa ko", "ko earnings release", "comunicado de resultados de ko"]) expect(opens(q), q).toMatchObject({ type: "doc", symbol: "KO", doc: "release" });
    for (const q of ["ko proxy", "ko def 14a", "junta de accionistas ko"]) expect(opens(q), q).toMatchObject({ type: "doc", symbol: "KO", doc: "proxy" });
    expect(opens("8k ko")).toMatchObject({ type: "doc", symbol: "KO", doc: "8-K" });
    expect(commandsFor("10-q", ctx({ symbol: "MSFT" }))[0]).toMatchObject({ type: "doc", symbol: "MSFT", doc: "10-Q" });
    expect(hrefs(commandsFor("coca 10-k", ctx({ results: [{ symbol: "KO", name: "The Coca-Cola Company" }] })))).toEqual(["/stock/KO?tab=filings&view=filings&doc=10-K"]);
  });

  it("opens it beside the page you are on, and another company's on its filings", () => {
    const c = commandsFor("msft 10-q", ctx())[0] as Extract<Command, { type: "doc" }>;
    expect(hrefFor(c, "/stock/MSFT", "?tab=numbers&view=cashflow&line=capex&doc=10-K&s=risks&at=3")).toBe("/stock/MSFT?tab=numbers&view=cashflow&line=capex&doc=10-Q");
    expect(hrefFor(c, "/stock/KO", "?tab=numbers&view=cashflow")).toBe("/stock/MSFT?tab=filings&view=filings&doc=10-Q");
    expect(hrefFor(c, "/stock/MSFT/report", "?doc=10-K")).toBe("/stock/MSFT?tab=filings&view=filings&doc=10-Q");
  });

  it("opens a figure by its name, on the statement that has it", () => {
    expect(hrefs(commandsFor("msft revenue", ctx()))).toEqual(["/stock/MSFT?tab=numbers&view=income&m=revenue&line=revenue"]);
    expect(hrefs(commandsFor("ko ingresos", ctx()))).toEqual(["/stock/KO?tab=numbers&view=income&m=revenue&line=revenue"]);
    expect(hrefs(commandsFor("flujo de caja libre nvda", ctx()))).toEqual(["/stock/NVDA?tab=numbers&view=cashflow&m=freeCashFlow&line=freeCashFlow"]);
    expect(hrefs(commandsFor("msft r&d", ctx()))).toEqual(["/stock/MSFT?tab=numbers&view=income&m=researchDevelopment&line=researchDevelopment"]);
    expect(hrefs(commandsFor("msft revenue 10-q", ctx()))).toEqual(["/stock/MSFT?tab=numbers&view=income&per=quarterly&m=revenue&line=revenue"]);
    // The words that already named a view still do.
    expect(hrefs(commandsFor("msft cash", ctx()))).toEqual(["/stock/MSFT?tab=numbers&view=cashflow"]);
    expect(hrefs(commandsFor("msft resultados", ctx()))).toEqual(["/stock/MSFT?tab=numbers&view=income"]);
  });

  it("charts any ratio by its name, on the table that has it", () => {
    expect(hrefs(commandsFor("ko roic", ctx()))).toEqual(["/stock/KO?tab=numbers&view=ratios&m=roic&line=roic"]);
    expect(hrefs(commandsFor("margen operativo nvda", ctx()))).toEqual(["/stock/NVDA?tab=numbers&view=ratios&m=operatingMargin&line=operatingMargin"]);
    // The longest name wins: a net debt multiple isn't net debt, nor debt.
    expect(commandsFor("ko net debt to ebitda", ctx())[0]).toMatchObject({ type: "figure", line: "netDebtToEbitda" });
    expect(commandsFor("ko net debt", ctx())[0]).toMatchObject({ type: "figure", line: "netDebt" });
    expect(commandsFor("ko revenue growth", ctx())[0]).toMatchObject({ type: "figure", line: "revenueGrowth" });
    expect(hrefs(commandsFor("ratios ko", ctx()))).toEqual(["/stock/KO?tab=numbers&view=ratios"]);
    expect(hrefs(commandsFor("msft segmentos", ctx()))).toEqual(["/stock/MSFT?tab=numbers&view=segments"]);
  });

  it("charts one line for several companies", () => {
    for (const q of ["nvda vs ko revenue", "nvda, ko revenue", "revenue nvda and ko", "ingresos nvda y ko", "nvda versus ko revenue"]) expect(hrefs(commandsFor(q, ctx())), q).toEqual(["/stock/NVDA?tab=numbers&view=income&m=revenue&vs=KO"]);
    expect(hrefs(commandsFor("msft, nvda, ko, jpm, orcl roe", ctx()))).toEqual(["/stock/MSFT?tab=numbers&view=ratios&m=roe&vs=NVDA%2CKO%2CJPM%2CORCL"]);
    expect(hrefs(commandsFor("nvda vs ko", ctx()))).toEqual(["/stock/NVDA?tab=numbers&view=compare&with=KO"]);
    // One company's name of two words isn't two tickers.
    expect(parse("coca cola revenue")).toMatchObject({ figure: "revenue", rest: "coca cola" });
  });

  it("looks for a company's own line when the words name nothing of ours", () => {
    const line = "/stock/MSFT?tab=numbers&view=segments&find=azure+growth";
    expect(hrefs(commandsFor("msft azure growth", ctx({ recent: ["MSFT"] })))[0]).toBe(line);
    // Not one of yours: once the search finds nobody by all those words, the first is looked up alone.
    const results = [{ symbol: "MSFT", name: "Microsoft Corp" }];
    expect(hrefs(commandsFor("msft azure growth", ctx()))).toEqual([]);
    expect(hrefs(commandsFor("msft azure growth", ctx({ results, first: true })))).toEqual([line]);
    expect(hrefs(commandsFor("microsoft azure growth", ctx({ results, first: true })))).toEqual([line]);
    // The metric's words stay in the line's name, and a company on screen needs no ticker.
    expect(lineAsked("msft search advertising revenue")).toEqual({ company: "msft", find: "search advertising revenue" });
    expect(hrefs(commandsFor("azure growth", ctx({ symbol: "MSFT" })))).toEqual([line]);
    // A company the search finds by all the words is that company.
    expect(hrefs(commandsFor("coca cola", ctx({ results: [{ symbol: "KO", name: "Coca-Cola" }] })))).toEqual(["/stock/KO"]);
    for (const q of ["msft dcf", "follow msft", "msft", "msft 10-k"]) expect(lineAsked(q), q).toBeNull();
  });

  it("finds the boards", () => {
    expect(hrefs(commandsFor("tableros", ctx()))).toContain("page:boards");
    expect(hrefs(commandsFor("boards", ctx()))[0]).toBe("page:boards");
  });

  it("opens how much to risk in a stock's plan; there's no calculator page of its own", () => {
    expect(hrefs(commandsFor("kelly msft", ctx()))).toEqual(["/stock/MSFT?tab=research#size"]);
    expect(hrefs(commandsFor("kelly", ctx({ symbol: "KO" })))).toContain("/stock/KO?tab=research#size");
    expect(hrefs(commandsFor("tamaño", ctx()))).not.toContain("page:size");
  });

  it("offers the product's places, not tools it no longer has", () => {
    for (const q of ["comparar", "calendario", "generador", "aciertos"]) {
      expect(hrefs(commandsFor(q, ctx())).filter((h) => h.startsWith("page:"))).toEqual([]);
    }
    expect(hrefs(commandsFor("cartera", ctx()))[0]).toBe("page:portfolio");
    expect(hrefs(commandsFor("riesgo", ctx()))[0]).toBe("page:portfolio");
    expect(hrefs(commandsFor("posiciones", ctx()))[0]).toBe("page:home");
  });

  it("finds pages and settings by their words", () => {
    // Typed in full, a page or setting comes before a guessed ticker; a real company found by that name wins.
    expect(hrefs(commandsFor("lista", ctx()))).toEqual(["page:home", "/stock/LISTA"]);
    expect(hrefs(commandsFor("dark", ctx()))[0]).toBe("set:dark");
    expect(hrefs(commandsFor("dark", ctx({ results: [{ symbol: "DARK", name: "Dark Corp." }] })))[0]).toBe("/stock/DARK");
    expect(hrefs(commandsFor("metodología", ctx()))).toContain("page:methodology");
    expect(hrefs(commandsFor("oscuro", ctx()))).toContain("set:dark");
    expect(hrefs(commandsFor("english", ctx()))).toContain("set:en");
    expect(hrefs(commandsFor("tema", ctx()))).toEqual(expect.arrayContaining(["set:dark", "set:light"]));
  });

  it("lists the keyboard shortcuts: by name in both languages, by ?, and with nothing typed when there's room", () => {
    expect(hrefs(commandsFor("atajos", ctx()))[0]).toBe("shortcuts");
    expect(hrefs(commandsFor("keyboard", ctx()))[0]).toBe("shortcuts");
    expect(hrefs(commandsFor("?", ctx()))).toEqual(["shortcuts"]);
    expect(hrefs(commandsFor("", ctx())).at(-1)).toBe("shortcuts");
  });
});
