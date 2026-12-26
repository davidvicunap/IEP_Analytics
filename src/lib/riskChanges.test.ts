import { describe, expect, it } from "vitest";
import { RISKS } from "./__fixtures__/tenK";
import { compareRisks, riskTitles, similarity, words } from "./riskChanges";

describe("risk factor comparison", () => {
  it("takes risk titles, leaving category headings and plain text out", () => {
    const p = (t: string, e?: true) => ({ k: "p" as const, t, e });
    expect(riskTitles([p("Risks Related to Our Business and to the Industry in Which We Operate", true), p(RISKS[0], true), p("A plain paragraph about the economy that is long enough to be a title."), p("Short heading", true), { k: "grid" }])).toEqual([RISKS[0]]);
  });

  it("takes the bold sentence a paragraph opens with, as Oracle and Microsoft write theirs", () => {
    const title = "We may lose key employees or be unable to hire enough of them.";
    expect(riskTitles([{ k: "p", t: `${title} Our success depends on people.`, h: title.length }, { k: "p", t: "Example: our plants.", h: 8 }, { k: "p", t: "Data Privacy, Cybersecurity and Intellectual Property Risks", e: true }])).toEqual([title]);
  });

  it("counts a title that only gained a clause as reworded, not new", () => {
    const a = words("The Company’s operations depend significantly on global and regional economic conditions.");
    const b = words("The Company’s operations depend significantly on global and regional economic conditions and adverse changes could hurt results.");
    expect(similarity(a, b)).toBeGreaterThan(0.55);
    expect(similarity(words("Our stock price is volatile."), words("We depend on key suppliers in Asia."))).toBeLessThan(0.2);
  });

  it("sorts this year's titles into same, reworded and new, and finds removed ones", () => {
    const before = [RISKS[0], RISKS[1], "The Company depends on component suppliers outside the U.S.", "Our business could suffer from pandemics such as COVID-19 and related restrictions."];
    const now = [RISKS[0].toUpperCase(), RISKS[1], RISKS[2], "Issues related to artificial intelligence may result in reputational and financial harm."];
    const d = compareRisks(now, before);
    expect(d.same).toBe(2); // case and punctuation don't matter
    expect(d.changed).toEqual([{ now: RISKS[2], before: before[2] }]);
    expect(d.added).toEqual([now[3]]);
    expect(d.removed).toEqual([before[3]]);
    expect(d.total).toBe(4);
  });
});
