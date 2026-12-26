import { describe, expect, it } from "vitest";
import type { Filing } from "./filingsShared";
import type { TextResult } from "./filingWatch";
import { filedSince, lately, readVisits, textNews, visit, VISIT_GAP_MS, type LatelyEvent } from "./lately";

const f = (form: string, filed: string, over: Partial<Filing> = {}): Filing => ({ accn: `${form}:${filed}`, form, filed, reportDate: null, primaryDocument: "d.htm", description: "", items: [], inlineXbrl: false, ...over });
const checks = (over: Partial<TextResult> = {}): TextResult => ({ goingConcern: null, materialWeakness: null, prior: { accn: "p", filed: "2026-07-29" }, outlook: { added: [], changed: [], dropped: [] }, lawsuits: [], ...over });

describe("a company's last weeks", () => {
  const list = [f("4", "2026-11-20"), f("10-Q", "2026-11-12", { reportDate: "2026-09-30" }), f("8-K", "2026-10-13", { items: ["2.02"] }), f("8-K", "2026-08-02", { items: ["5.02"] })];

  it("are its results, news and meetings with documents that open here; insider forms stay in the full list", () => {
    const e = lately(list, new Map(), "2026-11-21");
    expect(e.map((x) => [x.kind, x.docs.map((d) => d.form)])).toEqual([["results", ["8-K", "10-Q"]]]);
    expect(e[0].period).toEqual({ end: "2026-09-30", annual: false });
    // The press release is older than what is shown: the 10-Q still knows its event.
    expect(lately(list, new Map(), "2026-12-10").map((x) => [x.id, x.docs.map((d) => d.form)])).toEqual([["8-K:2026-10-13", ["10-Q"]]]);
    expect(lately(list, new Map(), "2027-03-01")).toEqual([]);
  });

  it("carry how the text changed, when there is something to say", () => {
    const changed = checks({ outlook: { added: ["a", "b"], changed: [{ now: "c", before: "d" }], dropped: ["e"] }, lawsuits: ["x"], risks: { added: 2, changed: 1, removed: 4 } });
    expect(lately(list, new Map([["10-Q:2026-11-12", changed]]), "2026-11-21")[0].text).toEqual({ accn: "10-Q:2026-11-12", outlook: 3, lawsuits: 1, risks: 3, goingConcern: false, materialWeakness: false });
    expect(textNews("a", checks())).toBeNull();
    expect(textNews("a", checks({ goingConcern: "substantial doubt…" }))).toMatchObject({ goingConcern: true, outlook: 0 });
  });
});

describe("since the last visit", () => {
  const t = (h: number) => new Date(Date.parse("2026-11-20T12:00:00Z") + h * 3_600_000);

  it("a visit lasts while you come and go, and a new one counts from the end of the last", () => {
    const first = visit(null, t(0));
    expect(first).toEqual({ seen: t(0).toISOString(), since: null });
    const later = visit(first, t(2));
    expect(later).toEqual({ seen: t(2).toISOString(), since: null });
    const next = visit(later, new Date(t(2).getTime() + VISIT_GAP_MS + 1));
    expect(next.since).toBe(t(2).toISOString());
    expect(visit(next, new Date(Date.parse(next.seen) + 60_000)).since).toBe(t(2).toISOString()); // a reload doesn't clear the list
  });

  it("reads only what it wrote", () => {
    expect(readVisits(JSON.stringify({ seen: t(0).toISOString(), since: null }))).toEqual({ seen: t(0).toISOString(), since: null });
    expect([readVisits(null), readVisits("{"), readVisits('{"seen":"yesterday"}'), readVisits("7")]).toEqual([null, null, null, null]);
    expect(readVisits(JSON.stringify({ seen: t(0).toISOString(), since: "x" }))?.since).toBeNull();
  });

  const doc = (form: string, filed: string, accepted: string | null = null) => ({ accn: `${form}:${filed}`, form, items: [], filed, accepted });
  const event = (kind: LatelyEvent["kind"], docs: LatelyEvent["docs"], text: LatelyEvent["text"] = null): LatelyEvent => ({ id: docs[0].accn, kind, docs, period: null, text });

  it("shows what was filed after you left, to the minute when the SEC gives it, by day when it doesn't", () => {
    const rows = [
      { symbol: "KO", events: [event("results", [doc("8-K", "2026-11-18", "2026-11-18T12:30:00Z"), doc("10-Q", "2026-11-20", "2026-11-20T21:05:00Z")])] },
      { symbol: "MSFT", events: [event("news", [doc("8-K", "2026-11-20")]), event("news", [doc("8-K", "2026-11-19")])] },
    ];
    const got = filedSince(rows, "2026-11-20T20:00:00Z", "2026-11-21T12:00:00Z");
    expect(got.map((e) => [e.symbol, e.docs.map((d) => d.accn)])).toEqual([["KO", ["10-Q:2026-11-20"]], ["MSFT", ["8-K:2026-11-20"]]]);
  });

  it("a first visit sees two weeks, newest first", () => {
    const rows = [{ symbol: "KO", events: [event("news", [doc("8-K", "2026-11-08")]), event("news", [doc("8-K", "2026-11-01")])] }, { symbol: "MSFT", events: [event("news", [doc("8-K", "2026-11-19")])] }];
    expect(filedSince(rows, null, "2026-11-20T12:00:00Z").map((e) => [e.symbol, e.docs[0].filed])).toEqual([["MSFT", "2026-11-19"], ["KO", "2026-11-08"]]);
  });

  it("text changes go with their own report only", () => {
    const text = { accn: "10-Q:2026-11-01", outlook: 2, lawsuits: 0, risks: 0, goingConcern: false, materialWeakness: false };
    const rows = [{ symbol: "KO", events: [event("results", [doc("10-Q", "2026-11-01"), doc("10-Q/A", "2026-11-20")], text)] }];
    expect(filedSince(rows, "2026-11-15T00:00:00Z", "2026-11-21T00:00:00Z")[0].text).toBeNull();
  });
});
