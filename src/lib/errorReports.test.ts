import { describe, expect, it } from "vitest";
import { cleanReport, errorName, isNoise, routePattern, scrubMessage, secEndpoint, sortErrors, sortFailures, topFrame } from "./errorReports";

describe("scrubbing an error message", () => {
  it("takes out tickers, amounts, quoted text, addresses and links, keeping the words that explain it", () => {
    expect(scrubMessage("Cannot read properties of undefined (reading 'price')")).toBe("Cannot read properties of undefined (reading <text>)");
    expect(scrubMessage("No quote for MSFT at $430.25 (12 shares)")).toBe("No quote for <symbol> at <n> (<n> shares)");
    expect(scrubMessage("BRK.B moved -1.5% for someone@example.com")).toBe("<symbol> moved <n> for <email>");
    expect(scrubMessage("Failed to fetch https://financialmodelingprep.com/stable/quote?symbol=NVDA&apikey=xyz")).toBe("Failed to fetch <url>");
    expect(scrubMessage("Unexpected token < in JSON at position 0")).toBe("Unexpected token < in JSON at position <n>");
    expect(scrubMessage("HTTP 502 from /api/history/KO?x=1")).toBe("HTTP <n> from /api/history/[id]");
    expect(scrubMessage("Thesis “Strong moat for Coca-Cola” failed")).toBe("Thesis <text> failed");
  });

  it("keeps one line of at most 160 characters", () => {
    expect(scrubMessage("first line\n    at foo (bar.js:1:2)")).toBe("first line");
    expect(scrubMessage("x".repeat(400))).toHaveLength(160);
    expect(scrubMessage(new Error("Boom for ORCL"))).toBe("Boom for <symbol>");
    expect(scrubMessage(undefined)).toBe("");
  });

  it("names the error by its class, or plain Error", () => {
    expect(errorName(new TypeError("x"))).toBe("TypeError");
    expect(errorName("ChunkLoadError")).toBe("ChunkLoadError");
    expect(errorName("drop table; --")).toBe("Error");
    expect(errorName(42)).toBe("Error");
  });
});

describe("where an error happened", () => {
  it("reduces a path to its pattern: the app's words stay, tickers and ids don't", () => {
    expect(routePattern("/")).toBe("/");
    expect(routePattern("/stock/MSFT")).toBe("/stock/[symbol]");
    expect(routePattern("/stock/ko/report?accn=0000021344-26-000010#risk")).toBe("/stock/[symbol]/report");
    expect(routePattern("/screener")).toBe("/screener");
    expect(routePattern("/api/earnings/jpm")).toBe("/api/earnings/[id]");
    expect(routePattern("/api/sec/snapshots")).toBe("/api/sec/snapshots");
    expect(routePattern("/research/NVDA")).toBe("/research/[id]");
  });

  it("keeps the top frame of our own code, without host or query", () => {
    const stack = "TypeError: x\n    at f (https://iepanalytics.vercel.app/_next/static/chunks/0abc.js?dpl=dpl_1:1:2345)\n    at g (https://iepanalytics.vercel.app/_next/static/chunks/1def.js:3:4)";
    expect(topFrame(stack)).toBe("/_next/static/chunks/0abc.js:1:2345");
    expect(topFrame("Error: x\n    at f (/var/task/.next/server/chunks/ssr/[root-of-the-server]__0a1b._.js:1:234)")).toBe(".next/server/chunks/ssr/[root-of-the-server]__0a1b._.js:1:234");
    expect(topFrame("at chrome-extension://abc/content.js:1:1")).toBeNull();
    expect(topFrame(undefined)).toBeNull();
  });

  it("names SEC requests by the kind of file, never the company", () => {
    expect(secEndpoint("https://data.sec.gov/submissions/CIK0000789019.json")).toBe("submissions");
    expect(secEndpoint("https://data.sec.gov/api/xbrl/companyfacts/CIK0000021344.json")).toBe("companyfacts");
    expect(secEndpoint("https://www.sec.gov/files/structureddata/data/form-13f-data-sets/01mar2026-31may2026_form13f.zip")).toBe("13f-data-sets");
    expect(secEndpoint("https://www.sec.gov/data-research/sec-markets-data/fails-deliver-data")).toBe("fails-to-deliver");
    expect(secEndpoint("https://data.sec.gov/api/xbrl/frames/us-gaap/Revenues/USD/CY2025.json")).toBe("frames");
    expect(secEndpoint("https://www.sec.gov/Archives/edgar/data/1341439/000134143926000099/wk-form4_1.xml")).toBe("archives-xml");
    expect(secEndpoint("https://www.sec.gov/Archives/edgar/data/1341439/000134143926000099/index.json")).toBe("archives-index");
    expect(secEndpoint("https://www.sec.gov/Archives/edgar/data/1341439/000134143926000099/orcl-10k.htm")).toBe("archives");
    expect(secEndpoint("https://www.sec.gov/files/company_tickers_exchange.json")).toBe("company-tickers");
    expect(secEndpoint("not a url")).toBe("other");
  });
});

describe("a report from the browser", () => {
  it("is checked and scrubbed again, whatever it carries", () => {
    expect(cleanReport({ kind: "error", route: "/stock/NVDA", name: "TypeError", message: "Bad NVDA 123", frame: "https://x.app/_next/static/chunks/a.js:1:2", owner: "david", ticker: "NVDA" })).toEqual({
      side: "browser",
      kind: "error",
      route: "/stock/[symbol]",
      name: "TypeError",
      message: "Bad <symbol> <n>",
      frame: "/_next/static/chunks/a.js:1:2",
    });
    expect(cleanReport({ kind: "request", route: "/", message: "x" })).toBeNull(); // only the server reports requests
    expect(cleanReport({ kind: "error", route: "/", message: "" })).toBeNull();
    expect(cleanReport({ kind: "error", route: 1, message: "x" })).toBeNull();
    expect(cleanReport(null)).toBeNull();
  });

  it("leaves out noise: other sites' scripts, extensions, the ResizeObserver warning", () => {
    expect(isNoise("Script error.")).toBe(true);
    expect(isNoise("ResizeObserver loop completed with undelivered notifications.")).toBe(true);
    expect(isNoise("x is not a function", "chrome-extension://abc/inject.js")).toBe(true);
    expect(isNoise("x is not a function", "https://iepanalytics.vercel.app/_next/static/chunks/a.js")).toBe(false);
  });
});

describe("ordering the counts", () => {
  it("lists real failures before expected answers, then the most frequent", () => {
    const rows = sortFailures([
      { provider: "fmp", endpoint: "quote", kind: "plan_restricted", count: 9 },
      { provider: "sec", endpoint: "companyfacts", kind: "upstream", count: 1 },
      { provider: "fmp", endpoint: "batch-quote", kind: "rate_limited", count: 3 },
    ]);
    expect(rows.map((r) => r.endpoint)).toEqual(["batch-quote", "companyfacts", "quote"]);
    const errors = sortErrors([
      { side: "browser", kind: "error", route: "/", name: "Error", message: "a", frame: null, count: 1 },
      { side: "server", kind: "request", route: "/stock/[symbol]", name: "Error", message: "b", frame: null, count: 4 },
    ]);
    expect(errors[0].count).toBe(4);
  });
});
