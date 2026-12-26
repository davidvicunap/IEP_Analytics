import { describe, expect, it } from "vitest";
import { RISKS, tenK } from "./__fixtures__/tenK";
import { cleanRow, decodeEntities, readHtml, type HtmlBlock } from "./filingHtml";

describe("filing HTML to blocks", () => {
  const { blocks } = readHtml(tenK());
  const texts = blocks.flatMap((b) => (b.k === "p" ? [b.t] : []));

  it("skips hidden XBRL, scripts and styles; decodes entities", () => {
    expect(texts.join(" ")).not.toContain("Secret");
    expect(texts.join(" ")).not.toContain(".x{}");
    expect(decodeEntities("A&#160;B &amp; C&#8217;s &mdash; &bogus; &#x2019;")).toBe("A B & C’s — &bogus; ’");
  });

  it("leaves out the envelope the SEC puts around some exhibits", () => {
    const wrapped = "<DOCUMENT>\n<TYPE>EX-99.1\n<SEQUENCE>2\n<FILENAME>ex99_1.htm\n<DESCRIPTION>EX-99.1\n<TEXT>\n<html><body><p>For Immediate Release</p></body></html>\n</TEXT>\n</DOCUMENT>";
    expect(readHtml(wrapped).blocks).toMatchObject([{ k: "p", t: "For Immediate Release" }]);
  });

  it("turns layout tables into paragraphs and keeps tables of figures in their columns", () => {
    expect(texts).toContain("• Cloud & license");
    const table = blocks.find((b): b is Extract<HtmlBlock, { k: "table" }> => b.k === "table" && b.rows.some((r) => r.cells[0]?.t === "Total revenues"))!;
    expect(table.rows.map((r) => r.cells.map((c) => c.t))).toEqual([
      ["2026", "2025"],
      ["Total revenues", "$57,399", "$52,961"],
      ["Net loss", "$(120)", "$310"],
      ["Change", "6%", "(2)%"],
    ]);
    // Both years' figures start in the same column on every row.
    expect(new Set(table.rows.slice(1).map((r) => r.cells[2].c)).size).toBe(1);
    expect(cleanRow(["", "$", "1,234", "(5", ")", "  "])).toEqual(["$1,234", "(5)"]);
  });

  it("drops running page footers but keeps item headings", () => {
    expect(texts.some((t) => t.includes("Form 10-K |"))).toBe(false);
    expect(texts).toContain("Item 1A. Risk Factors");
  });

  it("knows how far a paragraph's bold opening goes", () => {
    const { blocks: b } = readHtml("<p><b>We may lose key people.</b> Our success depends on them.</p><p><span>•</span> <i>Prices:</i> up.</p><p>Plain with a <b>bold</b> word.</p>");
    expect(b.map((x) => (x.k === "p" ? [x.t.slice(0, x.lead ?? 0), x.e] : null))).toEqual([["We may lose key people.", false], ["• Prices:", false], ["", false]]);
  });

  it("takes a short line set larger than the text for a title, and never the text itself", () => {
    const text = `<p style="font-size:9pt">${"The industry in which we operate is highly competitive. ".repeat(20)}</p>`;
    const { blocks: b } = readHtml(`<p style="font-size:12pt">We are in a highly competitive industry.</p>${text}<p style="font-size:10pt">Slightly larger.</p>`);
    expect(b.map((x) => x.k === "p" && x.e)).toEqual([true, false, false]);
    const half = readHtml(`<p style="font-size:12pt">Half of it is large.</p><p style="font-size:9pt">Half of it is small.</p>`).blocks;
    expect(half.some((x) => x.k === "p" && x.e)).toBe(false);
  });

  it("marks bold or italic paragraphs as titles", () => {
    expect(blocks.find((b) => b.k === "p" && b.t === RISKS[0])).toMatchObject({ e: true });
    expect(blocks.find((b) => b.k === "p" && b.t.startsWith("Business paragraph 0"))).toMatchObject({ e: false });
  });
});
