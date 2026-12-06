import { describe, expect, it } from "vitest";
import { commandsFor, hrefFor, normalize, parse, type Command, type Context } from "./commands";

const ctx = (over: Partial<Context> = {}): Context => ({ recent: [], following: [], results: [], ...over });
const hrefs = (cs: Command[]) => cs.map((c) => (c.type === "stock" ? hrefFor(c) : c.type === "page" ? `page:${c.page}` : c.type === "setting" ? `set:${c.setting}` : c.type === "shortcuts" ? "shortcuts" : `${c.on ? "follow" : "unfollow"}:${c.symbol}`));

describe("reading a line", () => {
  it("ignores case and accents", () => {
    expect(normalize("  ORCL   Valoración ")).toBe("orcl valoracion");
  });

  it("finds the section and the company in any order, in both languages", () => {
    expect(parse("orcl valoración")).toMatchObject({ section: "valuation", rest: "orcl" });
    expect(parse("dcf msft")).toMatchObject({ section: "dcf", rest: "msft" });
    expect(parse("insiders oracle")).toMatchObject({ section: "insiders", rest: "oracle" });
    expect(parse("13f ko")).toMatchObject({ section: "institutions", rest: "ko" });
    expect(parse("NVDA estados")).toMatchObject({ section: "statements", rest: "nvda" });
    expect(parse("seguir ko")).toMatchObject({ action: "follow", rest: "ko" });
    expect(parse("orcl")).toMatchObject({ section: null, action: null, rest: "orcl" });
  });

  it("prefers whole keywords to abbreviations, and keeps a lone abbreviation open to being a ticker", () => {
    expect(parse("dis dcf")).toMatchObject({ section: "dcf", rest: "dis" });
    expect(parse("val msft")).toMatchObject({ section: "valuation", rest: "msft" });
    expect(parse("dis")).toEqual({ section: "dcf", action: null, rest: "", alt: "dis" });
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
      "/stock/ORCL?tab=valuation",
      "/stock/ORCL?tab=research",
      "/stock/ORCL?tab=business&view=income",
      "/stock/ORCL?tab=filings&view=insiders",
      "/stock/MSFT",
      "/stock/KO",
      "page:canvas",
      "page:screener",
    ]);
  });

  it("opens a typed ticker at once and adds search matches, followed stocks first", () => {
    const results = [
      { symbol: "COKE", name: "Coca-Cola Consolidated" },
      { symbol: "KO", name: "The Coca-Cola Company" },
    ];
    expect(hrefs(commandsFor("coca valoracion", ctx({ results, following: ["KO"] })))).toEqual(["/stock/KO?tab=valuation", "/stock/COKE?tab=valuation"]);
    expect(hrefs(commandsFor("orcl", ctx()))).toEqual(["/stock/ORCL"]);
    expect(hrefs(commandsFor("nvda 10-k", ctx()))).toEqual(["/stock/NVDA/report"]);
  });

  it("uses the stock on screen when only a section or an action is typed", () => {
    expect(hrefs(commandsFor("dcf", ctx({ symbol: "MSFT" })))).toEqual(["/stock/MSFT?tab=valuation"]);
    expect(hrefs(commandsFor("seguir", ctx({ symbol: "KO" })))).toEqual(["follow:KO"]);
    expect(hrefs(commandsFor("dejar de seguir ko", ctx()))).toEqual(["unfollow:KO"]);
    expect(hrefs(commandsFor("de", ctx()))).toEqual(["/stock/DE"]); // alone, a little word is a ticker (Deere)
    // "dis" on a stock page: its DCF, or Disney.
    expect(hrefs(commandsFor("dis", ctx({ symbol: "MSFT" })))).toEqual(["/stock/MSFT?tab=valuation", "/stock/DIS"]);
  });

  it("opens the options lab: a stock's, or an empty one", () => {
    expect(hrefs(commandsFor("msft opciones", ctx()))).toEqual(["/options?s=MSFT"]);
    expect(hrefs(commandsFor("griegas", ctx()))).toContain("page:options");
    expect(hrefs(commandsFor("straddle", ctx({ symbol: "KO" })))).toEqual(expect.arrayContaining(["page:options", "/options?s=KO"]));
  });

  it("opens the position-size calculator: a stock's, or the one on its own page", () => {
    expect(hrefs(commandsFor("kelly msft", ctx()))).toEqual(["/stock/MSFT?tab=research#size"]);
    expect(hrefs(commandsFor("tamaño", ctx()))).toContain("page:size");
    expect(hrefs(commandsFor("kelly", ctx({ symbol: "KO" })))).toEqual(expect.arrayContaining(["page:size", "/stock/KO?tab=research#size"]));
  });

  it("offers the product's places, not tools it no longer has", () => {
    for (const q of ["comparar", "calendario", "generador", "aciertos"]) {
      expect(hrefs(commandsFor(q, ctx())).filter((h) => h.startsWith("page:"))).toEqual([]);
    }
    expect(hrefs(commandsFor("cartera", ctx()))[0]).toBe("page:portfolio");
    expect(hrefs(commandsFor("riesgo", ctx()))[0]).toBe("page:portfolio");
    expect(hrefs(commandsFor("posiciones", ctx()))[0]).toBe("page:home");
    expect(hrefs(commandsFor("lienzo", ctx()))[0]).toBe("page:canvas");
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
