// Browser-level regression tests against a local production build in demo mode.
// Usage: node e2e/journeys.mjs [baseUrl]   (start: BETA_GATE=off DEMO_MODE=1 next start -p 3123)
// Network fixtures simulate races, failures, stale data and an expired beta session, so no
// provider quota is ever used.
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const axeSource = readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
const base = process.argv[2] ?? "http://localhost:3123";

const results = [];
// ONLY="live thesis" runs the matching journeys; several names separated by "|" run each (CI's smoke set).
const only = process.env.ONLY ? process.env.ONLY.split("|").map((s) => s.trim()).filter(Boolean) : null;
async function test(name, fn) {
  if (only && !only.some((o) => name.includes(o))) return;
  const t0 = Date.now();
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`✓ ${name} (${Date.now() - t0} ms)`);
  } catch (e) {
    results.push({ name, ok: false });
    console.log(`✗ ${name}\n    ${String(e?.message ?? e).split("\n").slice(0, process.env.ONLY || process.env.VERBOSE ? 6 : 1).join("\n    ")}`);
  }
}
/** Waits until a condition holds (it may be async, e.g. a control's value, or a request the test saw). */
async function until(cond, msg, timeout = 10_000) {
  const end = Date.now() + timeout;
  while (!(await cond())) {
    if (Date.now() > end) throw new Error(typeof msg === "function" ? await msg() : msg);
    await new Promise((r) => setTimeout(r, 50));
  }
}
const assert = (cond, msg) => {
  if (!cond) throw new Error(msg);
};

const browser = await chromium.launch();
let users = 0;
/** A demo user of its own: an empty notebook and no trades, whatever earlier journeys saved. */
const newUser = () => `j${Date.now().toString(36)}-${++users}`;
// secSample: let SEC, valuation and score requests reach the demo server (its recorded SEC sample) instead of the "not configured" stub.
async function page({ width = 1280, height = 900, lang = "es", theme = "light", watchlist = [], touch = false, planMode = "form", user = null, colorScheme = "light", secSample = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch, locale: lang === "es" ? "es-US" : "en-US", colorScheme });
  await ctx.addCookies([{ name: "lang", value: lang, url: base }, ...(user ? [{ name: "iep.demo-user", value: user, url: base }] : [])]);
  await ctx.addInitScript(
    ([theme, list, planMode]) => {
      if (!sessionStorage.getItem("seeded")) {
        // An empty notebook opens on the guided plan; journeys use the form unless they test the guide.
        if (planMode) localStorage.setItem("iep.planMode", planMode);
        if (theme) localStorage.setItem("iep.theme", theme); // null: a first visit, nothing chosen yet
        localStorage.setItem("iep.watchlist", JSON.stringify(list));
        sessionStorage.setItem("seeded", "1");
      }
    },
    [theme, watchlist, planMode],
  );
  await ctx.route(/tradingview\.com/, (r) => r.abort());
  await ctx.route(/\/api\/prefs/, (r) => r.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ ok: false, error: "not_configured" }) }));
  if (!secSample) await ctx.route(/\/api\/(sec|valuation|scores)\//, (r) => r.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ ok: false, error: "not_configured" }) }));
  const p = await ctx.newPage();
  p.errors = [];
  p.on("pageerror", (e) => p.errors.push(e.message));
  return p;
}
async function axe(p) {
  // Audit the settled page: text caught halfway through a fade (the pinned quote, 150 ms) reads as
  // low contrast. Only CSS transitions are waited for; spinners and skeletons loop forever.
  await p
    .waitForFunction(() => document.getAnimations().every((a) => !(a instanceof CSSTransition) || a.playState !== "running"), null, { timeout: 2000 })
    .catch(() => {});
  await p.addScriptTag({ content: axeSource });
  // Each violation names its elements, so a failure says where to look.
  const v = await p.evaluate(async () =>
    (await window.axe.run()).violations
      .filter((x) => x.impact === "serious" || x.impact === "critical")
      .map((x) => `${x.id} (${x.nodes.map((n) => `${n.target.join(" ")}${n.any[0]?.data?.contrastRatio ? ` ${n.any[0].data.fgColor} on ${n.any[0].data.bgColor} = ${n.any[0].data.contrastRatio}` : ""}`).join("; ")})`));
  assert(v.length === 0, `axe serious/critical: ${v.join(", ")}`);
}
// The stock search (other selects on the page are comboboxes too).
const searchBox = (p) => p.getByRole("combobox", { name: /Buscar una acción|Search a stock/ });
const json = (body, status = 200, headers = {}) => ({ status, contentType: "application/json", headers, body: JSON.stringify(body) });
/** Saves a notebook in the demo store, as the page's user (the home page reads them on the server). */
async function saveNote(p, symbol, fields) {
  const r = await p.context().request.put(`${base}/api/research/${symbol}`, { data: fields });
  assert(r.ok(), `saving ${symbol}: ${r.status()}`);
}

/**
 * Stands in for TradingView's embed script (no network): like the real one it leaves its settings
 * in place and adds an iframe, so the widget counts as loaded. Our chart is the default; journeys
 * about TradingView open it with the "Advanced chart" button.
 */
const tvStandIn = (p) =>
  p.route(/s3\.tradingview\.com\/external-embedding\//, (r) =>
    r.fulfill({ status: 200, contentType: "text/javascript", body: `(()=>{const c=document.currentScript.parentElement;const f=document.createElement("iframe");f.style.cssText="display:block;height:100%;width:100%";c.append(f);})();` }),
  );
const openAdvanced = (p) => p.locator("#price").getByRole("button", { name: /Advanced chart \(TradingView\)|Gráfico avanzado \(TradingView\)/ }).click();

// ---- Search ---------------------------------------------------------------------------------

await test("search: a slow answer for an older query never replaces the newer one", async () => {
  const p = await page();
  await p.route(/\/api\/search\?q=a$/, async (r) => {
    await new Promise((res) => setTimeout(res, 900));
    r.fulfill(json([{ symbol: "A", name: "Agilent Old Result" }]));
  });
  await p.route(/\/api\/search\?q=ab$/, (r) => r.fulfill(json([{ symbol: "ABBV", name: "AbbVie" }])));
  await p.goto(base + "/");
  const box = searchBox(p);
  await box.pressSequentially("a");
  await p.waitForTimeout(350); // first request is out
  await box.pressSequentially("b");
  await p.getByRole("option", { name: /AbbVie/ }).waitFor();
  await p.waitForTimeout(1000); // the old answer has arrived by now
  assert((await p.getByText("Agilent Old Result").count()) === 0, "stale result shown");
  await box.press("Enter");
  await p.waitForURL(/\/stock\/ABBV/);
  await p.context().close();
});

await test("search: Enter during loading waits for the answer instead of guessing", async () => {
  const p = await page();
  await p.route(/\/api\/search\?q=oracle/, async (r) => {
    await new Promise((res) => setTimeout(res, 500));
    r.fulfill(json([{ symbol: "ORCL", name: "Oracle Corporation" }]));
  });
  await p.goto(base + "/");
  const box = searchBox(p);
  await box.fill("oracle");
  await box.press("Enter");
  await p.waitForURL(/\/stock\/ORCL/, { timeout: 5000 });
  await p.context().close();
});

await test("search: failure is distinct from no results, and Enter retries", async () => {
  const p = await page();
  let fail = true;
  await p.route(/\/api\/search/, (r) => (fail ? r.fulfill(json({ error: "upstream" }, 503)) : r.fulfill(json([{ symbol: "KO", name: "Coca-Cola" }]))));
  await p.goto(base + "/");
  const box = searchBox(p);
  await box.fill("coca cola"); // not ticker-shaped, so Enter can't fall back to opening a ticker
  await p.getByTestId("search-popup").getByText("La búsqueda no está disponible en este momento.").waitFor();
  fail = false;
  await box.press("Enter");
  await p.getByRole("option", { name: /Coca-Cola/ }).waitFor();
  await p.unroute(/\/api\/search/);
  await p.route(/\/api\/search/, (r) => r.fulfill(json([])));
  await box.fill("qqqzzz");
  await p.getByTestId("search-popup").getByText("No encontramos «qqqzzz».").waitFor();
  await p.context().close();
});

await test("search: keyboard selection, Escape and focus", async () => {
  const p = await page();
  await p.route(/\/api\/search/, (r) => r.fulfill(json([{ symbol: "MSFT", name: "Microsoft" }, { symbol: "MSTR", name: "MicroStrategy" }])));
  await p.goto(base + "/stock/ORCL");
  await p.keyboard.press("/"); // shortcut focuses the header search
  const box = searchBox(p);
  assert(await box.evaluate((el) => el === document.activeElement), "/ didn't focus search");
  await box.pressSequentially("ms");
  await p.getByRole("option", { name: /MicroStrategy/ }).waitFor();
  await box.press("ArrowDown");
  await box.press("ArrowDown");
  assert((await box.getAttribute("aria-activedescendant"))?.endsWith("opt-1"), "active option not tracked");
  await box.press("Escape");
  assert((await p.getByRole("listbox").count()) === 0, "Escape didn't close the list");
  assert((await box.inputValue()) === "ms", "first Escape shouldn't clear");
  await box.press("Escape");
  assert((await box.inputValue()) === "", "second Escape should clear");
  await box.fill("ms");
  await p.getByRole("option", { name: /MicroStrategy/ }).waitFor();
  await box.press("ArrowDown");
  await box.press("ArrowDown");
  await box.press("Enter");
  await p.waitForURL(/\/stock\/MSTR/);
  await p.context().close();
});

await test("search: ignores the / shortcut inside editable content; Ctrl+K works", async () => {
  const p = await page();
  await p.goto(base + "/stock/ORCL");
  await p.evaluate(() => {
    const d = document.createElement("div");
    d.contentEditable = "true";
    d.id = "ed";
    d.textContent = "x";
    // On <body>, fixed: React re-rendering <main> as the page streams in can't remove it.
    Object.assign(d.style, { position: "fixed", top: "120px", left: "20px", zIndex: "100", background: "white", padding: "8px" });
    document.body.append(d);
  });
  await p.click("#ed");
  await p.keyboard.press("/");
  assert(await p.evaluate(() => document.activeElement?.id === "ed"), "/ stole focus from contenteditable");
  await p.keyboard.press("Control+k");
  assert(await p.evaluate(() => document.activeElement?.getAttribute("role") === "combobox"), "Ctrl+K didn't focus search");
  await p.context().close();
});

await test("command palette: Ctrl+K goes to a stock's section, follows it, switches theme and opens pages, by keyboard", async () => {
  const p = await page({ lang: "en" });
  await p.goto(base + "/stock/ORCL");
  await p.getByRole("heading", { name: "Oracle Corporation" }).waitFor();
  // A key pressed before the page's scripts are running does nothing: press again until it opens
  // (Ctrl+K toggles, so only once the dialog has had time to appear).
  const open = async () => {
    const dialog = p.getByRole("dialog", { name: "Commands" });
    for (let i = 0; i < 5; i++) {
      await p.keyboard.press("Control+k");
      if (await dialog.waitFor({ timeout: 2000 }).then(() => true, () => false)) return;
    }
    await dialog.waitFor();
  };
  const box = () => p.getByRole("combobox", { name: "Type a command, an action or a company" });
  // A ticker and a section, in any order.
  await open();
  await box().fill("dcf msft");
  await p.getByRole("option", { name: /MSFT · Reverse DCF/ }).waitFor();
  await axe(p);
  await p.keyboard.press("Enter");
  await p.waitForURL(/\/stock\/MSFT\?tab=valuation$/);
  await p.getByRole("button", { name: "Comps", pressed: true }).waitFor();
  // A section alone means the stock on screen; arrows move, Enter runs.
  await open();
  await box().fill("insiders");
  await p.getByRole("option", { name: /MSFT · Insiders/ }).waitFor();
  await p.keyboard.press("Enter");
  await p.waitForURL(/view=insiders/);
  // Follow it, then dark theme.
  await open();
  await box().fill("follow");
  await p.getByRole("option", { name: /Follow MSFT/ }).waitFor();
  await p.keyboard.press("Enter");
  await p.getByText("MSFT is in your list.").waitFor();
  assert((await p.evaluate(() => JSON.parse(localStorage.getItem("iep.watchlist")))).includes("MSFT"), "not followed");
  await open();
  await box().fill("dark");
  await p.getByRole("option", { name: /Dark theme/ }).waitFor();
  await p.keyboard.press("Enter");
  assert((await p.evaluate(() => document.documentElement.dataset.theme)) === "dark", "theme not applied");
  // Escape closes and gives the focus back; the button opens it too.
  await open();
  await p.keyboard.press("Escape");
  await p.getByRole("dialog", { name: "Commands" }).waitFor({ state: "detached" });
  await p.getByRole("button", { name: /^Commands/ }).click();
  await box().fill("screener");
  await p.getByRole("option", { name: /Stock screener/ }).click();
  await p.waitForURL(/\/screener$/);
  // Nothing matches: it says so and suggests a form that works.
  await open();
  await box().fill("zzzz qqqq xx");
  await p.getByText(/Try a ticker and a section/).waitFor();
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();
});

await test("keyboard shortcuts: ? lists them, g then h/s/c goes, 1–5 pick a stock's tab, j/k move through your companies and Enter opens; nothing while typing; the palette shows them", async () => {
  const p = await page({ watchlist: ["ORCL", "MSFT", "KO"], lang: "en", user: newUser() });
  await p.goto(base + "/");
  await p.getByTestId("company-KO").waitFor();
  // ? opens the list; Escape closes it.
  await p.keyboard.press("?");
  const sheet = p.getByRole("dialog", { name: "Keyboard shortcuts" });
  await sheet.waitFor();
  await sheet.getByText("Valuation tab").waitFor();
  await axe(p);
  await p.keyboard.press("Escape");
  await sheet.waitFor({ state: "detached" });
  // While typing, letters are text.
  const box = searchBox(p).first();
  await box.click();
  await p.keyboard.type("gs?j");
  assert((await box.inputValue()) === "gs?j", `typed ${await box.inputValue()}`);
  assert(new URL(p.url()).pathname === "/" && (await sheet.count()) === 0, "a shortcut fired while typing");
  await box.fill("");
  await p.keyboard.press("Escape");
  await p.locator("main h1").first().click();
  // j/k: through the companies, in their order; Enter opens the one with the focus.
  const focused = () => p.evaluate(() => document.activeElement?.textContent?.trim());
  await p.keyboard.press("j");
  assert((await focused()) === "ORCL", `j: ${await focused()}`);
  await p.keyboard.press("j");
  await p.keyboard.press("j");
  await p.keyboard.press("j"); // the end holds
  assert((await focused()) === "KO", `j j j: ${await focused()}`);
  await p.keyboard.press("k");
  assert((await focused()) === "MSFT", `k: ${await focused()}`);
  await p.keyboard.press("Enter");
  await p.waitForURL(/\/stock\/MSFT/);
  // 1–5: the stock's tabs, with the focus on the tab so its name is read out.
  await p.getByRole("tab", { name: "Overview" }).waitFor();
  await p.locator("main h1").first().click();
  await p.keyboard.press("3");
  const valuation = p.getByRole("tab", { name: "Valuation" });
  await until(async () => (await valuation.getAttribute("aria-selected")) === "true", "3 didn't pick Valuation");
  assert((await valuation.getAttribute("aria-keyshortcuts")) === "3", "the tab doesn't name its key");
  assert(await valuation.evaluate((el) => el === document.activeElement), "the focus isn't on the tab");
  assert(new URL(p.url()).searchParams.get("tab") === "valuation", p.url());
  await p.keyboard.press("5");
  await until(async () => (await p.getByRole("tab", { name: "My research" }).getAttribute("aria-selected")) === "true", "5 didn't pick My research");
  // g then s, h, c: the half-typed g is shown and read out.
  await p.locator("main h1").first().click();
  await p.keyboard.press("g");
  await p.getByRole("status").filter({ hasText: "Go to: h, Research · s, Screener · c, Canvas" }).waitFor();
  await p.keyboard.press("s");
  await p.waitForURL(/\/screener/);
  await p.keyboard.press("g");
  await p.keyboard.press("h");
  await p.waitForURL((u) => new URL(u).pathname === "/");
  await p.getByTestId("company-KO").waitFor();
  assert((await p.getByRole("navigation", { name: /main|principal/i }).getByRole("link", { name: "Screener" }).getAttribute("aria-keyshortcuts")) === "g s", "the nav link doesn't name its keys");
  // The palette: each page with its keys, and the list itself.
  await p.keyboard.press("Control+k");
  const options = p.getByRole("listbox", { name: "Commands" }).getByRole("option");
  await options.first().waitFor();
  assert((await options.filter({ hasText: "Stock screener" }).getAttribute("aria-keyshortcuts")) === "g s", "the palette doesn't show g s");
  await p.keyboard.type("shortcuts");
  await options.filter({ hasText: "Keyboard shortcuts" }).waitFor();
  await p.keyboard.press("Enter");
  await sheet.waitFor();
  await p.keyboard.press("Escape");
  await sheet.waitFor({ state: "detached" });
  await p.keyboard.press("g");
  await p.keyboard.press("c");
  await p.waitForURL(/\/canvas/);
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();
});

await test("navigation: research, canvas and screener; More holds portfolio risk, the options lab, the backtester and the method; the old list addresses open the hub; a sheet on phones", async () => {
  const p = await page({ lang: "en" });
  await p.goto(base + "/");
  await p.getByRole("heading", { level: 1, name: "My research" }).waitFor();
  const nav = p.getByRole("navigation", { name: /main/i }).first();
  for (const name of ["Research", "Canvas", "Screener"]) assert((await nav.getByRole("link", { name, exact: true }).count()) === 1, `${name} in the nav`);
  // Tools left out of the MVP aren't offered (their pages still open by URL).
  await nav.getByRole("button", { name: "More" }).click();
  await p.getByRole("link", { name: /How we calculate\s*Where every number/ }).waitFor();
  assert((await p.getByRole("link", { name: /Compare|Calendar|Chart packs|My portfolio/ }).count()) === 0, "removed tools offered");
  await axe(p);
  // Portfolio risk and the options lab are pages of their own, one click from More.
  await p.getByRole("link", { name: /Options lab/ }).waitFor();
  await p.getByRole("link", { name: /Backtester/ }).waitFor();
  await p.getByRole("link", { name: /Portfolio risk/ }).click();
  await p.waitForURL((u) => u.pathname === "/portfolio");
  await p.getByRole("heading", { level: 1, name: "Portfolio risk" }).waitFor();
  await p.goto(base + "/watchlist");
  await p.waitForURL((u) => u.pathname === "/");
  await p.goto(base + "/research");
  await p.waitForURL((u) => u.pathname === "/");
  await p.context().close();

  const m = await page({ lang: "es", width: 390, height: 800, touch: true });
  await m.goto(base + "/");
  const bar = m.getByRole("navigation", { name: /principal/i }).last();
  for (const name of ["Mi análisis", "Lienzo", "Buscador"]) await bar.getByRole("link", { name }).waitFor();
  assert((await bar.getByRole("link", { name: "Mi lista" }).count()) === 0, "the old list is still in the bar");
  await bar.getByRole("button", { name: "Más" }).click();
  const sheet = m.getByRole("dialog", { name: "Más" });
  await sheet.getByRole("link", { name: /Cómo calculamos/ }).waitFor();
  await sheet.getByRole("button", { name: "Comandos y atajos" }).click();
  await m.getByRole("dialog", { name: "Comandos" }).waitFor();
  await m.context().close();
});

await test("stock page: the thesis is the main action; its tab shows only the plan until there's something to add trades and notes to", async () => {
  const p = await page({ lang: "en", planMode: "" }); // an empty notebook opens on the guided plan
  const blank = { symbol: "ORCL", thesis: "", bull: "", bear: "", fairValue: null, entry: null, stop: null, target: null, direction: "up", reviewBy: null, checks: [], opened: null, closed: null, log: [], updatedAt: null };
  let note = blank;
  await p.route(/\/api\/research\/ORCL$/, (r) => (r.request().method() === "GET" ? r.fulfill(json({ ok: true, fetchedAt: "x", data: note })) : r.continue()));
  await p.route(/\/api\/trades$/, (r) => r.fulfill(json({ ok: true, fetchedAt: "x", data: [] })));
  await p.goto(base + "/stock/ORCL");
  const main = p.getByTestId("thesis-button");
  await main.getByText("Write my thesis").waitFor();
  assert((await main.getAttribute("class")).includes("bg-primary"), "the thesis button is the page's primary action");
  assert((await p.locator("#research-card").count()) === 0, "an empty thesis card on the overview");
  await main.click();
  await p.waitForURL(/tab=research/);
  await p.getByRole("heading", { name: "Why does ORCL interest you?" }).waitFor();
  assert((await p.locator("#trades").count()) === 0, "trades offered before there's a thesis");
  assert((await p.getByRole("heading", { name: "Dated notes" }).count()) === 0, "dated notes offered before there's a thesis");
  await axe(p);
  // Once saved: the button goes back to it, and trades and notes join the tab.
  note = { ...blank, thesis: "Services keep growing.", fairValue: 250, updatedAt: "2026-11-20T00:00:00Z" };
  await p.goto(base + "/stock/ORCL");
  await main.getByText("My thesis").waitFor();
  await p.locator("#research-card").getByText("Services keep growing.").waitFor();
  await main.click();
  await p.locator("#trades").waitFor();
  await p.getByRole("heading", { name: "Dated notes" }).waitFor();
  // Phones: the thesis button fills the row; the canvas and follow buttons are icons with names.
  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto(base + "/stock/ORCL");
  await main.waitFor();
  assert((await p.getByRole("link", { name: "Canvas" }).first().isVisible()) && (await p.getByRole("button", { name: "Follow" }).first().isVisible()), "icon buttons keep their names");
  const box = await main.boundingBox();
  assert(box && box.width > 150 && box.height >= 44, `thesis button ${JSON.stringify(box)}`);
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();
});

await test("research hub: how to start when empty; theses with today's price and their canvas; a stock opens its canvas or starts one", async () => {
  const p = await page({ lang: "en", user: newUser() });
  await p.goto(base + "/");
  await p.getByRole("heading", { level: 1, name: "My research" }).waitFor();
  await p.getByRole("heading", { name: "How it works" }).waitFor();
  await p.getByText("No canvases yet.", { exact: false }).waitFor();
  assert((await p.getByRole("link", { name: "New canvas" }).getAttribute("href")) === "/canvas?new=1", "new canvas");
  await axe(p);
  // A thesis on KO and a canvas showing KO.
  await saveNote(p, "KO", { thesis: "Pricing power holds.", fairValue: 80 });
  await saveNote(p, "MSFT", { thesis: "Cloud keeps compounding." });
  await p.evaluate(() =>
    localStorage.setItem("iep.canvases", JSON.stringify([{ id: "c-ko", name: "KO desk", view: { x: 0, y: 0, zoom: 1 }, updatedAt: "2026-11-20T12:00:00.000Z", widgets: [{ id: "w-1", kind: "glance", x: 0, y: 0, w: 400, h: 464, z: 1, symbol: "KO", link: 1 }] }])),
  );
  await p.reload();
  const theses = p.getByRole("region", { name: "Your companies" }).or(p.locator("section", { has: p.getByRole("heading", { name: "Your companies" }) }));
  await theses.getByText("Pricing power holds.").waitFor();
  assert((await p.getByRole("link", { name: "Open the canvas for KO" }).getAttribute("href")) === "/canvas?c=c-ko", "KO's canvas");
  assert((await p.getByRole("link", { name: "Open MSFT in a new canvas" }).getAttribute("href")) === "/canvas?new=1&s=MSFT", "MSFT starts one");
  await p.getByRole("link", { name: /KO desk/ }).waitFor();
  await axe(p);
  // From a stock page: KO opens its canvas; MSFT starts a new one with MSFT picked.
  await p.goto(base + "/canvas?s=KO");
  await p.getByText("KO desk").first().waitFor();
  await p.goto(base + "/canvas?s=MSFT");
  await p.getByTestId("start-symbol").getByText("MSFT").waitFor();
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();
});

await test("theme: dark on a first visit even on a light system; the choice is remembered and the TradingView chart follows it", async () => {
  const p = await page({ lang: "en", theme: null, colorScheme: "light" });
  await tvStandIn(p);
  const chartTheme = () => p.evaluate(() => [...document.querySelectorAll(".tradingview-widget-container script")].map((s) => JSON.parse(s.textContent || "{}").theme ?? null));
  const background = () => p.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const topBar = () => p.evaluate(() => document.querySelector('meta[name="theme-color"]')?.getAttribute("content"));
  await p.goto(base + "/stock/ORCL");
  assert((await p.evaluate(() => document.documentElement.dataset.theme)) === "dark", "not dark on a first visit");
  assert((await background()) === "rgb(31, 30, 28)", `background ${await background()}`);
  await openAdvanced(p); // remembered on this device from here on
  await until(async () => JSON.stringify(await chartTheme()) === JSON.stringify(["dark"]), async () => `chart theme ${JSON.stringify(await chartTheme())}`);
  assert((await topBar()) === "#1f1e1c", `top bar ${await topBar()}`);
  await axe(p);
  // Light, once chosen, is kept on reload and on other pages; the chart and the top bar follow.
  await p.getByRole("button", { name: "Theme: Light" }).click();
  await until(async () => JSON.stringify(await chartTheme()) === JSON.stringify(["light"]), "chart didn't follow the toggle");
  await p.reload();
  assert((await p.evaluate(() => document.documentElement.dataset.theme)) === "light", "light not remembered");
  assert((await background()) === "rgb(251, 246, 237)", `background ${await background()}`);
  await until(async () => (await topBar()) === "#fbf6ed", async () => `top bar ${await topBar()}`);
  await until(async () => JSON.stringify(await chartTheme()) === JSON.stringify(["light"]), "chart not light after reload");
  await axe(p);
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();
});

await test("chart indicators: chosen once, every TradingView chart opens with them (stock page and canvas), kept on reload", async () => {
  const p = await page({ lang: "en" });
  await tvStandIn(p);
  const embedded = () => p.evaluate(() => [...document.querySelectorAll(".tradingview-widget-container script")].map((s) => JSON.parse(s.textContent || "{}").studies ?? null));
  await p.goto(base + "/stock/ORCL");
  await openAdvanced(p);
  // One small menu, not a wall of chips: closed until asked for, closed again with Escape.
  const menu = p.getByTestId("studies-menu");
  await menu.click();
  const box = p.getByRole("group", { name: "Saved indicators" });
  await box.getByRole("checkbox", { name: "RSI", exact: true }).check();
  await box.getByRole("checkbox", { name: "Bollinger Bands" }).check();
  await until(async () => JSON.stringify(await embedded()) === JSON.stringify([["BB@tv-basicstudies", "RSI@tv-basicstudies"]]), "stock chart studies");
  await axe(p);
  await p.keyboard.press("Escape");
  await box.waitFor({ state: "detached" });
  assert((await menu.innerText()).includes("2"), "the menu shows how many are on");
  await p.reload();
  await p.getByTestId("studies-menu").click();
  assert(await p.getByRole("group", { name: "Saved indicators" }).getByRole("checkbox", { name: "RSI", exact: true }).isChecked(), "kept on reload");
  // A canvas chart window opens with the same indicators, and the canvas bar has the same menu.
  await p.evaluate(() => localStorage.setItem("iep.canvases", JSON.stringify([{ id: "c-tv", name: "TV", view: { x: 0, y: 0, zoom: 1 }, updatedAt: "2026-11-20T12:00:00.000Z", widgets: [{ id: "w-1", kind: "chart", x: 0, y: 0, w: 640, h: 400, z: 1, symbol: "ORCL", link: 1, interval: "D", engine: "tv" }] }])));
  await p.goto(base + "/canvas?c=c-tv");
  await until(async () => JSON.stringify(await embedded()) === JSON.stringify([["BB@tv-basicstudies", "RSI@tv-basicstudies"]]), "canvas chart studies");
  await p.getByTestId("studies-menu").click();
  assert(await p.getByRole("group", { name: "Saved indicators" }).getByRole("checkbox", { name: "Bollinger Bands" }).isChecked(), "canvas menu shows the same list");
  await p.evaluate(() => localStorage.removeItem("iep.chartstudies"));
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();
});

await test("search: touch selection on a phone (expandable header search)", async () => {
  const p = await page({ width: 375, height: 740, touch: true });
  await p.route(/\/api\/search/, (r) => r.fulfill(json([{ symbol: "NVDA", name: "NVIDIA" }])));
  await p.goto(base + "/stock/ORCL");
  await p.getByRole("button", { name: "Buscar" }).tap();
  const box = searchBox(p);
  await box.fill("nvi");
  await p.getByRole("option", { name: /NVIDIA/ }).tap();
  await p.waitForURL(/\/stock\/NVDA/);
  await p.context().close();
});

// ---- Your companies (the hub's one list: theses, holdings and followed stocks) ---------------

const many = Array.from({ length: 45 }, (_, i) => `W${String.fromCharCode(65 + (i % 26))}${i >= 26 ? "Q" : ""}`);

/** The hub with nothing but the followed list: a user of its own, with no notebooks or trades. */
const hubWithFollowed = (opts) => page({ ...opts, user: newUser() });

await test("your companies: 45 followed stocks are all listed and priced, with SPY and QQQ for the day's market, in quote pages of at most 30", async () => {
  const p = await hubWithFollowed({ watchlist: many });
  const sizes = [];
  p.on("request", (r) => {
    const u = new URL(r.url());
    if (u.pathname === "/api/quotes") sizes.push(decodeURIComponent(u.searchParams.get("symbols")).split(",").length);
  });
  await p.goto(base + "/");
  await p.waitForFunction(() => document.querySelectorAll("[data-testid^='company-']").length === 45);
  await p.waitForFunction(() => [...document.querySelectorAll("[data-testid^='company-']")].every((li) => li.textContent.includes("$")));
  assert(sizes.every((n) => n <= 30) && sizes.reduce((a, b) => a + b, 0) === 47, `pages ${sizes}`);
  await p.getByTestId("company-WA").getByText("Siguiendo").waitFor();
  await p.context().close();
});

await test("your companies: on a first visit the server lists and prices what it knows (here, a holding); stocks followed only in this browser join below once the page is live", async () => {
  const p = await hubWithFollowed({ watchlist: ["MSFT"], lang: "en" });
  const r = await p.context().request.post(base + "/api/trades", { data: { symbol: "KO", side: "buy", date: "2025-03-03", shares: 5, price: 62, fees: 0 } });
  assert(r.ok(), `trade: ${r.status()}`);
  // No copy of the followed list yet (no cookie): the holding is in the server's HTML, with its price.
  const html = await (await p.context().request.get(base + "/")).text();
  // (The priced list streams in after the unpriced one; KO is the only row with a price to carry.)
  assert(html.includes('data-testid="company-KO"') && html.includes("data-quote"), "KO isn't listed and priced in the server's HTML");
  assert(!html.includes('data-testid="company-MSFT"'), "the server guessed the followed list");
  await p.goto(base + "/");
  await p.getByTestId("company-MSFT").locator("[data-quote]").waitFor();
  const order = await p.locator("[data-testid^='company-']").evaluateAll((els) => els.map((e) => e.dataset.testid));
  assert(order.join() === "company-KO,company-MSFT", `order ${order}`);
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();
});

await test("your companies: missing prices and an expired beta session are said plainly", async () => {
  const p = await hubWithFollowed({ watchlist: ["ORCL", "MSFT", "KO"] });
  let mode = "partial";
  await p.route(/\/api\/quotes/, async (r) => {
    if (mode === "401") return r.fulfill(json({ error: "beta_required" }, 401));
    const res = await r.fetch();
    const body = await res.json();
    body.quotes = body.quotes.filter((q) => q.symbol !== "KO");
    body.missing = [{ symbol: "KO", error: "rate_limited" }];
    r.fulfill(json(body));
  });
  // First visit: the browser hasn't left the server a copy of its list yet, so it asks for the prices.
  await p.goto(base + "/");
  await p.getByText("No pudimos cargar 1 de 3 precios.", { exact: false }).waitFor();
  assert((await p.getByTestId("company-ORCL").getByText("$").count()) > 0, "ORCL lost its price");
  // Next visit: the server knows the list and sends the prices with the page; nothing is asked again.
  let asked = 0;
  p.on("request", (r) => r.url().includes("/api/quotes") && asked++);
  await p.reload();
  await p.getByTestId("company-ORCL").locator("[data-quote]").waitFor();
  await p.waitForTimeout(500);
  assert(asked === 0, `prices asked for again: ${asked}`);
  // When the browser does ask (here, without the list's copy) and the session has expired, it says so.
  mode = "401";
  await p.context().clearCookies({ name: "iep.followed" });
  await p.reload();
  await p.getByText("Tu acceso a la beta caducó", { exact: false }).first().waitFor();
  await p.context().close();
});

await test("your companies: following from a stock page puts it on the hub; unfollowing can be undone", async () => {
  const p = await hubWithFollowed({ watchlist: ["ORCL"] });
  await p.goto(base + "/stock/NVDA");
  await p.getByRole("button", { name: "Seguir", exact: true }).click();
  await p.getByText("Sigues NVDA: está en tus empresas", { exact: false }).waitFor();
  assert((await p.getByRole("button", { name: "Siguiendo" }).getAttribute("aria-pressed")) === "true", "not pressed");
  await p.getByRole("button", { name: "Siguiendo" }).click();
  await p.getByText("Dejaste de seguir NVDA.").waitFor();
  await p.getByRole("button", { name: "Deshacer" }).click();
  const saved = await p.evaluate(() => JSON.parse(localStorage.getItem("iep.watchlist")));
  assert(JSON.stringify(saved) === JSON.stringify(["ORCL", "NVDA"]), `after undo: ${saved}`);
  await p.goto(base + "/");
  await p.getByTestId("company-NVDA").getByText("Siguiendo").waitFor();
  // The old list's address opens the hub.
  await p.goto(base + "/watchlist");
  await p.waitForURL((u) => u.pathname === "/");
  await p.context().close();
});

await test("your companies: corrupted storage is cleaned up, not fatal", async () => {
  const p = await hubWithFollowed({ watchlist: ["orcl", "ORCL", 7, "<b>", "ko"] });
  await p.goto(base + "/");
  await p.waitForFunction(() => document.querySelectorAll("[data-testid^='company-']").length === 2);
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();
});

await test("your companies: each row says the next thing to know (a new filing, results soon); a failed SEC summary leaves it quiet", async () => {
  const p = await hubWithFollowed({ watchlist: ["ORCL", "MSFT", "KO"], lang: "en" });
  const day = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  const snap = (symbol, o) => ({
    symbol,
    cik: 1,
    filings: { ok: true, data: { report: null, recent: o.recent ?? [], nextResults: o.next ? { date: o.next, basedOn: day(-355) } : null } },
  });
  const asked = [];
  await p.route(/\/api\/sec\/snapshots\?/, (r) => {
    const symbols = new URL(r.request().url()).searchParams.get("s").split(",");
    asked.push(...symbols);
    const at = new Date().toISOString();
    const item = (s) => {
      if (s === "KO") return { ok: false, error: "upstream" };
      const o = s === "ORCL" ? { recent: [{ accn: "0001341439-26-000099", form: "8-K", filed: day(-2), reportDate: null, primaryDocument: "a.htm", items: [] }] } : { next: day(10) };
      return { ok: true, data: snap(s, o), fetchedAt: at };
    };
    return r.fulfill(json({ ok: true, data: { items: Object.fromEntries(symbols.map((s) => [s, item(s)])) }, fetchedAt: at }));
  });
  await p.goto(base + "/");
  await p.getByTestId("company-ORCL").getByText(/^New 8-K filed /).waitFor();
  await p.getByTestId("company-MSFT").getByText(/^Results around .* \(in 10 days\)$/).waitFor();
  await p.getByTestId("company-KO").waitFor();
  assert((await p.getByTestId("company-KO").locator("[data-next]").count()) === 0, "a failed summary made up a next event");
  // One request for the whole list: no row asked for twice.
  assert(asked.length === new Set(asked).size && asked.length === 3, `summaries asked: ${asked.join(",")}`);
  await axe(p);
  await p.context().close();
});

await test("today on the hub: SPY and QQQ, your companies by the day's move from the same prices, results due in 14 days (FMP's date over the SEC estimate), the whole market only when asked; phones from 320 px", async () => {
  const p = await hubWithFollowed({ watchlist: ["ORCL", "MSFT", "KO", "JPM"], lang: "en" });
  const day = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  const at = new Date().toISOString();
  // SEC estimates: KO in 5 days (FMP lists it in 3), MSFT in 10 (FMP can't say), ORCL in 40 (too far to ask), JPM's summary failed.
  const next = { KO: day(5), MSFT: day(10), ORCL: day(40) };
  await p.route(/\/api\/sec\/snapshots\?/, (r) => {
    const symbols = new URL(r.request().url()).searchParams.get("s").split(",");
    const item = (s) =>
      s === "JPM"
        ? { ok: false, error: "upstream" }
        : { ok: true, data: { symbol: s, cik: 1, filings: { ok: true, data: { report: null, recent: [], nextResults: { date: next[s], basedOn: day(-360) } } } }, fetchedAt: at };
    return r.fulfill(json({ ok: true, data: { items: Object.fromEntries(symbols.map((s) => [s, item(s)])) }, fetchedAt: at }));
  });
  const earnings = [];
  await p.route(/\/api\/earnings\//, (r) => {
    const s = decodeURIComponent(new URL(r.request().url()).pathname.split("/").pop());
    earnings.push(s);
    if (s === "KO") return r.fulfill(json({ ok: true, data: { symbol: s, next: { kind: "listed", date: day(3), epsEstimate: null, revenueEstimate: null }, fmpIssue: null }, fetchedAt: at }));
    return r.fulfill(json({ ok: true, data: { symbol: s, next: { kind: "unknown" }, fmpIssue: "rate_limited" }, fetchedAt: at }));
  });
  let movers = json({ ok: false, error: "plan_restricted" }, 403);
  const asked = { quotes: 0, movers: 0 };
  p.on("request", (r) => {
    const path = new URL(r.url()).pathname;
    if (path === "/api/quotes") asked.quotes++;
    if (path === "/api/movers") asked.movers++;
  });
  await p.route(/\/api\/movers/, (r) => r.fulfill(movers));
  await p.goto(base + "/");
  const box = p.getByTestId("today");
  await box.getByTestId("movers").waitFor();
  const before = { ...asked };
  // The same prices the list shows: SPY and QQQ's day, then the companies by the size of their move.
  const quotes = await p.evaluate(async () => Object.fromEntries((await (await fetch("/api/quotes?symbols=ORCL,MSFT,KO,JPM,SPY,QQQ")).json()).quotes.map((q) => [q.symbol, q])));
  const pct = (v) => (Math.round(v * 100) === 0 ? "0.00%" : `${v > 0 ? "+" : "−"}${Math.abs(v).toFixed(2)}%`);
  const line = await box.getByTestId("market-line").innerText();
  for (const b of ["SPY", "QQQ"]) assert(line.includes(b) && line.includes(pct(quotes[b].changePercent)), `market line: ${line}`);
  const order = ["ORCL", "MSFT", "KO", "JPM"].sort((a, b) => Math.abs(quotes[b].changePercent) - Math.abs(quotes[a].changePercent) || a.localeCompare(b));
  const shown = await box.getByTestId("movers").locator("li").allInnerTexts();
  assert(shown.map((t) => t.split(/\s/)[0]).join() === order.join(), `movers ${shown.map((t) => t.split(/\s/)[0])} vs ${order}`);
  for (const [i, s] of order.entries()) assert(shown[i].includes(pct(quotes[s].changePercent)), `${s}: ${shown[i]}`);
  // Results: FMP's date for KO, the SEC estimate for MSFT, sooner first; ORCL too far, JPM unknown.
  const results = box.getByTestId("results");
  await results.getByText("on FMP's calendar").waitFor();
  const rows = await results.locator("li").allInnerTexts();
  assert(rows.length === 2 && rows[0].startsWith("KO") && rows[0].includes("in 3 days") && rows[1].startsWith("MSFT") && rows[1].includes("in 10 days") && rows[1].includes("estimated from last year (SEC)"), `results: ${rows.join(" | ")}`);
  assert(earnings.sort().join() === "KO,MSFT", `earnings asked: ${earnings.join(",")}`);
  // Nothing asked twice: the list and Today read the same quotes; the whole market waits for the button.
  assert(before.quotes <= 1 && before.movers === 0, `asked ${JSON.stringify(before)}`);
  const show = box.getByRole("button", { name: "Show the market's biggest moves" });
  assert((await show.getAttribute("aria-expanded")) === "false", "expanded before asked");
  await show.click();
  await box.getByText(/isn't included in the current data plan/).waitFor();
  await box.getByRole("button", { name: "Hide the market's biggest moves" }).click();
  const row = (symbol, changePercent) => ({ symbol, name: `${symbol} Corp`, price: 10, changePercent });
  movers = json({ ok: true, data: { gainers: [row("WXYZ", 31.5), row("QRST", 12.25)], losers: [row("LMNO", -18)], source: "FMP" }, fetchedAt: at });
  await show.click();
  const wide = box.getByTestId("market-movers");
  await wide.getByRole("link", { name: "WXYZ" }).waitFor();
  await wide.getByText("+31.50%").waitFor();
  await wide.getByRole("link", { name: "LMNO" }).waitFor();
  await wide.getByText(/^Source: Financial Modeling Prep/).waitFor();
  assert(asked.movers === 2, `movers asked ${asked.movers} times`);
  await axe(p);
  await p.setViewportSize({ width: 320, height: 800 });
  await p.waitForTimeout(300);
  const over = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert(over <= 0, `scrolls sideways by ${over}px at 320`);
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();
});

await test("your companies: a 3-month line per row from the price store, in one request, its first and last close read out; a list with no lines drops the column; none on phones", async () => {
  const p = await hubWithFollowed({ watchlist: ["ORCL", "MSFT", "KO"], lang: "en" });
  const asked = [];
  p.on("request", (r) => new URL(r.url()).pathname === "/api/sparklines" && asked.push(r.url()));
  await p.goto(base + "/");
  await p.getByText("3 months", { exact: true }).waitFor();
  await p.getByTestId("spark-KO").getByRole("img").waitFor();
  assert(asked.length === 1, `asked ${asked.length} times`);
  const data = await p.evaluate(async () => (await (await fetch("/api/sparklines?s=KO,MSFT,ORCL")).json()).data.items);
  const usd = (v) => `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  for (const s of ["ORCL", "MSFT", "KO"]) {
    const pts = data[s].data.points;
    assert(pts.length > 55 && pts.length < 70, `${s}: ${pts.length} days`);
    const img = p.getByTestId(`spark-${s}`).getByRole("img");
    await img.waitFor();
    const label = await img.getAttribute("aria-label");
    assert(label.startsWith(`${s} over 3 months: ${usd(pts[0].close)} on `) && label.includes(`, ${usd(pts.at(-1).close)} on `), `${s}: ${label}`);
  }
  await p.getByText(/^3-month lines: daily closes through /).waitFor();
  await axe(p);
  // Phones: the line is left out of the row; nothing wider than the screen.
  await p.setViewportSize({ width: 320, height: 800 });
  assert(!(await p.getByTestId("spark-KO").isVisible()), "a line on a phone");
  const over = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert(over <= 0, `scrolls sideways by ${over}px at 320`);
  // When no line can be drawn, the column goes.
  await p.setViewportSize({ width: 1280, height: 900 });
  await p.route(/\/api\/sparklines/, (r) => r.fulfill(json({ ok: false, error: "upstream" }, 502)));
  await p.reload();
  await p.getByTestId("company-KO").locator("[data-quote]").waitFor();
  await p.waitForFunction(() => !document.querySelector("[data-testid^='spark-']"));
  assert(!(await p.getByText("3 months", { exact: true }).isVisible()), "an empty 3-month column");
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();
});

await test("your companies: a fair value typed on a row is saved to the notebook, fills the difference and is watched; zero is refused, Escape cancels, an empty box removes it", async () => {
  const p = await page({ watchlist: ["ORCL", "GOOGL"], lang: "en" }); // the demo's own notebook store, not a stub
  await p.goto(base + "/");
  const row = p.getByTestId("company-GOOGL");
  const label = "Your fair value for GOOGL, in dollars";
  // With no fair value anywhere, there's no gap to show: the column is left out.
  await row.waitFor();
  assert(!(await p.getByText("Gap", { exact: true }).isVisible()), "an empty Gap column");
  await row.getByRole("button", { name: label }).filter({ visible: true }).click();
  const box = row.getByRole("textbox", { name: label });
  await box.fill("0");
  await box.press("Enter");
  await row.getByRole("alert").getByText("Type a number above zero.").waitFor();
  await axe(p);
  await box.press("Escape");
  await row.getByRole("button", { name: label }).filter({ visible: true }).waitFor(); // back, nothing saved
  // Saved with Enter: the value, how far the price is from it, and the thesis is now watched.
  await row.getByRole("button", { name: label }).filter({ visible: true }).click();
  await row.getByRole("textbox", { name: label }).fill("192.5");
  await row.getByRole("textbox", { name: label }).press("Enter");
  await p.getByText("Your fair value for GOOGL: $192.50. You'll see here when the price crosses it.").waitFor();
  await row.getByRole("button", { name: /Change your fair value for GOOGL \(\$192\.50\)/ }).filter({ visible: true }).waitFor();
  await row.getByText(/\+10(\.0)?%/).filter({ visible: true }).first().waitFor(); // the demo price is $175
  await row.getByText("On track").waitFor();
  await p.getByText("Gap", { exact: true }).waitFor(); // now there's one
  // In the notebook: after a reload, and in the stock page's header.
  await p.reload();
  await p.getByTestId("company-GOOGL").getByRole("button", { name: /Change your fair value for GOOGL \(\$192\.50\)/ }).filter({ visible: true }).waitFor();
  await p.goto(base + "/stock/GOOGL");
  await p.getByTestId("fair-value-line").getByText("Your fair value: $192.50").waitFor();
  // Emptying the box removes it.
  await p.goto(base + "/");
  await p.getByTestId("company-GOOGL").getByRole("button", { name: /Change your fair value for GOOGL/ }).filter({ visible: true }).click();
  await p.getByTestId("company-GOOGL").getByRole("textbox", { name: label }).fill("");
  await p.getByTestId("company-GOOGL").getByRole("button", { name: "Save" }).filter({ visible: true }).click();
  await p.getByText("Fair value for GOOGL removed.").waitFor();
  await p.getByTestId("company-GOOGL").getByRole("button", { name: label }).filter({ visible: true }).waitFor();
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();
});

await test("your companies: a phone keeps the page from scrolling sideways", async () => {
  const p = await hubWithFollowed({ watchlist: ["ORCL", "MSFT", "KO"], width: 320, height: 640, touch: true });
  await p.goto(base + "/");
  await p.getByTestId("company-KO").waitFor();
  const over = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert(over <= 0, `page overflows by ${over}px`);
  await p.context().close();
});

await test("against its industry: one table with the industry's median, where the company stands and its own 10 years; gaps said in words", async () => {
  const p = await page({ lang: "en" });
  const row = (key, group, value, o = {}) => ({
    key, group, better: o.better ?? "higher", applicable: o.applicable ?? true, value, note: o.note ?? null,
    history: [{ label: "FY2024", value: value ? value * 0.9 : null }, { label: "FY2025", value }],
    own: o.own === null ? null : { percentile: 95, median: value ? value * 0.8 : 0, n: 10 },
    sector: o.sector === null ? null : { percentile: 97, median: 0.143, n: 62, sicPrefix: "35" },
  });
  await p.route(/\/api\/sec\/ratios\//, (r) =>
    r.fulfill(json({
      ok: true,
      fetchedAt: new Date().toISOString(),
      data: {
        symbol: "ORCL", cik: 1341439, businessType: "general", sic: 7372, sicDescription: "Services-Prepackaged Software",
        period: { label: "FY2025", end: "2025-09-27" }, peersYear: 2025,
        ratios: [
          row("operatingMargin", "profitability", 0.33),
          row("roic", "returns", 0.69, { sector: null }),
          row("debtToEquity", "health", 0.61, { better: "lower", own: null }),
          row("revenueGrowth", "growth", null),
          row("equityToAssets", "health", 0.2, { applicable: false }),
        ],
      },
    })),
  );
  await p.goto(base + "/stock/ORCL?tab=business&view=highlights");
  const table = p.getByRole("region", { name: "Against its industry" });
  const margin = table.locator("[data-ratio=operatingMargin]");
  await margin.waitFor();
  const cells = await margin.locator(":scope > td").allInnerTexts();
  assert(cells[0] === "33%" && cells[1] === "14.3%", `value and the industry's median: ${cells.join(" | ")}`);
  await margin.getByText("Higher than 97%").waitFor();
  await margin.getByText("of 62 companies · SIC 35xx").waitFor();
  await margin.getByText("higher than 95% of its years").waitFor();
  await table.locator("[data-ratio=roic]").getByText("Not enough comparable companies with data yet.").waitFor();
  await table.locator("[data-ratio=debtToEquity]").getByText("History too short (under 5 years) to compare.").waitFor();
  await table.locator("[data-ratio=revenueGrowth]").getByText("Not enough data to calculate it.").waitFor();
  assert((await table.locator("[data-ratio=equityToAssets]").count()) === 0, "a ratio that doesn't apply has a row");
  assert((await p.locator("article").filter({ hasText: "Operating margin" }).count()) === 0, "the old cards are back");
  await axe(p);
  await margin.getByText("See history").click();
  await margin.getByRole("table").getByText("FY2024").waitFor();
  // Definitions and method are folded under the section's source line (the last section on the tab).
  await p.getByText("How it's calculated").last().click();
  await p.getByText("Operating income ÷ revenue", { exact: false }).first().waitFor();
  await p.getByText("Don't apply to this type of company: Equity / assets.", { exact: false }).waitFor();
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();
});

// ---- Comps -------------------------------------------------------------------------------------

await test("comps: peers without a price are named in one line, not empty rows; a value typed from another source joins the table as yours", async () => {
  const p = await page({ lang: "en" });
  const inputs = (rev) => ({ revenue: rev, revenuePrev: rev * 0.9, grossProfit: rev * 0.4, operatingIncome: rev * 0.2, netIncome: rev * 0.15, ocf: rev * 0.22, capex: rev * 0.04, equity: rev * 0.5, assets: rev * 1.2, longTermDebt: rev * 0.2, cash: rev * 0.1, depreciation: rev * 0.03 });
  const cap = (value, price) => ({ value, shares: value / price, sharesSource: "cover", sharesAsOf: "2026-10-20", price, priceAt: "2026-11-25T21:00:00Z" });
  const peer = (symbol, rev, mc) => ({ symbol, name: `${symbol} Inc.`, sic: 3571, marketCap: mc, marketCapBasis: mc ? cap(mc, 100) : null, inputs: inputs(rev) });
  await p.route(/\/api\/valuation\/comps/, (r) =>
    r.fulfill(json({
      ok: true,
      fetchedAt: new Date().toISOString(),
      data: {
        year: 2025,
        target: { ...peer("ORCL", 400e9, 3.4e12), price: 230, businessType: "standard", sicDescription: "Services-Prepackaged Software" },
        peers: [peer("DELL", 95e9, 80e9), peer("HPQ", 54e9, 30e9), peer("CSCO", 54e9, 230e9), peer("SMCI", 15e9, null), peer("ANET", 7e9, null)],
        suggested: true,
        unknown: [],
        marketCapsIssue: "plan_restricted",
        unpriced: ["SMCI", "ANET"],
      },
    })),
  );
  await p.goto(base + "/stock/ORCL?tab=valuation&view=comps");
  const table = p.getByRole("region", { name: "Comparable companies" });
  await table.getByText("DELL", { exact: true }).waitFor();
  assert((await table.getByText("SMCI", { exact: true }).count()) === 0, "an unpriced peer is still a table row");
  assert((await table.getByRole("spinbutton").count()) + (await table.getByRole("textbox").count()) === 0, "inputs left in the table");
  const box = p.getByTestId("comps-unpriced");
  await box.getByText("2 peers have no price today (SMCI, ANET)", { exact: false }).waitFor();
  await axe(p);
  await box.getByText("Type a market value from another source").click();
  await box.getByLabel("Market value of SMCI in billions of $").fill("25");
  await box.getByLabel("Market value of SMCI in billions of $").blur();
  await table.getByText("SMCI", { exact: true }).waitFor();
  await table.getByText("typed by you").waitFor();
  await box.getByText("1 peer has no price today (ANET)", { exact: false }).waitFor();
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();
});

// ---- Filing reader ------------------------------------------------------------------------------

const report = (section, accn) => {
  const reports = [
    { accn: "0001341439-26-000026", form: "10-K", filed: "2026-11-03", reportDate: "2026-09-26", primaryDocument: "a.htm" },
    { accn: "0001341439-25-000079", form: "10-K", filed: "2025-10-31", reportDate: "2025-09-27", primaryDocument: "b.htm" },
  ];
  const para = (t) => ({ k: "p", t });
  const content =
    section === "risks"
      ? {
          key: "risks",
          chars: 900,
          truncated: false,
          blocks: [
            para("The following summarizes factors that could have a material adverse effect."),
            { k: "p", t: "Global economic conditions could hurt the Company’s results.", e: true },
            para("Body of an unchanged risk."),
            { k: "p", t: "Issues related to artificial intelligence may result in reputational harm.", e: true, mark: "new" },
            para("Body of a new risk."),
            { k: "p", t: "The Company depends on component suppliers in Asia.", e: true, mark: "changed" },
            para("Body of a reworded risk."),
          ],
        }
      : section === "mdna"
        ? null
        : { key: section, chars: 300, truncated: true, blocks: [para("Oracle sells databases and cloud services."), { k: "table", rows: [["2026", "2025"], ["Total revenues", "$57,399", "$52,961"]] }] };
  return {
    symbol: "ORCL",
    cik: 1341439,
    name: "Oracle Corporation",
    filing: reports.find((r) => r.accn === accn) ?? reports[0], // the requested report, like the real endpoint
    reports,
    section,
    content,
    risks: section === "risks" ? { prior: reports[1], diff: { added: [content.blocks[3].t], changed: [{ now: content.blocks[5].t, before: "The Company depends on suppliers." }], removed: ["Pandemic risks."], same: 1, total: 3, totalBefore: 3 } } : null,
    risksNote: null,
  };
};

await test("filing reader: sections in the URL, risk changes flagged, only-changed filter, honest gaps", async () => {
  const p = await page({ width: 390, height: 844, touch: true });
  const asked = [];
  await p.route(/\/api\/sec\/report\//, (r) => {
    const u = new URL(r.request().url());
    asked.push(`${u.searchParams.get("s")}|${u.searchParams.get("accn") ?? ""}`);
    r.fulfill(json({ ok: true, data: report(u.searchParams.get("s"), u.searchParams.get("accn")), fetchedAt: new Date().toISOString() }));
  });
  await p.goto(base + "/stock/ORCL/report");
  await p.getByRole("heading", { level: 1, name: "Oracle Corporation: informe anual 10-K" }).waitFor();
  await p.getByText("Oracle sells databases and cloud services.").waitFor();
  await p.getByText("Esta sección es muy larga", { exact: false }).waitFor();
  await p.getByRole("button", { name: "Riesgos", exact: true }).tap();
  await p.waitForURL(/s=risks/);
  await p.getByText("1 nuevos").waitFor();
  await p.locator("h3", { hasText: "artificial intelligence" }).getByText("Nuevo").waitFor();
  await p.getByLabel("Mostrar solo riesgos nuevos y reformulados").check();
  assert((await p.getByText("Body of an unchanged risk.").count()) === 0, "unchanged risk still shown");
  await p.getByText("Body of a reworded risk.").waitFor();
  await axe(p);
  await p.getByRole("button", { name: "Análisis de la dirección" }).tap();
  await p.getByText("No encontramos esta sección en este informe", { exact: false }).waitFor();
  await p.getByLabel("Informe", { exact: true }).selectOption("0001341439-25-000079");
  await p.waitForURL(/accn=0001341439-25-000079/);
  // The older report is read before going back (going back at once could cancel the read).
  await until(() => asked.includes("mdna|0001341439-25-000079"), () => `requests: ${asked}`);
  await p.getByText("No encontramos esta sección en este informe", { exact: false }).waitFor();
  assert((await p.getByLabel("Informe", { exact: true }).inputValue()) === "0001341439-25-000079", "older report not selected");
  await p.goBack();
  await p.waitForURL((u) => !u.search.includes("accn"));
  // Back reads the latest report again; the picker follows once it's in.
  const picker = p.getByLabel("Informe", { exact: true });
  await until(async () => (await picker.inputValue()) === "0001341439-26-000026", async () => `back didn't return to the latest report (shows ${await picker.inputValue()})`);
  const over = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert(over <= 0, `page overflows by ${over}px`);
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();
});

await test("filing reader: a failed read says why and retries in place", async () => {
  const p = await page();
  let fail = true;
  await p.route(/\/api\/sec\/report\//, (r) => (fail ? r.fulfill(json({ ok: false, error: "upstream" }, 502)) : r.fulfill(json({ ok: true, data: report("business"), fetchedAt: new Date().toISOString() }))));
  await p.goto(base + "/stock/ORCL/report");
  await p.getByRole("button", { name: "Reintentar" }).waitFor();
  fail = false;
  await p.getByRole("button", { name: "Reintentar" }).click();
  await p.getByText("Oracle sells databases and cloud services.").waitFor();
  await p.context().close();
});

await test("chart: TradingView keeps its full height after its script resizes the container", async () => {
  const p = await page();
  // Stand-in for TradingView's script: like the real one, it rewrites the container to 100 % and adds an iframe.
  await p.route(/s3\.tradingview\.com\/.*advanced-chart/, (r) =>
    r.fulfill({
      status: 200,
      contentType: "text/javascript",
      body: `(()=>{const c=document.currentScript.parentElement;c.style.cssText="height:100%;width:100%";const f=document.createElement("iframe");f.style.cssText="display:block;height:100%;width:100%";c.replaceChildren(f);})();`,
    }),
  );
  await p.goto(base + "/stock/ORCL");
  await openAdvanced(p);
  await p.locator(".tradingview-widget-container iframe").waitFor({ state: "attached" });
  const h = await p.locator(".tradingview-widget-container iframe").evaluate((f) => f.getBoundingClientRect().height);
  assert(h >= 400, `chart is ${h}px tall`);
  await p.context().close();
});

// ---- Our price chart ----------------------------------------------------------------------------

/** KO's stored days in demo mode, a notebook with a stop and a target, and a buy 30 days back. */
async function chartWithPlan(opts = {}) {
  const p = await page({ lang: "en", user: newUser(), ...opts });
  const hist = await (await p.context().request.get(`${base}/api/history/KO`)).json();
  assert(hist.ok && hist.data.source === "DEMO" && hist.data.days.length > 300, `history: ${JSON.stringify(hist).slice(0, 120)}`);
  const days = hist.data.days;
  const last = days.at(-1).close;
  await saveNote(p, "KO", { thesis: "Steady volumes", stop: +(last * 0.9).toFixed(2), target: +(last * 1.12).toFixed(2) });
  const bought = days.at(-30);
  const r = await p.context().request.post(`${base}/api/trades`, { data: { symbol: "KO", side: "buy", date: bought.time, shares: 10, price: bought.close } });
  assert(r.ok(), `trade: ${r.status()}`);
  return { p, days, bought };
}

await test("price chart: ours by default, with your levels and trades in the summary, legend and keyboard readout", async () => {
  const { p, days, bought } = await chartWithPlan();
  await p.goto(base + "/stock/KO");
  const sec = p.locator("#price");
  const chart = sec.getByRole("group", { name: /^KO daily price chart, 1 year\./ });
  await chart.waitFor();
  assert((await sec.locator(".tradingview-widget-container").count()) === 0, "TradingView drawn by default");
  assert((await sec.locator("canvas").count()) > 0, "nothing drawn");
  const summary = sec.getByTestId("chart-summary");
  await until(async () => /Stop \S+ is 10(\.0)?% below the last close\. Target \S+ is 12(\.0)?% above the last close\./.test(await summary.innerText()), async () => `summary: ${await summary.innerText()}`);
  // The legend (the trades come after the prices; ▲ and ▼ mark buys and sells).
  const legendLines = async () => (await sec.innerText()).split("\n").map((l) => l.replace(/^[▲▼]\s*/, "").trim());
  for (const item of ["Day up", "Day down", "Volume", "Your levels", "Buy"]) await until(async () => (await legendLines()).includes(item), `legend: ${item}`);
  assert(/Simulated daily prices \(demo\)/.test(await sec.innerText()), "the source");
  // The keyboard crosshair: End is the last stored day; 29 days back is the buy, read out loud.
  const readout = sec.getByTestId("chart-readout");
  const readDay = () => readout.locator("time").getAttribute("datetime");
  await chart.focus();
  await p.keyboard.press("End");
  assert((await readDay()) === days.at(-1).time, `End: ${await readDay()}`);
  for (let k = 0; k < 5; k++) await p.keyboard.press("Shift+ArrowLeft");
  for (let k = 0; k < 4; k++) await p.keyboard.press("ArrowLeft");
  await until(async () => (await readDay()) === bought.time, async () => `on ${await readDay()}, the buy was ${bought.time}`);
  assert((await readout.innerText()).includes("Buy 10 at"), `readout: ${await readout.innerText()}`);
  await until(async () => (await sec.locator("[aria-live=polite]").innerText()).includes("Buy 10 at"), "the day isn't announced");
  await p.keyboard.press("Home");
  // Home: the first stored day on or after the same date a year before the last one.
  const yearAgo = new Date(`${days.at(-1).time}T00:00:00Z`);
  yearAgo.setUTCMonth(yearAgo.getUTCMonth() - 12);
  const firstShown = days.find((d) => d.time >= yearAgo.toISOString().slice(0, 10)).time;
  assert((await readDay()) === firstShown, `Home: ${await readDay()}, expected ${firstShown}`);
  await axe(p);
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();
});

await test("price chart: period, style and indicators; the indicators are kept on reload; the figures table follows the period", async () => {
  const { p, days } = await chartWithPlan();
  await p.goto(base + "/stock/KO");
  const sec = p.locator("#price");
  await sec.getByRole("group", { name: /KO daily price chart, 1 year/ }).waitFor();
  await sec.getByRole("group", { name: "Period" }).getByRole("button", { name: "1 month" }).click();
  await sec.getByRole("group", { name: /KO daily price chart, 1 month/ }).waitFor();
  assert(/^1 month: from /.test(await sec.getByTestId("chart-summary").innerText()), "summary period");
  await sec.getByRole("group", { name: "Style" }).getByRole("button", { name: "Line" }).click();
  await sec.getByText("Close", { exact: true }).first().waitFor();
  await sec.getByTestId("price-studies").click();
  const menu = p.getByRole("dialog", { name: "Indicators on this chart" });
  await menu.getByRole("checkbox", { name: "SMA 50" }).check();
  await menu.getByRole("checkbox", { name: "RSI 14" }).check();
  await axe(p);
  await p.keyboard.press("Escape");
  await menu.waitFor({ state: "detached" });
  assert((await sec.getByTestId("price-studies").innerText()).includes("2"), "the menu shows how many are on");
  await until(async () => /SMA 50 [\d.,]+ · RSI 14 [\d.,]+/.test(await sec.getByTestId("chart-readout").innerText()), async () => `readout: ${await sec.getByTestId("chart-readout").innerText()}`);
  // The figures: the period's days, newest first.
  await sec.getByText("Show the daily figures").click();
  const table = sec.getByRole("region", { name: /KO: daily prices, 1 month, latest first/ });
  const rows = table.locator("tbody tr");
  await rows.first().waitFor();
  const n = await rows.count();
  assert(n >= 19 && n <= 23, `${n} rows for a month`);
  assert((await rows.first().locator("time").getAttribute("datetime")) === days.at(-1).time, "newest first");
  await p.reload();
  await sec.getByRole("group", { name: /KO daily price chart/ }).waitFor();
  assert((await sec.getByRole("group", { name: "Style" }).getByRole("button", { name: "Line" }).getAttribute("aria-pressed")) === "true", "style kept");
  await sec.getByTestId("price-studies").click();
  assert(await p.getByRole("dialog", { name: "Indicators on this chart" }).getByRole("checkbox", { name: "RSI 14" }).isChecked(), "indicators kept");
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();
});

await test("price chart: TradingView one click away and remembered; when it doesn't load, ours comes back and says why", async () => {
  const p = await page({ lang: "en" });
  await tvStandIn(p);
  await p.goto(base + "/stock/KO");
  const sec = p.locator("#price");
  await sec.getByRole("group", { name: /KO daily price chart/ }).waitFor();
  await openAdvanced(p);
  await sec.locator(".tradingview-widget-container iframe").waitFor({ state: "attached" });
  await p.reload();
  await sec.locator(".tradingview-widget-container iframe").waitFor({ state: "attached" });
  await sec.getByRole("button", { name: "Back to our chart" }).click();
  await sec.getByRole("group", { name: /KO daily price chart/ }).waitFor();
  // Blocked (an ad blocker, a company network): the context aborts tradingview.com.
  await p.unrouteAll({ behavior: "ignoreErrors" });
  await openAdvanced(p);
  await sec.getByRole("status").filter({ hasText: "The TradingView chart didn't load (blocked or offline), so this is our chart." }).waitFor();
  await sec.getByRole("group", { name: /KO daily price chart/ }).waitFor();
  assert((await p.evaluate(() => localStorage.getItem("iep.chartengine"))) === '"ours"', "a chart that failed is not remembered");
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();
});

await test("price chart: a canvas chart window draws ours and switches to TradingView and back", async () => {
  const p = await page({ lang: "en" });
  await tvStandIn(p);
  await p.goto(base + "/");
  await p.evaluate(() => localStorage.setItem("iep.canvases", JSON.stringify([{ id: "c-ours", name: "Ours", view: { x: 0, y: 0, zoom: 1 }, updatedAt: "2026-11-20T12:00:00.000Z", widgets: [{ id: "w-1", kind: "chart", x: 0, y: 0, w: 720, h: 520, z: 1, symbol: "KO", link: 1, interval: "D" }] }])));
  await p.goto(base + "/canvas?c=c-ours");
  const chart = p.getByRole("group", { name: /KO daily price chart, 1 year/ });
  await chart.waitFor();
  const box = await chart.boundingBox();
  assert(box && box.height >= 200, `chart is ${box?.height}px tall`);
  assert((await p.getByTestId("studies-menu").count()) === 0, "TradingView's indicator menu without a TradingView window");
  await p.getByRole("button", { name: "Advanced chart (TradingView)" }).click();
  await p.locator(".tradingview-widget-container iframe").waitFor({ state: "attached" });
  await p.getByTestId("studies-menu").waitFor();
  await p.reload();
  await p.locator(".tradingview-widget-container iframe").waitFor({ state: "attached" }); // kept with the window
  await p.getByRole("button", { name: "Back to our chart" }).click();
  await chart.waitFor();
  await axe(p);
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();
});

await test("price chart: phones from 320 px, without sideways scroll; touch targets of 44 px", async () => {
  for (const width of [320, 390]) {
    const p = await page({ width, height: 800, touch: true, lang: "es" });
    await p.goto(base + "/stock/KO");
    const sec = p.locator("#price");
    await sec.getByRole("group", { name: /^Gráfico de precios diarios de KO/ }).waitFor();
    const wide = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert(wide <= 0, `${width} px: ${wide} px of sideways scroll`);
    const small = await sec.locator("button").evaluateAll((bs) => bs.filter((b) => b.offsetParent && b.getBoundingClientRect().height < 44).map((b) => `${b.textContent?.trim()} ${Math.round(b.getBoundingClientRect().height)}px`));
    assert(small.length === 0, `${width} px, small targets: ${small.join(", ")}`);
    await p.context().close();
  }
});

// ---- Account sync -------------------------------------------------------------------------------

/** A page that talks to the real (demo, in-memory) account store. */
async function syncedPage(opts) {
  const p = await page(opts);
  await p.route(/\/api\/prefs/, (r) => r.continue());
  return p;
}

await test("account sync: a followed list saved on one device appears on another, and edits travel both ways", async () => {
  // Device A: has stocks from before sync existed; its first sync uploads them.
  const a = await syncedPage({ watchlist: ["ZION", "ORCL"] });
  await a.goto(base + "/");
  await a.locator("[data-sync=synced]").waitFor();
  // Device B: a fresh browser with its own list: it gets A's stocks and keeps its own.
  const b = await syncedPage({ watchlist: ["KO"] });
  await b.goto(base + "/");
  await b.locator("[data-sync=synced]").waitFor();
  await b.getByTestId("company-ZION").waitFor();
  await b.getByTestId("company-KO").waitFor();
  // An edit on B (unfollowing ZION on its page) reaches A when A comes back.
  await b.goto(base + "/stock/ZION");
  await b.getByRole("button", { name: "Siguiendo" }).click();
  await b.getByText("Dejaste de seguir ZION.").waitFor();
  await b.waitForTimeout(1200); // the save waits a moment so quick edits make one request
  await b.goto(base + "/");
  await b.locator("[data-sync=synced]").waitFor();
  await a.reload();
  await a.locator("[data-sync=synced]").waitFor();
  await a.getByTestId("company-KO").waitFor();
  assert((await a.getByTestId("company-ZION").count()) === 0 || !(await a.getByTestId("company-ZION").getByText("Siguiendo").count()), "B's unfollow didn't reach A");
  await a.context().close();
  await b.context().close();
});

await test("account sync: when the account can't be reached, edits stay in this browser and it says so", async () => {
  const p = await page({ watchlist: ["ORCL"] });
  await p.route(/\/api\/prefs/, (r) => r.fulfill(json({ ok: false, error: "upstream" }, 502)));
  await p.goto(base + "/");
  await p.getByText("No pudimos guardar en tu cuenta. Se guarda en este navegador y lo reintentamos.").waitFor();
  await p.goto(base + "/stock/ORCL");
  await p.getByRole("button", { name: "Siguiendo" }).click();
  const saved = await p.evaluate(() => JSON.parse(localStorage.getItem("iep.watchlist")));
  assert(Array.isArray(saved) && saved.length === 0, `kept locally: ${JSON.stringify(saved)}`);
  await p.context().close();
});

// ---- Chart packs, earnings date, methodology ------------------------------------------------

/** A company's SEC series for tests: steady growth, a seed per symbol so peers differ. */

await test("next earnings: a listed date with estimates, an SEC estimate labelled as such, nothing when unknown", async () => {
  // A company in the demo's SEC sample: the server reads its date with the page, so the line is
  // in the first paint and the browser doesn't ask.
  const html = await (await fetch(base + "/stock/ORCL")).text();
  assert(/data-earnings="(listed|estimated)"/.test(html), "ORCL's earnings line is in the server's HTML");
  const p = await page();
  const asked = [];
  p.on("request", (r) => /\/api\/earnings\//.test(r.url()) && asked.push(r.url()));
  await p.goto(base + "/stock/ORCL");
  await p.locator("[data-earnings]").waitFor();
  await p.waitForTimeout(500);
  assert(asked.length === 0, `the browser asked for a date the page already had: ${asked.join(", ")}`);
  // Companies outside the sample: the server has no answer, so the browser asks (stubbed here).
  let answer = { ok: true, data: { symbol: "PEP", next: { kind: "listed", date: "2099-02-04", epsEstimate: 2.9, revenueEstimate: 156e9 }, fmpIssue: null }, fetchedAt: new Date().toISOString() };
  await p.route(/\/api\/earnings\//, (r) => r.fulfill(json(answer)));
  await p.goto(base + "/stock/PEP");
  await p.locator("[data-earnings=listed]").getByText("Próximos resultados: 4 feb 2099", { exact: false }).waitFor();
  await p.getByText("BPA esperado por los analistas: $2.90", { exact: false }).waitFor();
  answer = { ok: true, data: { symbol: "AMZN", next: { kind: "estimated", date: "2099-01-28", basedOn: "2098-01-29" }, fmpIssue: "rate_limited" }, fetchedAt: new Date().toISOString() };
  await p.goto(base + "/stock/AMZN");
  await p.locator("[data-earnings=estimated]").getByText("hacia el", { exact: false }).waitFor();
  await p.getByText("Estimado a partir de los resultados", { exact: false }).waitFor();
  answer = { ok: true, data: { symbol: "TSLA", next: { kind: "unknown" }, fmpIssue: "not_found" }, fetchedAt: new Date().toISOString() };
  await p.goto(base + "/stock/TSLA");
  await p.getByRole("heading", { level: 1 }).waitFor();
  await p.waitForTimeout(500);
  assert((await p.locator("[data-earnings]").count()) === 0, "unknown date shown");
  await p.context().close();
});

await test("methodology: reachable from the footer, contents link to sections, in both languages", async () => {
  const p = await page();
  await p.goto(base + "/");
  await p.getByRole("link", { name: "Cómo calculamos cada número" }).click();
  await p.waitForURL(/\/methodology/);
  await p.getByRole("heading", { level: 1, name: "Metodología" }).waitFor();
  await p.getByRole("navigation", { name: "Contenido" }).getByRole("link", { name: "Calidad: las pruebas de Buffett" }).click();
  await p.waitForURL(/#quality/);
  await p.getByText("ROIC de al menos 15 % en el 80 % de los años.").waitFor();
  await axe(p);
  const en = await page({ lang: "en", theme: "dark" });
  await en.goto(base + "/methodology");
  await en.getByRole("heading", { level: 1, name: "Methodology" }).waitFor();
  await axe(en);
  await en.context().close();
  await p.context().close();
});

// ---- Stock page -------------------------------------------------------------------------------

await test("stock: tabs are history entries; keyboard Home/End; old tab links land on the new place", async () => {
  const p = await page();
  await p.goto(base + "/stock/ORCL");
  assert((await p.getByRole("tab").count()) === 5, "five tabs");
  await p.getByRole("tab", { name: "Finanzas", exact: true }).click();
  await p.waitForURL(/tab=business/);
  await p.getByRole("button", { name: "Resultados" }).click();
  await p.waitForURL(/view=income/);
  await p.goBack();
  await p.waitForURL((u) => u.search.includes("tab=business") && !u.search.includes("view="));
  await p.goBack();
  await p.waitForURL((u) => !u.search.includes("tab="));
  assert((await p.getByRole("tab", { name: "Resumen" }).getAttribute("aria-selected")) === "true", "Back didn't return to overview");
  await p.goForward();
  await p.waitForURL(/tab=business/);
  await p.getByRole("tab", { name: "Finanzas", exact: true }).focus();
  await p.keyboard.press("End");
  await p.waitForURL(/tab=research/);
  assert(await p.evaluate(() => document.activeElement?.id === "tab-research"), "End didn't move focus");
  await p.keyboard.press("Home");
  await p.waitForURL((u) => !u.search.includes("tab="));
  await p.waitForFunction(() => document.getElementById("tab-overview")?.getAttribute("aria-selected") === "true");
  // Links from before the merge land on the new place, without an extra history entry.
  await p.goto(base + "/stock/ORCL?tab=news");
  await p.waitForURL(/tab=filings&view=news/);
  assert((await p.getByRole("tab", { name: "Informes" }).getAttribute("aria-selected")) === "true", "old news link");
  await p.goto(base + "/stock/ORCL?tab=chart");
  await p.waitForURL((u) => !u.search.includes("tab="));
  await p.context().close();
});

await test("stock: unknown ticker is a real 404", async () => {
  const p = await page();
  const res = await p.goto(base + "/stock/1NOPE");
  assert(res.status() === 404, `status ${res.status()}`);
  await p.context().close();
});

// Six fiscal years shaped like the SEC statements API answers (lib/financials.ts).
function financialsPayload() {
  const years = [2020, 2021, 2022, 2023, 2024, 2025];
  const cell = (value, extra = {}) => ({ value, concept: "Test", accn: "0000000000-00-000000", ...extra });
  const rev = years.map((_, i) => 100e9 * 1.1 ** i);
  const line = (f) => years.map((_, i) => cell(f(i)));
  const annual = {
    periods: years.map((y) => ({ end: `${y}-09-30`, label: `FY${y}`, form: "10-K" })),
    lines: {
      revenue: line((i) => rev[i]),
      costOfRevenue: line((i) => rev[i] * 0.6),
      grossProfit: line((i) => rev[i] * 0.4),
      researchDevelopment: line((i) => rev[i] * 0.05),
      operatingIncome: line((i) => rev[i] * (0.2 + i * 0.01)),
      interestExpense: years.map((_, i) => cell(i < 4 ? 1e9 : null)),
      netIncome: line((i) => rev[i] * 0.15),
      epsDiluted: years.map((_, i) => cell(1 + i * 0.2, i < 2 ? { splitAdjusted: 4 } : {})),
      dilutedShares: years.map((_, i) => cell(16e9 - i * 0.2e9, i < 2 ? { splitAdjusted: 4 } : {})),
      cash: line(() => 30e9),
      totalAssets: line(() => 300e9),
      longTermDebt: line(() => 20e9),
      operatingCashFlow: line((i) => rev[i] * 0.25),
      capex: line(() => 5e9),
      freeCashFlow: line((i) => rev[i] * 0.25 - 5e9),
      buybacks: line(() => 10e9),
    },
  };
  return {
    ok: true,
    fetchedAt: new Date().toISOString(),
    data: {
      symbol: "ORCL", cik: 1341439, entityName: "Oracle Corporation", fetchedAt: new Date().toISOString(), annual,
      quarterly: { periods: [], lines: {} },
      shares: { points: [], splits: [{ after: "2022-07-01", before: "2022-10-01", ratio: 4 }], reliableFrom: null },
    },
  };
}

await test("financials: highlights in words, statements in one unit, three readings, phone width", async () => {
  const p = await page();
  await p.route(/\/api\/sec\/financials\//, (r) => r.fulfill(json(financialsPayload())));
  // The overview shows the first three findings and opens the full view.
  await p.goto(base + "/stock/ORCL");
  const card = p.locator("#highlights-card");
  await card.getByText(/^Los ingresos crecieron un 10% al año/).waitFor();
  assert((await card.locator("li").count()) === 3, "three findings on the overview");
  await card.getByRole("button", { name: "Ver todo lo esencial" }).click();
  await p.waitForURL(/tab=business&view=highlights/);
  const fin = p.getByRole("tabpanel", { name: "Finanzas" });
  await fin.getByText(/^Los ingresos crecieron un 10% al año entre FY2020 y FY2025/).waitFor();
  await fin.getByText("Por cada dólar de beneficio generó $1.42 de flujo de caja libre en los últimos 5 años.").waitFor();
  await fin.getByText(/^Tiene más caja que deuda: caja neta de \$10B al cierre de FY2025\./).waitFor();
  await p.getByRole("button", { name: "Resultados" }).click();
  await p.waitForURL(/view=income/);
  await p.getByText("Cifras en miles de millones de dólares; negativos entre paréntesis.").waitFor();
  await p.getByText("No reportado desde FY2024").waitFor();
  await p.getByText("Acciones y BPA de años anteriores ajustados por el split 4:1 de 2022, para que los años se puedan comparar.").waitFor();
  const table = p.getByRole("region", { name: "Resultados · Anual" });
  assert((await table.getByRole("row", { name: /^Ingresos/ }).innerText()).includes("161.1"), "revenue in billions");
  await p.getByRole("button", { name: "% de ingresos" }).click();
  await p.getByText("Cada línea como porcentaje de los ingresos del mismo período.").waitFor();
  assert((await table.getByRole("row", { name: /^Costo de ventas/ }).innerText()).includes("60.0%"), "common size");
  await p.getByRole("button", { name: "Variación" }).click();
  assert((await table.getByRole("row", { name: /^Ingresos/ }).innerText()).includes("10.0%"), "growth");
  await axe(p);
  await p.getByRole("button", { name: "Flujo de caja" }).click();
  await p.waitForURL(/view=cashflow/);
  await p.getByRole("button", { name: "Valores" }).click();
  assert((await p.getByRole("region", { name: "Flujo de caja · Anual" }).getByRole("row", { name: /^Inversión en activos/ }).innerText()).includes("(5.0)"), "payments in parentheses");
  await p.context().close();

  const phone = await page({ width: 360, height: 780, touch: true });
  await phone.route(/\/api\/sec\/financials\//, (r) => r.fulfill(json(financialsPayload())));
  for (const view of ["highlights", "income"]) {
    await phone.goto(base + `/stock/ORCL?tab=business&view=${view}`);
    await phone.getByText(view === "income" ? "Cifras en miles de millones de dólares; negativos entre paréntesis." : /^Los ingresos crecieron/).waitFor();
    const over = await phone.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert(over <= 0, `${view}: page overflows by ${over}px`);
  }
  await axe(phone);
  await phone.context().close();
});

await test("overview: Lo esencial says why when no source can answer", async () => {
  const p = await page();
  await p.goto(base + "/stock/ORCL"); // demo: no SEC database
  await p.locator("#highlights-card").getByText("La fuente de datos no está configurada.").waitFor();
  await p.context().close();
});

// ---- Data tabs (the shared resource state machine, lib/resource.ts) -----------------------------

await test("data tabs: an expired beta session asks to sign in again and comes back to the same tab", async () => {
  const p = await page();
  // The gate answers 401 without our envelope; before, most tabs showed an empty message.
  await p.route(/\/api\/sec\/(quality|ratios)\//, (r) => r.fulfill(json({ error: "beta_required" }, 401)));
  await p.goto(base + "/stock/ORCL?tab=business");
  await p.getByText("Tu acceso a la beta caducó. Vuelve a entrar para ver esta sección.").first().waitFor();
  const link = p.getByRole("link", { name: "Volver a entrar a la beta" }).first();
  const href = await link.getAttribute("href");
  assert(href === "/beta?next=%2Fstock%2FORCL%3Ftab%3Dbusiness", `href ${href}`);
  assert(!(await p.getByText("rechazó nuestra credencial").count()), "blamed the data provider");
  await axe(p);
  await p.context().close();
});

await test("data tabs: a failed read offers a retry that asks again in place", async () => {
  const p = await page();
  let calls = 0;
  await p.route(/\/api\/sec\/insiders\//, (r) =>
    ++calls === 1 ? r.fulfill({ status: 502, contentType: "text/html", body: "<html>bad gateway</html>" }) : r.fulfill(json({ ok: false, error: "not_configured" }, 503)),
  );
  await p.goto(base + "/stock/ORCL?tab=filings&view=insiders");
  await p.getByText("El proveedor de datos no responde. Inténtalo de nuevo más tarde.").waitFor();
  await p.getByRole("button", { name: "Reintentar" }).click();
  await p.getByText("La fuente de datos no está configurada.").waitFor();
  assert(calls === 2, `calls ${calls}`);
  assert((await p.getByRole("button", { name: "Reintentar" }).count()) === 0, "no retry for a permanent issue");
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();
});

// ---- Stocks FMP can't price (demo: DEMO_PRICE_FALLBACK in npm run start:demo) ------------------

await test("every stock opens: no price, last close or stored price, each said plainly", async () => {
  const p = await page({ lang: "en" });
  // No price at all: the page still opens, says why and points to the live chart.
  await p.goto(base + "/stock/HIMS");
  await p.getByRole("heading", { level: 1 }).waitFor();
  const none = p.locator("[data-price-basis=none]");
  await none.getByText("Price unavailable").waitFor();
  assert((await none.innerText()).includes("isn't included in the current data plan"), await none.innerText());
  await none.getByRole("button", { name: "See the live chart" }).click();
  await p.locator("#price").waitFor();
  assert((await p.getByRole("tab", { name: "Filings" }).count()) === 1, "tabs missing");
  await axe(p);
  // Last daily close and stored price: the price is shown, labelled with what it is.
  await p.goto(base + "/stock/SMCI");
  await p.locator("[data-price-basis=close]").getByText(/^Closing price of/).waitFor();
  await p.goto(base + "/stock/AMD");
  const stored = p.locator("[data-price-basis=stored]");
  await stored.getByText(/^Last price we stored/).waitFor();
  assert((await stored.innerText()).includes("daily request limit"), await stored.innerText());
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();
});

// ---- Research notebook (demo: in-memory store, owner "local") ---------------------------------

await test("research notebook: write a thesis and fair value, add a note, find it everywhere", async () => {
  const p = await page({ lang: "en" });
  await p.goto(base + "/stock/KO?tab=research");
  const thesis = p.getByLabel("Thesis", { exact: true });
  await thesis.waitFor();
  const thesisText = `Pricing power and a global distribution moat (${Date.now()}).`; // unique: the demo store outlives a run
  await thesis.fill(thesisText);
  await p.getByLabel("Bull case").fill("Brand\nDividend growth");
  await p.getByLabel("Fair value", { exact: true }).fill("75");
  await p.getByText("Unsaved changes").waitFor();
  await p.getByRole("button", { name: "Save" }).click();
  await p.getByText(/^Saved ·/).waitFor();
  // The header shows the fair value against the price; the history records it.
  await p.getByTestId("fair-value-line").getByText("Your fair value: $75.00").waitFor();
  await p.getByRole("region", { name: "Your fair value over time" }).getByText("By hand").waitFor();
  // A dated note, then a reload: everything is still there.
  const note = `Q3: volumes up in Latin America (${Date.now()})`;
  await p.getByLabel("New note").fill(note);
  await p.getByRole("button", { name: "Add note" }).click();
  await p.getByText(note).waitFor();
  await p.reload();
  await p.getByLabel("Thesis", { exact: true }).waitFor();
  assert((await p.getByLabel("Thesis", { exact: true }).inputValue()).startsWith("Pricing power"), "thesis not kept");
  await axe(p);
  // The overview card and the list page show it too.
  await p.getByRole("tab", { name: "Overview" }).click();
  await p.locator("#research-card").getByText(thesisText).waitFor();
  await p.goto(base + "/research");
  const row = p.getByTestId("company-KO");
  // One fair value on screen: a column on wide screens, a line under the name on phones.
  await row.getByText("$75.00").filter({ visible: true }).waitFor();
  assert((await row.getByText("$75.00").filter({ visible: true }).count()) === 1, "fair value shown twice");
  await row.getByRole("link", { name: "KO", exact: true }).waitFor(); // the row opens the stock
  await axe(p);
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();
});

const verdictFixture = (symbol) => ({
  ok: true,
  fetchedAt: new Date().toISOString(),
  data: {
    symbol,
    points: [
      { key: "quality", level: "good", passed: 9, judged: 10 },
      { key: "growth", level: "mid", metric: "revenueGrowth", value: 0.05, compare: 0.05 },
      { key: "debt", level: "weak", metric: "debtToEquity", value: 1.8, compare: 0.9 },
    ],
    missing: [],
    fiscal: "FY2025",
    industry: "SOAP & DETERGENTS",
    priceAt: new Date().toISOString(),
    historyFrom: "2021-11-20",
    issues: {},
  },
});

await test("guided plan: reasons from the data, suggested levels with their reason, a position size, saved as a watched thesis", async () => {
  const p = await page({ lang: "en", planMode: null });
  await p.route("**/api/verdict/PG", (r) => r.fulfill({ contentType: "application/json", body: JSON.stringify(verdictFixture("PG")) }));
  await p.goto(base + "/stock/PG?tab=research");
  await p.evaluate(() => fetch("/api/research/PG", { method: "DELETE" }));
  await p.reload();
  const guide = p.locator("#plan-builder");
  await guide.getByText("Step 1 of 3").waitFor();
  // Writing it by hand is remembered on this device, and the guide is one tap away.
  await guide.getByRole("button", { name: "I'd rather write it myself" }).click();
  await p.getByLabel("Thesis", { exact: true }).waitFor();
  await p.reload();
  await p.getByRole("button", { name: "Build my plan with help" }).click();
  await guide.getByText("Step 1 of 3").waitFor();
  await p.reload();
  await guide.getByText("Step 1 of 3").waitFor();

  // Step 1: a line from the data goes into the points with its figure and source; tapped again, it leaves.
  const quality = guide.getByRole("button", { name: /Passes the quality tests/ });
  await quality.click();
  const bull = guide.getByLabel("For (one per line)");
  assert(/\(9 of 10 tests passed · 10 years of annual reports; SEC, FY2025\)$/.test(await bull.inputValue()), `bull: ${await bull.inputValue()}`);
  assert((await quality.getAttribute("aria-pressed")) === "true", "chip not pressed");
  await quality.click();
  assert((await bull.inputValue()) === "", "line not removed");
  await quality.click();
  await guide.getByRole("button", { name: /More debt than most of its industry/ }).click();
  assert(/More debt/.test(await guide.getByLabel("Against (one per line)").inputValue()), "against line missing");
  await guide.getByLabel("Your thesis in one sentence").fill("Pricing power keeps margins up.");
  await axe(p);
  await guide.getByRole("button", { name: "Next" }).click();

  // Step 2: levels from the price history, each with its reason; a tap fills the field.
  await guide.getByRole("heading", { name: "What would change your mind?" }).waitFor();
  const lists = guide.getByRole("list", { name: "Suggestions" });
  // The price history is asked for only on this step: wait for its suggestions, not the review dates.
  await guide.getByRole("button", { name: /from the entry/ }).first().waitFor();
  const stop = lists.nth(0).getByRole("button").first();
  const stopText = await stop.innerText();
  assert(/from the entry/.test(stopText) && /(bounced|stalled|bad days|lowest price|highest price)/.test(stopText), `stop suggestion: ${stopText}`);
  await stop.click();
  const stopField = guide.getByLabel("Stop", { exact: true });
  await until(async () => (await stopField.inputValue()) !== "", "the stop suggestion didn't fill the field");
  const stopValue = Number(await stopField.inputValue());
  assert(stopValue > 0 && stopText.includes(stopValue.toFixed(2)), `stop field ${stopValue} vs ${stopText}`);
  await lists.nth(1).getByRole("button").first().click();
  await guide.getByRole("button", { name: /In 3 months/ }).click();
  await guide.getByTestId("plan-preview").getByText(/we'll tell you if the price falls to it/).waitFor();
  await axe(p);
  await guide.getByRole("button", { name: "Next" }).click();

  // Step 3: the size follows from the money, the % at risk and the distance to the stop.
  await guide.getByText(/Type the money you invest with/).waitFor();
  await guide.getByLabel("Money you invest with").fill("10000");
  const sizing = guide.getByTestId("sizing");
  await sizing.getByText(/^Size for your rule: [\d,.]+ shares? \(US\$ [\d,.]+\)\. If the price reaches your exit \(US\$ [\d,.]+\), you'd lose US\$ (99\.9\d|100\.00): 1% of your money\.$/).waitFor();
  await guide.getByRole("button", { name: "2%" }).click();
  await sizing.getByText(/you'd lose US\$ (199\.9\d|200\.00): 2% of your money|Your money covers/).waitFor();
  const saved = await p.evaluate(() => JSON.parse(localStorage.getItem("iep.risk")));
  assert(saved.account === 10000 && saved.pct === 0.02, `risk settings ${JSON.stringify(saved)}`);
  await axe(p);
  await guide.getByRole("button", { name: "Next" }).click();

  // Review, save: a watched thesis, and the form from then on.
  const summary = guide.getByTestId("plan-summary");
  await summary.getByText("Pricing power keeps margins up.").waitFor();
  await summary.getByText(/Passes the quality tests/).waitFor();
  await guide.getByRole("button", { name: "Save and watch" }).click();
  await p.getByText("Done: your thesis is being watched.").waitFor();
  await p.locator("#thesis-status").getByText("On track").waitFor();
  assert(Number(await p.getByLabel("Stop", { exact: true }).inputValue()) === stopValue, "stop not saved");
  await p.reload();
  await p.getByRole("button", { name: "Redo the plan with help" }).waitFor();
  assert((await p.locator("#plan-builder").count()) === 0, "a planned notebook should open on the form");
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();
});

await test("phone alerts: turn on (saved with the language), send a test, turn off; a blocked browser and an iPhone outside the app are told what to do", async () => {
  const user = newUser();
  const p = await page({ lang: "en", user });
  // Headless Chromium has no push service: the browser's push and permission APIs are stood in for.
  await p.addInitScript(() => {
    let perm = sessionStorage.getItem("perm") || "default";
    Object.defineProperty(Notification, "permission", { get: () => perm, configurable: true });
    Notification.requestPermission = async () => {
      perm = window.__nextPermission || "granted";
      sessionStorage.setItem("perm", perm); // a granted permission outlives a reload
      return perm;
    };
    // The subscription outlives a reload (sessionStorage), as a real one would.
    const make = (key) => ({
      endpoint: "https://push.example.com/send/e2e",
      options: { applicationServerKey: key },
      toJSON() {
        return { endpoint: this.endpoint, expirationTime: null, keys: { p256dh: "B".repeat(87), auth: "a".repeat(22) } };
      },
      async unsubscribe() {
        current = null;
        sessionStorage.removeItem("sub");
        return true;
      },
    });
    let current = sessionStorage.getItem("sub") ? make(null) : null;
    PushManager.prototype.subscribe = async function (o) {
      current = make(new Uint8Array(o.applicationServerKey).buffer);
      sessionStorage.setItem("sub", "1");
      return current;
    };
    PushManager.prototype.getSubscription = async () => current;
  });
  await p.route("**/api/push/test", (r) => r.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, fetchedAt: new Date().toISOString(), data: { devices: 1, sent: 1 } }) }));
  // The channels show on the hub only once something is watched (a thesis with a fair value here).
  await p.goto(base + "/research");
  await p.getByRole("heading", { level: 1, name: "My research" }).waitFor();
  await p.getByRole("heading", { name: "How it works" }).waitFor();
  assert((await p.getByTestId("push-settings").count()) === 0, "alert channels offered with nothing watched");
  await saveNote(p, "KO", { thesis: "Pricing power.", fairValue: 80 });
  await p.reload();
  const box = p.getByTestId("push-settings");
  const saved = p.waitForRequest((r) => r.url().endsWith("/api/push") && r.method() === "POST");
  await box.getByRole("button", { name: "Turn on alerts on this device" }).click();
  const body = (await saved).postDataJSON();
  assert(body.lang === "en" && body.subscription.endpoint === "https://push.example.com/send/e2e" && body.subscription.keys.auth, `saved ${JSON.stringify(body)}`);
  await box.getByText("On for this device.").waitFor();
  assert(await p.evaluate(async () => !!(await navigator.serviceWorker.getRegistration("/"))), "service worker not registered");
  await box.getByRole("button", { name: "Send a test alert" }).click();
  await box.getByText(/Sent: it should arrive/).waitFor();
  await axe(p);
  // Next visit: one line, its place kept from the first paint (the server knows alerts were on); the settings open in a sheet.
  await p.reload();
  const short = p.getByTestId("push-short");
  await short.getByText("Alerts are on for this device.").waitFor();
  assert((await p.getByRole("heading", { name: "Where we alert you" }).count()) === 0, "the setup panel is still on the page");
  assert(/data-testid="push-short"/.test(await (await p.context().request.get(base + "/")).text()), "the server didn't reserve the line");
  await short.getByRole("button", { name: "Alert settings" }).click();
  const sheet = p.getByRole("dialog", { name: "Where we alert you" });
  await sheet.getByText("On for this device.").waitFor();
  await sheet.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished))); // audited once it has slid in
  await axe(p);
  await sheet.getByRole("button", { name: "Close alert settings" }).click();
  await sheet.waitFor({ state: "detached" });
  await short.getByRole("button", { name: "Alert settings" }).click();
  const removed = p.waitForRequest((r) => r.url().endsWith("/api/push") && r.method() === "DELETE");
  await sheet.getByRole("button", { name: "Turn off on this device" }).click();
  assert((await removed).postDataJSON().endpoint === "https://push.example.com/send/e2e", "wrong endpoint removed");
  await sheet.getByRole("button", { name: "Turn on alerts on this device" }).waitFor(); // the sheet stays while it's open
  await sheet.getByRole("button", { name: "Close alert settings" }).click();
  await box.getByRole("button", { name: "Turn on alerts on this device" }).waitFor(); // then the setup panel is back
  // Blocked in the browser (refused at the prompt, or earlier): says how to allow it.
  await p.evaluate(() => sessionStorage.setItem("perm", "denied"));
  await p.reload();
  await box.getByText(/blocked in your browser/).waitFor();
  assert((await box.getByRole("button", { name: "Turn on alerts on this device" }).count()) === 0, "a blocked browser still offers the button");
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();

  // An iPhone in Safari (not added to the home screen) has no push: the page says how to get it.
  const ios = await page({ lang: "en", width: 390, height: 844, touch: true, user });
  await ios.addInitScript(() => {
    Object.defineProperty(navigator, "userAgent", { get: () => "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1" });
    delete window.PushManager;
  });
  await ios.goto(base + "/research");
  await ios.getByTestId("push-settings").getByText(/Add to Home Screen/).waitFor();
  await ios.context().close();
});

await test("installable app: the manifest, icons and service worker are served without the beta session", async () => {
  for (const [path, type] of [["/manifest.webmanifest", "manifest"], ["/sw.js", "javascript"], ["/icon-192.png", "image/png"], ["/apple-touch-icon.png", "image/png"]]) {
    const r = await fetch(base + path);
    assert(r.ok && (r.headers.get("content-type") ?? "").includes(type), `${path}: ${r.status} ${r.headers.get("content-type")}`);
  }
  const m = await (await fetch(base + "/manifest.webmanifest")).json();
  assert(m.display === "standalone" && m.icons.some((i) => i.sizes === "512x512"), "manifest incomplete");
});

await test("trades: log a buy and a sell on a thesis (an oversell is refused), see the position, delete in order", async () => {
  const p = await page({ lang: "en" });
  await p.goto(base + "/research");
  // The demo store outlives a run: start with no trades and a thesis on MU with a stop.
  const price = await p.evaluate(async () => {
    const all = await (await fetch("/api/trades")).json();
    for (const t of [...all.data].reverse()) await fetch(`/api/trades/${t.id}`, { method: "DELETE" });
    const q = await (await fetch("/api/quotes?symbols=MU")).json();
    const price = Math.round(q.quotes[0].price * 100) / 100;
    await fetch("/api/research/MU", { method: "DELETE" });
    await fetch("/api/research/MU", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ thesis: "Memory cycle turning.", stop: Math.round(price * 90) / 100, price, baseUpdatedAt: null }) });
    return price;
  });
  await p.goto(base + "/stock/MU?tab=research");
  const box = p.locator("#trades");
  await box.getByText("No open position in MU.").waitFor();
  await box.getByText(/Saved with your current stop/).waitFor();
  await box.getByLabel("Shares").fill("10");
  await box.getByRole("button", { name: "Log it" }).click();
  await box.getByText("Logged.").waitFor();
  await box.getByText(/Open position: 10 shares, average cost/).waitFor();
  // Selling more than was bought is refused.
  await box.getByRole("button", { name: "Sell" }).click();
  await box.getByLabel("Shares").fill("20");
  await box.getByRole("button", { name: "Log it" }).click();
  await box.getByText("You can't sell more shares than you held on that date.").waitFor();
  await box.getByLabel("Shares").fill("10");
  await box.getByLabel("Price").fill(String(Math.round(price * 110) / 100)); // +10 %
  await box.getByRole("button", { name: "Log it" }).click();
  await box.getByText("No open position in MU.").waitFor();
  // The buy can't go while the sell relies on it.
  await box.getByRole("button", { name: /Delete the trade of/ }).last().click();
  await box.getByText("A later sell relies on that buy: delete the sell first.").waitFor();
  await axe(p);

  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();
});

// Trades with a split, a renamed and a delisted ticker go in through the API here.
await test("holdings on the hub: each held stock is a row, a split restated, a renamed and a delisted ticker flagged, the total with its source", async () => {
  const p = await page({ lang: "en", watchlist: [] });
  await p.goto(base + "/");
  await p.evaluate(async () => {
    const all = await (await fetch("/api/trades")).json();
    for (const t of [...all.data].reverse()) await fetch(`/api/trades/${t.id}`, { method: "DELETE" });
    for (const s of ["KO", "NEWCO", "OLDCO"]) await fetch(`/api/research/${s}`, { method: "DELETE" });
    const add = (symbol, date, shares, price) =>
      fetch("/api/trades", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ symbol, side: "buy", date, shares, price, fees: 0 }) });
    await add("KO", "2026-11-02", 10, 68);
    await add("SPLT", "2026-01-05", 2, 1000);
    await add("OLDCO", "2026-02-06", 3, 50);
    await add("GONE", "2026-02-07", 10, 5);
  });
  await p.reload();
  const list = p.getByTestId("companies");
  await list.getByTestId("holding-SPLT").getByText("20 shares · average cost US$ 100.00").waitFor(); // 2 at $1,000 before a 10-for-1 split
  await list.getByTestId("holding-GONE").getByText("No longer trades in the US.").waitFor();
  await list.getByTestId("holding-OLDCO").getByText("Now trades as NEWCO.").waitFor();
  await list.getByTestId("holding-KO").getByText(/No exit set/).waitFor();
  await list.getByTestId("company-KO").getByText("No thesis yet").waitFor();
  // The summary over all four (the demo still prices the delisted one), with the split's shares.
  await p.getByTestId("portfolio").getByTestId("portfolio-result").waitFor();
  assert((await p.getByTestId("portfolio").getByTestId("allocation").locator("li").count()) === 4, "four slices");
  assert((await p.getByText("To log what you own of a stock", { exact: false }).count()) === 0, "the how-to shows only with no holdings");
  await axe(p);
  // The renamed ticker: its row opens the research tab, where one tap moves the notebook, alerts and trades.
  await list.getByTestId("company-OLDCO").getByRole("link", { name: /OLDCO/ }).first().click();
  await p.waitForURL(/\/stock\/OLDCO\?tab=research/);
  await p.locator("#listing").getByRole("button", { name: "Move everything to NEWCO" }).click();
  await p.waitForURL(/\/stock\/NEWCO\?tab=research/);
  const symbols = await p.evaluate(async () => (await (await fetch("/api/trades")).json()).data.map((t) => t.symbol));
  assert(symbols.includes("NEWCO") && !symbols.includes("OLDCO"), `trades moved: ${symbols}`);
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();
});

await test("portfolio summary on the hub: value, the day's move, the result since the first trade and the same money in SPY and QQQ, worked out again here from the same prices; allocation by position and by SEC industry, with its table; phones from 320 px", async () => {
  const p = await page({ lang: "en", watchlist: [], user: "portfolio-summary", secSample: true });
  await p.goto(base + "/");
  await p.evaluate(async () => {
    const all = await (await fetch("/api/trades")).json();
    for (const t of [...all.data].reverse()) await fetch(`/api/trades/${t.id}`, { method: "DELETE" });
  });
  await p.reload();
  await p.getByRole("heading", { name: "Your companies" }).waitFor();
  // No holdings: no summary, the companies list as before.
  assert((await p.getByTestId("portfolio").count()) === 0, "no summary without holdings");
  const trades = [
    { symbol: "KO", side: "buy", date: "2025-03-03", shares: 40, price: 62, fees: 1 },
    { symbol: "MSFT", side: "buy", date: "2025-04-07", shares: 6, price: 380, fees: 1 },
    { symbol: "JPM", side: "buy", date: "2025-06-02", shares: 8, price: 250, fees: 1 },
    { symbol: "KO", side: "sell", date: "2025-09-15", shares: 10, price: 68, fees: 1 },
  ];
  await p.evaluate(async (list) => {
    for (const t of list) await fetch("/api/trades", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(t) });
  }, trades);
  await p.reload();
  const box = p.getByTestId("portfolio");
  await box.getByTestId("bench-QQQ").waitFor();
  // The same prices the page reads, and the funds' daily closes.
  const data = await p.evaluate(async () => {
    const q = await (await fetch("/api/quotes?symbols=KO,MSFT,JPM,SPY,QQQ")).json();
    const h = async (s) => (await (await fetch(`/api/history/${s}`)).json()).data.days;
    return { quotes: Object.fromEntries(q.quotes.map((x) => [x.symbol, x])), SPY: await h("SPY"), QQQ: await h("QQQ") };
  });
  const usd = (v) => `${v > 0 ? "+" : v < 0 ? "−" : ""}US$ ${Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const held = { KO: 30, MSFT: 6, JPM: 8 };
  const value = Object.entries(held).reduce((s, [k, n]) => s + n * data.quotes[k].price, 0);
  const invested = 40 * 62 + 1 + 6 * 380 + 1 + 8 * 250 + 1;
  const withdrawn = 10 * 68 - 1;
  assert((await box.getByTestId("portfolio-value").innerText()) === usd(value).replace("+", ""), `value ${await box.getByTestId("portfolio-value").innerText()} vs ${usd(value)}`);
  assert((await box.getByTestId("portfolio-result").innerText()) === usd(value + withdrawn - invested), `result ${await box.getByTestId("portfolio-result").innerText()} vs ${usd(value + withdrawn - invested)}`);
  // Same money: each trade's dollars in or out of the fund at that day's close (or the last before it).
  for (const b of ["SPY", "QQQ"]) {
    const close = (d) => data[b].filter((c) => c.time <= d).at(-1).close;
    let units = 0;
    for (const t of trades) units += (t.side === "buy" ? t.shares * t.price + t.fees : -(t.shares * t.price - t.fees)) / close(t.date);
    const expected = units * data.quotes[b].price + withdrawn - invested;
    const shown = await box.getByTestId(`bench-${b}`).innerText();
    assert(shown === usd(expected), `${b}: ${shown} vs ${usd(expected)}`);
  }
  await box.getByText(/^Prices from simulated data \(demo\); SPY and QQQ at their daily closes on the days you traded;/).waitFor();
  // Allocation: by position, the largest named; by industry from the SEC sample.
  const top = Object.entries(held).map(([k, n]) => [k, n * data.quotes[k].price]).sort((a, b) => b[1] - a[1])[0];
  await box.getByTestId("largest").getByText(new RegExp(`^Largest position: ${top[0]}, `)).waitFor();
  assert((await box.getByTestId("allocation").locator("li").count()) === 3, "three slices");
  await box.getByRole("button", { name: "Industry", exact: true }).click();
  await box.getByTestId("allocation").getByText("Beverages").waitFor();
  await box.getByTestId("allocation").getByText("Services-Prepackaged Software").waitFor();
  await box.getByText("Show the data as a table").click();
  await box.getByRole("region", { name: "Allocation" }).getByRole("rowheader", { name: "National Commercial Banks" }).waitFor();
  await axe(p);
  // Phones: nothing wider than the screen.
  await p.setViewportSize({ width: 320, height: 800 });
  await p.waitForTimeout(300);
  const over = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert(over <= 0, `scrolls sideways by ${over}px at 320`);
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();
});

// ---- Portfolio risk (/portfolio) ----------------------------------------------------------------

/** The same days and maths the page uses, worked out here from /api/history: equal or given weights, constant over the window. */
const riskFromCloses = (series, weights, years) => {
  const maps = series.map((s) => new Map(s.map((d) => [d.time, d.close])));
  const common = series[0].map((d) => d.time).filter((t) => maps.every((m) => m.has(t)));
  const last = common.at(-1);
  const [y, m, d] = last.split("-").map(Number);
  const back = new Date(Date.UTC(y - years, m - 1, d));
  if (back.getUTCMonth() !== m - 1) back.setUTCDate(0);
  const from = back.toISOString().slice(0, 10);
  const days = common.filter((t) => t >= from);
  const closes = maps.map((mp) => days.map((t) => mp.get(t)));
  const rp = days.slice(1).map((_, i) => closes.reduce((s, c, k) => s + weights[k] * (c[i + 1] / c[i] - 1), 0));
  const mean = rp.reduce((a, b) => a + b, 0) / rp.length;
  const vol = Math.sqrt(rp.reduce((s, r) => s + (r - mean) ** 2, 0) / (rp.length - 1)) * Math.sqrt(252);
  let g = 1;
  let peak = 1;
  let depth = 0;
  for (const r of rp) {
    g *= 1 + r;
    peak = Math.max(peak, g);
    depth = Math.max(depth, 1 - g / peak);
  }
  return { vol, depth, days, from, last, lastClose: closes.map((c) => c.at(-1)) };
};
const fixedPct = (v, sign = false) => {
  const s = Math.abs(v * 100).toFixed(1);
  return s === "0.0" ? s + "%" : `${v < 0 ? "−" : sign ? "+" : ""}${s}%`;
};

await test("portfolio risk: your followed list at equal weights; volatility and worst fall worked out again here from the same daily closes; look-back in the address; the year ahead by keyboard; phones from 320 px", async () => {
  const p = await page({ lang: "en", watchlist: ["MSFT", "KO", "JPM"], user: newUser() });
  await p.goto(base + "/portfolio?basis=followed&years=1");
  const report = p.getByTestId("risk-report");
  await report.waitFor();
  const series = await p.evaluate(async () => Promise.all(["MSFT", "KO", "JPM"].map(async (s) => (await (await fetch(`/api/history/${s}`)).json()).data.days)));
  const want = riskFromCloses(series, [1 / 3, 1 / 3, 1 / 3], 1);
  assert((await p.getByTestId("risk-volatility").innerText()) === fixedPct(want.vol), `volatility ${await p.getByTestId("risk-volatility").innerText()} vs ${fixedPct(want.vol)}`);
  assert((await p.getByTestId("risk-drawdown").innerText()) === fixedPct(-want.depth), `worst fall ${await p.getByTestId("risk-drawdown").innerText()} vs ${fixedPct(-want.depth)}`);
  // Equal weights, every holding listed with its share of risk; an equal-weight list has no record of its own.
  const rows = p.getByTestId("risk-holding");
  assert((await rows.count()) === 3, "three holdings");
  for (const t of await rows.allInnerTexts()) assert(t.includes("33.3%"), `weight: ${t}`);
  assert((await p.getByTestId("risk-twr").count()) === 0, "a followed list has no record");
  // Correlations: a heat map for the eye and the figures in a table behind it.
  await p.getByTestId("corr-heat").waitFor();
  await p.getByTestId("corr-alike").waitFor();
  await p.getByTestId("losses-10").waitFor();
  // The year ahead: arrows move the readout a month at a time, from month 12.
  const readout = p.getByTestId("mc-readout");
  assert((await readout.innerText()).startsWith("Month 12:"), `readout ${await readout.innerText()}`);
  await p.getByTestId("mc-chart").focus();
  await p.keyboard.press("ArrowLeft");
  await until(async () => (await readout.innerText()).startsWith("Month 11:"), async () => `after ←: ${await readout.innerText()}`);
  await p.keyboard.press("Home");
  await until(async () => (await readout.innerText()).startsWith("Today"), async () => `after Home: ${await readout.innerText()}`);
  // The page's own shortcuts stay out of the chart's way.
  assert(new URL(p.url()).pathname === "/portfolio", `a shortcut fired: ${p.url()}`);
  await p.getByRole("button", { name: "> 10%", exact: true }).click();
  await until(async () => /down more than 10%/.test(await p.getByTestId("mc-chance").innerText()), "loss chance didn't change");
  await axe(p);
  // Five years: in the address, and kept on reload.
  await p.getByRole("button", { name: "5Y", exact: true }).click();
  await p.waitForURL(/years=5/);
  await p.reload();
  await report.waitFor();
  assert((await p.getByRole("button", { name: "5Y", exact: true }).getAttribute("aria-pressed")) === "true", "5Y not kept");
  const five = riskFromCloses(series, [1 / 3, 1 / 3, 1 / 3], 5);
  assert((await p.getByTestId("risk-volatility").innerText()) === fixedPct(five.vol), `5-year volatility ${await p.getByTestId("risk-volatility").innerText()} vs ${fixedPct(five.vol)}`);
  // Phones: nothing scrolls sideways at 320 px (the losses table scrolls inside its own region).
  await p.setViewportSize({ width: 320, height: 800 });
  await p.waitForTimeout(200);
  const wide = await p.evaluate(() => document.documentElement.scrollWidth);
  assert(wide <= 320, `page is ${wide} px wide at 320`);
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();
});

await test("portfolio risk: your holdings weighted by value at the last close, and your record against SPY over the same days; with nothing held, an offer to try the followed list", async () => {
  const p = await page({ lang: "en", watchlist: ["NVDA", "ORCL"], user: newUser(), theme: "dark", colorScheme: "dark" });
  await p.goto(base + "/portfolio");
  const empty = p.getByTestId("risk-empty");
  await empty.getByText("You hold nothing right now.").waitFor();
  await empty.getByRole("button", { name: "Try your followed list" }).click();
  await p.waitForURL(/basis=followed/);
  await p.getByTestId("risk-report").waitFor();
  assert((await p.getByTestId("risk-holding").count()) === 2, "the followed list's two");

  const trades = [
    { symbol: "KO", side: "buy", date: "2025-03-03", shares: 40, price: 62, fees: 1 },
    { symbol: "MSFT", side: "buy", date: "2025-04-07", shares: 6, price: 380, fees: 1 },
    { symbol: "KO", side: "sell", date: "2025-09-15", shares: 10, price: 68, fees: 1 },
  ];
  await p.evaluate(async (list) => {
    for (const t of list) await fetch("/api/trades", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(t) });
  }, trades);
  await p.goto(base + "/portfolio?years=1");
  await p.getByTestId("risk-report").waitFor();
  const data = await p.evaluate(async () => {
    const h = async (s) => (await (await fetch(`/api/history/${s}`)).json()).data.days;
    return { KO: await h("KO"), MSFT: await h("MSFT"), SPY: await h("SPY") };
  });
  // 30 KO and 6 MSFT, valued at the last shared close.
  const w = riskFromCloses([data.KO, data.MSFT], [0.5, 0.5], 1);
  const value = { KO: 30 * w.lastClose[0], MSFT: 6 * w.lastClose[1] };
  const total = value.KO + value.MSFT;
  const rows = Object.fromEntries((await p.getByTestId("risk-holding").allInnerTexts()).map((t) => [t.split(/\s/)[0], t]));
  for (const s of ["KO", "MSFT"]) assert(rows[s]?.includes(fixedPct(value[s] / total)), `${s} weight: ${rows[s]} vs ${fixedPct(value[s] / total)}`);
  const want = riskFromCloses([data.KO, data.MSFT], [value.KO / total, value.MSFT / total], 1);
  assert((await p.getByTestId("risk-volatility").innerText()) === fixedPct(want.vol), `volatility ${await p.getByTestId("risk-volatility").innerText()} vs ${fixedPct(want.vol)}`);
  // Every trade is before the look-back: the record is what you held, from the close before it starts.
  const spyDays = data.SPY.map((d) => d.time).filter((t) => t <= want.last);
  const i0 = spyDays.findIndex((t) => t >= want.from);
  const baseDay = spyDays[i0 - 1];
  const at = (s, day) => data[s].filter((c) => c.time <= day).at(-1).close;
  const record = (30 * at("KO", want.last) + 6 * at("MSFT", want.last)) / (30 * at("KO", baseDay) + 6 * at("MSFT", baseDay)) - 1;
  const spy = at("SPY", want.last) / at("SPY", baseDay) - 1;
  const twr = p.getByTestId("risk-twr");
  assert((await p.getByTestId("twr-yours").innerText()) === fixedPct(record, true), `record ${await p.getByTestId("twr-yours").innerText()} vs ${fixedPct(record, true)}`);
  assert((await twr.innerText()).includes(fixedPct(spy, true)), `SPY ${fixedPct(spy, true)} not in: ${await twr.innerText()}`);
  await axe(p);
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();
});

// ---- Options lab (/options) ---------------------------------------------------------------------

/** The cumulative normal (Abramowitz and Stegun 26.2.17, error below 7.5e-8): enough to check a premium to the cent. */
const normCdf = (x) => {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const poly = t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  const tail = (Math.exp((-x * x) / 2) / Math.sqrt(2 * Math.PI)) * poly;
  return x >= 0 ? 1 - tail : tail;
};
const bsPrice = (type, S, K, T, r, v, q = 0) => {
  const d1 = (Math.log(S / K) + (r - q + (v * v) / 2) * T) / (v * Math.sqrt(T));
  const d2 = d1 - v * Math.sqrt(T);
  return type === "call" ? S * Math.exp(-q * T) * normCdf(d1) - K * Math.exp(-r * T) * normCdf(d2) : K * Math.exp(-r * T) * normCdf(-d2) - S * Math.exp(-q * T) * normCdf(-d1);
};
/** The legs as the page shows them: side, type, quantity, strike and premium. */
async function labLegs(p) {
  const rows = p.getByTestId("leg");
  const out = [];
  for (let i = 0; i < (await rows.count()); i++) {
    const r = rows.nth(i);
    const [side, kind] = await r.locator("select").evaluateAll((s) => s.map((x) => x.value));
    const num = async (label) => Number((await r.getByLabel(label).inputValue()) || "NaN");
    out.push({ side, kind, quantity: await num(/^(Contracts|Shares|Contratos|Acciones)$/), strike: kind === "stock" ? 0 : await num(/^Strike$/), price: await num(/^(Premium|Prima|Entry|Entrada)/) });
  }
  return out;
}
/** Profit or loss at expiry, best and worst case and breakevens, worked out here from the legs. */
function atExpiry(legs) {
  const n = (l) => (l.side === "long" ? 1 : -1) * l.quantity * (l.kind === "stock" ? 1 : 100);
  const pnl = (s) => legs.reduce((t, l) => t + n(l) * ((l.kind === "stock" ? s : l.kind === "call" ? Math.max(0, s - l.strike) : Math.max(0, l.strike - s)) - l.price), 0);
  const xs = [0, ...[...new Set(legs.filter((l) => l.kind !== "stock").map((l) => l.strike))].sort((a, b) => a - b)];
  const ys = xs.map(pnl);
  const slope = legs.reduce((t, l) => t + (l.kind === "put" ? 0 : n(l)), 0);
  const be = [];
  for (let i = 0; i + 1 < xs.length; i++) if (Math.sign(ys[i]) * Math.sign(ys[i + 1]) < 0) be.push(xs[i] + ((xs[i + 1] - xs[i]) * ys[i]) / (ys[i] - ys[i + 1]));
  if (slope !== 0 && Math.sign(ys.at(-1)) !== Math.sign(slope)) be.push(xs.at(-1) - ys.at(-1) / slope);
  return { cost: legs.reduce((t, l) => t + n(l) * l.price, 0), gain: slope > 0 ? null : Math.max(...ys), loss: slope < 0 ? null : Math.min(...ys), be };
}
const money = (v) => `US$ ${Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const pnlText = (v) => `${Math.round(v * 100) === 0 ? "" : v > 0 ? "+" : "−"}${money(v)}`;

await test("options lab: an iron condor on MSFT from its price and past volatility; the rate typed (demo has none); cost, best and worst case and breakevens worked out again here; a premium of your own; the chart by keyboard; phones from 320 px", async () => {
  const p = await page({ lang: "en", user: newUser(), theme: "dark", colorScheme: "dark" });
  await p.goto(base + "/options?s=MSFT&t=iron-condor");
  await p.getByTestId("options-inputs").waitFor();
  await p.getByText("We don't have option quotes", { exact: false }).waitFor();
  // Demo mode has no Treasury rate: the page says so and waits for one.
  await p.getByText("No Treasury rate here (needs real prices)", { exact: false }).waitFor();
  await p.getByTestId("options-missing").getByText("a risk-free rate", { exact: false }).waitFor();
  assert((await p.getByTestId("leg").count()) === 4, "four legs");
  await p.getByLabel("Risk-free rate").fill("4.3");
  await p.getByTestId("options-results").waitFor();

  // Premiums are Black–Scholes prices from the inputs shown, to the cent.
  const spot = Number(await p.getByLabel("Stock price").inputValue());
  const vol = Number(await p.getByLabel("Volatility").inputValue()) / 100;
  const days = Number(await p.getByLabel("Days to expiry").inputValue());
  const legs = await labLegs(p);
  assert(legs.map((l) => `${l.side} ${l.kind}`).join() === "long put,short put,short call,long call", `legs ${JSON.stringify(legs)}`);
  for (const l of legs) {
    const want = bsPrice(l.kind, spot, l.strike, days / 365, 0.043, vol);
    assert(Math.abs(l.price - want) <= 0.0051, `${l.kind} ${l.strike}: ${l.price} vs ${want.toFixed(4)}`);
  }
  const want = atExpiry(legs);
  const text = async (id) => (await p.getByTestId(id).innerText()).trim();
  assert((await text("options-cost")) === money(want.cost), `cost ${await text("options-cost")} vs ${money(want.cost)}`);
  assert((await p.getByTestId("options-stats").innerText()).includes(want.cost < 0 ? "you receive" : "you pay"), "credit or debit");
  assert((await text("options-gain")) === pnlText(want.gain), `gain ${await text("options-gain")} vs ${pnlText(want.gain)}`);
  assert((await text("options-loss")) === pnlText(want.loss), `loss ${await text("options-loss")} vs ${pnlText(want.loss)}`);
  assert((await text("options-breakevens")) === want.be.map(money).join(" and "), `breakevens ${await text("options-breakevens")} vs ${want.be.map(money)}`);
  // The worst case sits on both sides of an iron condor.
  const lossMeta = await p.getByTestId("options-stats").innerText();
  assert(lossMeta.includes(`at ${money(legs[0].strike)} or below and at ${money(legs[3].strike)} or above`), `where: ${lossMeta}`);

  // A premium of your own replaces the model's, and the totals follow it.
  const call = p.getByTestId("leg").nth(2);
  await call.getByLabel(/^Premium/).fill("5");
  await call.getByText("Premium", { exact: true }).waitFor();
  const mine = atExpiry(await labLegs(p));
  await until(async () => (await text("options-cost")) === money(mine.cost), async () => `cost ${await text("options-cost")} vs ${money(mine.cost)}`);
  await p.getByRole("button", { name: "Use the model's premiums" }).click();
  await until(async () => (await text("options-cost")) === money(want.cost), "back to the model's");
  assert((await p.getByRole("button", { name: "Iron condor" }).getAttribute("aria-pressed")) === "false", "edited legs are no longer the template");

  // The chart: arrows and Home/End move the readout along the prices; a later day adds its line.
  const readout = p.getByTestId("payoff-readout");
  assert((await readout.innerText()).endsWith("today."), await readout.innerText());
  await p.getByTestId("payoff-chart").focus();
  const before = await readout.innerText();
  await p.keyboard.press("ArrowRight");
  await until(async () => (await readout.innerText()) !== before, "→ didn't move the readout");
  await p.keyboard.press("End");
  const end = await readout.innerText();
  await p.keyboard.press("Home");
  await until(async () => (await readout.innerText()) !== end, "Home didn't move the readout");
  assert(new URL(p.url()).pathname === "/options", "a shortcut fired");
  await p.getByTestId("options-day").fill("15");
  await until(async () => / on [A-Z][a-z]{2} \d/.test(await readout.innerText()), async () => `day 15: ${await readout.innerText()}`);
  await p.getByTestId("greeks-total").waitFor();
  await axe(p);
  await p.setViewportSize({ width: 320, height: 800 });
  await p.waitForTimeout(200);
  const wide = await p.evaluate(() => document.documentElement.scrollWidth);
  assert(wide <= 320, `page is ${wide} px wide at 320`);
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();
});

await test("options lab: without a company nothing is guessed (price and volatility typed); templates wait for a price; a bull call spread's breakeven is the low strike plus its cost; a leg without a strike is named; in Spanish", async () => {
  const p = await page({ lang: "es", user: newUser() });
  await p.goto(base + "/options");
  await p.getByTestId("legs-empty").waitFor();
  const spread = p.getByRole("button", { name: "Spread alcista con calls" });
  assert(await spread.isDisabled(), "a template without a price");
  await p.getByText("Escribe el precio de la acción para empezar", { exact: false }).waitFor();
  await p.getByLabel("Precio de la acción").fill("100");
  await spread.click();
  await p.waitForURL(/t=bull-call-spread/);
  await p.getByTestId("options-missing").getByText("una volatilidad", { exact: false }).waitFor();
  await p.getByLabel("Volatilidad").fill("25");
  await p.getByLabel("Tasa sin riesgo").fill("4");
  await p.getByTestId("options-results").waitFor();
  const legs = await labLegs(p);
  assert(legs.map((l) => l.strike).join() === "100,105", `strikes ${legs.map((l) => l.strike)}`);
  const want = atExpiry(legs);
  assert(Math.abs(want.be[0] - (100 + want.cost / 100)) < 1e-9, "breakeven = low strike + cost per share");
  assert((await p.getByTestId("options-breakevens").innerText()).trim() === money(want.be[0]), `breakeven ${await p.getByTestId("options-breakevens").innerText()}`);
  assert((await p.getByTestId("options-gain").innerText()).trim() === pnlText(want.gain), "best case");
  // A leg with no strike can't be priced: it's named, and the results wait.
  await p.getByRole("button", { name: "Añadir una pata" }).click();
  await p.getByTestId("leg").nth(2).getByLabel("Strike").fill("");
  await p.getByText("Cada pata necesita una cantidad, y cada opción un strike.").waitFor();
  assert((await p.getByTestId("options-results").count()) === 0, "results with a leg it can't price");
  await p.getByRole("button", { name: "Quitar la pata 3" }).click();
  await p.getByTestId("options-results").waitFor();
  // A call switched to stock becomes its 100 shares.
  await p.getByTestId("leg").first().locator("select").nth(1).selectOption("stock");
  assert((await p.getByTestId("leg").first().getByLabel("Acciones", { exact: true }).inputValue()) === "100", "100 shares");
  await axe(p);
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();
});

await test("backtester: a moving-average rule on the funds, SPY's line worked out again here; settings in the address, refused values explained, costs, the chart by keyboard, trades and a walk-forward test out of sample", async () => {
  const p = await page({ lang: "en", user: newUser(), theme: "dark", colorScheme: "dark" });
  await p.goto(base + "/backtest?u=funds");
  await p.getByTestId("bt-results").waitFor({ timeout: 30_000 });
  await p.getByText("Today's list, tested on the past").waitFor();
  assert((await p.getByText("Past results don't predict future results.").count()) >= 3, "the warning beside each result");

  // The same prices the page tested, read here: SPY bought at the close of the rule's first decision (day 200).
  const r = await p.context().request.get(`${base}/api/backtest/prices?u=funds`);
  const { data } = await r.json();
  const from = 200;
  const to = data.dates.length - 1;
  const fmt = (iso) => new Intl.DateTimeFormat("en-US", { dateStyle: "medium" }).format(new Date(iso + "T00:00:00"));
  const period = await p.getByTestId("bt-period").innerText();
  assert(period === `${fmt(data.dates[from])} to ${fmt(data.dates[to])} · ${data.companies.length} companies`, `period ${period}`);
  const years = (Date.parse(data.dates[to]) - Date.parse(data.dates[from])) / (365.25 * 86_400_000);
  const spyCagr = (data.spy[to] / data.spy[from]) ** (1 / years) - 1;
  const stats = await p.getByTestId("bt-stats").innerText();
  const shown = Number(/SPY held, a year: ([+−-]?[\d.]+)%/.exec(stats)[1].replace("−", "-"));
  assert(Math.abs(shown - spyCagr * 100) <= 0.051, `SPY a year ${shown} vs ${(spyCagr * 100).toFixed(3)}`);

  // The trade list: 20 rows, then all of them.
  const trades = Number((await p.getByTestId("bt-trade-count").innerText()).replace(/,/g, ""));
  const rows = p.getByTestId("bt-trades").locator("tbody tr");
  assert((await rows.count()) === Math.min(20, trades), `rows ${await rows.count()} of ${trades}`);
  if (trades > 20) {
    await p.getByTestId("bt-trades-all").click();
    await until(async () => (await rows.count()) === trades, "all trades");
  }

  // The chart: arrows and Home/End move the readout; no shortcut fires.
  const readout = p.getByTestId("bt-readout");
  assert((await readout.innerText()).startsWith(fmt(data.dates[to])), await readout.innerText());
  await p.getByTestId("bt-equity").focus();
  await p.keyboard.press("Home");
  await until(async () => (await readout.innerText()).startsWith(fmt(data.dates[from])), async () => `Home: ${await readout.innerText()}`);
  await p.keyboard.press("ArrowRight");
  await until(async () => (await readout.innerText()).startsWith(fmt(data.dates[from + 1])), "→ a day");
  assert(new URL(p.url()).pathname === "/backtest", "a shortcut fired");

  // A refused value is explained and not applied; a pair that can't go together is named.
  const fast = p.getByLabel("Fast average (days)");
  await fast.fill("1");
  await p.getByTestId("bt-invalid-fast").getByText("Use 2 to 250, whole numbers.", { exact: false }).waitFor();
  assert(!new URL(p.url()).searchParams.has("fast"), "a refused value reached the address");
  await fast.fill("200");
  await p.getByTestId("bt-problem").getByText("The fast average needs fewer days than the slow one.").waitFor();
  await fast.fill("20");
  await until(() => new URL(p.url()).searchParams.get("fast") === "20", "fast=20 in the address");
  await p.getByTestId("bt-problem").waitFor({ state: "detached" });

  // Costs are on by default; with none, nothing is paid.
  assert(/Commissions paid: US\$ [1-9]/.test(await p.getByTestId("bt-results").innerText()), "costs on by default");
  await p.getByLabel("Commission per trade ($)").fill("0");
  await p.getByLabel("Slippage (bp)").fill("0");
  await until(async () => (await p.getByTestId("bt-results").innerText()).includes("Commissions paid: US$ 0.00."), "no costs");
  const q = new URL(p.url()).searchParams;
  assert(q.get("fee") === "0" && q.get("slip") === "0" && q.get("u") === "funds", `address ${p.url()}`);

  // Momentum: the top 3 by 12-month return, rebalanced monthly; the address keeps it, and a reload starts from it.
  await p.getByRole("button", { name: "Momentum", exact: true }).click();
  await p.getByLabel("Hold the top").fill("3");
  await until(() => new URL(p.url()).searchParams.get("r") === "momentum" && new URL(p.url()).searchParams.get("top") === "3", async () => `address ${p.url()}`);
  await p.getByTestId("bt-how").getByText("holds the 3 companies with the best return over the past 12 months", { exact: false }).waitFor();
  await p.reload();
  await p.getByTestId("bt-results").waitFor({ timeout: 30_000 });
  assert((await p.getByRole("button", { name: "Momentum", exact: true }).getAttribute("aria-pressed")) === "true", "momentum after a reload");
  assert((await p.getByLabel("Hold the top").inputValue()) === "3", "top 3 after a reload");

  // Back to moving averages for the walk-forward: windows of 504 days chosen, 126 traded, from day 200.
  await p.getByRole("button", { name: "Moving averages", exact: true }).click();
  await p.getByTestId("bt-wf-run").click();
  await p.getByTestId("bt-wf-result").waitFor({ timeout: 30_000 });
  let windows = 0;
  for (let s = 200; ; s += 126) {
    const outFrom = s + 504;
    const outTo = Math.min(outFrom + 125, data.dates.length - 1);
    if (outTo - outFrom + 1 < 21) break;
    windows++;
    if (outTo === data.dates.length - 1) break;
  }
  const table = p.getByRole("region", { name: "Walk-forward windows" });
  assert((await table.locator("tbody tr").count()) === windows, `windows ${await table.locator("tbody tr").count()} vs ${windows}`);
  const wf = await p.getByTestId("bt-wf-result").innerText();
  assert(wf.includes("In sample, for contrast") && wf.includes(`${fmt(data.dates[200 + 504])} to `), `out of sample starts after the first choice: ${wf.slice(0, 200)}`);
  await axe(p);
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();
});

await test("backtester: your companies on a phone in Spanish from 320 px; no companies or saved screens say what to do; a saved screen tests its first companies", async () => {
  const p = await page({ lang: "es", width: 320, height: 760, touch: true, user: newUser(), watchlist: ["MSFT", "KO", "JPM"] });
  await p.goto(base + "/backtest");
  await p.getByTestId("bt-results").waitFor({ timeout: 30_000 });
  assert((await p.getByTestId("bt-period").innerText()).endsWith("· 3 empresas"), await p.getByTestId("bt-period").innerText());
  await p.getByText("Estas empresas se eligieron hoy", { exact: false }).waitFor();
  await p.getByText("Los resultados pasados no predicen los futuros.").first().waitFor();
  await p.getByRole("button", { name: "Momento", exact: true }).click();
  await p.getByTestId("bt-results").waitFor();
  await axe(p);
  const wide = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert(wide <= 0, `the page scrolls ${wide} px sideways at 320`);

  // No saved screens: the way to make one.
  await p.getByRole("button", { name: "Un filtro guardado" }).click();
  await p.getByTestId("bt-empty").getByText("Aún no tienes filtros guardados", { exact: false }).waitFor();
  await p.getByTestId("bt-empty").getByRole("link", { name: "Abrir el buscador" }).waitFor();
  // With one, its first companies (all 48 matches in the sample, under the 50 cap).
  await p.evaluate(() => localStorage.setItem("iep:screens", JSON.stringify([{ name: "Todo", query: "" }])));
  await p.reload();
  await until(() => new URL(p.url()).searchParams.get("u") === "screen", "the screen universe in the address");
  await p.getByTestId("bt-results").waitFor({ timeout: 30_000 });
  assert((await p.getByTestId("bt-screen").inputValue()) === "Todo", "the saved screen picked");
  assert(/· (4\d|50) empresas$/.test(await p.getByTestId("bt-period").innerText()), await p.getByTestId("bt-period").innerText());
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();

  // Nothing followed, held or researched: say so, and offer the funds.
  const e = await page({ lang: "en", user: newUser() });
  await e.goto(base + "/backtest");
  await e.getByTestId("bt-empty").getByText("Follow, hold or research a company", { exact: false }).waitFor();
  await e.getByTestId("bt-empty").getByRole("button", { name: "Funds" }).click();
  await until(() => new URL(e.url()).searchParams.get("u") === "funds", "funds in the address");
  await e.getByTestId("bt-results").waitFor({ timeout: 30_000 });
  assert(e.errors.length === 0, e.errors.join(" | "));
  await e.context().close();
});

await test("crypto: Bitcoin found by name; its page has the price, our chart and its year over 365 days worked out again, no company tabs and why, no earnings call; followed, it's on the hub as crypto and the backtester names it", async () => {
  const p = await page({ lang: "en", user: newUser(), theme: "dark", colorScheme: "dark" });
  const asked = [];
  p.on("request", (r) => asked.push(new URL(r.url()).pathname));
  await p.goto(base + "/");
  const box = searchBox(p).first();
  await box.pressSequentially("bitcoin");
  await p.getByRole("option", { name: /Bitcoin/ }).waitFor();
  await box.press("Enter");
  await p.waitForURL(/\/stock\/BTCUSD/);
  await p.getByRole("heading", { level: 1, name: "Bitcoin" }).waitFor();
  await p.getByText("Cryptocurrency", { exact: true }).waitFor();
  // Two tabs: no company behind a coin, and the page says so.
  const tabs = await p.getByRole("tab").allInnerTexts();
  assert(tabs.join() === "Overview,My research", `tabs ${tabs}`);
  await p.getByTestId("coin-no-fundamentals").getByText("isn't a company", { exact: false }).waitFor();

  // The year from the same daily prices, weekends included: the close on or before 365 days back, and √365.
  const r = await p.context().request.get(`${base}/api/history/BTCUSD`);
  const { data } = await r.json();
  assert(data.days.some((d) => new Date(d.time + "T00:00:00Z").getUTCDay() === 6), "no Saturday bars");
  const days = data.days;
  const last = days.at(-1);
  const back = new Date(Date.parse(last.time) - 365 * 86_400_000).toISOString().slice(0, 10);
  const k = days.findLastIndex((d) => d.time <= back);
  const year = days.slice(k);
  const rs = year.slice(1).map((d, i) => d.close / year[i].close - 1);
  const mean = rs.reduce((s, x) => s + x, 0) / rs.length;
  const vol = Math.sqrt(rs.reduce((s, x) => s + (x - mean) ** 2, 0) / (rs.length - 1)) * Math.sqrt(365);
  const num = async (id) => Number((await p.getByTestId(id).innerText()).replace("−", "-").replace(/[+%,]/g, ""));
  await p.getByTestId("coin-figures").waitFor();
  assert(Math.abs((await num("coin-year")) - (last.close / year[0].close - 1) * 100) <= 0.051, `year ${await num("coin-year")}`);
  assert(Math.abs((await num("coin-volatility")) - vol * 100) <= 0.051, `volatility ${await num("coin-volatility")} vs ${(vol * 100).toFixed(2)}`);
  assert(!asked.some((x) => x.startsWith("/api/earnings")), "a coin asked for results dates");
  await axe(p);

  // Followed: on the hub, grouped as crypto; the backtester says why it isn't tested.
  await p.getByRole("button", { name: "Follow", exact: true }).click();
  await p.getByRole("button", { name: "Following", exact: true }).waitFor();
  await p.goto(base + "/");
  await p.locator("[data-nav-item]", { hasText: "BTCUSD" }).first().waitFor();
  await p.goto(base + "/backtest");
  await p.getByTestId("bt-left-out").getByText("BTCUSD (a coin: it trades every day", { exact: false }).waitFor();
  await p.getByTestId("bt-empty").getByText("Follow, hold or research a company", { exact: false }).waitFor();
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();

  // Ether on a phone, in Spanish, from 320 px.
  const m = await page({ lang: "es", width: 320, height: 760, touch: true });
  await m.goto(base + "/stock/ETHUSD");
  await m.getByRole("heading", { level: 1, name: "Ether" }).waitFor();
  await m.getByText("Criptomoneda", { exact: true }).waitFor();
  assert((await m.getByRole("tab").allInnerTexts()).join() === "Resumen,Mi análisis", "phone tabs");
  await m.getByTestId("coin-figures").waitFor();
  await m.getByTestId("coin-no-fundamentals").getByText("no es una empresa", { exact: false }).waitFor();
  await axe(m);
  const wide = await m.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert(wide <= 0, `the page scrolls ${wide} px sideways at 320`);
  assert(m.errors.length === 0, m.errors.join(" | "));
  await m.context().close();
});

await test("institutions: a company's 13F holders on the SEC sample, the quarter and its 45-day lag first; each holder's part worked out again from the shares; reached from the Filings tab; outside the sample said so; 320 px in Spanish", async () => {
  const p = await page({ lang: "en", theme: "dark", colorScheme: "dark", secSample: true });
  await p.goto(base + "/stock/KO?tab=filings");
  const view = p.getByRole("button", { name: "Institutions", exact: true });
  await until(async () => {
    if ((await view.getAttribute("aria-pressed")) !== "true") await view.click();
    return (await view.getAttribute("aria-pressed")) === "true";
  }, "Institutions never opened");
  await p.waitForURL(/view=institutions/);
  const rows = p.getByTestId("inst-top").locator("tr");
  await rows.first().waitFor();
  await p.getByTestId("inst-quarter").getByText("(45 days)", { exact: false }).waitFor();

  // The page shows what the API answers, and each holder's part is its shares over all 13F shares.
  const r = await p.context().request.get(`${base}/api/sec/institutions/KO`);
  const { data } = await r.json();
  assert(data.kind === "report" && data.quarter.due > data.quarter.period, `answer ${data.kind}`);
  const o = data.ownership;
  const n = (s) => Number(s.replace(/[,%]/g, ""));
  assert(n(await p.getByTestId("inst-holders").innerText()) === o.holders, "holders");
  assert((await rows.count()) === o.top.length && o.top.length === 10, `rows ${await rows.count()}`);
  const total = o.shares;
  for (let i = 0; i < 3; i++) {
    const cells = await rows.nth(i).locator("td").allInnerTexts();
    assert(n(cells[0]) === o.top[i].shares, `shares row ${i}`);
    assert(Math.abs(n(cells[1]) - (o.top[i].shares / total) * 100) <= 0.051, `part row ${i}: ${cells[1]}`);
    if (o.top[i].previous === 0) assert(cells[2] === "New", `change row ${i}`);
  }
  // Holders rank by shares.
  assert(o.top.every((t, i) => i === 0 || o.top[i - 1].shares >= t.shares), "ranked");
  await p.getByTestId("institutions").getByText("How it's calculated").click();
  await p.getByText("can count the same shares twice", { exact: false }).waitFor();
  await axe(p);

  // A company outside the demo's sample.
  await p.goto(base + "/stock/TSLA?tab=filings&view=institutions");
  await p.getByTestId("institutions").getByText("Not in the demo's SEC sample", { exact: false }).waitFor();
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();

  const m = await page({ lang: "es", width: 320, height: 760, touch: true, secSample: true });
  await m.goto(base + "/stock/NVDA?tab=filings&view=institutions");
  await m.getByTestId("inst-top").locator("tr").first().waitFor();
  await m.getByTestId("inst-quarter").getByText("(45 días)", { exact: false }).waitFor();
  await axe(m);
  const wide = await m.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert(wide <= 0, `the page scrolls ${wide} px sideways at 320`);
  assert(m.errors.length === 0, m.errors.join(" | "));
  await m.context().close();
});

await test("trading canvas: a template, linked windows, notes and a plan written on the canvas land in the company's notebook, a window moved by keyboard and by drag, close and undo, maximize, saved across reloads; a sheet on phones", async () => {
  const p = await page({ lang: "en" });
  await p.route(/\/api\/search\?q=/, (r) => {
    const q = new URL(r.request().url()).searchParams.get("q").toUpperCase();
    r.fulfill(json([{ symbol: q, name: `${q} Corp.` }]));
  });
  await p.goto(base + "/canvas");
  await p.getByRole("heading", { level: 1, name: "Trading Canvas" }).waitFor();
  await axe(p);
  // Start: the company and a template. There's no default company: nothing to create until one is picked.
  const start = p.getByRole("main");
  await p.getByTestId("start-symbol").getByText("None yet").waitFor();
  await p.getByText("Choose a company first.").waitFor();
  assert(await p.getByRole("button", { name: "Create canvas" }).isDisabled(), "a template canvas was offered without a company");
  await searchInside(start, "MSFT");
  await p.getByTestId("start-symbol").getByText("MSFT").waitFor();
  await p.getByRole("radio", { name: /Technical desk/ }).click();
  await p.getByRole("button", { name: "Create canvas" }).click();
  await p.waitForURL(/\/canvas\?c=c-/);
  const windows = p.locator("[data-window]");
  await p.getByRole("button", { name: /Switch canvas: MSFT: Technical desk/ }).waitFor();
  assert((await windows.count()) === 5, `windows ${await windows.count()}`);
  // Linked windows follow one company.
  await windows.first().getByRole("button", { name: /Change this window's company: MSFT/ }).click();
  await searchInside(windows.first(), "NVDA");
  await p.waitForFunction(() => [...document.querySelectorAll("[data-window] button")].filter((b) => /company: NVDA$/.test(b.getAttribute("aria-label") ?? "")).length === 5);
  // Notes, from the menu: they follow the group's company and are saved in its notebook.
  await p.getByRole("button", { name: "Add window" }).click();
  await p.getByRole("dialog", { name: "Add a window" }).getByRole("button", { name: /^Notes/ }).click();
  const note = p.locator("[data-window]").filter({ has: p.getByLabel("New note") });
  await note.getByRole("button", { name: /company: NVDA$/ }).waitFor();
  await note.getByText("No notes yet.").waitFor();
  await note.getByLabel("New note").fill("Breakout above the 200-day average.");
  await note.getByRole("button", { name: "Add note" }).click();
  await note.getByRole("listitem").getByText("Breakout above the 200-day average.").waitFor();
  assert((await note.getByLabel("New note").inputValue()) === "", "the box empties once saved");
  // Moved with the keyboard from its title…
  const left = async () => Number((await note.getAttribute("style")).match(/left: (-?\d+)px/)[1]);
  const x0 = await left();
  await note.getByRole("button", { name: /^Notes\. Move the window/ }).focus();
  await p.keyboard.press("ArrowRight");
  await p.keyboard.press("ArrowRight");
  assert((await left()) === x0 + 16, `keyboard move ${x0} → ${await left()}`);
  // …and by dragging its title bar (the canvas zoom scales the distance).
  const handle = note.getByRole("button", { name: /^Notes\. Move the window/ });
  const box = await handle.boundingBox();
  await p.mouse.move(box.x + 20, box.y + box.height / 2);
  await p.mouse.down();
  await p.mouse.move(box.x + 120, box.y + box.height / 2, { steps: 6 });
  await p.mouse.up();
  assert((await left()) > x0 + 60, `drag ${x0} → ${await left()}`);
  // Close and undo.
  await note.getByRole("button", { name: "Close window" }).click();
  await p.getByText("Window closed.").waitFor();
  assert((await windows.count()) === 5, "note not closed");
  await p.getByRole("button", { name: "Undo" }).click();
  await p.getByLabel("New note").waitFor();
  // Maximize and back with Escape.
  await note.getByRole("button", { name: "Maximize" }).click();
  await note.getByRole("button", { name: "Restore" }).waitFor();
  await p.keyboard.press("Escape");
  await note.getByRole("button", { name: "Maximize" }).waitFor();
  // Zoom from the toolbar.
  await p.getByRole("button", { name: "Zoom in" }).click();
  await p.getByRole("button", { name: /Back to 100% \(\d+ %\)/ }).waitFor();
  await p.getByRole("button", { name: "Fit all" }).click();
  await axe(p);
  // Everything is still there after a reload.
  await p.waitForTimeout(700); // saved half a second after the last change
  await p.reload();
  await p.getByRole("button", { name: /Switch canvas: MSFT: Technical desk/ }).waitFor();
  assert((await p.locator("[data-window]").count()) === 6, "windows after reload");
  await p.locator("[data-window]").getByRole("listitem").getByText("Breakout above the 200-day average.").waitFor();
  assert((await p.locator("[data-window] button[aria-label$='company: NVDA']").count()) === 6, "linked symbol after reload (the notes too)");
  // The plan, written in its window: an empty notebook opens on the form.
  await p.getByRole("button", { name: "Add window" }).click();
  await p.getByRole("dialog", { name: "Add a window" }).getByRole("button", { name: /^My plan/ }).click();
  const plan = p.locator("[data-window]").filter({ has: p.getByRole("button", { name: /^My plan\. Move the window/ }) });
  await plan.getByText("No plan for NVDA yet.").waitFor();
  await plan.getByLabel("Thesis").fill("Data-center demand keeps growing.");
  await plan.getByLabel("Fair value").fill("150");
  await plan.getByRole("button", { name: "Save" }).click();
  await plan.getByRole("button", { name: "Edit" }).waitFor();
  await plan.getByText("Data-center demand keeps growing.").waitFor();
  await axe(p);
  // Both are in the company's notebook, on its page.
  await p.goto(base + "/stock/NVDA?tab=research");
  await p.getByTestId("fair-value-line").getByText("Your fair value: $150.00").waitFor();
  await p.getByText("Breakout above the 200-day average.").waitFor();
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();

  // On a phone the add menu is a sheet and nothing scrolls sideways. The first company you follow is the default.
  const m = await page({ lang: "en", width: 390, height: 844, touch: true, watchlist: ["KO"] });
  await m.goto(base + "/canvas");
  await m.getByTestId("start-symbol").getByText("KO").waitFor();
  await m.getByRole("button", { name: "Create canvas" }).click();
  await m.waitForURL(/\/canvas\?c=c-/);
  await m.getByRole("button", { name: "Add window" }).tap();
  const sheet = m.getByRole("dialog", { name: "Add a window" });
  await sheet.waitFor();
  const sb = await sheet.boundingBox();
  assert(sb.x <= 1 && Math.abs(sb.x + sb.width - 390) <= 1, `sheet ${JSON.stringify(sb)}`);
  assert((await m.evaluate(() => document.documentElement.scrollWidth)) <= 390, "horizontal scroll");
  await m.context().close();
});

/** Types in the search field inside `scope` and picks the first suggestion. */
async function searchInside(scope, text) {
  const box = scope.getByRole("combobox").first();
  await box.fill(text);
  await scope.page().getByRole("option", { name: new RegExp(text) }).first().click();
}

await test("stats: the admin funnel counts first-party events (here, the demo's local user)", async () => {
  const p = await page({ lang: "en" });
  // A visit is recorded on arrival (once per device and day).
  const recorded = p.waitForResponse((r) => r.url().endsWith("/api/events") && r.request().method() === "POST");
  await p.goto(base + "/");
  await recorded;
  // Following a stock is recorded too (never which one): the path from following to your own value starts there.
  await p.goto(base + "/stock/PEP");
  const followed = p.waitForResponse((r) => r.url().endsWith("/api/events") && r.request().postData()?.includes("company_followed"));
  await p.getByRole("button", { name: "Follow", exact: true }).click();
  assert(!(await followed).request().postData().includes("PEP"), "an event named the ticker");
  await p.goto(base + "/stats");
  await p.getByRole("heading", { name: "How IEP is used" }).waitFor();
  const funnelBox = p.getByTestId("stats-funnel");
  await funnelBox.getByText("Came in").waitFor();
  await funnelBox.getByText("Added what they own").waitFor();
  const path = p.getByTestId("stats-path");
  await path.getByText("Followed a stock").waitFor();
  assert(Number(await path.locator("li").first().locator(".num").innerText()) >= 1, "the follow was counted");
  await path.getByText("…then set a fair value on the home page").waitFor();
  await axe(p);
  await p.context().close();
});

await test("error tracking: an uncaught error in the browser reaches /stats as its route's pattern with the ticker and amounts taken out; the endpoint refuses other sites and junk; provider failures have their own table", async () => {
  const p = await page({ lang: "en" });
  await p.goto(base + "/stock/MSFT");
  await p.getByRole("tab", { name: "Overview" }).waitFor();
  const stamp = Date.now().toString(36).replace(/\d/g, "");
  const sent = p.waitForResponse((r) => r.url().endsWith("/api/errors") && r.request().method() === "POST");
  await p.evaluate((word) => setTimeout(() => { throw new TypeError(`Boom ${word} for MSFT at $430.25 from "Microsoft" via https://example.com/x?symbol=MSFT`); }), stamp);
  const body = (await sent).request().postData();
  assert(!/MSFT|430|Microsoft|example\.com/.test(body), `the report carried data: ${body}`);
  assert(JSON.parse(body).route === "/stock/[symbol]", body);
  // The endpoint takes reports from this site only, and only in the expected shape.
  const post = (data, headers = {}) => p.context().request.post(base + "/api/errors", { data, headers });
  assert((await post({ kind: "error", route: "/", message: "x" }, { origin: "https://elsewhere.example" })).status() === 403, "another site's report was taken");
  assert((await post({ kind: "request", route: "/", message: "x" })).status() === 400, "a browser claimed a server error");
  assert((await post({ nonsense: true })).status() === 400, "junk was taken");
  await p.goto(base + "/stats");
  const box = p.locator("#errors");
  await box.getByRole("heading", { name: "Errors today" }).waitFor();
  const row = box.getByTestId("error-row").filter({ hasText: `Boom ${stamp} for <symbol> at <n> from <text> via <url>` });
  await row.waitFor();
  await row.getByText("/stock/[symbol]").waitFor();
  await row.getByText("TypeError:", { exact: false }).waitFor();
  // The demo calls no provider: the table says so rather than showing nothing.
  await box.getByText("No failed provider requests today.").waitFor();
  await axe(p);
  await p.context().close();
});

await test("research notebook: an edit from an outdated tab is refused, not silently overwritten", async () => {
  const a = await page({ lang: "en" });
  const b = await a.context().newPage();
  for (const p of [a, b]) {
    await p.goto(base + "/stock/PEP?tab=research");
    await p.getByLabel("Thesis", { exact: true }).waitFor();
  }
  const run = Date.now(); // the demo store lives as long as the server: make this run's text unique
  await b.getByLabel("Thesis", { exact: true }).fill(`Written in tab B ${run}`);
  await b.getByRole("button", { name: "Save" }).click();
  await b.getByText(/^Saved ·/).waitFor();
  await a.getByLabel("Thesis", { exact: true }).fill(`Written in tab A ${run}`);
  await a.getByRole("button", { name: "Save" }).click();
  await a.getByText(/changed on another device/).waitFor();
  assert((await a.getByLabel("Thesis", { exact: true }).inputValue()) === `Written in tab A ${run}`, "draft lost");
  await a.getByRole("button", { name: "Reload" }).waitFor();
  await a.context().close();
});

await test("live thesis: a stop and a condition raise alerts in the tab, on the home page and in the list; closing and reopening are recorded", async () => {
  const p = await page({ lang: "en", watchlist: ["JPM"] });
  await p.goto(base + "/stock/JPM?tab=research");
  // The demo store outlives a run: start from an empty notebook.
  await p.evaluate(() => fetch("/api/research/JPM", { method: "DELETE" }));
  await p.reload();
  await p.getByRole("heading", { name: "Your plan and alerts" }).waitFor();
  assert((await p.locator("#thesis-status").count()) === 0, "an empty status box is shown before there's anything to watch");
  await p.getByLabel("Stop", { exact: true }).fill("250"); // the demo price is $240: the stop is already hit
  // Before saving, the plan says what each level will do, and warns about a stop above the price.
  const preview = p.getByTestId("plan-preview");
  await preview.getByText(/Your stop is above the price: if you expect a rise, it counts as hit right away/).waitFor();
  await p.getByLabel("Fair value", { exact: true }).fill("200");
  await preview.getByText(/Fair value \$200\.00 · 16\.7% below the price: we'll tell you if the price falls to it/).waitFor();
  await p.getByLabel("Fair value", { exact: true }).fill("");
  await p.getByRole("button", { name: "Add condition" }).click();
  await p.getByLabel("Tell me if…").selectOption("move");
  await p.getByLabel("A move of at least").fill("0.05");
  await p.getByRole("button", { name: "Add condition" }).last().click();
  await p.getByRole("button", { name: "Add condition" }).click();
  await p.getByLabel("The price", { exact: true }).selectOption("above");
  await p.getByLabel("Level").fill("1000");
  await p.getByRole("button", { name: "Add condition" }).last().click();
  await p.getByText("The price rises above $1,000.00").waitFor();
  await p.getByRole("button", { name: "Save" }).click();
  const status = p.locator("#thesis-status");
  await status.getByText("Hit your stop of $250.00 (price $240.00)").waitFor();
  await status.getByText("At risk").waitFor();
  await status.getByText(/Moved \+0\.1% in a day \(your alert: ±0\.05%\)/).waitFor();
  assert((await status.getByText(/Rose above/).count()) === 0, "a condition that isn't true raised an alert");
  await p.getByRole("heading", { name: "Thesis history" }).waitFor();
  await p.getByText(/Started being watched · price \$240\.00/).waitFor();
  await axe(p);
  // Removing a condition and saving keeps the rest.
  await p.getByRole("button", { name: "Remove condition: The price rises above $1,000.00" }).click();
  await p.getByRole("button", { name: "Save" }).click();
  await p.getByText(/^Saved ·/).waitFor();
  await p.reload();
  await status.getByText("Hit your stop of $250.00 (price $240.00)").waitFor();
  assert((await p.getByText("The price rises above $1,000.00").count()) === 0, "removed condition came back");
  // The home briefing and the list page show it.
  await p.goto(base + "/");
  const theses = p.locator("#theses");
  await theses.getByText("Hit your stop of $250.00 (price $240.00)").waitFor();
  await theses.getByRole("link", { name: /JPM/ }).first().waitFor();
  // Marking an alert as seen takes it off the home page; it stays on the thesis.
  await theses.getByRole("button", { name: /^Mark as seen: JPM: Hit your stop/ }).click();
  await theses.getByText("Hit your stop of $250.00 (price $240.00)").waitFor({ state: "detached" });
  await theses.getByText(/One alert you've seen stays in "My research"/).waitFor();
  await p.goto(base + "/stock/JPM?tab=research");
  await status.getByText(/Hit your stop of \$250\.00 \(price \$240\.00\).*· Seen/).waitFor();
  await status.getByText("At risk").waitFor(); // seen, but still true
  await p.goto(base + "/research");
  await p.getByTestId("company-JPM").getByText("At risk").waitFor();
  // Close it with an outcome and a lesson, then reopen it.
  await p.goto(base + "/stock/JPM?tab=research");
  await status.getByRole("button", { name: "Close thesis" }).click();
  await status.getByRole("button", { name: "Partly" }).click();
  await status.getByLabel("What I learned (optional)").fill("Sized too big.");
  await status.locator("form").getByRole("button", { name: "Close thesis" }).click();
  await p.getByText(/^Closed on .*: Partly\.$/).waitFor();
  await p.getByText("Sized too big.").waitFor();
  await p.getByText(/Closed: Partly · price \$240\.00/).waitFor();
  assert((await p.getByText(/^No longer true/).count()) === 0, "closing listed its alerts as no longer true");
  await p.goto(base + "/research");
  await p.getByTestId("company-JPM").getByText("Closed").waitFor();
  await p.goto(base + "/stock/JPM?tab=research");
  await p.getByRole("button", { name: "Reopen thesis" }).click();
  await status.getByText("At risk").waitFor();
  await p.getByText("Reopened · price $240.00").waitFor();
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();
});

await test("health checks: Piotroski, Altman and Beneish from the 10-Ks, each part by year, and no made-up prices in the demo", async () => {
  const p = await page({ lang: "en", secSample: true, width: 390, height: 844, touch: true });
  const sec = p.locator("section[aria-labelledby=hl-scores]");
  await p.goto(base + "/stock/NVDA?tab=business&view=highlights");
  await sec.getByRole("heading", { name: "Health checks" }).waitFor();
  await sec.getByText(/^\d of 9$/).waitFor();
  // NVDA is a manufacturer: the original Z needs market prices, and the demo's are simulated.
  await sec.getByText("The original Z needs real market prices. Demo prices are simulated, so it isn't calculated in the demo.").first().waitFor();
  // Fast sales growth lifts the M-score past the line, and the page says that's what did it.
  await sec.getByText(/^Above −1\.78: like the companies caught in the study$/).waitFor();
  await sec.getByText("What lifts it most: Sales growth (SGI).").waitFor();
  // Every part by year, each year linked to its 10-K.
  await sec.getByText("Beneish M-score · Parts by year").click();
  const table = sec.getByRole("region", { name: "Beneish M-score: parts by fiscal year" });
  await table.waitFor();
  const link = table.getByRole("link", { name: /^FY\d{4}: the 10-K on SEC\.gov$/ }).last();
  const href = await link.getAttribute("href");
  assert(/^https:\/\/www\.sec\.gov\/Archives\/edgar\/data\/1045810\/\d+\/[\d-]+-index\.htm$/.test(href), `10-K link ${href}`);
  assert(await p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), "no sideways scroll at 390 px");
  await axe(p);
  // ORCL isn't a manufacturer (Z″, no prices) and reports no gross profit: those scores say so.
  await p.goto(base + "/stock/ORCL?tab=business&view=highlights");
  await sec.getByText("Altman Z″-score", { exact: true }).waitFor();
  await sec.getByText(/^\d+\.\d\d$/).first().waitFor();
  await sec.getByText("Can't compute without gross profit.").first().waitFor();
  // A bank gets none of them, and is told why.
  await p.goto(base + "/stock/JPM?tab=business&view=highlights");
  await sec.getByText(/These scores don't fit banks and insurers/).waitFor();
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();
});

await test("live thesis: a business figure from the latest report breaks the line you set, with the filing linked", async () => {
  const p = await page({ lang: "en", user: newUser(), secSample: true });
  await p.goto(base + "/stock/ORCL?tab=research");
  await p.getByRole("heading", { name: "More alerts" }).waitFor();
  await p.getByRole("button", { name: "Add condition" }).click();
  await p.getByLabel("Tell me if…").selectOption("kpi");
  await p.getByLabel("Figure").selectOption("fcfMargin");
  assert((await p.getByLabel("Must stay").inputValue()) === "above", "free cash flow margin defaults to staying above");
  // The figure as the latest report has it, so the line is set against the real value.
  const now = p.getByText(/^Now: −\d+(?:\.\d)?% in the 12 months to Q\d FY\d{4}/);
  await now.waitFor();
  await p.getByLabel("Line").fill("0");
  // Already under the line: the form says so before saving.
  await p.getByText(/^Free cash flow margin: −\d+(?:\.\d)?% in the 12 months to .*, under the 0% your thesis needs$/).waitFor();
  await p.getByRole("button", { name: "Add condition" }).last().click();
  await p.getByText("Free cash flow margin stays above 0%").waitFor();
  await p.getByRole("button", { name: "Save" }).click();
  const status = p.locator("#thesis-status");
  await status.getByText("At risk").waitFor();
  await status.getByText(/^Free cash flow margin: −\d+(?:\.\d)?% in the 12 months to Q\d FY\d{4}, under the 0% your thesis needs · 10-Q filed /).waitFor();
  const link = status.getByRole("link", { name: "Open on SEC.gov" });
  assert(/^https:\/\/www\.sec\.gov\/Archives\/edgar\/data\/1341439\/\d+\/[\d-]+-index\.htm$/.test(await link.getAttribute("href")), `filing link ${await link.getAttribute("href")}`);
  await axe(p);
  // The home page lists it among the theses.
  await p.goto(base + "/");
  await p.locator("#theses").getByText(/Free cash flow margin: −\d+(?:\.\d)?%/).waitFor();
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();
});

await test("live thesis: when the check fails, the home page says so and offers a retry", async () => {
  const p = await page({ lang: "en", watchlist: ["JPM"], user: newUser() });
  await saveNote(p, "JPM", { stop: 1 });
  await p.route(/\/api\/theses$/, (r) => r.fulfill(json({ ok: false, error: "upstream" }, 502)));
  await p.goto(base + "/");
  await p.locator("#theses").getByRole("button", { name: /Try again|Retry/ }).waitFor();
  await p.context().close();
});

// ---- Calendar (SEC summaries and notebooks answered with fixtures) ----------------------------

// ---- AI explanation (its endpoint answered with fixtures: no Claude calls in tests) ------------

const explainFacts = [
  { id: "F1", label: "Revenue · Q4 FY2026", value: "$102.5B (+8% vs Q4 FY2025)", source: "10-K filed on 2026-10-31", href: "https://www.sec.gov/Archives/edgar/data/1341439/000134143926000105/" },
  { id: "F2", label: "Quality tests (Buffett) passed", value: "9 of 10 (good)", source: "10-K FY2025" },
  { id: "F3", label: "Today's multiple against its 5-year average", value: "34.2x / 27.1x (weak)", source: "price from Financial Modeling Prep and SEC figures" },
];
const explainBase = { symbol: "ORCL", lang: "en", facts: explainFacts, explanation: null, generatedAt: null, model: null, canGenerate: true };

await test("AI explanation: written on request, every sentence links to the facts it cites; off and empty states are plain", async () => {
  const p = await page({ lang: "en" });
  let posts = 0;
  await p.route(/\/api\/explain\/ORCL/, (r) => {
    if (r.request().method() === "POST") {
      posts++;
      return r.fulfill(json({ ok: true, fetchedAt: "2026-11-20T15:00:00Z", data: { ...explainBase, generatedAt: "2026-11-20T15:00:00Z", model: "claude-opus-5-5", explanation: {
        quarter: [{ text: "Revenue grew 8% from a year earlier.", facts: ["F1"] }],
        bull: [{ text: "It passes 9 of the 10 quality tests.", facts: ["F2"] }],
        bear: [{ text: "Its earnings multiple is above its 5-year average.", facts: ["F3"] }],
      } } }));
    }
    r.fulfill(json({ ok: true, fetchedAt: "2026-11-20T15:00:00Z", data: explainBase }));
  });
  await p.goto(base + "/stock/ORCL");
  const panel = p.locator("#explain");
  await panel.getByText("There's no explanation yet for the latest figures.").waitFor();
  await panel.getByRole("button", { name: "Write the explanation" }).click();
  await panel.getByRole("heading", { name: "What happened last quarter" }).waitFor();
  await panel.getByText("Revenue grew 8% from a year earlier.").waitFor();
  assert(posts === 1, `posts: ${posts}`);
  // The citation opens the fact, with its source linked to the SEC filing.
  await panel.getByRole("link", { name: "Fact 1: Revenue · Q4 FY2026" }).click();
  await p.waitForURL(/#fact-F1$/);
  await panel.locator("#fact-F1").getByRole("link", { name: /10-K filed on 2026-10-31/ }).waitFor();
  await panel.getByText(/Written by Claude \(claude-opus-5-5\)/).waitFor();
  await panel.getByText(/AI can be wrong: check each figure at its source\. Not a recommendation\./).waitFor();
  await axe(p);
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();

  // Not turned on here: no panel at all, rather than one that says it's off.
  const off = await page({ lang: "es" });
  await off.route(/\/api\/explain\/ORCL/, (r) => r.fulfill(json({ ok: true, fetchedAt: "2026-11-20T15:00:00Z", data: { ...explainBase, lang: "es", canGenerate: false, why: "not_configured" } })));
  const asked = off.waitForResponse((r) => /\/api\/explain\/ORCL/.test(r.url()));
  await off.goto(base + "/stock/ORCL");
  await asked;
  await off.getByRole("heading", { name: "Último trimestre" }).waitFor();
  assert((await off.locator("#explain").count()) === 0, "panel shown while the feature is off");
  await off.context().close();

  // Too many requests: the writing fails plainly and can be tried later.
  const busy = await page({ lang: "en" });
  await busy.route(/\/api\/explain\/ORCL/, (r) => (r.request().method() === "POST" ? r.fulfill(json({ ok: false, error: "rate_limited" }, 429)) : r.fulfill(json({ ok: true, fetchedAt: "x", data: explainBase }))));
  await busy.goto(base + "/stock/ORCL");
  await busy.locator("#explain").getByRole("button", { name: "Write the explanation" }).click();
  await busy.locator("#explain").getByText(/You asked for several explanations in a row/).waitFor();
  await busy.context().close();
});

// ---- Screener and quarter in review (SEC endpoints answered with fixtures) ----------------------

const MEASURES = { quality: ["roic", "grossMargin", "operatingMargin", "piotroski"], growth: ["revenueGrowth", "epsGrowth", "fcfGrowth"], health: ["debtToEquity", "altmanZ"] };
const noMeasures = () => Object.fromEntries(Object.values(MEASURES).flat().map((m) => [m, null]));
const screenRow = (symbol, rank, industry, ratios, factors = { quality: null, growth: null, health: null }) => ({
  symbol, name: `${symbol} Inc.`, cik: rank, rank, sic: 7372, industry, type: "general", revenue: 1e9 * (10 - rank),
  ratios: { revenueGrowth: null, grossMargin: null, operatingMargin: null, netMargin: null, fcfMargin: null, roic: null, roe: null, debtToEquity: null, epsGrowth: null, ...ratios },
  factors, composite: null, detail: { group: null, values: noMeasures(), pct: noMeasures() },
});

await test("screener: quick screens, filters and sorting drive the request; results link to stocks", async () => {
  const p = await page({ lang: "en" });
  const asked = [];
  await p.route(/\/api\/sec\/screener/, (r) => {
    asked.push(new URL(r.request().url()).search);
    r.fulfill(json({ ok: true, fetchedAt: "2026-11-08T07:00:00Z", data: { year: 2025, updatedAt: "2026-11-08T07:00:00Z", total: 4821, matched: 2, rows: [
      screenRow("SOFT", 1, "SERVICES-PREPACKAGED SOFTWARE", { roic: 0.31, grossMargin: 0.8, debtToEquity: 0.1, fcfMargin: 0.35 }),
      screenRow("CHIP", 2, "SEMICONDUCTORS & RELATED DEVICES", { roic: 0.22, grossMargin: 0.55, debtToEquity: 0.3, fcfMargin: 0.2 }),
    ] } }));
  });
  await p.goto(base + "/screener");
  await p.getByText("2 of 4,821 companies match").waitFor();
  await p.getByRole("button", { name: "Quality", exact: true }).click();
  await p.waitForURL(/roic=15/);
  await p.getByRole("button", { name: "Quality", exact: true }).and(p.locator("[aria-pressed=true]")).waitFor();
  assert(asked.some((q) => q.includes("roic=15") && q.includes("gm=40") && q.includes("de=0.5")), `requests ${asked.join(" | ")}`);
  // A threshold typed by hand, then a sort on a column.
  await p.getByLabel("Revenue growth (min)").fill("10");
  await p.waitForURL(/rg=10/);
  await p.getByRole("button", { name: "Sort by ROIC" }).click();
  await p.waitForURL(/dir=asc/);
  assert((await p.locator("th[aria-sort=ascending]").count()) === 1, "sorted column not marked");
  // Save the screen, clear, reopen it.
  await p.getByRole("button", { name: "Save screen" }).click();
  await p.getByLabel("Screen name").fill("My quality");
  await p.getByLabel("Screen name").press("Enter");
  await p.getByRole("button", { name: "Clear filters" }).click();
  await p.waitForURL((u) => !u.search.includes("roic"));
  await p.getByRole("button", { name: "My quality", exact: true }).click();
  await p.waitForURL(/roic=15/);
  const link = p.getByRole("link", { name: /SOFT/ });
  assert((await link.getAttribute("href")) === "/stock/SOFT", "row link");
  // Results dim while a new screen loads; check contrast once they're settled.
  await p.waitForFunction(() => !document.querySelector("[aria-busy=true]"));
  await p.waitForTimeout(250); // the fade back to full opacity
  await axe(p);
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();
});

await test("screener: on a phone the results scroll inside their box, never the page", async () => {
  const p = await page({ width: 360, height: 780, touch: true });
  await p.route(/\/api\/sec\/screener/, (r) => r.fulfill(json({ ok: true, fetchedAt: "2026-11-08T07:00:00Z", data: { year: 2025, updatedAt: "2026-11-08T07:00:00Z", total: 10, matched: 1, rows: [screenRow("SOFT", 1, "SERVICES-PREPACKAGED SOFTWARE", { roic: 0.31 })] } })));
  await p.goto(base + "/screener");
  await p.getByRole("link", { name: /SOFT/ }).waitFor();
  assert((await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 0, "horizontal overflow");
  // The detailed filters wait behind one button, so the results are close to the top.
  const more = p.getByRole("button", { name: /^Más filtros/ });
  assert(!(await p.locator("#screener-more").isVisible()), "detailed filters open before asking");
  await more.click();
  await p.locator("#screener-more").getByText("Sector").first().waitFor();
  await axe(p);
  await p.context().close();
});

// The screener's percentile rule, written again here: the narrowest SIC group (4, 3, then 2 digits)
// with 10 companies; a measure needs 5 values in it; ties count half; lower debt ranks higher; a
// factor is the mean of at least half its measures; the composite is the weighted mean.
function expectedScores(rows, weights = { quality: 1, growth: 1, health: 1 }) {
  const code = (sic, level) => Math.floor(sic / 10 ** (4 - level));
  const inGroup = (sic, level, c) => sic && code(sic, level) === c;
  return rows.map((r) => {
    let group = null;
    for (const level of [4, 3, 2]) {
      const size = r.sic ? rows.filter((x) => inGroup(x.sic, level, code(r.sic, level))).length : 0;
      if (size >= 10) { group = { level, code: code(r.sic, level), size }; break; }
    }
    const pct = (m) => {
      const v = r.detail.values[m];
      if (!group || v === null) return null;
      const vals = rows.filter((x) => inGroup(x.sic, group.level, group.code)).map((x) => x.detail.values[m]).filter((x) => x !== null);
      if (vals.length < 5) return null;
      const p = Math.round(((vals.filter((x) => x < v).length + vals.filter((x) => x === v).length / 2) / vals.length) * 100);
      return m === "debtToEquity" ? 100 - p : p;
    };
    const factors = {};
    for (const [f, ms] of Object.entries(MEASURES)) {
      const got = ms.map(pct).filter((x) => x !== null);
      factors[f] = got.length >= Math.ceil(ms.length / 2) ? got.reduce((a, b) => a + b, 0) / got.length : null;
    }
    const on = Object.keys(MEASURES).filter((f) => weights[f] > 0);
    const composite = on.length && on.every((f) => factors[f] !== null) ? on.reduce((a, f) => a + weights[f] * factors[f], 0) / on.reduce((a, f) => a + weights[f], 0) : null;
    return { symbol: r.symbol, group, factors, composite };
  });
}

await test("screener factors: percentiles within the industry and a weighted composite, on the SEC sample", async () => {
  let step = "scores";
  try {
  // Every company in the sample, scored by the server; the same rule recomputed here must agree.
  const all = (await (await fetch(base + "/api/sec/screener?size=all")).json()).data;
  assert(all.rows.length === all.total, `all ${all.total} companies in one answer`);
  const want = expectedScores(all.rows);
  for (const [i, r] of all.rows.entries()) {
    const e = want[i];
    assert(JSON.stringify(r.detail.group) === JSON.stringify(e.group), `${r.symbol}: group ${JSON.stringify(r.detail.group)} vs ${JSON.stringify(e.group)}`);
    for (const f of Object.keys(MEASURES)) assert(r.factors[f] === e.factors[f], `${r.symbol}: ${f} ${r.factors[f]} vs ${e.factors[f]}`);
    assert(r.composite === e.composite, `${r.symbol}: composite ${r.composite} vs ${e.composite}`);
  }
  assert(all.rows.filter((r) => r.composite !== null).length >= 20, "most of the sample has a composite");
  assert(all.rows.filter((r) => r.type === "bank").every((r) => r.composite === null), "banks have no factor scores");

  const p = await page({ lang: "en", secSample: true, user: newUser() });
  const asked = [];
  p.on("request", (r) => r.url().includes("/api/sec/screener") && asked.push(new URL(r.url()).search));
  await p.goto(base + "/screener?size=all&sort=composite");
  const rows = p.locator("table tbody tr:not([hidden])");
  const best = [...want].filter((r) => r.composite !== null).sort((a, b) => b.composite - a.composite || a.symbol.localeCompare(b.symbol))[0];
  await rows.first().getByRole("link", { name: new RegExp(`^${best.symbol}`) }).waitFor();
  assert((await rows.first().innerText()).includes(String(Math.round(best.composite))), `top composite ${Math.round(best.composite)} shown`);

  step = "growth off";
  // Growth off: the composite is quality and health only, and the order follows.
  await p.getByRole("group", { name: "Growth: Weight in the composite" }).getByRole("button", { name: "Off" }).click();
  await p.waitForURL(/w=1-0-1/);
  await p.waitForFunction(() => !document.querySelector("[aria-busy=true]"));
  const noGrowth = expectedScores(all.rows, { quality: 1, growth: 0, health: 1 }).filter((r) => r.composite !== null).sort((a, b) => b.composite - a.composite || a.symbol.localeCompare(b.symbol));
  await rows.first().getByRole("link", { name: new RegExp(`^${noGrowth[0].symbol}`) }).waitFor();
  assert(asked.some((q) => q.includes("w=1-0-1")), `requests ${asked.join(" | ")}`);

  step = "quality minimum";
  // A minimum on quality: every row shown meets it.
  await p.getByTestId("factor-quality").getByLabel("Minimum percentile").fill("70");
  await p.waitForURL(/fq=70/);
  await p.waitForFunction(() => !document.querySelector("[aria-busy=true]"));
  const minWant = expectedScores(all.rows, { quality: 1, growth: 0, health: 1 }).filter((r) => r.factors.quality !== null && r.factors.quality >= 70);
  await p.getByText(`${minWant.length} of ${all.total} companies match`).waitFor();

  step = "out of range";
  // A percentile over 100 is marked and not applied.
  await p.getByLabel("Composite: minimum").fill("150");
  await p.getByRole("alert").getByText("Type a percentile from 0 to 100. This one isn't applied.").waitFor();
  await p.waitForTimeout(400);
  assert(!p.url().includes("fc="), `applied: ${p.url()}`);
  await p.getByLabel("Composite: minimum").fill("");

  step = "detail";
  // What's behind a score: its industry, each measure's figure and percentile.
  const first = minWant.sort((a, b) => a.symbol.localeCompare(b.symbol))[0];
  const open = p.getByRole("button", { name: new RegExp(`What's behind ${first.symbol}'s scores`) });
  await open.click();
  assert((await open.getAttribute("aria-expanded")) === "true", "expanded");
  const detail = p.locator(`#${await open.getAttribute("aria-controls")}`);
  await detail.getByText(/^Compared with the \d+ companies/).waitFor();
  assert((await detail.innerText()).includes(`Quality ${Math.round(first.factors.quality)}`), "quality score in the detail");
  await detail.getByRole("rowheader", { name: "Piotroski F" }).waitFor();
  await axe(p);

  step = "saved screen";
  // Saved with its factors and weights, cleared, reopened.
  await p.getByRole("button", { name: "Save screen" }).click();
  await p.getByLabel("Screen name").fill("Quality, no growth");
  await p.getByLabel("Screen name").press("Enter");
  await p.getByRole("button", { name: "Clear filters" }).click();
  await p.waitForURL((u) => !u.search.includes("fq="));
  assert(p.url().includes("w=1-0-1"), "clearing filters keeps your weights");
  await p.getByRole("button", { name: "Top quarter of their industry" }).click();
  await p.waitForURL(/fc=75/);
  await p.getByRole("button", { name: "Quality, no growth", exact: true }).click();
  await p.waitForURL((u) => u.search.includes("fq=70") && u.search.includes("w=1-0-1") && !u.search.includes("fc="));

  step = "value and momentum";
  // Value and momentum need real prices: the demo says so rather than set simulated prices against real filings.
  const yours = p.locator("#your-value-momentum");
  await yours.getByRole("heading", { name: "Value and momentum: your companies" }).waitFor();
  await yours.getByText("This needs real market prices. Demo prices are simulated, so it isn't calculated in the demo.").waitFor();
  const api = await fetch(base + "/api/screener/yours?s=KO");
  assert(api.status === 503 && (await api.json()).error === "demo_prices", `yours: ${api.status}`);
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();

  step = "phone";
  // Spanish, on a phone: the factor controls wait behind "More filters"; nothing scrolls sideways.
  const m = await page({ lang: "es", secSample: true, width: 320, height: 720, touch: true });
  await m.goto(base + "/screener?sort=composite");
  // A tap before the page is live does nothing (seen under load): tap until it says it's open.
  const more = m.getByRole("button", { name: /^Más filtros: factores/ });
  await until(async () => {
    if ((await more.getAttribute("aria-expanded")) !== "true") await more.click();
    return (await more.getAttribute("aria-expanded")) === "true";
  }, "Más filtros never opened", 20_000);
  await m.getByRole("group", { name: "Calidad: Peso en la compuesta" }).waitFor();
  assert((await m.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 0, "horizontal overflow at 320 px");
  await axe(m);
  await m.context().close();
  } catch (e) {
    throw new Error(`${step}: ${e.message}`);
  }
});

await test("quarter in review: the latest quarter against a year ago and the quarter before, with its reports", async () => {
  const p = await page({ lang: "en" });
  const row = (key, now, yearAgo, prior, vsYearAgo, vsPrior) => ({ key, now, yearAgo, prior, vsYearAgo, vsPrior });
  await p.route(/\/api\/sec\/quarter\//, (r) => r.fulfill(json({ ok: true, fetchedAt: "2026-11-08T07:00:00Z", data: { symbol: "ORCL", cik: 1341439, review: {
    quarter: "2026-Q3", label: "Q4 FY2026", end: "2026-09-26", yearAgoLabel: "Q4 FY2025", priorLabel: "Q3 FY2026",
    filing: { accn: "0001341439-26-000026", form: "10-K", filed: "2026-10-30" },
    rows: [row("revenue", 114.477e9, 102.466e9, 109.4e9, 0.1172, 0.0462), row("grossMargin", 0.4789, 0.4718, 0.5005, 0.0071, -0.0217), row("eps", null, null, 1.57, null, null)],
  } } })));
  await p.route(/\/api\/sec\/filings\//, (r) => r.fulfill(json({ ok: true, fetchedAt: "2026-11-08T07:00:00Z", data: { cik: 1341439, older: { available: false, loaded: false, from: null }, filings: [
    { accn: "0001341439-26-000025", form: "8-K", filed: "2026-10-30", reportDate: "2026-10-30", primaryDocument: "orcl-8k.htm", description: "8-K", items: ["2.02", "9.01"], inlineXbrl: true },
  ] } })));
  await p.goto(base + "/stock/ORCL");
  const card = p.locator("#quarter");
  await card.getByText("Revenue +11.7% versus the same quarter a year ago.").waitFor();
  await card.getByText("+0.7 pts").waitFor(); // margins in points
  assert((await card.getByRole("columnheader").allInnerTexts()).join("|").includes("vs. Q4 FY2025"), "year-ago column");
  assert((await card.getByRole("link", { name: /10-K report/ }).getAttribute("href")).endsWith("/0001341439-26-000026-index.htm"), "10-K link");
  assert((await card.getByRole("link", { name: /Earnings release/ }).getAttribute("href")).endsWith("/orcl-8k.htm"), "release link");
  await axe(p);
  await p.context().close();
});

// ---- Chart generator --------------------------------------------------------------------------

// ---- Journeys in both languages and themes ------------------------------------------------

for (const [lang, theme] of [["es", "light"], ["en", "dark"]]) {
  await test(`journey (${lang}, ${theme}): search → stock → follow → your companies, accessible on the way`, async () => {
    const p = await page({ lang, theme, width: 390, height: 844, touch: true });
    await p.goto(base + "/");
    await axe(p);
    const box = searchBox(p);
    await box.fill("oracle");
    await p.getByRole("option").first().waitFor();
    await box.press("Enter");
    await p.waitForURL(/\/stock\//);
    await p.getByRole("heading", { level: 1 }).waitFor();
    await p.getByRole("heading", { name: lang === "es" ? "Lo esencial" : "Highlights" }).first().waitFor();
    await axe(p);
    const symbol = p.url().split("/stock/")[1];
    await p.getByRole("button", { name: lang === "es" ? "Seguir" : "Follow", exact: true }).tap();
    // Followed stocks are in your companies, on the home page (first in the bottom bar).
    await p.getByRole("navigation", { name: lang === "es" ? "Navegación principal" : "Main navigation" }).last().getByRole("link", { name: lang === "es" ? "Mi análisis" : "Research" }).tap();
    await p.waitForURL((u) => u.pathname === "/");
    await p.getByTestId(`company-${symbol}`).waitFor();
    await axe(p);
    assert(p.errors.length === 0, p.errors.join(" | "));
    await p.context().close();
  });
}

await test("language switch loads the other dictionary and keeps the page working", async () => {
  const p = await page();
  await p.goto(base + "/stock/ORCL");
  await p.getByRole("heading", { name: "Lo esencial" }).first().waitFor();
  await p.getByRole("button", { name: /^ES,/ }).click();
  await p.getByRole("heading", { name: "Highlights" }).first().waitFor();
  assert((await p.evaluate(() => document.documentElement.lang)) === "en", "html lang not updated");
  await p.reload();
  await p.getByRole("heading", { name: "Highlights" }).first().waitFor(); // remembered (cookie)
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();
});

await test("slow network: home shows search and skeletons before quotes arrive", async () => {
  const p = await page({ width: 390, height: 844, touch: true });
  const cdp = await p.context().newCDPSession(p);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 400, downloadThroughput: 50_000, uploadThroughput: 20_000 });
  await p.goto(base + "/", { waitUntil: "commit" });
  await p.getByRole("heading", { level: 1 }).waitFor();
  await searchBox(p).waitFor();
  await p.getByText("$").first().waitFor({ timeout: 30_000 });
  await p.context().close();
});

await test("demo SEC sample: real statements for its companies, labeled; others and price-based views say why they're missing", async () => {
  // No stubs: the demo server answers from demo/sec-sample (recorded SEC responses).
  const fin = await (await fetch(base + "/api/sec/financials/MSFT")).json();
  assert(fin.ok, "the sample has MSFT");
  const last = fin.data.annual.periods.at(-1).label;
  const revenue = (fin.data.annual.lines.revenue.at(-1).value / 1e9).toFixed(1);
  const p = await page({ lang: "en", secSample: true });
  await p.goto(base + "/stock/MSFT?tab=business&view=income");
  await p.getByRole("note").getByText(/SEC figures for MSFT, NVDA, KO, JPM and ORCL are real, recorded/).waitFor();
  const table = p.getByRole("region", { name: /^Income · Annual/ });
  await table.getByRole("row", { name: /^Revenue/ }).waitFor();
  assert((await table.innerText()).includes(last), `the latest fiscal year (${last}) is a column`);
  assert((await table.getByRole("row", { name: /^Revenue/ }).innerText()).includes(revenue), `MSFT's ${last} revenue (${revenue}B) from the sample`);
  await p.getByText(/^Source: SEC EDGAR/).first().waitFor();
  // A bank's quality checks, from the same sample.
  await p.goto(base + "/stock/JPM");
  await p.getByRole("heading", { name: "Highlights" }).first().waitFor();
  assert(!(await p.getByText("The data source isn't configured.").count()), "no 'not configured' on a sample company");
  // A company outside the sample says so; it isn't "not found" or "not configured".
  await p.goto(base + "/stock/HIMS?tab=business");
  await p.getByText(/^Not in the demo's SEC sample\./).first().waitFor();
  // Valuation needs real prices: it explains why it's off instead of mixing in simulated ones.
  await p.goto(base + "/stock/MSFT?tab=valuation");
  await p.getByText(/^This needs real market prices\. Demo prices are simulated/).first().waitFor();
  // The screener runs over the sample's companies.
  await p.goto(base + "/screener");
  await p.getByRole("link", { name: /NVDA/ }).first().waitFor();
  await axe(p);
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();
});

await test("valuation history: the chart names its lines and shows its figures as a table", async () => {
  // Demo prices are simulated, so the demo server answers demo_prices here; a stubbed payload
  // (60 month-ends of a P/E between 20 and 32) stands in for a real one.
  const monthly = Array.from({ length: 60 }, (_, i) => {
    const d = new Date(Date.UTC(2021, 11 + i + 1, 0));
    return { date: d.toISOString().slice(0, 10), pe: 26 + 6 * Math.sin(i / 6), evEbitda: null, ps: null, pb: null, fcfYield: null };
  });
  const multiples = ["pe", "evEbitda", "ps", "pb", "fcfYield"].map((key) => ({ key, applicable: key === "pe", higherIsCheaper: false, value: key === "pe" ? 28.4 : null, note: null, own: null }));
  const payload = {
    symbol: "MSFT",
    businessType: "general",
    price: 400,
    marketCap: 3e12,
    quoteAt: "2026-12-03T21:00:00.000Z",
    ttm: null,
    multiples,
    monthly,
    history: { issue: null, from: monthly[0].date },
    maker: { issue: "notApplicable", ttmLabel: null, base: null, data: null, defaults: null, conventions: [], beta: null, rf: null, erp: null, ratesIssue: null },
  };
  for (const theme of ["dark", "light"]) {
    const p = await page({ lang: "en", theme });
    await p.route(/\/api\/valuation\/MSFT$/, (r) => r.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, data: payload, fetchedAt: payload.quoteAt }) }));
    await p.goto(base + "/stock/MSFT?tab=valuation&view=history");
    const section = p.locator("#multiple-history");
    await section.locator("canvas").first().waitFor();
    const legend = await section.getByRole("listitem").allInnerTexts();
    assert(legend.some((x) => x.includes("Median")) && legend.some((x) => x.includes("+1σ / −1σ")), `the legend names the median and the band: ${legend.join(" | ")}`);
    await section.getByText("See the monthly data").click();
    const table = section.getByRole("region", { name: /^P\/E/ });
    await table.waitFor();
    // Month-ends, then today (the quote over the latest TTM), plus the header row.
    assert((await table.getByRole("row").count()) === monthly.length + 2, "one row per month and today, plus the header");
    // The median and band are drawn in neutral ink, never in a status colour.
    const colors = await p.evaluate(() => {
      const s = getComputedStyle(document.documentElement);
      return ["--chart-reference", "--chart-band", "--warn", "--info"].map((n) => s.getPropertyValue(n).trim());
    });
    assert(colors[0] && colors[1] && !colors.slice(2).includes(colors[0]) && !colors.slice(2).includes(colors[1]), `reference/band tokens: ${colors.join(", ")}`);
    await axe(p);
    assert(p.errors.length === 0, p.errors.join(" | "));
    await p.context().close();
  }
});

await test("DCF: bear, base and bull with probabilities, refused inputs explained, a sensitivity table, saved as my fair value", async () => {
  // Demo prices are simulated, so the demo server answers demo_prices for valuation; this stub
  // (made-up figures shaped like the real payload) stands in for it.
  const g0 = 0.14;
  const growth = [0, 1, 2, 3, 4].map((k) => Math.round((g0 + ((0.025 - g0) * k) / 5) * 1e4) / 1e4);
  const capex = [1, 2, 3, 4, 5].map((k) => Math.round((0.2333 + ((0.1167 - 0.2333) * k) / 5) * 1e4) / 1e4);
  const maker = {
    issue: null,
    ttmLabel: "Q1 FY2027",
    base: { revenue0: 300e9, marketCap: 3.6e12, price: 480, debt: 60e9, cash: 80e9 },
    data: { revenue: 300e9, ebit: 135e9, da: 35e9, capex: 70e9, incomeTax: 25e9, pretaxIncome: 140e9, interestExpense: 2.5e9, revenueCagr5: g0, rf: 0.042, erp: 0.046, beta: 0.95 },
    defaults: {
      growth, ebitMargin: Array(5).fill(0.45), daPct: Array(5).fill(0.1167), capexPct: capex, nwcPct: Array(5).fill(0),
      taxRate: 0.1786, rf: 0.042, beta: 0.95, erp: 0.046, costOfDebt: 0.0417, waccOverride: null, terminal: "gordon", terminalGrowth: 0.025, exitMultiple: 21, midYear: true,
    },
    conventions: ["nwcPct"],
    beta: { value: 0.95, months: 60 },
    rf: { value: 0.042, date: "2026-12-03" },
    erp: { value: 0.046, date: "2026-12-01" },
    ratesIssue: null,
    scenarioHistory: { growth: { min: { value: 0.07, label: "FY2023" }, max: { value: 0.18, label: "FY2022" } }, margin: { min: { value: 0.42, label: "FY2022" }, max: { value: 0.46, label: "FY2025" } }, from: "FY2021", to: "FY2025" },
  };
  const multiples = ["pe", "evEbitda", "ps", "pb", "fcfYield"].map((key) => ({ key, applicable: true, higherIsCheaper: key === "fcfYield", value: null, note: null, own: null }));
  const payload = { symbol: "MSFT", businessType: "general", price: 480, marketCap: 3.6e12, quoteAt: "2026-12-03T21:00:00.000Z", ttm: null, multiples, monthly: [], history: { issue: "shortHistory", from: null }, maker };
  const p = await page({ lang: "en", theme: "dark", user: newUser(), width: 390, height: 844, touch: true });
  await p.route(/\/api\/valuation\/MSFT$/, (r) => r.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, data: payload, fetchedAt: payload.quoteAt }) }));
  await p.goto(base + "/stock/MSFT?tab=valuation&view=dcf");
  const dcf = p.locator("#dcf");
  await dcf.getByRole("heading", { name: "Your DCF: bear, base and bull" }).waitFor();
  const table = dcf.getByRole("region", { name: "Scenario assumptions and values per share" });
  const values = async () => (await table.getByRole("row").filter({ hasText: "Value per share" }).getByRole("cell").allInnerTexts()).map((x) => Number(x.replace(/[$,]/g, "")));
  const [bear, mid, bull] = await values();
  assert(bear > 0 && bear < mid && mid < bull, `bear < base < bull: ${bear}, ${mid}, ${bull}`);
  // Probability-weighted: 25 % × bear + 50 % × base + 25 % × bull (each value rounded to cents on screen).
  const weighted = Number((await dcf.locator("dt", { hasText: "Probability-weighted" }).locator("xpath=following-sibling::dd[1]").innerText()).replace(/[$,]/g, ""));
  assert(Math.abs(weighted - (0.25 * bear + 0.5 * mid + 0.25 * bull)) < 0.02, `weighted ${weighted}`);
  // The starting figures say where they come from.
  await dcf.getByText("Where the starting figures come from").click();
  await dcf.getByText("Bull growth: its fastest year of the last five, FY2022 (18%).").waitFor();

  // Out of range, then at or above the WACC: refused, and said why.
  const bullTerminal = table.getByLabel("Bull: Terminal growth");
  await bullTerminal.fill("12");
  await dcf.getByText("Bull: Terminal growth must be between −5% and 10%.").waitFor();
  assert((await bullTerminal.getAttribute("aria-invalid")) === "true", "the field is marked invalid");
  await bullTerminal.fill("9");
  await dcf.getByText(/^Bull: terminal growth \(9%\) must be below the WACC \(8\.\d%\), or the formula has no value\.$/).waitFor();
  await dcf.getByText("No weighted value while Bull can't be computed.").waitFor();
  assert(await dcf.getByRole("button", { name: "Save as my fair value" }).isDisabled(), "nothing to save without a weighted value");
  await bullTerminal.fill("3");
  // Probabilities must add up to 100 %.
  const bearProb = table.getByLabel("Bear: Probability");
  await bearProb.fill("30");
  await dcf.getByText("The probabilities add up to 105%; they must add up to 100% for a weighted value.").waitFor();
  await bearProb.fill("25");

  // WACC × terminal growth around the base, its middle cell the base value.
  const sens = dcf.getByRole("region", { name: "Base value per share: terminal growth in rows, WACC in columns" });
  assert((await sens.getByRole("row").count()) === 6, "five rows of terminal growth plus the header");
  const middle = (await sens.getByRole("cell").filter({ hasText: "your base" }).innerText()).replace(/\s*\(your base\)/, "");
  assert(Number(middle.replace(/[$,]/g, "")) === mid, `middle cell ${middle} vs base ${mid}`);
  assert(await p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), "no sideways scroll at 390 px");
  await axe(p);

  // Saved to the notebook as a DCF value, with the assumptions as a note.
  await dcf.getByRole("button", { name: "Save as my fair value" }).click();
  await p.getByText(/^Saved \$[\d,]+\.\d\d as your fair value for MSFT\./).waitFor();
  const note = await p.evaluate(async () => (await (await fetch("/api/research/MSFT")).json()).data);
  assert(Math.abs(note.fairValue - weighted) < 0.011, `fair value ${note.fairValue} vs ${weighted}`);
  const logged = note.log.find((e) => e.kind === "fairValue");
  assert(logged?.source === "dcf" && logged.price === 480, `logged as a DCF value at $480: ${JSON.stringify(logged)}`);
  assert(note.log.some((e) => e.kind === "note" && /^DCF \(.*\): fair value \$[\d,.]+ \(probability-weighted\)\. Bear \$/.test(e.text)), "the assumptions are noted");
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();
});

await test("position size: fixed share, ATR stop and Kelly, with refusals explained; on /size, in My research and as a canvas window", async () => {
  const p = await page({ lang: "en", theme: "dark", user: newUser(), width: 390, height: 844, touch: true });
  await p.goto(base + "/stock/KO?tab=research");
  const box = p.locator("#size");
  await box.getByRole("heading", { name: "Position size" }).waitFor();
  const stat = async (name) => (await box.locator("dt", { hasText: name }).locator("xpath=following-sibling::dd[1]").innerText()).split("\n")[0];
  await box.getByLabel("Money you invest with (USD)").fill("10000");
  await box.getByLabel("Entry price").fill("50");
  await box.getByText("Type a stop price.").waitFor();
  await box.getByLabel("Stop price").fill("48");
  // 1 % of 10,000 ÷ (50 − 48) = 50 shares.
  await box.locator("dt", { hasText: "Shares" }).waitFor();
  assert((await stat("Shares")) === "50", `shares ${await stat("Shares")}`);
  assert((await stat("Position value")) === "$2,500.00", await stat("Position value"));
  assert((await stat("Money at risk")) === "$100.00", await stat("Money at risk"));
  assert((await stat("Share of your money")) === "25%", await stat("Share of your money"));
  // A stop on the winning side is refused, and said why.
  const expect = box.getByRole("group", { name: "What you expect" });
  await expect.getByRole("button", { name: "It falls" }).click();
  await box.getByText("If you expect a fall, the stop goes above the entry.").waitFor();
  assert((await box.getByLabel("Stop price").getAttribute("aria-invalid")) === "true", "the stop is marked");
  await expect.getByRole("button", { name: "It rises" }).click();

  // Kelly from typed odds: Thorp's coin (60 % at even odds) is 20 %; half by default.
  const rule = box.getByRole("group", { name: "How much of your money to risk" });
  await rule.getByRole("button", { name: "Kelly" }).click();
  const winRate = box.getByRole("textbox", { name: "Win rate", exact: true });
  const payoff = box.getByRole("textbox", { name: "Payoff ratio", exact: true });
  await winRate.fill("60");
  await payoff.fill("1");
  await box.getByText("Full Kelly: 20% of your money at risk on one idea. Half: 10%.").waitFor();
  // 1,000 at risk ÷ 2 would be 500 shares; 10,000 pays for 200.
  await box.getByText("Your money covers 200 shares: the risk you chose would allow more.").waitFor();
  assert((await stat("Shares")) === "200", `half Kelly shares ${await stat("Shares")}`);
  await box.getByText("That would be over a quarter of your money in a single company.").waitFor();
  // Full Kelly on a fair coin paying 3 to 1 (33 %) warns.
  await winRate.fill("50");
  await payoff.fill("3");
  await box.getByRole("group", { name: "Fraction of Kelly" }).getByRole("button", { name: "Full" }).click();
  await box.getByText(/^That's more than a quarter of your money at risk on one idea: a loss at the stop would cost \$3,333\.33\./).waitFor();
  // Odds that don't favour the idea size nothing.
  await winRate.fill("40");
  await payoff.fill("1");
  await box.getByText(/^With a 40% win rate and a payoff of 1, Kelly is .20%: the odds don't favour the idea, so this rule sizes nothing\.$/).waitFor();
  // Your own trades count from 20 closed ones.
  await box.getByRole("group", { name: "Win rate and payoff" }).getByRole("button", { name: "My closed trades" }).click();
  await box.getByText("Your own trades count once 20 are closed; you have 0. Type a win rate and payoff for now.").waitFor();
  await rule.getByRole("button", { name: "A fixed share" }).click();

  // ATR stop from the stock's price history: n × ATR below the entry.
  await box.getByRole("group", { name: "How the stop is placed" }).getByRole("button", { name: "ATR from the entry" }).click();
  const line = box.getByText(/^ATR \(average true range, 14 days\) \$[\d.]+ on .+ 2 × \$[\d.]+ = \$[\d.]+ below the entry: stop \$[\d.]+\.$/);
  await line.waitFor();
  const text = await line.innerText();
  const atrValue = Number(text.match(/14 days\) \$([\d.]+)/)[1]);
  const stopValue = Number(text.match(/stop \$([\d.]+)\.$/)[1]);
  assert(Math.abs(stopValue - (50 - 2 * atrValue)) < 0.011, `ATR stop ${stopValue} vs 50 − 2 × ${atrValue}`);
  await box.getByText(`If the price reaches $${stopValue.toFixed(2)}`, { exact: false }).waitFor();
  assert(await p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), "no sideways scroll at 390 px");
  await axe(p);
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();

  // On its own page (the palette's "size" / "tamaño"), without a company: entry and stop typed.
  const q = await page({ lang: "es", theme: "light", user: newUser() });
  await q.goto(base + "/size");
  await q.getByRole("heading", { level: 1, name: "Calculadora del tamaño de la posición" }).waitFor();
  // Nothing loads on this page: a toggle that answers says it's interactive before typing.
  const falls = q.getByRole("group", { name: "Qué esperas" }).getByRole("button", { name: "Que baje" });
  for (let i = 0; i < 40 && (await falls.getAttribute("aria-pressed")) !== "true"; i++) {
    await falls.click();
    await q.waitForTimeout(250);
  }
  assert((await falls.getAttribute("aria-pressed")) === "true", "the page never became interactive");
  await q.getByRole("group", { name: "Qué esperas" }).getByRole("button", { name: "Que suba" }).click();
  await q.getByLabel("Tu capital para invertir (USD)").fill("20000");
  await q.getByLabel("Precio de entrada").fill("100");
  await q.getByLabel("Precio del stop").fill("95");
  // 1 % of 20,000 ÷ 5 = 40 shares.
  await q.locator("dt", { hasText: "Acciones" }).waitFor();
  assert((await q.locator("dt", { hasText: "Acciones" }).locator("xpath=following-sibling::dd[1]").innerText()).startsWith("40"), "40 shares");
  await q.getByRole("group", { name: "Cómo se coloca el stop" }).getByRole("button", { name: "ATR desde la entrada" }).click();
  await q.getByText("El ATR sale del historial de precios de una empresa: abre la calculadora desde su ficha.").waitFor();
  await axe(q);
  assert(q.errors.length === 0, q.errors.join(" | "));
  await q.context().close();

  // As a canvas window for the canvas's company, starting from its price.
  const c = await page({ lang: "en", user: newUser() });
  await c.goto(base + "/canvas?s=KO");
  await c.getByTestId("start-symbol").getByText("KO").waitFor();
  await c.getByRole("radio", { name: /Blank/ }).click();
  await c.getByRole("button", { name: "Create canvas" }).click();
  await c.waitForURL(/\/canvas\?c=c-/);
  await c.getByRole("button", { name: "Add window" }).click();
  const menu = c.getByRole("dialog", { name: "Add a window" });
  if (await menu.getByRole("button", { name: /^Position size/ }).isDisabled()) await searchInside(menu, "KO");
  await menu.getByRole("button", { name: /^Position size/ }).click();
  const win = c.locator("[data-window]").filter({ has: c.getByRole("button", { name: /^Position size\. Move the window/ }) });
  await win.getByLabel("Stop price").waitFor();
  const entry = Number((await win.getByLabel("Entry price").inputValue()).replace(/,/g, ""));
  assert(entry > 0, `the entry starts from KO's price: ${entry}`);
  await win.getByLabel("Money you invest with (USD)").fill("10000");
  await win.getByLabel("Stop price").fill(String(Math.floor(entry * 0.9)));
  await win.locator("dt", { hasText: "Shares" }).waitFor();
  await axe(c);
  assert(c.errors.length === 0, c.errors.join(" | "));
  await c.context().close();
});

await browser.close();
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
