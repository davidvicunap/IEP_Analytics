import { describe, expect, it } from "vitest";
import { RISKS, tenK } from "./__fixtures__/tenK";
import { paragraphs, sectionBlocks, sectionText } from "./filingDoc";
import { buildDoc, contextsOf, factValue } from "./filingDocBuild";
import { riskTitles } from "./riskChanges";

const doc = buildDoc([{ name: "acme.htm", type: "10-K", html: tenK() }], "10-K");

describe("a report's outline", () => {
  it("finds each item in the body, not in the table of contents or in a reference", () => {
    expect(doc.outline.filter((o) => o.l === 1).map((o) => o.k)).toEqual(["business", "risks", "staff", "mdna", "statements"]);
    expect(sectionText(doc, "business")?.[0]).toContain("Business paragraph 0");
    expect(sectionText(doc, "business")?.at(-1)).toContain("More business paragraph 5");
    expect(paragraphs(sectionBlocks(doc, "risks")).some((t) => t.includes("Unresolved"))).toBe(false); // ends at Item 1B
    expect(sectionBlocks(doc, "mdna").some((b) => b.k === "grid")).toBe(true);
    expect(sectionText(doc, "mdna")?.some((t) => t.includes("Statements"))).toBe(false); // ends at Item 8
  });

  it("has nothing for a section that isn't there", () => {
    expect(sectionText(doc, "controls")).toBeNull();
    expect(sectionBlocks(doc, "controls")).toEqual([]);
  });

  it("starts a section at its title when every page repeats a bare \"Item 2\" above it", () => {
    const text = `<p>${"Sales grew on volume and price in every segment. ".repeat(20)}</p>`;
    const page = (n: string) => `<p>PART I</p><p>${n}</p>`;
    const html = `${page("Item 1")}<p><b>ITEM 1. FINANCIAL STATEMENTS</b></p>${text}${page("Item 1")}${text}${page("Item 2")}<p><b>ITEM 2. MANAGEMENT’S DISCUSSION AND ANALYSIS</b></p>${text}${page("Item 2")}${text}${page("Item 3")}<p><b>ITEM 3. MARKET RISK</b></p>${text}`;
    const q = buildDoc([{ name: "q.htm", type: "10-Q", html }], "10-Q");
    const at = q.outline.find((o) => o.k === "mdna")!.b;
    expect(q.blocks[at]).toMatchObject({ t: "ITEM 2. MANAGEMENT’S DISCUSSION AND ANALYSIS" });
    expect(q.blocks.some((b) => b.k === "p" && /^(PART I|Item \d)$/.test(b.t))).toBe(false);
  });

  it("keeps a heading's letters in place when only the heading is numbered", () => {
    const text = `<p>${"The board oversees strategy and risk for shareholders. ".repeat(20)}</p>`;
    const parts = ["Board of Directors and Governance", "Named Executive Officer Compensation", "Audit Committee Matters", "Proposals to be Voted On"];
    const html = `${parts.map((t, i) => `<p><a href="#p${i}">${t}</a> <a href="#p${i}">${i + 3}</a></p>`).join("")}${parts.map((t, i) => `<div id="p${i}"></div><p><b>${i + 1}. ${t}</b></p>${text}`).join("")}`;
    const d = buildDoc([{ name: "p.htm", type: "DEF 14A", html }], "DEF 14A");
    expect(d.outline.map((o) => o.t)).toEqual(parts.map((t, i) => `${i + 1}. ${t}`));
  });

  it("gives the risk titles, category headings left out", () => {
    expect(riskTitles(sectionBlocks(doc, "risks"))).toEqual(RISKS);
  });

  it("reads a 10-Q's Item 2 as management's discussion in Part I and as share sales in Part II", () => {
    const filler = "Sales grew on volume and price in every segment we report. ".repeat(20);
    const html = `<p>Item 1. Financial Statements</p><p>${filler}</p><p>Item 2. Management's Discussion and Analysis</p><p>We expect margins to improve next year as costs ease.</p><p>${filler}</p><p>Item 3. Quantitative and Qualitative Disclosures</p><p>${filler}</p><p>Item 2. Unregistered Sales of Equity Securities</p><p>None.</p>`;
    const q = buildDoc([{ name: "q.htm", type: "10-Q", html }], "10-Q");
    expect(sectionText(q, "mdna")?.[0]).toBe("We expect margins to improve next year as costs ease.");
  });

  it("puts an 8-K's press release first and the form after it", () => {
    const release = `<p><b>Acme reports second quarter results</b></p><p>${"Revenue grew. ".repeat(10)}</p>`;
    const form = `<p>Item 2.02. Results of Operations and Financial Condition</p><p>See the attached release.</p>`;
    const d = buildDoc([{ name: "ex99-1.htm", type: "EX-99.1", html: release }, { name: "8k.htm", type: "8-K", html: form }], "8-K");
    expect(d.files.map((f) => f.name)).toEqual(["ex99-1.htm", "8k.htm"]);
    expect(d.outline.filter((o) => o.l === 0).map((o) => o.k)).toEqual(["release", "cover"]);
    expect(d.blocks[0]).toMatchObject({ t: "Acme reports second quarter results" });
  });

  it("names an 8-K's section without the paragraph some forms print before its title", () => {
    const form = `<p>Item 9.01(d). Financial Statements and Exhibits.</p><p>See the exhibit list.</p><p>Item 5.02 Departure of Directors</p><p>None.</p>`;
    const d = buildDoc([{ name: "8k.htm", type: "8-K", html: form }], "8-K");
    expect(d.outline.filter((o) => o.k.startsWith("item-")).map((o) => o.t)).toEqual(["Financial Statements and Exhibits.", "Departure of Directors"]);
  });
});

describe("tagged figures", () => {
  it("keeps each figure with its concept, period, value and cell; a segment's own figures are left out", () => {
    const facts = doc.facts.map(([concept, period, value, block, row, cell]) => {
      const b = doc.blocks[block];
      return { concept, period: doc.periods[period], value, printed: b.k === "grid" ? b.r[row].c[cell][0] : null };
    });
    expect(facts).toEqual([
      { concept: "Revenues", period: ["2025-06-01", "2026-05-31"], value: 57_399_000_000, printed: "$57,399" },
      { concept: "Revenues", period: ["2024-06-01", "2025-05-31"], value: 52_961_000_000, printed: "$52,961" },
      { concept: "NetIncomeLoss", period: ["2025-06-01", "2026-05-31"], value: -120_000_000, printed: "$(120)" },
      { concept: "NetIncomeLoss", period: ["2024-06-01", "2025-05-31"], value: 310_000_000, printed: "$310" },
    ]);
  });

  it("reads scale, sign and the ways of writing nothing", () => {
    expect(factValue('scale="6"', "1,234.5")).toBe(1_234_500_000);
    expect(factValue('scale="-2"', "17.95")).toBe(0.1795);
    expect(factValue('scale="6" sign="-"', "120")).toBe(-120_000_000);
    expect(factValue('format="ixt:fixed-zero"', "—")).toBe(0);
    expect(factValue('xsi:nil="true"', "")).toBeNull();
    expect(factValue("", "n/a")).toBeNull();
  });

  it("knows balances from spans", () => {
    const c = contextsOf(`<context id="a"><period><instant>2026-05-31</instant></period></context>`);
    expect(c.get("a")).toEqual([null, "2026-05-31"]);
  });
});

describe("reports laid out their own way", () => {
  const text = (n: number, about: string) => `<p>${`${about} changed in the period, and the reasons are explained here in full. `.repeat(n)}</p>`;
  const doc = (html: string, form: string) => buildDoc([{ name: "r.htm", type: form, html: `<html><body>${html}</body></html>` }], form);
  const top = (d: ReturnType<typeof doc>) => d.outline.filter((o) => o.l === 1).map((o) => o.k);

  it("reads a 10-Q that prints its statements last in Part I, without a second 'Part I' line (Bank of America)", () => {
    const toc = "<p>Part I. Financial Information</p><p>Item 1. Financial Statements</p><p>Item 2. Management’s Discussion and Analysis</p><p>Item 3. Quantitative and Qualitative Disclosures about Market Risk</p><p>Item 4. Controls and Procedures</p><p>Part II. Other Information</p><p>Item 1. Legal Proceedings</p><p>Item 1A. Risk Factors</p>";
    const d = doc(`${toc}<p><b>Item 2. Management’s Discussion and Analysis</b></p>${text(60, "Revenue")}<p><b>Item 3. Quantitative and Qualitative Disclosures about Market Risk</b></p>${text(3, "Risk")}<p><b>Item 4. Controls and Procedures</b></p>${text(3, "Controls")}<p><b>Item 1. Financial Statements</b></p>${text(40, "Cash")}<p><b>Item 1. Legal Proceedings</b></p>${text(3, "Litigation")}<p><b>Item 1A. Risk Factors</b></p>${text(3, "Risks")}`, "10-Q");
    expect(top(d)).toEqual(["mdna", "marketRisk", "controls", "statements", "legal", "risks"]);
    expect(JSON.stringify(sectionBlocks(d, "mdna"))).toContain("Revenue changed");
  });

  it("names the sections of a report without items by their titles, with the rest inside them (GE, Intel)", () => {
    const parts: [string, string][] = [["Forward-Looking Statements", "Outlook"], ["About Acme", "Business"], ["Segments", "Segments"], ["Management’s Discussion and Analysis of Financial Condition", "Revenue"], ["Capital Resources and Liquidity", "Cash"], ["Risk Factors", "Risk"], ["Statement of Earnings", "Earnings"], ["Note 1. Basis of Presentation", "Policy"], ["Signatures", "Signed"]];
    const d = doc(parts.map(([t], i) => `<p><a href="#p${i}">${t}</a></p>`).join("") + parts.map(([t, about], i) => `<div id="p${i}"></div><p><b>${t}</b></p>${text(8, about)}`).join(""), "10-K");
    expect(d.outline.map((o) => `${o.l}:${o.k.replace(/^s\d+$/, o.t)}`)).toEqual(["1:Forward-Looking Statements", "1:business", "2:Segments", "1:mdna", "2:Capital Resources and Liquidity", "1:risks", "1:statements", "2:Note 1. Basis of Presentation", "1:Signatures"]);
  });
});
