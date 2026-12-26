// A small 10-K with what real ones have: a hidden XBRL header, a table of contents, page footers,
// cross-references, split headings, layout tables and a table of tagged figures.
const filler = (topic: string, n = 12) => Array.from({ length: n }, (_, i) => `<div><span style="font-weight:400">${topic} paragraph ${i}: ${"lorem ipsum dolor sit amet ".repeat(4)}</span></div>`).join("");
const footer = (page: number) => `<div style="text-align:center"><span>Acme Corp. | 2026 Form 10-K | ${page}</span></div>`;
const bold = (t: string) => `<div><span style="font-weight:700;font-style:italic">${t}</span></div>`;
const context = (id: string, start: string, end: string, more = "") => `<xbrli:context id="${id}"><xbrli:entity><xbrli:identifier>1</xbrli:identifier>${more}</xbrli:entity><xbrli:period><xbrli:startDate>${start}</xbrli:startDate><xbrli:endDate>${end}</xbrli:endDate></xbrli:period></xbrli:context>`;
const fact = (name: string, ctx: string, text: string, attrs = "") => `<ix:nonFraction unitRef="usd" contextRef="${ctx}" name="us-gaap:${name}" format="ixt:num-dot-decimal" scale="6" ${attrs}>${text}</ix:nonFraction>`;

export const RISKS = [
  "The Company’s results depend on global and regional economic conditions.",
  "The Company faces substantial competition in markets with rapid technological change.",
  "The Company depends on component suppliers, many of which are outside the U.S.",
  "Changes in tax rates and new tax legislation could affect the Company’s results.",
];

export const tenK = (risks: string[] = RISKS) => `<html><head><title>10-K</title><style>.x{}</style></head><body>
<div style="display:none"><ix:header><ix:hidden>dei:Secret 123</ix:hidden><ix:resources>
${context("now", "2025-06-01", "2026-05-31")}${context("before", "2024-06-01", "2025-05-31")}
${context("cloud", "2025-06-01", "2026-05-31", "<xbrli:segment><xbrldi:explicitMember>acme:CloudMember</xbrldi:explicitMember></xbrli:segment>")}
</ix:resources></ix:header></div>
<table>
  <tr><td>Item 1.</td><td><a href="#b">Business</a></td><td>3</td></tr>
  <tr><td>Item 1A.</td><td>Risk Factors</td><td>9</td></tr>
  <tr><td>Item 7.</td><td>Management&#8217;s Discussion and Analysis</td><td>20</td></tr>
</table>
<div><span>Forward-looking statements are discussed in Part I, Item 1A of this Form 10-K under the heading Risk Factors.</span></div>
<div><span style="font-weight:700">Item 1.&#160;&#160;&#160;&#160;Business</span></div>
${filler("Business", 6)}
<table><tr><td>&#8226;</td><td>Cloud &amp; license</td></tr><tr><td>&#8226;</td><td>Services</td></tr></table>
${footer(4)}${filler("More business", 6)}${footer(5)}
<table><tr><td><span style="font-weight:700">Item 1A.</span></td><td><span style="font-weight:700">Risk Factors</span></td></tr></table>
${filler("Risk intro", 1)}
${bold("Risks Related to Our Business")}
${risks.map((r, i) => `${bold(r)}${filler(`Risk ${i}`, 3)}`).join("")}
${footer(6)}${footer(7)}
<div><b>Item 1B. Unresolved Staff Comments</b></div><div>None.</div>
<div><span style="font-weight:700">ITEM 7. MANAGEMENT&#8217;S DISCUSSION AND ANALYSIS</span></div>
${filler("MD&amp;A", 8)}
<div>Total revenues increased 8% to $57.4 billion in fiscal 2026 from $53.0 billion in fiscal 2025, driven by growth in cloud services.</div>
<div>Cloud revenues were $${fact("Revenues", "cloud", "24,506")} million.</div>
<table>
  <tr><td></td><td>2026</td><td></td><td>2025</td></tr>
  <tr><td>Total revenues</td><td>$</td><td>${fact("Revenues", "now", "57,399")}</td><td>$</td><td>${fact("Revenues", "before", "52,961")}</td></tr>
  <tr><td>Net loss</td><td>$</td><td>(${fact("NetIncomeLoss", "now", "120", 'sign="-"')})</td><td>$</td><td>${fact("NetIncomeLoss", "before", "310")}</td></tr>
  <tr><td>Change</td><td>6</td><td>%</td><td>(2</td><td>)%</td></tr>
</table>
<div><b>Item 8. Financial Statements</b></div>${filler("Statements", 3)}
</body></html>`;
