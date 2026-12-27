import { describe, expect, it } from "vitest";
import { addsUp, memberName, parseContexts, parseFacts, parseLabels, segmentFacts, segmentReport as reportOf, subtotals } from "./segments";
import { xbrlFiles } from "./segmentsData";

// A small instance in the shape filings use: yearly contexts, a segment axis paired with
// "operating segments" (newer filings) or alone (older ones), reconciling items, a geography with
// a subtotal, and product lines cut two ways.
const YEARS = [
  ["y1", "2023-07-01", "2024-06-30"],
  ["y2", "2024-07-01", "2025-06-30"],
  ["y3", "2025-07-01", "2026-06-30"],
] as const;
const ctx = (id: string, start: string, end: string, dims: [string, string][] = []) =>
  `<xbrli:context id="${id}"><xbrli:entity><xbrli:identifier scheme="http://www.sec.gov/CIK">0000000001</xbrli:identifier>${
    dims.length ? `<xbrli:segment>${dims.map(([a, m]) => `<xbrldi:explicitMember dimension="${a}">${m}</xbrldi:explicitMember>`).join("")}</xbrli:segment>` : ""
  }</xbrli:entity><xbrli:period><xbrli:startDate>${start}</xbrli:startDate><xbrli:endDate>${end}</xbrli:endDate></xbrli:period></xbrli:context>`;
const fact = (concept: string, id: string, v: number) => `<${concept} contextRef="${id}" unitRef="usd" decimals="-6">${v}</${concept}>`;
const REV = "us-gaap:RevenueFromContractWithCustomerExcludingAssessedTax";
const SEG = "us-gaap:StatementBusinessSegmentsAxis";
const GEO = "srt:StatementGeographicalAxis";
const PROD = "srt:ProductOrServiceAxis";
const CONS = "srt:ConsolidationItemsAxis";

function instance(): string {
  const parts: string[] = [];
  const add = (key: string, dims: [string, string][], values: number[], concept = REV) =>
    YEARS.forEach(([y, s, e], i) => {
      parts.push(ctx(`${key}-${y}`, s, e, dims), fact(concept, `${key}-${y}`, values[i]));
    });
  add("total", [], [100, 110, 130]);
  add("op", [], [30, 33, 40], "us-gaap:OperatingIncomeLoss");
  // Segments: paired with operating segments; corporate and eliminations on their own.
  add("cloud", [[CONS, "us-gaap:OperatingSegmentsMember"], [SEG, "x:CloudMember"]], [60, 70, 85]);
  add("cloudOp", [[CONS, "us-gaap:OperatingSegmentsMember"], [SEG, "x:CloudMember"]], [20, 24, 30], "us-gaap:OperatingIncomeLoss");
  add("devices", [[CONS, "us-gaap:OperatingSegmentsMember"], [SEG, "x:DevicesMember"]], [45, 44, 50]);
  add("segTotal", [[CONS, "us-gaap:MaterialReconcilingItemsMember"]], [105, 114, 135]);
  add("elim", [[CONS, "srt:ConsolidationEliminationsMember"]], [-5, -4, -5]);
  // Regions: the US, two regions and their subtotal.
  add("us", [[GEO, "country:US"]], [50, 55, 70]);
  add("emea", [[GEO, "us-gaap:EMEAMember"]], [30, 33, 35]);
  add("apac", [[GEO, "srt:AsiaPacificMember"]], [20, 22, 25]);
  add("intl", [[GEO, "x:TotalInternationalMember"]], [50, 55, 60]);
  // Products cut two ways: product and service, and three product lines.
  add("product", [[PROD, "us-gaap:ProductMember"]], [40, 42, 45]);
  add("service", [[PROD, "us-gaap:ServiceMember"]], [60, 68, 85]);
  add("lineA", [[PROD, "x:LineAMember"]], [55, 61, 70]);
  add("lineB", [[PROD, "x:LineBMember"]], [25, 27, 35]);
  add("lineC", [[PROD, "x:LineCMember"]], [20, 22, 25]);
  // Two dimensions that aren't a segment pair, a quarter, and a nil fact: none of them is read.
  parts.push(ctx("two", "2025-07-01", "2026-06-30", [[SEG, "x:CloudMember"], [GEO, "country:US"]]), fact(REV, "two", 999));
  parts.push(ctx("q", "2026-04-01", "2026-06-30", [[SEG, "x:CloudMember"]]), fact(REV, "q", 999));
  parts.push(`<${REV} contextRef="total-y3" xsi:nil="true"/>`);
  return `<?xml version="1.0"?><xbrli:xbrl xmlns:xbrli="http://www.xbrl.org/2003/instance">${parts.join("\n")}</xbrli:xbrl>`;
}

const LABELS = `<link:linkbase><link:labelLink>
<link:loc xlink:type="locator" xlink:href="x-20260630.xsd#x_CloudMember" xlink:label="loc_cloud"/>
<link:label xlink:label="lab_cloud" xlink:role="http://www.xbrl.org/2003/role/label">Cloud Services [Member]</link:label>
<link:label xlink:label="lab_cloud" xlink:role="http://www.xbrl.org/2003/role/terseLabel">Cloud &amp; AI</link:label>
<link:labelArc xlink:from="loc_cloud" xlink:to="lab_cloud"/>
<link:loc xlink:type="locator" xlink:href="https://xbrl.fasb.org/us-gaap/2025/elts/us-gaap-2025.xsd#us-gaap_EMEAMember" xlink:label="loc_emea"/>
<link:label xlink:label="lab_emea" xlink:role="http://www.xbrl.org/2003/role/label">EMEA [Member]</link:label>
<link:labelArc xlink:from="loc_emea" xlink:to="lab_emea"/>
</link:labelLink></link:linkbase>`;

const ref = { accn: "0000000001-26-000001", form: "10-K", filed: "2026-07-30", reportDate: "2026-06-30" };

const segmentReport = (xml: string, labels: string, filing: typeof ref) => reportOf(segmentFacts(xml, labels, filing));

describe("segments from a 10-K's XBRL", () => {
  it("reads contexts, facts and the company's labels", () => {
    const c = parseContexts(instance());
    expect(c.get("cloud-y3")).toEqual({ start: "2025-07-01", end: "2026-06-30", dims: { [CONS]: "us-gaap:OperatingSegmentsMember", [SEG]: "x:CloudMember" }, typed: false });
    const f = parseFacts(instance(), new Set([REV]));
    expect(f.find((x) => x.context === "total-y3")?.value).toBe(130);
    expect(f.filter((x) => x.context === "total-y3")).toHaveLength(1); // the nil fact is left out
    const l = parseLabels(LABELS);
    expect(l.get("x:CloudMember")).toBe("Cloud & AI"); // the short label, entities decoded
    expect(l.get("us-gaap:EMEAMember")).toBe("EMEA"); // without " [Member]"
    expect(memberName("x:MorePersonalComputingMember")).toBe("More Personal Computing");
    expect(memberName("x:XBOXGamingMember")).toBe("XBOX Gaming");
  });

  it("gives segments with their operating income, and corporate items between them and the total", () => {
    const r = segmentReport(instance(), LABELS, ref);
    const seg = r.breakdowns.find((b) => b.kind === "segments")!;
    expect(seg.years).toEqual(["FY2024", "FY2025", "FY2026"]);
    expect(seg.total).toEqual([100, 110, 130]);
    expect(seg.rows.map((x) => [x.label, x.revenue, x.reconciling])).toEqual([
      ["Cloud & AI", [60, 70, 85], false],
      ["Devices", [45, 44, 50], false],
      // The segments' own sum on the consolidation axis restates them and is left out.
      ["Consolidation Eliminations", [-5, -4, -5], true],
    ]);
    expect(seg.rows[0].profit).toEqual([20, 24, 30]);
    expect(seg.rest).toEqual([0, 0, 0]);
    expect(seg.overlap).toBe(false);
  });

  it("leaves out a subtotal, and of two ways to cut revenue keeps the more detailed", () => {
    const r = segmentReport(instance(), LABELS, ref);
    const geo = r.breakdowns.find((b) => b.kind === "regions")!;
    expect(geo.rows.map((x) => x.member)).toEqual(["country:US", "EMEAMember", "AsiaPacificMember"]);
    expect(geo.dropped).toEqual(["Total International"]);
    const prod = r.breakdowns.find((b) => b.kind === "products")!;
    expect(prod.rows.map((x) => x.member)).toEqual(["LineAMember", "LineBMember", "LineCMember"]);
    expect(prod.dropped.sort()).toEqual(["Product", "Service"]);
    expect(prod.rest).toEqual([0, 0, 0]);
  });

  it("says the lines overlap when no set of them adds up to the total", () => {
    const xml = instance().replace(/(<[^>]+contextRef="(?:lineC|service)-y\d"[^>]*>)\d+/g, "$1999");
    const prod = segmentReport(xml, LABELS, ref).breakdowns.find((b) => b.kind === "products")!;
    expect(prod.overlap).toBe(true);
    expect(prod.rest).toEqual([null, null, null]);
  });

  it("adds up only when every year does, so one year's coincidence isn't a match", () => {
    expect(addsUp([[1, 2, 3], [4, 5, 6]], [5, 7, 9])).toBe(true);
    expect(addsUp([[1, 2, 3], [4, 5, 6]], [9, 9, 9])).toBe(false);
    expect(addsUp([[1, null, 3], [4, 5, 6]], [5, 99, 9])).toBe(true); // a year without every part isn't compared
    expect(addsUp([[null], [4]], [5])).toBe(false); // no year to compare
    expect([...subtotals([{ key: "a", v: [1, 2] }, { key: "b", v: [2, 3] }, { key: "ab", v: [3, 5] }])]).toEqual(["ab"]);
  });

  it("finds the instance and the labels among a filing's files", () => {
    expect(xbrlFiles(["FilingSummary.xml", "x-20260630.htm", "x-20260630.xsd", "x-20260630_htm.xml", "R1.htm"])).toEqual({ instance: "x-20260630_htm.xml", labels: "x-20260630.xsd" });
    expect(xbrlFiles(["FilingSummary.xml", "x-20180630.xml", "x-20180630_cal.xml", "x-20180630_lab.xml", "x-20180630.xsd"])).toEqual({ instance: "x-20180630.xml", labels: "x-20180630_lab.xml" });
    expect(xbrlFiles(["x.htm"])).toBeNull();
  });
});
