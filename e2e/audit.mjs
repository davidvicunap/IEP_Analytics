// Responsive, theme, language and accessibility audit of a local production build.
// Usage: node e2e/audit.mjs <baseUrl> <outDir> [--shots] [--quick]
// For every page × width × theme × language it checks:
//   - horizontal overflow: elements that stick out of the viewport and aren't inside their own
//     scroll container (catches defects that `overflow-x: hidden` on <body> would conceal);
//   - axe-core (WCAG 2.2 AA tags) violations, reported by impact;
//   - touch targets under 44×44 CSS px for primary controls (buttons, links, inputs) on mobile.
// With --shots it also saves screenshots for the main combinations.
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const axeSource = readFileSync(process.env.AXE_PATH ?? require.resolve("axe-core/axe.min.js"), "utf8");

const base = process.argv[2] ?? "http://localhost:3123";
const outDir = process.argv[3] ?? "audit";
const shots = process.argv.includes("--shots");
const quick = process.argv.includes("--quick");
mkdirSync(outDir, { recursive: true });

const WATCHLIST = ["ORCL", "MSFT", "NVDA", "BRK.B", "GOOGL", "JPM"];
// A board as it is saved: three companies on one line, a segment that breaks, a figure from the text.
const reading = { per: "annual", years: "10", mode: "values", seen: "2020-12-31" };
const BOARDS = [{ name: "Cloud", charts: [
  { symbol: "MSFT", line: "revenue", vs: "NVDA,KO", label: "Revenue", ...reading },
  { symbol: "MSFT", line: "segments:IntelligentCloudMember", vs: "", label: "Intelligent Cloud", ...reading },
  { symbol: "MSFT", line: "kpi:azure-revenue", vs: "", label: "Azure revenue, growth", ...reading },
] }];
const PAGES = [
  { name: "home", path: "/" },
  { name: "stock", path: "/stock/ORCL" },
  { name: "metric-chart", path: "/stock/MSFT?tab=numbers&view=income&m=revenue&vs=NVDA,KO" },
  { name: "ratios", path: "/stock/KO?tab=numbers&view=ratios&line=roic" },
  { name: "segments", path: "/stock/MSFT?tab=numbers&view=segments&m=segments:IntelligentCloudMember" },
  { name: "boards", path: "/boards", boards: true },
  { name: "highlights", path: "/stock/ORCL?tab=numbers&view=highlights" },
  { name: "statements", path: "/stock/MSFT?tab=numbers" }, // the widest table
  { name: "figure", path: "/stock/MSFT?tab=numbers&line=netIncome&back=1" }, // the filing beside it (a sheet below 1280 px)
  { name: "report", path: "/stock/NVDA?doc=10-Q&s=mdna" }, // a report beside the page (a sheet below 1280 px)
  { name: "filings-list", path: "/stock/MSFT?tab=filings&view=filings" },
  { name: "compare", path: "/stock/MSFT?tab=numbers&view=compare&with=KO" },
  { name: "valuation", path: "/stock/ORCL?tab=numbers&view=comps" },
  { name: "filings", path: "/stock/ORCL?tab=filings" },
  { name: "screener", path: "/screener" },
  { name: "notebook", path: "/stock/ORCL?tab=research" },
  { name: "plan", path: "/stock/ADBE?tab=research" }, // an empty notebook: the guided plan
  { name: "reader", path: "/stock/ORCL/report?s=risks" }, // with what changed since the year before
  { name: "methodology", path: "/methodology" },
  { name: "stats", path: "/stats" }, // the demo's local user is the admin
  { name: "home-new", path: "/", empty: true },
  { name: "beta", path: "/beta" },
  { name: "notfound", path: "/stock/1NOPE" },
];
const WIDTHS = quick
  ? [{ w: 390, h: 844, name: "390" }, { w: 1440, h: 900, name: "1440" }]
  : [
      { w: 320, h: 640, name: "320" },
      { w: 390, h: 844, name: "390" },
      { w: 768, h: 1024, name: "768" },
      { w: 1024, h: 768, name: "1024" },
      { w: 1440, h: 900, name: "1440" },
      { w: 844, h: 390, name: "landscape" },
      { w: 640, h: 450, dpr: 2, name: "zoom200" }, // 1280×900 at 200 % zoom
    ];
const COMBOS = quick ? [["es", "light"], ["en", "dark"]] : [["es", "light"], ["es", "dark"], ["en", "light"], ["en", "dark"]];

async function open(browser, page, width, lang, theme) {
  const ctx = await browser.newContext({
    viewport: { width: width.w, height: width.h },
    deviceScaleFactor: width.dpr ?? 1,
    hasTouch: width.w < 900,
    isMobile: width.w < 900,
    reducedMotion: "reduce",
  });
  await ctx.addCookies([{ name: "lang", value: lang, url: base }]);
  await ctx.addInitScript(
    ([theme, list, boards]) => {
      try {
        localStorage.setItem("iep.theme", theme);
        if (boards) localStorage.setItem("iep.boards.v1", JSON.stringify(boards));
        localStorage.setItem("iep.watchlist", JSON.stringify(list));
      } catch {}
    },
    [theme, page.empty ? [] : WATCHLIST, page.boards ? BOARDS : null],
  );
  // No stubs for SEC sections: the demo answers them from its recorded SEC sample (MSFT, NVDA,
  // KO, JPM, ORCL), so the audit sees the real tables. Valuation answers demo_prices by itself.
  await ctx.route(/tradingview\.com|s3\.tradingview\.com/, (r) => r.abort());
  // Account sync off: the demo server keeps settings in shared memory across these contexts.
  await ctx.route(/\/api\/prefs/, (r) => r.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ ok: false, error: "not_configured" }) }));
  const tab = await ctx.newPage();
  // Script errors are bugs; failed requests the audit answers on purpose (503 above) are not.
  tab.errors = [];
  tab.on("pageerror", (e) => tab.errors.push(e.message));
  tab.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && tab.errors.push(m.text()));
  await tab.goto(base + page.path, { waitUntil: "load", timeout: 60_000 });
  await tab.waitForTimeout(1200);
  return { ctx, tab };
}

function overflowProbe() {
  const vw = document.documentElement.clientWidth;
  const bad = [];
  const scrolls = (el) => {
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const ox = getComputedStyle(p).overflowX;
      if (ox === "auto" || ox === "scroll" || ox === "hidden" || ox === "clip") return true;
    }
    return false;
  };
  for (const el of document.body.querySelectorAll("*")) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    if (r.right > vw + 1 || r.left < -1) {
      if (scrolls(el)) continue;
      const cs = getComputedStyle(el);
      if (cs.position === "fixed" && el.closest("[aria-hidden=true]")) continue;
      bad.push(`${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}.${String(el.className).slice(0, 40)} (${Math.round(r.left)}–${Math.round(r.right)} of ${vw})`);
    }
  }
  return { scrollX: document.documentElement.scrollWidth > vw + 1, elements: bad.slice(0, 5), count: bad.length };
}

function targetProbe() {
  const small = [];
  for (const el of document.querySelectorAll("button, a[href], input:not([type=hidden]), select, summary")) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden") continue;
    // Visually hidden until focused (the skip link): not a target anyone taps.
    if (r.width <= 1 && r.height <= 1) continue;
    // Inline links inside running text are exempt (WCAG 2.5.8 inline exception).
    if (el.tagName === "A" && cs.display === "inline") continue;
    // A checkbox inside its label: the label is what's tapped, so measure that instead.
    const label = el.tagName === "INPUT" ? el.closest("label") : null;
    if (label && label.getBoundingClientRect().height >= 43.5) continue;
    // A stretched link or button (its ::after covers the row or cell it sits in, like the hub's
    // companies and the statements' figures): what's tapped is that box, so measure it instead.
    const after = getComputedStyle(el, "::after");
    if ((el.tagName === "A" || el.tagName === "BUTTON") && after.position === "absolute" && after.content !== "none" && el.offsetParent) {
      const row = el.offsetParent.getBoundingClientRect();
      if (row.height >= 43.5 && row.width >= 24) continue;
    }
    // The chart library's attribution logo is required by its licence and isn't ours to resize.
    if (el.id === "tv-attr-logo") continue;
    // Disclosure summaries ("What is this?") are secondary: 24×24 minimum (WCAG 2.5.8).
    const min = el.tagName === "SUMMARY" ? 24 : 43.5;
    if (r.height < min || r.width < 24) small.push(`${el.tagName.toLowerCase()} "${(el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 24)}" ${Math.round(r.width)}×${Math.round(r.height)}`);
  }
  return small;
}

const browser = await chromium.launch();
const report = [];
// AUDIT_PAGES=compare,calendar audits just those pages (the full run is long).
const only = process.env.AUDIT_PAGES ? new Set(process.env.AUDIT_PAGES.split(",")) : null;
for (const page of PAGES.filter((p) => !only || only.has(p.name))) {
  for (const width of WIDTHS) {
    for (const [lang, theme] of COMBOS) {
      const { ctx, tab } = await open(browser, page, width, lang, theme);
      const overflow = await tab.evaluate(overflowProbe);
      let axe = null;
      let small = null;
      if (["390", "1440"].includes(width.name)) {
        await tab.addScriptTag({ content: axeSource });
        const res = await tab.evaluate(async () =>
          (await window.axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] } })).violations.map((v) => ({
            id: v.id,
            impact: v.impact,
            n: v.nodes.length,
            target: String(v.nodes[0]?.target ?? ""),
          })),
        );
        axe = res;
        if (width.name === "390") small = await tab.evaluate(targetProbe);
      }
      const shotName = `${page.name}-${width.name}-${lang}-${theme}.png`;
      if (shots && ["390", "1440"].includes(width.name) && (lang === "es" && theme === "light" || page.name === "home" || page.name === "stock")) {
        await tab.screenshot({ path: path.join(outDir, shotName), fullPage: true });
      }
      const row = { page: page.name, width: width.name, lang, theme, overflow, axe, small, errors: tab.errors };
      report.push(row);
      const serious = axe ? axe.filter((v) => v.impact === "serious" || v.impact === "critical") : [];
      console.log(
        `${page.name.padEnd(16)} ${width.name.padEnd(9)} ${lang}-${theme.padEnd(5)} overflow ${overflow.count ? "✗ " + overflow.count : "✓"}` +
          (axe ? ` axe ${axe.length} (${serious.length} serious/critical${serious.length ? ": " + serious.map((v) => v.id).join(",") : ""})` : "") +
          (small ? ` small-targets ${small.length}` : "") +
          (tab.errors.length ? ` ERRORS ${tab.errors.length}: ${tab.errors[0].slice(0, 120)}` : ""),
      );
      await ctx.close();
    }
  }
}
await browser.close();
writeFileSync(path.join(outDir, "audit.json"), JSON.stringify(report, null, 2));
const sum = {
  overflowFailures: report.filter((r) => r.overflow.count).length,
  axeSeriousCritical: report.reduce((n, r) => n + (r.axe ?? []).filter((v) => v.impact === "serious" || v.impact === "critical").length, 0),
  axeTotal: report.reduce((n, r) => n + (r.axe ?? []).length, 0),
  smallTargets: report.reduce((n, r) => n + (r.small ?? []).length, 0),
  scriptErrors: report.reduce((n, r) => n + r.errors.length, 0),
  checks: report.length,
};
console.log("SUMMARY", JSON.stringify(sum));
writeFileSync(path.join(outDir, "summary.json"), JSON.stringify(sum, null, 2));
