import { describe, expect, it } from "vitest";
import { blockText, docName, entryAt, kindOf, latestOf, nameOf, openingEntry, placeText, readable, readDocName, readPlace, readSection, searchDoc, sectionName, sharedSection, type FilingDoc } from "./filingDoc";
import type { Filing } from "./filingsShared";

const f = (form: string, over: Partial<Filing> = {}): Filing => ({ accn: "0000000001-26-000001", form, filed: "2026-10-28", reportDate: null, primaryDocument: "d.htm", description: "", items: [], inlineXbrl: false, ...over });

const doc: Pick<FilingDoc, "blocks" | "outline"> = {
  blocks: [
    { k: "p", t: "Cover" },
    { k: "p", t: "Item 1A. Risk Factors", e: true },
    { k: "p", t: "We depend on suppliers." },
    { k: "p", t: "Item 7. Management’s Discussion", e: true },
    { k: "p", t: "Overview", e: true },
    { k: "p", t: "Suppliers raised prices, and suppliers’ costs grew." },
    { k: "grid", w: 2, r: [{ c: [["", 0], ["2026", 1]] }, { c: [["Payable to suppliers", 0], ["1,234", 1]] }] },
  ],
  outline: [
    { k: "risks", t: "Risk Factors", l: 1, b: 1 },
    { k: "mdna", t: "Management’s Discussion", l: 1, b: 3 },
    { k: "s4", t: "Overview", l: 2, b: 4 },
  ],
};

describe("what opens in the reader", () => {
  it("names each kind the way people ask for it", () => {
    expect([f("10-K"), f("10-Q"), f("8-K", { items: ["2.02", "9.01"] }), f("8-K", { items: ["5.02"] }), f("DEF 14A"), f("4")].map(kindOf)).toEqual(["10-K", "10-Q", "release", "8-K", "proxy", null]);
    expect([readable(f("10-Q")), readable(f("4")), readable(f("10-K", { primaryDocument: "old.txt" }))]).toEqual([true, false, false]);
  });

  it("the newest of a kind, amendments aside", () => {
    const list = [f("10-Q/A", { accn: "a" }), f("8-K", { accn: "b", items: ["2.02"] }), f("10-Q", { accn: "c" }), f("10-Q", { accn: "d" })];
    expect([latestOf(list, "10-Q")?.accn, latestOf(list, "release")?.accn, latestOf(list, "10-K")]).toEqual(["c", "b", null]);
  });

  it("reads and writes a report's name in the address", () => {
    const accn = "0001193125-26-436133";
    expect(readDocName("10-Q")).toEqual({ kind: "10-Q", accn: null });
    expect(readDocName(accn)).toEqual({ kind: null, accn });
    expect(readDocName(`release_${accn}`)).toEqual({ kind: "release", accn });
    expect([readDocName("../x"), readDocName("10-Z"), readDocName(null)]).toEqual([null, null, null]);
    expect(docName({ kind: "10-Q", accn: null })).toBe("10-Q");
    expect(nameOf(f("10-Q", { accn }))).toBe(`10-Q_${accn}`);
  });
});

describe("where it opens", () => {
  it("a heading carries its section, so another company opens at the same one", () => {
    expect(sectionName(doc, doc.outline[2])).toBe("mdna_s4");
    expect(readSection(doc, "mdna_s4")?.t).toBe("Overview");
    expect(readSection(doc, "mdna_s999")?.k).toBe("mdna"); // another report's heading: its section
    expect(readSection(doc, "s999")).toBeNull();
    expect([sharedSection("mdna_s4"), sharedSection("s4"), sharedSection(null)]).toEqual(["mdna", null, null]);
  });

  it("past the cover: a 10-Q at the discussion, a 10-K without a business section at its first", () => {
    expect(openingEntry(doc, "10-Q")?.k).toBe("mdna");
    expect(openingEntry(doc, "10-K")?.k).toBe("risks");
    expect(openingEntry(doc, "8-K")).toBeNull();
    const proxy = { outline: [{ k: "s1", t: "Definitions", l: 1 as const, b: 1 }, { k: "s5", t: "2026 Proxy summary", l: 1 as const, b: 5 }] };
    expect(openingEntry(proxy, "DEF 14A")?.k).toBe("s5");
  });

  it("knows the section and heading a block is under", () => {
    expect([entryAt(doc.outline, 0), entryAt(doc.outline, 2)?.k, entryAt(doc.outline, 5)?.k, entryAt(doc.outline, 5, 1)?.k]).toEqual([null, "risks", "s4", "mdna"]);
  });

  it("reads and writes an exact place", () => {
    expect(readPlace("271.4.3")).toEqual({ block: 271, row: 4, cell: 3 });
    expect(placeText({ block: 271, row: 4, cell: 3 })).toBe("271.4.3");
    expect(placeText({ block: 12, row: null, cell: null })).toBe("12");
    expect([readPlace("12"), readPlace("x"), readPlace("1.2.3.4"), readPlace(null)]).toEqual([{ block: 12, row: null, cell: null }, null, null, null]);
  });
});

describe("search inside it", () => {
  it("finds every place in order, whatever the case or the quotes; a table answers with its row", () => {
    const r = searchDoc(doc, "Suppliers");
    expect(r.hits.map((h) => [h.block, h.row, h.match])).toEqual([[2, null, "suppliers"], [5, null, "Suppliers"], [5, null, "suppliers"], [6, 1, "suppliers"]]);
    expect(searchDoc(doc, "suppliers' costs").hits.map((h) => h.match)).toEqual(["suppliers’ costs"]);
    expect(r.hits[0]).toMatchObject({ before: "We depend on ", after: "." });
  });
  it("needs two letters and stops at the most it lists", () => {
    expect(searchDoc(doc, "s")).toEqual({ hits: [], more: false });
    expect(searchDoc(doc, "suppliers", 2)).toMatchObject({ hits: { length: 2 }, more: true });
    expect(blockText(doc.blocks[6])).toContain("Payable to suppliers 1,234");
  });
});
