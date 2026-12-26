import { describe, expect, it } from "vitest";
import { segmentHistory, type HistoryPeriod } from "./segmentHistory";
import { CONCEPT_LIST, FACTS_VERSION, type SegmentFacts, type SegmentRow } from "./segments";

// Filings of a made-up company with a calendar year, in the shape lib/segments.ts keeps them.
const REV = CONCEPT_LIST.indexOf("us-gaap:RevenueFromContractWithCustomerExcludingAssessedTax");
const OP = CONCEPT_LIST.indexOf("us-gaap:OperatingIncomeLoss");
const Q_ENDS = ["03-31", "06-30", "09-30", "12-31"];
const annual: HistoryPeriod[] = [2022, 2023, 2024, 2025].map((y) => ({ start: `${y}-01-01`, end: `${y}-12-31`, label: `FY${y}` }));
const quarterly: HistoryPeriod[] = [2024, 2025].flatMap((y) => Q_ENDS.map((d, i) => ({ start: i ? `${y}-${Q_ENDS[i - 1]}` : `${y}-01-01`, end: `${y}-${d}`, label: `Q${i + 1} FY${y}` })));

type Given = Record<string, number>; // "cloud 2025" (year), "cloud Q2 2025", "cloud 6M 2025", "cloud 9M 2025"
function filing(accn: string, form: string, filed: string, end: string, given: Given, names: Record<string, string> = {}, concept = REV): SegmentFacts {
  const rows: SegmentRow[] = [];
  const totals = new Map<string, number>();
  for (const [key, v] of Object.entries(given)) {
    const [, m, span, y] = /^(\S+) (?:(Q\d|6M|9M) )?(\d{4})$/.exec(key)!;
    const q = span?.startsWith("Q") ? Number(span[1]) : 0;
    const s = q > 1 ? `${y}-${["", "04-01", "07-01", "10-01"][q - 1]}` : `${y}-01-01`;
    const e = `${y}-${q ? Q_ENDS[q - 1] : span === "6M" ? "06-30" : span === "9M" ? "09-30" : "12-31"}`;
    rows.push({ of: m.startsWith("~") ? "item" : "segments", m: m.replace("~", ""), c: concept, s, e, v });
    if (concept === REV) totals.set(`${s}|${e}`, (totals.get(`${s}|${e}`) ?? 0) + v);
  }
  for (const [k, v] of totals) rows.push({ of: "total", m: "", c: concept, s: k.split("|")[0], e: k.split("|")[1], v });
  return { v: FACTS_VERSION, accn, form, filed, reportDate: end, rows, names };
}
const k = (y: number, given: Given, names?: Record<string, string>) => filing(`k${y}`, "10-K", `${y + 1}-02-10`, `${y}-12-31`, given, names);
const values = (h: ReturnType<typeof segmentHistory>, id: string, per: "annual" | "quarterly" = "annual") => h.lines.find((l) => l.id === id)![per].points.map((p) => p?.v ?? null);

describe("ten years of segments from each filing", () => {
  it("joins years across filings, the newest filing's figure first", () => {
    const h = segmentHistory(
      [k(2023, { "cloud 2022": 10, "cloud 2023": 20, "devices 2022": 30, "devices 2023": 31 }), k(2024, { "cloud 2023": 20, "cloud 2024": 40, "devices 2023": 31, "devices 2024": 32 }), k(2025, { "cloud 2024": 40, "cloud 2025": 60, "cloud 2023": 20.05, "devices 2023": 31, "devices 2024": 32, "devices 2025": 33 })],
      annual,
      quarterly,
    );
    expect(values(h, "segments:cloud")).toEqual([10, 20.05, 40, 60]); // 0.25% apart: one basis, the later figure
    const cloud = h.lines.find((l) => l.id === "segments:cloud")!;
    expect(cloud.annual.breaks).toEqual([]);
    expect(cloud.annual.points[1]).toMatchObject({ accn: "k2025", base: 10 });
    expect(h.lines.map((l) => l.id)).toEqual(["segments:cloud", "segments:devices"]); // largest first
  });

  it("marks a break where a filing restates the year before on new lines, and never grows across it", () => {
    const h = segmentHistory(
      [k(2023, { "cloud 2022": 10, "cloud 2023": 20, "devices 2022": 30, "devices 2023": 31 }), k(2024, { "cloud 2023": 28, "cloud 2024": 40, "devices 2023": 23, "devices 2024": 25 }), k(2025, { "cloud 2024": 40, "cloud 2025": 50, "devices 2024": 25, "devices 2025": 26 })],
      annual,
      quarterly,
    );
    const cloud = h.lines.find((l) => l.id === "segments:cloud")!.annual;
    expect(cloud.points.map((p) => p?.v)).toEqual([10, 28, 40, 50]);
    expect(cloud.breaks).toEqual([{ i: 1, why: "restated", period: "FY2023", was: 20, now: 28, accn: "k2024" }]);
    // 2023 has no year before on the new basis; 2024 compares with the restated 2023.
    expect(cloud.points.map((p) => p?.base)).toEqual([null, null, 28, 40]);
  });

  it("follows a renamed line by the figures it repeats, and keeps its former name", () => {
    const h = segmentHistory(
      [
        k(2022, { "gaming 2022": 10, "devices 2022": 5 }, { gaming: "Gaming" }),
        k(2023, { "gaming 2022": 10, "gaming 2023": 12, "devices 2022": 5, "devices 2023": 6 }, { gaming: "Gaming" }),
        k(2024, { "xbox 2022": 10, "xbox 2023": 12, "xbox 2024": 15, "devices 2023": 6, "devices 2024": 7 }, { xbox: "XBOX" }),
      ],
      annual,
      quarterly,
    );
    const xbox = h.lines.find((l) => l.label === "XBOX")!;
    expect(xbox.annual.points.map((p) => p?.v ?? null)).toEqual([10, 12, 15, null]);
    expect(xbox.formerly).toEqual(["Gaming"]);
    expect(h.lines).toHaveLength(2);
  });

  it("keeps apart a new line whose figures differ from the one that ended", () => {
    const h = segmentHistory([k(2023, { "ads 2022": 10, "ads 2023": 12, "devices 2023": 6 }), k(2024, { "search 2022": 9, "search 2023": 11, "search 2024": 15, "devices 2023": 6, "devices 2024": 7 })], annual, quarterly);
    expect(h.lines.map((l) => l.id).sort()).toEqual(["segments:ads", "segments:devices", "segments:search"]);
    expect(values(h, "segments:ads")).toEqual([10, 12, null, null]);
  });

  it("works out quarters: the fourth from the year less nine months, others from running totals", () => {
    const h = segmentHistory(
      [
        filing("q1", "10-Q", "2025-05-01", "2025-03-31", { "cloud Q1 2025": 10, "devices Q1 2025": 5 }),
        filing("q2", "10-Q", "2025-08-01", "2025-06-30", { "cloud 6M 2025": 22, "devices 6M 2025": 11 }),
        filing("q3", "10-Q", "2025-11-01", "2025-09-30", { "cloud Q3 2025": 13, "cloud 9M 2025": 35, "devices Q3 2025": 6, "devices 9M 2025": 17 }),
        k(2025, { "cloud 2025": 50, "devices 2025": 16 }),
      ],
      annual,
      quarterly,
    );
    const cloud = h.lines.find((l) => l.id === "segments:cloud")!.quarterly.points.slice(4);
    expect(cloud.map((p) => [p?.v, p?.how ?? null])).toEqual([[10, null], [12, "ytd_difference"], [13, null], [15, "fy_minus_9m"]]);
    // Sales can't be negative: the year and the nine months weren't counted the same way.
    expect(values(h, "segments:devices", "quarterly").slice(4)).toEqual([5, 6, 6, null]);
  });

  it("gives operating income by segment as lines of its own, and corporate items apart", () => {
    const f = k(2025, { "cloud 2024": 40, "cloud 2025": 60, "devices 2024": 30, "devices 2025": 31, "~EliminationsMember 2024": -2, "~EliminationsMember 2025": -3 });
    const p = filing("k2025", "10-K", "2026-02-10", "2025-12-31", { "cloud 2025": 25, "devices 2025": -4 }, {}, OP);
    const h = segmentHistory([{ ...f, rows: [...f.rows, ...p.rows.filter((r) => r.of !== "total")] }], annual, quarterly);
    expect(values(h, "profit:devices")).toEqual([null, null, null, -4]);
    const item = h.lines.find((l) => l.item)!;
    expect(item).toMatchObject({ id: "segments:IntersegmentEliminationMember", kind: "segments" });
    expect(item.annual.points.at(-1)?.v).toBe(-3);
  });

  it("says nothing without filings", () => {
    expect(segmentHistory([], annual, quarterly).lines).toEqual([]);
  });
});
