import { describe, expect, it } from "vitest";
import {
  compareSentences,
  dilutionFlag,
  eventKeys,
  figureChanges,
  formFlags,
  forensicFlags,
  insiderClusters,
  isGoingConcern,
  isMaterialWeakness,
  largeExits,
  lawsuitSentences,
  outlookSentences,
  priorOf,
  readText,
  sentences,
  watchedFilings,
  type WatchCard,
} from "./filingWatch";
import type { Filing } from "./filingsShared";
import type { ForensicScores, YearScore } from "./forensic";
import type { InsiderTx } from "./form4";
import type { StatementSet } from "./secFinancials";

const filing = (accn: string, form: string, filed: string, items: string[] = []): Filing => ({ accn, form, filed, reportDate: null, primaryDocument: "d.htm", description: "", items, inlineXbrl: false });

describe("flags from the list of filings", () => {
  it("reads 8-K items 4.02 and 4.01 and late-filing notices; nothing else", () => {
    expect(formFlags(filing("a", "8-K", "2026-03-02", ["4.02", "9.01"]))).toEqual([{ kind: "restatement", items: ["4.02"] }]);
    expect(formFlags(filing("a", "8-K", "2026-03-02", ["4.01", "4.02"]))).toEqual([
      { kind: "restatement", items: ["4.02"] },
      { kind: "auditorChange", items: ["4.01"] },
    ]);
    expect(formFlags(filing("a", "NT 10-Q", "2026-05-16"))).toEqual([{ kind: "lateFiling", form: "NT 10-Q" }]);
    expect(formFlags(filing("a", "8-K", "2026-03-02", ["2.02", "9.01"]))).toEqual([]);
    expect(formFlags(filing("a", "10-Q", "2026-05-01", ["4.02"]))).toEqual([]); // items belong to 8-Ks only
  });

  it("keeps reports, late notices and flagged 8-Ks since the date", () => {
    const list = [
      filing("1", "10-K", "2026-02-20"),
      filing("2", "10-Q", "2026-05-01"),
      filing("3", "8-K", "2026-05-01", ["2.02"]),
      filing("4", "8-K", "2026-06-10", ["4.01"]),
      filing("5", "NT 10-K", "2026-03-03"),
      filing("6", "4", "2026-06-11"),
      filing("7", "10-K/A", "2026-04-01"),
      filing("8", "10-Q", "2023-05-01"),
    ];
    expect(watchedFilings(list, "2024-12-01").map((f) => f.accn)).toEqual(["1", "2", "4", "5"]);
  });

  it("finds the same form filed before, amendments aside", () => {
    const list = [filing("q3", "10-Q", "2026-11-01"), filing("q2", "10-Q", "2026-08-01"), filing("k", "10-K", "2026-02-01"), filing("q2a", "10-Q/A", "2026-09-01")];
    expect(priorOf(list, list[0])?.accn).toBe("q2");
    expect(priorOf(list, list[1])).toBeNull();
  });
});

describe("the filing's text", () => {
  it("splits sentences on full stops before a capital", () => {
    expect(sentences("Revenue rose 5.2% to $1.4 billion.  We expect growth. (See Note 3.) “Quoted.”")).toEqual(["Revenue rose 5.2% to $1.4 billion.", "We expect growth.", "(See Note 3.)", "“Quoted.”"]);
  });

  it("flags a going-concern doubt stated as a fact, not the standard's description, a hypothetical or a resolved doubt", () => {
    expect(isGoingConcern("These conditions raise substantial doubt about the Company's ability to continue as a going concern.")).toBe(true);
    expect(isGoingConcern("Our auditors' report includes an explanatory paragraph stating that there is substantial doubt about our ability to continue as a going concern.")).toBe(true);
    expect(isGoingConcern("Management evaluates whether there are conditions or events that raise substantial doubt about the entity's ability to continue as a going concern within one year.")).toBe(false);
    expect(isGoingConcern("Continued losses could raise substantial doubt about our ability to continue as a going concern.")).toBe(false);
    expect(isGoingConcern("Management's plans alleviated the substantial doubt about the Company's ability to continue as a going concern.")).toBe(false);
    expect(isGoingConcern("There is no substantial doubt about the Company's ability to continue as a going concern.")).toBe(false);
  });

  it("flags a material weakness or ineffective controls stated as a fact, not the definition, a hypothetical or a remediated one", () => {
    expect(isMaterialWeakness("Management identified a material weakness in internal control over financial reporting related to revenue recognition.")).toBe(true);
    expect(isMaterialWeakness("Based on this evaluation, our Chief Executive Officer and Chief Financial Officer concluded that our disclosure controls and procedures were not effective as of December 31, 2025.")).toBe(true);
    expect(isMaterialWeakness("The material weakness described above has not yet been remediated.")).toBe(true);
    expect(isMaterialWeakness("A material weakness is a deficiency, or a combination of deficiencies, in internal control over financial reporting, such that there is a reasonable possibility of a misstatement.")).toBe(false);
    expect(isMaterialWeakness("If we identify a material weakness in the future, investors could lose confidence in our reports.")).toBe(false);
    expect(isMaterialWeakness("The material weakness previously reported has been remediated as of December 31, 2025.")).toBe(false);
    expect(isMaterialWeakness("Management did not identify any material weakness.")).toBe(false);
    expect(isMaterialWeakness("Management concluded that our internal control over financial reporting was effective as of December 31, 2025.")).toBe(false);
  });

  it("finds outlook sentences in the MD&A, without the forward-looking boilerplate", () => {
    const mdna = [
      "This report contains forward-looking statements, identified by words such as “expect” and “anticipate”. We expect capital expenditures of approximately $2.0 billion in fiscal 2026, mainly for new plants.",
      "Revenue rose 4% on higher volumes in every region we serve, and prices were steady.",
    ];
    expect(outlookSentences(mdna)).toEqual(["We expect capital expenditures of approximately $2.0 billion in fiscal 2026, mainly for new plants."]);
  });

  it("compares sentences: new, kept with other figures, and no longer there", () => {
    const before = [
      "We expect capital expenditures of approximately $2.0 billion in fiscal 2026, mainly for new plants.",
      "We expect the restructuring to be complete by the end of the second quarter of fiscal 2026.",
      "We anticipate that freight costs will stay at about current levels through the year.",
    ];
    const now = [
      "We expect capital expenditures of approximately $2.4 billion in fiscal 2026, mainly for new plants.",
      "We anticipate that the new tariffs will reduce our gross margin by about one point next year.",
      "We anticipate that freight costs will stay at about current levels through the year.",
    ];
    expect(compareSentences(now, before)).toEqual({
      added: [now[1]],
      changed: [{ now: now[0], before: before[0] }],
      dropped: [before[1]],
    });
  });

  it("reads lawsuits anywhere in the filing and reports only those not in the filing before", () => {
    const old = "In March 2025, a putative class action was filed against the Company in the Northern District of California alleging violations of the securities laws.";
    const fresh = "On October 2, 2026, a shareholder derivative action was filed in Delaware Chancery Court against certain directors relating to the 2025 acquisition.";
    expect(lawsuitSentences(["We are, from time to time, party to lawsuits arising in the ordinary course of business.", old])).toEqual([old]);
    const r = readText(
      { all: ["These conditions raise substantial doubt about the Company's ability to continue as a going concern.", old, fresh], mdna: ["We expect revenue of about $500 million next year, slightly above this year."] },
      { accn: "p", filed: "2026-08-01", all: [old], mdna: ["We expect revenue of about $450 million next year, slightly above this year."] },
    );
    expect(r.goingConcern).toMatch(/^These conditions raise substantial doubt/);
    expect(r.materialWeakness).toBeNull();
    expect(r.lawsuits).toEqual([fresh]);
    expect(r.outlook?.changed).toHaveLength(1);
    expect(r.prior).toEqual({ accn: "p", filed: "2026-08-01" });
    // Without a filing before it there's nothing to compare, and the MD&A not found is said.
    expect(readText({ all: [fresh], mdna: null }, null)).toEqual({ goingConcern: null, materialWeakness: null, prior: null, outlook: null, lawsuits: null, noMdna: true });
  });
});

describe("figures against a year before", () => {
  const set: StatementSet = {
    periods: [
      { end: "2025-09-30", start: "2025-07-01", label: "Q3 FY2025", accn: "q3-25" },
      { end: "2025-12-31", start: "2025-10-01", label: "Q4 FY2025", accn: "k-25" },
      { end: "2026-09-30", start: "2026-07-01", label: "Q3 FY2026", accn: "q3-26" },
    ],
    lines: {
      revenue: [{ value: 1000 }, { value: 1100 }, { value: 1080 }],
      netIncome: [{ value: -20 }, { value: 30 }, { value: 50 }],
      operatingIncome: [{ value: 100 }, { value: 120 }, { value: 90 }],
      dilutedShares: [{ value: 500 }, { value: 505 }, { value: 530 }],
    },
  };

  it("matches the report's own period with the one a year before, and says when the sign flipped", () => {
    const f = figureChanges(set, "q3-26");
    expect(f.map((x) => [x.key, x.now, x.before])).toEqual([
      ["revenue", 1080, 1000],
      ["operatingIncome", 90, 100],
      ["netIncome", 50, -20],
      ["dilutedShares", 530, 500],
    ]);
    expect(f[0].change).toBeCloseTo(0.08, 10);
    expect(f[1].change).toBeCloseTo(-0.1, 10);
    expect(f[2].change).toBeNull(); // from a loss to a profit
    expect(f[0].endBefore).toBe("2025-09-30");
    expect(figureChanges(set, "k-25").every((x) => x.before === null && x.change === null)).toBe(true); // no Q4 a year before
    expect(figureChanges(set, "unknown")).toEqual([]);
  });

  it("flags diluted shares up 5% or more on a year before", () => {
    expect(dilutionFlag(figureChanges(set, "q3-26"))).toEqual({ kind: "dilution", now: 530, before: 500, change: 0.06, end: "2026-09-30", endBefore: "2025-09-30" });
    const small = { ...set, lines: { ...set.lines, dilutedShares: [{ value: 500 }, { value: 505 }, { value: 520 }] } };
    expect(dilutionFlag(figureChanges(small, "q3-26"))).toBeNull(); // 4%
  });
});

describe("forensic scores", () => {
  const year = (label: string, value: number, zone: YearScore["zone"], accn: string): YearScore => ({ label, end: "2025-12-31", filing: { accn, form: "10-K", filed: "2026-02-20" }, value, parts: [], missing: [], zone });
  it("flags Beneish above its cut-off and Altman in distress, on the 10-K that reported the year", () => {
    const scores: ForensicScores = {
      piotroski: { applies: false, reason: "noYears" },
      altman: { applies: true, model: "z2", years: [year("FY2024", 2.9, "safe", "k24"), year("FY2025", 0.8, "distress", "k25")] },
      beneish: { applies: true, years: [year("FY2024", -1.5, "flag", "k24"), year("FY2025", -2.6, "clear", "k25")] },
    };
    const f = forensicFlags(scores);
    expect(f.get("k24")).toEqual([{ kind: "beneish", value: -1.5, year: "FY2024", cutoff: -1.78 }]);
    expect(f.get("k25")).toEqual([{ kind: "altman", value: 0.8, year: "FY2025", model: "z2", distress: 1.1 }]);
  });
});

describe("insider selling", () => {
  let seq = 0;
  const sale = (owner: number, date: string, shares: number, o: Partial<InsiderTx> = {}): InsiderTx => ({
    accn: `f-${owner}-${date}`,
    seq: seq++,
    ownerCik: owner,
    ownerName: `Insider ${owner}`,
    otherOwners: 0,
    isDirector: owner === 3,
    isOfficer: owner !== 3,
    isTenPct: false,
    officerTitle: owner !== 3 ? "Chief Officer" : null,
    date,
    code: "S",
    acquired: false,
    shares,
    price: 10,
    ownedAfter: null,
    direct: true,
    planned: false,
    security: "Common Stock",
    ...o,
  });

  it("groups three or more insiders selling on the open market within 30 days; planned sales and grants don't count", () => {
    const txs = [
      sale(1, "2026-03-01", 100),
      sale(2, "2026-03-10", 200),
      sale(1, "2026-03-12", 50),
      sale(3, "2026-03-25", 300, { price: null }),
      sale(4, "2026-03-26", 999, { planned: true }),
      sale(5, "2026-03-27", 999, { code: "A", acquired: true }),
      sale(6, "2026-06-01", 10),
      sale(7, "2026-06-02", 10),
    ];
    const c = insiderClusters(txs);
    expect(c).toHaveLength(1);
    expect(c[0].from).toBe("2026-03-01");
    expect(c[0].to).toBe("2026-03-25");
    expect(c[0].sellers.map((s) => [s.name, s.shares, s.value, s.last, s.title, s.director])).toEqual([
      ["Insider 3", 300, null, "2026-03-25", null, true],
      ["Insider 2", 200, 2000, "2026-03-10", "Chief Officer", false],
      ["Insider 1", 150, 1500, "2026-03-12", "Chief Officer", false],
    ]);
  });

  it("joins overlapping windows into one cluster and keeps far-apart ones separate", () => {
    const txs = [sale(1, "2026-01-01", 1), sale(2, "2026-01-10", 1), sale(3, "2026-01-20", 1), sale(4, "2026-02-05", 1), sale(1, "2026-05-01", 1), sale(2, "2026-05-02", 1), sale(3, "2026-05-03", 1)];
    expect(insiderClusters(txs).map((c) => [c.from, c.to, c.sellers.length])).toEqual([
      ["2026-01-01", "2026-02-05", 4], // 01-10, 01-20 and 02-05 overlap the first window
      ["2026-05-01", "2026-05-03", 3],
    ]);
    expect(insiderClusters(txs.slice(0, 2))).toEqual([]);
  });
});

describe("13F holders", () => {
  it("lists the largest holders a quarter before that sold everything or more than half", () => {
    const previous = Array.from({ length: 12 }, (_, i) => ({ cik: i + 1, shares: 1200 - i * 100 })); // 1200 … 100
    const current = [
      { cik: 1, shares: 0 }, // sold everything
      { cik: 2, shares: 440 }, // 1100 → 440: −60%
      { cik: 3, shares: 700 }, // 1000 → 700: −30%
      ...previous.slice(3, 11).map((h) => ({ ...h })),
    ]; // cik 12 (outside the top 10) sold everything too
    const exits = largeExits(current, previous, new Map([[1, "Fund One"]]));
    expect(exits.map((e) => [e.cik, e.name, e.before, e.after])).toEqual([
      [1, "Fund One", 1200, 0],
      [2, "", 1100, 440],
    ]);
    expect(exits[0].part).toBeCloseTo(1200 / 7800, 10);
    expect(largeExits([], [])).toEqual([]);
  });
});

it("gives each card and flag its own key, so each is announced once", () => {
  const card = { id: "0001-26-1", flags: [{ kind: "lateFiling", form: "NT 10-Q" }] } as WatchCard;
  expect(eventKeys(card)).toEqual(["card:0001-26-1", "flag:0001-26-1:lateFiling"]);
});
