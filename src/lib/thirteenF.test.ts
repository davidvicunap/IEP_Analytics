import { describe, expect, it } from "vitest";
import {
  bareTicker,
  chooseFilings,
  cusipsFromFails,
  dataSetsIn,
  dueDate,
  failsFilesIn,
  HoldingsReader,
  LineSplitter,
  mainPeriod,
  ownership,
  parseCovers,
  parseSubmissions,
  periodOfWindow,
  previousPeriod,
  secDate,
} from "./thirteenF";

import { COVERPAGE, INFOTABLE, SUBMISSION } from "./__fixtures__/thirteenF";

describe("data sets and dates", () => {
  const html = `
    <a href="/files/datastandardsinnovation/data/form-13f-data-sets/01jun2026-31aug2026_form13f.zip">Jun–Aug</a>
    <a href="/files/structureddata/data/form-13f-data-sets/01mar2026-31may2026_form13f.zip">Mar–May</a>
    <a href="/files/structureddata/data/form-13f-data-sets/01dec2025-28feb2026_form13f.zip">Dec–Feb</a>
    <a href="/files/structureddata/data/form-13f-data-sets/01mar2026-31may2026_form13f.zip">again</a>
    <a href="/files/structureddata/data/form-13f-data-sets/2023q4_form13f.zip">2023 Q4</a>`;

  it("lists the three-month sets newest first, each with the quarter it holds", () => {
    const sets = dataSetsIn(html);
    expect(sets.map((s) => [s.file, s.from, s.to, s.period])).toEqual([
      ["01jun2026-31aug2026_form13f.zip", "2026-06-01", "2026-08-31", "2026-06-30"],
      ["01mar2026-31may2026_form13f.zip", "2026-03-01", "2026-05-31", "2026-03-31"],
      ["01dec2025-28feb2026_form13f.zip", "2025-12-01", "2026-02-28", "2025-12-31"],
    ]);
    expect(sets[0].url).toBe("https://www.sec.gov/files/datastandardsinnovation/data/form-13f-data-sets/01jun2026-31aug2026_form13f.zip");
  });

  it("reads the SEC's dates and the quarters around one", () => {
    expect(secDate("30-JUN-2026")).toBe("2026-06-30");
    expect(secDate("31-Dec-2025")).toBe("2025-12-31");
    expect(secDate("2026-06-30")).toBeNull();
    expect(periodOfWindow("2026-09-01")).toBe("2026-09-30");
    expect(periodOfWindow("2026-07-01")).toBeNull();
    expect(previousPeriod("2026-06-30")).toBe("2026-03-31");
    expect(previousPeriod("2026-03-31")).toBe("2025-12-31");
    expect(previousPeriod("2025-12-31")).toBe("2025-09-30");
    // Reports are due 45 days after the quarter: 14 August, 14 November, 14 February, 15 May.
    expect(["2026-06-30", "2026-09-30", "2025-12-31", "2026-03-31"].map(dueDate)).toEqual(["2026-08-14", "2026-11-14", "2026-02-14", "2026-05-15"]);
  });
});

describe("which filings count", () => {
  const subs = parseSubmissions(SUBMISSION);
  const covers = parseCovers(COVERPAGE);

  it("takes the quarter most holdings reports are for", () => {
    expect(mainPeriod(subs)).toBe("2026-06-30");
  });

  it("keeps each manager's latest full report and the new holdings filed after it", () => {
    const c = chooseFilings(subs, covers, "2026-06-30");
    expect([...c.filings.entries()]).toEqual([
      ["A2", { cik: 101, name: "Fund One LLC" }],
      ["B1", { cik: 202, name: "Fund Two" }],
      ["E1", { cik: 505, name: "Fund Five" }],
      ["A3", { cik: 101, name: "Fund One LLC" }],
    ]);
    expect(c.managers).toBe(3);
  });
});

describe("holdings", () => {
  const chosen = chooseFilings(parseSubmissions(SUBMISSION), parseCovers(COVERPAGE), "2026-06-30");

  it("adds a manager's lines for a security, without options, bonds, other filings or other securities", () => {
    const r = new HoldingsReader(chosen.filings, new Set(["594918104", "67066G104"]));
    for (const l of INFOTABLE.split("\n")) r.line(l);
    expect(r.lines).toBe(13);
    expect(r.positions().sort((a, b) => a.cusip.localeCompare(b.cusip) || a.cik - b.cik)).toEqual([
      { cusip: "594918104", cik: 101, name: "Fund One LLC", shares: 35, value: 7000 },
      { cusip: "594918104", cik: 202, name: "Fund Two", shares: 35, value: 3500 },
      { cusip: "594918104", cik: 505, name: "Fund Five", shares: 0, value: 0 },
      { cusip: "67066G104", cik: 101, name: "Fund One LLC", shares: 5, value: 500 },
    ]);
  });

  it("refuses a holdings file without its columns", () => {
    expect(() => new HoldingsReader(chosen.filings, new Set()).line("ACCESSION_NUMBER\tCUSIP")).toThrow(/lacks a column/);
  });

  it("splits streamed text into lines across chunk edges", () => {
    const got: string[] = [];
    const s = new LineSplitter((l) => got.push(l));
    for (const c of ["a\nb", "c\r\n", "", "d\n\ne"]) s.push(c);
    s.end();
    expect(got).toEqual(["a", "bc\r", "d", "", "e"]);
  });
});

describe("tickers to CUSIPs", () => {
  it("reads the fails-to-deliver file, latest date first, tickers without punctuation", () => {
    const text = [
      "SETTLEMENT DATE|CUSIP|SYMBOL|QUANTITY (FAILS)|DESCRIPTION|PRICE",
      "20261102|084670702|BRKB|100|BERKSHIRE HATHWY INC(HLDG CO)B|480.1",
      "20261103|594918104|MSFT|5|MICROSOFT CORP|400",
      "20261101|594918999|MSFT|5|MICROSOFT OLD|400",
      "20261103|bad|KO|5|x|1",
      "Trailer record count 4",
    ].join("\n");
    const m = cusipsFromFails(text);
    expect(m.get(bareTicker("BRK-B"))).toEqual({ cusip: "084670702", date: "2026-11-02" });
    expect(m.get("MSFT")).toEqual({ cusip: "594918104", date: "2026-11-03" });
    expect(m.has("KO")).toBe(false);
  });

  it("lists the fails-to-deliver files newest first", () => {
    const html = '<a href="/files/data/fails-deliver-data/cnsfails202610b.zip">x</a><a href="/files/data/fails-deliver-data/cnsfails202611a.zip">y</a>';
    expect(failsFilesIn(html).map((f) => f.file)).toEqual(["cnsfails202611a.zip", "cnsfails202610b.zip"]);
  });
});

describe("a quarter against the one before", () => {
  const now = [
    { cik: 101, shares: 35, value: 7000 },
    { cik: 202, shares: 50, value: 5000 },
    { cik: 707, shares: 5, value: 500 },
    { cik: 505, shares: 0, value: 0 }, // reports the line with nothing held
  ];
  const before = [
    { cik: 101, shares: 40, value: 7600 },
    { cik: 202, shares: 35, value: 3400 },
    { cik: 606, shares: 10, value: 1000 },
  ];

  it("counts holders, who started, left, added and cut, and ranks the largest", () => {
    const o = ownership(now, before, 2);
    expect(o).toMatchObject({ holders: 3, shares: 90, value: 12_500, previous: { holders: 3, shares: 85, value: 12_000 }, started: 1, exited: 1, more: 1, fewer: 1 });
    expect(o.top).toEqual([
      { cik: 202, shares: 50, value: 5000, part: 50 / 90, previous: 35 },
      { cik: 101, shares: 35, value: 7000, part: 35 / 90, previous: 40 },
    ]);
  });

  it("without the quarter before, says nothing about change", () => {
    const o = ownership(now, null);
    expect(o).toMatchObject({ previous: null, started: null, exited: null, more: null, fewer: null });
    expect(o.top.map((t) => [t.cik, t.previous])).toEqual([
      [202, null],
      [101, null],
      [707, null],
    ]);
  });

  it("puts a new holder at zero before, and breaks ties by CIK", () => {
    const o = ownership(
      [
        { cik: 9, shares: 10, value: 1 },
        { cik: 3, shares: 10, value: 1 },
      ],
      [],
    );
    expect(o.top.map((t) => [t.cik, t.previous])).toEqual([
      [3, 0],
      [9, 0],
    ]);
    expect(o.started).toBe(2);
  });
});
