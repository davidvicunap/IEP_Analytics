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
// SHARD="2/3" runs every third journey, starting with the second: each shard against its own server
// (the demo keeps notebooks in memory), so they can run side by side.
const [shard, shards] = (process.env.SHARD ?? "1/1").split("/").map(Number);
let listed = 0;
async function test(name, fn) {
  if (only && !only.some((o) => name.includes(o))) return;
  if (listed++ % shards !== shard - 1) return;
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
  if (process.env.WAIT_MS) ctx.setDefaultTimeout(Number(process.env.WAIT_MS)); // fail sooner while writing a journey
  const p = await ctx.newPage();
  p.errors = [];
  p.on("pageerror", (e) => p.errors.push(e.message));
  return p;
}
async function axe(p) {
  // Audit the settled page: text caught halfway through a fade (the pinned quote, 150 ms) reads as
  // low contrast. Only CSS transitions are waited for; spinners and skeletons loop forever. A few
  // frames first: a scroll's observer (which starts that fade) reports at the next frame.
  await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => r(null))))));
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
/** Opens another of the tab's views from the menu under its title. */
async function pick(p, name) {
  await p.getByTestId("view-picker").click();
  await p.getByRole("menuitemradio", { name, exact: true }).click();
}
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
  await p.getByRole("option", { name: /MSFT · What the price implies/ }).waitFor();
  await axe(p);
  await p.keyboard.press("Enter");
  await p.waitForURL((u) => u.pathname === "/stock/MSFT" && u.search === "?tab=numbers&view=dcf");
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

await test("keyboard shortcuts: ? lists them, 1–4 pick a company's view, a letter starts a search; nothing while typing; single keys can be switched off", async () => {
  const p = await page({ watchlist: ["ORCL", "MSFT", "KO"], lang: "en", user: newUser() });
  await p.goto(base + "/");
  await p.getByTestId("company-KO").waitFor();
  // ? opens the list; Escape closes it.
  await p.keyboard.press("?");
  const sheet = p.getByRole("dialog", { name: "Keyboard shortcuts" });
  await sheet.waitFor();
  await sheet.getByText("Previous and next company").waitFor();
  await axe(p);
  await p.keyboard.press("Escape");
  await sheet.waitFor({ state: "detached" });
  // While typing, letters are text.
  const box = searchBox(p).first();
  await box.click();
  await p.keyboard.type("gs?1");
  assert((await box.inputValue()) === "gs?1", `typed ${await box.inputValue()}`);
  assert(new URL(p.url()).pathname === "/" && (await sheet.count()) === 0, "a shortcut fired while typing");
  await box.fill("");
  await p.keyboard.press("Escape");
  await p.locator("main h1").first().click();
  // A ticker typed anywhere opens it: the first letter starts the search, none is lost or doubled.
  const palette = p.getByRole("dialog", { name: "Commands" });
  const typed = p.getByRole("combobox", { name: "Type a command, an action or a company" });
  await p.keyboard.type("msft");
  await palette.waitFor();
  assert((await typed.inputValue()) === "msft", `the palette has "${await typed.inputValue()}"`);
  await p.keyboard.press("Enter");
  await p.waitForURL((u) => u.pathname === "/stock/MSFT");
  // 1–4: the company's views, with the focus on the link so its name is read out.
  const views = p.getByRole("navigation", { name: "Views of MSFT" });
  await views.waitFor();
  const numbers = views.getByRole("link", { name: "Numbers" });
  await p.keyboard.press("2");
  await until(async () => (await numbers.getAttribute("aria-current")) === "page", "2 didn't pick Numbers");
  assert((await numbers.getAttribute("aria-keyshortcuts")) === "2", "the link doesn't name its key");
  assert(await numbers.evaluate((el) => el === document.activeElement), "the focus isn't on the link");
  assert(new URL(p.url()).searchParams.get("tab") === "numbers", p.url());
  await p.keyboard.press("4");
  await until(async () => (await views.getByRole("link", { name: "My thesis" }).getAttribute("aria-current")) === "page", "4 didn't pick My thesis");
  await p.keyboard.press("1");
  await p.waitForURL((u) => !u.search.includes("tab="));
  // The palette leads to the list too.
  await p.keyboard.press("Control+k");
  const options = p.getByRole("listbox", { name: "Commands" }).getByRole("option");
  await options.first().waitFor();
  await p.keyboard.type("shortcuts");
  await options.filter({ hasText: "Keyboard shortcuts" }).waitFor();
  await p.keyboard.press("Enter");
  await sheet.waitFor();
  // Switched off, single keys do nothing; / and Ctrl+K still work, and the choice is kept.
  await sheet.getByRole("checkbox", { name: /^Single-key shortcuts/ }).uncheck();
  await p.keyboard.press("Escape");
  await sheet.waitFor({ state: "detached" });
  await p.reload();
  await views.waitFor();
  await p.locator("#stock-title").click();
  await p.keyboard.type("2k");
  await p.waitForTimeout(400);
  assert(!p.url().includes("tab=") && (await palette.count()) === 0, "a single key still works when switched off");
  await p.keyboard.press("Control+k");
  await palette.waitFor();
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();
});

await test("navigation: research and screener; More holds portfolio risk, the backtester and the method; the options lab is gone; the old list addresses open the hub; a sheet on phones", async () => {
  const p = await page({ lang: "en" });
  await p.goto(base + "/");
  await p.getByRole("heading", { level: 1, name: "My research" }).waitFor();
  const nav = p.getByRole("navigation", { name: /main/i }).first();
  for (const name of ["Research", "Screener"]) assert((await nav.getByRole("link", { name, exact: true }).count()) === 1, `${name} in the nav`);
  assert((await nav.getByRole("link", { name: "Canvas", exact: true }).count()) === 0, "the canvas is still in the nav");
  // Tools left out of the MVP aren't offered (their pages still open by URL).
  await nav.getByRole("button", { name: "More" }).click();
  await p.getByRole("link", { name: /How we calculate\s*Where every number/ }).waitFor();
  assert((await p.getByRole("link", { name: /Compare|Calendar|Chart packs|My portfolio/ }).count()) === 0, "removed tools offered");
  await axe(p);
  // Portfolio risk and the backtester are pages of their own, one click from More.
  await p.getByRole("link", { name: /Backtester/ }).waitFor();
  assert((await p.getByRole("link", { name: /Options lab/ }).count()) === 0, "the options lab is still offered");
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
  for (const name of ["Mi análisis", "Buscador"]) await bar.getByRole("link", { name }).waitFor();
  assert((await bar.getByRole("link", { name: "Lienzo" }).count()) === 0, "the canvas is still in the bar");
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
  // Phones: the thesis button fills the row; the follow button is an icon with a name.
  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto(base + "/stock/ORCL");
  await main.waitFor();
  assert(await p.getByRole("button", { name: "Follow" }).first().isVisible(), "the icon button keeps its name");
  const box = await main.boundingBox();
  assert(box && box.width > 150 && box.height >= 44, `thesis button ${JSON.stringify(box)}`);
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();
});

await test("research hub: how to start when empty; theses with today's price; no canvases", async () => {
  const p = await page({ lang: "en", user: newUser() });
  await p.goto(base + "/");
  await p.getByRole("heading", { level: 1, name: "My research" }).waitFor();
  await p.getByRole("heading", { name: "How it works" }).waitFor();
  await axe(p);
  // Theses on KO and MSFT.
  await saveNote(p, "KO", { thesis: "Pricing power holds.", fairValue: 80 });
  await saveNote(p, "MSFT", { thesis: "Cloud keeps compounding." });
  await p.reload();
  const theses = p.getByRole("region", { name: "Your companies" }).or(p.locator("section", { has: p.getByRole("heading", { name: "Your companies" }) }));
  await theses.getByText("Pricing power holds.").waitFor();
  await theses.getByText("Cloud keeps compounding.").waitFor();
  assert((await p.getByRole("link", { name: /canvas/i }).count()) === 0, "a canvas link is still offered");
  await axe(p);
  // The old canvas address is gone.
  const gone = await p.goto(base + "/canvas");
  assert(gone?.status() === 404, `/canvas answered ${gone?.status()}`);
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

await test("chart indicators: chosen once, the TradingView chart opens with them, kept on reload", async () => {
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
  await until(async () => JSON.stringify(await embedded()) === JSON.stringify([["BB@tv-basicstudies", "RSI@tv-basicstudies"]]), "studies after reload");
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

await test("today on the hub: SPY and QQQ from the list's own prices, results due in 14 days (FMP's date over the SEC estimate), the whole market only when asked; phones from 320 px", async () => {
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
  await box.getByTestId("market-line").waitFor();
  const before = { ...asked };
  // The same prices the list shows: SPY and QQQ's day. The companies' own moves are in the list beside it.
  const quotes = await p.evaluate(async () => Object.fromEntries((await (await fetch("/api/quotes?symbols=ORCL,MSFT,KO,JPM,SPY,QQQ")).json()).quotes.map((q) => [q.symbol, q])));
  const pct = (v) => (Math.round(v * 100) === 0 ? "0.00%" : `${v > 0 ? "+" : "−"}${Math.abs(v).toFixed(2)}%`);
  const line = await box.getByTestId("market-line").innerText();
  for (const b of ["SPY", "QQQ"]) assert(line.includes(b) && line.includes(pct(quotes[b].changePercent)), `market line: ${line}`);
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

await test("ratios: every ratio by year with its industry's median and where the company stands; what doesn't fit the company is named; an industry that can't be read leaves the figures", async () => {
  const p = await page({ lang: "en", width: 1440, height: 1000, secSample: true });
  await p.goto(base + "/stock/MSFT?tab=numbers&view=ratios");
  const table = p.getByRole("region", { name: "Ratios of MSFT" });
  const margin = table.locator("[data-row=operatingMargin]");
  await margin.waitFor();
  assert((await margin.getByRole("button", { name: /^Operating margin, FY/ }).count()) === 10, "not ten years");
  // The industry's median and the company's place, over how many companies.
  await until(async () => /\d+\.\d%\s+\d+% of \d+$/.test((await margin.innerText()).trim()), async () => `the row ends ${await margin.innerText()}`);
  await axe(p);
  // The formula opens with the figure.
  await margin.getByRole("button", { name: /^Operating margin, FY/ }).last().click();
  await p.getByTestId("figure-card").getByText(/^Operating income ÷ revenue\./i).waitFor();
  // A bank has no operating margin: left out by name, not shown as a dash.
  await p.goto(base + "/stock/JPM?tab=numbers&view=ratios");
  await p.getByRole("region", { name: "Ratios of JPM" }).locator("[data-row=roe]").waitFor();
  await p.getByText(/^Left out because they don't fit this type of company: .*Operating margin/).waitFor();
  assert((await p.locator("[data-row=operatingMargin]").count()) === 0, "a bank's operating margin has a row");
  // No industry to read: the company's own figures stay.
  await p.route(/\/api\/sec\/ratios\//, (r) => r.fulfill(json({ ok: false, error: "upstream" }, 502)));
  await p.goto(base + "/stock/KO?tab=numbers&view=ratios");
  await p.locator("[data-row=operatingMargin]").getByRole("button", { name: /FY2025/ }).waitFor();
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
  await p.goto(base + "/stock/ORCL?tab=numbers&view=comps");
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

/** The report the reader shows and where it is: its accession number and section, and the top of the text on screen. */
const reading = (p) =>
  p.getByTestId("reader").evaluate((el) => {
    const box = el.closest("[data-scroller]");
    const bar = el.querySelector("[data-testid=reader-here]")?.closest(".sticky") ?? el.querySelector("[type=search]")?.closest(".sticky");
    const y = bar.getBoundingClientRect().bottom;
    const first = [...el.querySelectorAll("[data-b]")].find((b) => b.getBoundingClientRect().bottom > y + 8);
    return { accn: el.dataset.accn, section: el.dataset.section, first: first?.textContent ?? null, top: box ? box.scrollTop : window.scrollY };
  });
const section = (p, s) => until(async () => (await reading(p)).section.startsWith(s), async () => `the reader is at ${(await reading(p)).section}, not ${s}`);

await test("reader: the 10-Q opens beside the page at management's discussion; contents and search move inside it; the press release filed with it is a click away; Back returns", async () => {
  const p = await page({ width: 1440, watchlist: ["MSFT", "KO"], lang: "en", user: newUser(), secSample: true });
  await p.goto(base + "/stock/MSFT");
  const panel = p.getByTestId("filing-panel");
  // From the list beside the page: the newest results, both reports a click from their text.
  const results = panel.locator("[data-event=results]").first();
  await results.getByRole("button", { name: /^10-Q/ }).click();
  await p.waitForURL((u) => /^10-Q_\d{10}-\d{2}-\d{6}$/.test(u.searchParams.get("doc")));
  await panel.getByRole("heading", { name: "Quarterly report (10-Q)" }).waitFor();
  await section(p, "mdna");
  const q = (await reading(p)).accn;
  await panel.getByText(/^Quarter ended .* · Filed /).waitFor(); // which one it is stays in sight as it opens
  const doc = (await p.evaluate(() => fetch("/api/sec/doc/MSFT?doc=10-Q").then((r) => r.json()))).data;
  assert(doc.filing.accn === q, `the panel opened ${q}, the newest 10-Q is ${doc.filing.accn}`);
  // The contents: every section of the report, and picking one goes there.
  await p.getByTestId("reader-here").click();
  const contents = p.getByTestId("contents");
  assert((await contents.getByRole("button").count()) === doc.doc.outline.length, "the contents miss sections");
  await contents.getByRole("button", { name: "Risk factors", exact: true }).click();
  await section(p, "risks");
  assert(/^ITEM 1A\. RISK FACTORS/.test((await reading(p)).first), `the text starts at ${(await reading(p)).first?.slice(0, 60)}`);
  await p.waitForURL((u) => u.searchParams.get("s") === "risks");
  // Search: every match with its words around it; Enter walks them in the text; Esc closes only the search.
  await panel.getByRole("button", { name: "Search", exact: true }).click();
  await p.keyboard.type("azure");
  const matches = p.getByTestId("matches");
  await matches.getByText(/^\d+ matches$/).waitFor();
  const n = Number((await matches.getByText(/^\d+ matches$/).innerText()).split(" ")[0]);
  const count = JSON.stringify(doc.doc.blocks).toLowerCase().split("azure").length - 1;
  assert(n === count, `${n} matches, the report says it ${count} times`);
  await axe(p);
  await p.keyboard.press("Enter");
  await panel.getByRole("button", { name: `1 of ${n}. All matches` }).waitFor();
  await p.keyboard.press("Enter");
  await panel.getByRole("button", { name: `2 of ${n}. All matches` }).waitFor();
  assert(await panel.locator("article mark").first().isVisible(), "the match isn't marked in the text");
  await p.keyboard.press("Escape");
  await panel.getByRole("button", { name: "Search", exact: true }).waitFor();
  assert(new URL(p.url()).searchParams.has("doc"), "Esc closed the report");
  // What was filed with it, then back.
  await panel.getByRole("radio", { name: "Press release" }).or(panel.getByRole("button", { name: "Press release" })).first().click();
  await panel.getByRole("heading", { name: "Results press release" }).waitFor();
  assert((await reading(p)).accn !== q, "the press release is another filing");
  await p.goBack();
  await until(async () => (await reading(p)).accn === q, "Back didn't return to the 10-Q");
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();
});

await test("reader: the text follows you both ways; the next company opens the same report at the same section; the full page has the contents at its side", async () => {
  const p = await page({ width: 1440, watchlist: ["MSFT", "KO"], lang: "en", user: newUser(), secSample: true });
  await p.goto(base + "/stock/MSFT?doc=10-Q&s=mdna");
  await section(p, "mdna");
  const panel = p.getByTestId("filing-panel");
  // Up: what comes before is one click, and the text you were reading stays put.
  const before = (await reading(p)).first;
  await panel.getByRole("button", { name: "Earlier in the report" }).click();
  await until(async () => !(await reading(p)).section.startsWith("mdna"), "nothing before the section");
  assert((await panel.locator("[data-b]").evaluateAll((b, t) => b.some((x) => x.textContent === t), before)) === true, "the text you were at is gone");
  // Down, a long way: more text comes, and the address keeps up.
  await p.getByTestId("reader").evaluate(async (el) => {
    const box = el.closest("[data-scroller]");
    for (let i = 0; i < 60; i++) {
      box.scrollBy(0, 1500);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    }
  });
  await panel.getByText(/^Source: SEC EDGAR, original filed/).waitFor(); // the end of the report
  await p.waitForURL((u) => !u.searchParams.get("s").startsWith("mdna"));
  // The next company: its own newest 10-Q, at the same section.
  await p.goto(base + "/stock/MSFT?doc=10-Q&s=risks");
  await section(p, "risks");
  await p.locator("#stock-title").click();
  await p.keyboard.press("ArrowRight");
  await p.waitForURL((u) => u.pathname === "/stock/KO" && u.searchParams.get("doc") === "10-Q");
  const ko = (await p.evaluate(() => fetch("/api/sec/doc/KO?doc=10-Q").then((r) => r.json()))).data.filing.accn;
  await until(async () => (await reading(p).catch(() => ({}))).accn === ko, "KO's 10-Q isn't open");
  await section(p, "risks");
  // A page of its own, from where you are.
  await panel.getByRole("link", { name: "Full page" }).click();
  await p.waitForURL((u) => u.pathname === "/stock/KO/report" && u.searchParams.get("s").startsWith("risks"));
  await p.getByRole("heading", { level: 1, name: "KO: Quarterly report (10-Q)" }).waitFor();
  await p.getByRole("navigation", { name: "Contents of the report" }).getByRole("button", { name: "Management's discussion", exact: true }).click();
  await section(p, "mdna");
  await axe(p);
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();
});

await test("reader: a 10-K's risks against the year before, each new one a way to its text; the older report from the picker; a phone's sheet; one not recorded says so", async () => {
  const p = await page({ width: 390, height: 844, touch: true, watchlist: ["MSFT"], lang: "es", user: newUser(), secSample: true });
  await p.goto(base + "/stock/MSFT/report?s=risks"); // an address from when only 10-Ks opened here
  await p.getByRole("heading", { level: 1, name: "MSFT: Informe anual (10-K)" }).waitFor();
  await section(p, "risks");
  const diff = (await p.evaluate(() => fetch("/api/sec/doc/MSFT/risks?doc=" + document.querySelector("[data-testid=reader]").dataset.accn).then((r) => r.json()))).data.diff;
  assert(diff.total > 20 && diff.added.length > 0, `risk titles found: ${diff.total}, new ${diff.added.length}`);
  const changes = p.getByTestId("risk-changes");
  await changes.getByText(`${diff.added.length} nuevos`).waitFor();
  await changes.getByRole("button", { name: diff.added[1] }).tap();
  await until(async () => (await reading(p)).first?.includes(diff.added[1]), async () => `picked "${diff.added[1]}", reading "${(await reading(p)).first?.slice(0, 80)}"`);
  await p.locator("[data-b]", { hasText: diff.added[1] }).getByText("Nuevo", { exact: true }).waitFor();
  await axe(p);
  let over = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert(over <= 0, `page overflows by ${over}px`);
  // The year before, from the picker.
  const picker = p.getByLabel("Informe", { exact: true });
  const latest = await picker.inputValue();
  const older = await picker.locator("option").nth(1).getAttribute("value");
  await picker.selectOption(older);
  await until(async () => (await reading(p)).accn === older, "the older report isn't open");
  await p.goBack();
  await until(async () => (await reading(p)).accn === latest, "back didn't return to the latest report");
  // One the sample doesn't hold: it says so, never another report's text.
  await p.goto(base + "/stock/MSFT/report?doc=0000950170-24-087843");
  await p.getByText("no está en la muestra", { exact: false }).first().waitFor();
  assert((await p.getByTestId("reader").count()) === 0, "a report was shown for one that isn't recorded");
  // On the stock page it is a sheet that scrolls inside itself, down to 320 px.
  await p.setViewportSize({ width: 320, height: 640 });
  await p.goto(base + "/stock/MSFT?doc=10-Q");
  const sheet = p.getByRole("dialog");
  await sheet.getByRole("heading", { name: "Informe trimestral (10-Q)" }).waitFor();
  await section(p, "mdna");
  assert(/^ITEM 2\. MANAGEMENT/.test((await reading(p)).first), `opened at ${(await reading(p)).first?.slice(0, 60)}`);
  over = await p.evaluate(() => Math.max(...[...document.querySelectorAll("[role=dialog] [data-b]")].map((b) => b.getBoundingClientRect().right)) - innerWidth);
  assert(over <= 0, `the sheet's text runs ${over}px off the screen`);
  await axe(p);
  await sheet.getByRole("button", { name: "Ocultar informes" }).tap();
  await sheet.waitFor({ state: "detached" });
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();
});

await test("reader: a failed read says why and retries in place", async () => {
  const p = await page({ secSample: true });
  let fail = true;
  await p.route(/\/api\/sec\/doc\//, (r) => (fail ? r.fulfill(json({ ok: false, error: "upstream" }, 502)) : r.continue()));
  await p.goto(base + "/stock/ORCL/report?doc=10-Q");
  await p.getByRole("button", { name: "Reintentar" }).waitFor();
  fail = false;
  await p.getByRole("button", { name: "Reintentar" }).click();
  await section(p, "mdna");
  await p.context().close();
});

await test("filings: grouped by event, insider forms folded, filtered and searched; reports open beside the list, the rest at the SEC", async () => {
  const p = await page({ width: 1440, watchlist: ["MSFT"], lang: "en", user: newUser(), secSample: true });
  await p.goto(base + "/stock/MSFT?tab=filings&view=filings");
  const list = p.getByTestId("filings-list");
  await list.locator("[data-event=results]").first().waitFor();
  assert(!(await p.getByTestId("filing-panel").isVisible()), "the same list twice: on the page and beside it");
  const api = (await p.evaluate(() => fetch("/api/sec/filings/MSFT").then((r) => r.json()))).data.filings;
  await p.getByText(new RegExp(`^\\d+ events, ${api.length} filings$`)).waitFor();
  // A quarter's results: the press release and the 10-Q in one row.
  const quarter = list.locator("[data-event=results]").first();
  assert((await quarter.getByRole("button", { name: /^(Press release|10-Q)/ }).count()) === 2, "the results row misses a report");
  // A month of insider forms is one line that opens.
  const insiders = list.locator("[data-event=insiders]").first();
  const n = Number((await insiders.getByRole("button", { name: /^Show all \d+/ }).innerText()).match(/\d+/)[0]);
  await insiders.getByRole("button", { name: /^Show all/ }).click();
  assert((await insiders.getByRole("link", { name: /\((3|4|5|144)(\/A)?\)$/ }).count()) === n, "the month's forms aren't listed");
  // The filter and the search narrow it.
  await p.getByRole("button", { name: "Results", exact: true }).click();
  assert((await list.locator("[data-event]:not([data-event=results])").count()) === 0, "other events in the results");
  await axe(p);
  await p.getByRole("button", { name: "All", exact: true }).click();
  await p.getByPlaceholder("Type or description, e.g. auditor").fill("dividend");
  await until(async () => (await list.locator("[data-event]").count()) < 60, "the search didn't narrow the list");
  await p.getByPlaceholder("Type or description, e.g. auditor").fill("");
  // A report opens beside the list, which stays.
  await quarter.getByRole("button", { name: /^10-Q/ }).click();
  await section(p, "mdna");
  assert(await quarter.isVisible(), "the list went away");
  // An event from months ago and the 10-K are here too, without leaving for sec.gov.
  await p.getByTestId("filing-panel").getByRole("button", { name: "Hide filings" }).click();
  await list.getByRole("button", { name: /^10-K/ }).first().click();
  await section(p, "business");
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();
});

await test("a figure opens at its exact cell in the filing, with what management said about it", async () => {
  const p = await page({ width: 1440, watchlist: ["MSFT", "KO"], lang: "en", user: newUser(), secSample: true });
  await p.goto(base + "/stock/MSFT?tab=numbers&view=income&line=revenue");
  const fin = (await p.evaluate(() => fetch("/api/sec/financials/MSFT").then((r) => r.json()))).data.annual;
  const revenue = fin.lines.revenue.at(-1).value;
  const printed = (revenue / 1e6).toLocaleString("en-US");
  const cut = p.getByTestId("figure-excerpt");
  await until(async () => (await cut.locator("[data-here]").innerText()).replace("$", "") === printed, async () => `the excerpt marks ${await cut.locator("[data-here]").innerText()}, the figure is ${printed}`);
  // Its words, quoted as filed: the sentence is in the report.
  const said = (await p.getByTestId("figure-said").locator("blockquote, p, li").first().innerText()).replace(/[“”]/g, "").trim();
  const doc = (await p.evaluate(() => fetch("/api/sec/doc/MSFT?doc=10-K").then((r) => r.json()))).data;
  assert(doc.doc.blocks.some((b) => b.k === "p" && b.t.replace(/[“”]/g, "").includes(said)), `not in the 10-K: ${said}`);
  await axe(p);
  await p.getByRole("button", { name: "Open it in the 10-K" }).click();
  await p.waitForURL((u) => /^\d+\.\d+\.\d+$/.test(u.searchParams.get("at")));
  const here = p.getByTestId("reader").locator("td[data-here], th[data-here]");
  await until(async () => (await here.innerText().catch(() => "")).replace("$", "") === printed, "the cell isn't marked in the filing");
  const seen = await here.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const b = el.closest("[data-scroller]").getBoundingClientRect();
    return r.top > b.top + 40 && r.bottom < b.bottom;
  });
  assert(seen, "the figure is out of view");
  assert(doc.filing.accn === (await reading(p)).accn, "it opened another filing");
  // Back to the figure; free cash flow shows the two lines it is made of.
  await p.getByRole("button", { name: "Back to the figure" }).click();
  await p.getByTestId("figure-card").waitFor();
  await p.goto(base + "/stock/KO?tab=numbers&view=cashflow&line=freeCashFlow");
  await until(async () => (await p.getByTestId("figure-excerpt").locator("[data-here]").count()) === 2, "free cash flow's two lines aren't shown");
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();
});

await test("command box: any report by its name and any figure by its words, in both languages; it opens beside the page you are on", async () => {
  const p = await page({ width: 1440, watchlist: ["MSFT", "NVDA"], lang: "en", user: newUser(), secSample: true });
  const run = async (q, name) => {
    await p.keyboard.press("Control+k");
    const box = p.getByRole("combobox", { name: /command|comando/i });
    await box.fill(q);
    await p.getByRole("option", { name }).first().waitFor();
    await p.keyboard.press("Enter");
  };
  await p.goto(base + "/");
  await p.getByTestId("company-MSFT").waitFor();
  await run("nvda 10-q", /^NVDA · Quarterly report \(10-Q\)/);
  await p.waitForURL((u) => u.pathname === "/stock/NVDA" && u.searchParams.get("doc") === "10-Q");
  await section(p, "mdna");
  // On a company's page the ticker is understood, and the view behind stays.
  await p.goto(base + "/stock/MSFT?tab=numbers&view=cashflow");
  await p.getByRole("region", { name: /^Cash flow/ }).waitFor();
  await run("press release", /^MSFT · Results press release/);
  await p.waitForURL((u) => u.searchParams.get("doc") === "release" && u.searchParams.get("view") === "cashflow");
  await p.getByTestId("filing-panel").getByRole("heading", { name: "Results press release" }).waitFor();
  await run("msft revenue", /^MSFT · Revenue/);
  await p.waitForURL((u) => u.searchParams.get("line") === "revenue" && !u.searchParams.has("doc"));
  await p.getByTestId("figure-card").waitFor();
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();
});

await test("home: what your companies filed since your last visit, and what changed in the text; a first visit sees two weeks; a reload keeps the list", async () => {
  const p = await hubWithFollowed({ watchlist: ["NVDA", "ORCL", "KO"], lang: "en", secSample: true });
  const news = p.getByTestId("filed-since");
  await p.goto(base + "/");
  await news.getByText("Filed in the last 14 days").waitFor();
  const first = await news.locator("li").count();
  // Back after a month away: everything since then. (Set from another page: leaving the home page saves the time.)
  // Counted from the day the sample was recorded, so it holds however old the sample gets.
  const snaps = (await p.evaluate(() => fetch("/api/sec/snapshots?s=KO,NVDA,ORCL").then((r) => r.json()))).data.items;
  const recorded = Date.parse(snaps.ORCL.fetchedAt);
  const monthBefore = new Date(recorded - 30 * 86_400_000).toISOString();
  await p.goto(base + "/methodology");
  await p.evaluate((seen) => localStorage.setItem("iep.home-visit", JSON.stringify({ seen, since: null })), monthBefore);
  await p.goto(base + "/");
  await news.getByText(/^Filed since your last visit/).waitFor();
  const since = monthBefore.slice(0, 10);
  const want = Object.values(snaps).flatMap((s) => s.data.filings.data.lately.filter((e) => e.docs.some((d) => d.filed > since))).length;
  const more = news.getByRole("button", { name: /\d+ more/ });
  if (await more.count()) await more.click();
  assert((await news.locator("li").count()) === want && want > first, `${await news.locator("li").count()} shown, ${want} filed since ${since}, ${first} in two weeks`);
  // What changed in ORCL's 10-Q, and the report itself.
  const orcl = news.locator("li", { hasText: "ORCL" }).filter({ hasText: "Results" });
  await orcl.getByTestId("filed-changed").waitFor();
  await axe(p);
  await p.reload();
  await news.getByText(/^Filed since your last visit/).waitFor(); // still this visit
  await orcl.getByRole("link").filter({ hasText: /^10-Q$/ }).click();
  await p.waitForURL((u) => u.pathname === "/stock/ORCL" && /^10-Q_/.test(u.searchParams.get("doc")));
  await section(p, "mdna");
  // Nothing new: it says so, in a line.
  await p.evaluate((since) => localStorage.setItem("iep.home-visit", JSON.stringify({ seen: new Date().toISOString(), since })), new Date(recorded).toISOString());
  await p.goto(base + "/");
  await p.getByTestId("filed-none").waitFor();
  await p.setViewportSize({ width: 320, height: 760 });
  const over = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert(over <= 0, `overflows by ${over}px at 320`);
  assert(p.errors.length === 0, p.errors.join(" | "));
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

await test("stock: four views are history entries with addresses of their own; old tab links land on the new place", async () => {
  const p = await page();
  await p.goto(base + "/stock/ORCL");
  const views = p.getByRole("navigation", { name: "Vistas de ORCL" });
  assert((await views.getByRole("link").count()) === 4, "four views");
  const current = (name) => views.getByRole("link", { name, exact: true }).getAttribute("aria-current");
  await views.getByRole("link", { name: "Cifras", exact: true }).click();
  await p.waitForURL(/tab=numbers/);
  const picker = p.getByTestId("view-picker");
  assert((await picker.innerText()).startsWith("Resultados"), `Numbers opens on ${await picker.innerText()}`);
  await pick(p, "Balance");
  await p.waitForURL(/view=balance/);
  await p.goBack();
  await p.waitForURL((u) => u.search === "?tab=numbers");
  await p.goBack();
  await p.waitForURL((u) => !u.search.includes("tab="));
  await until(async () => (await current("Gráfico")) === "page", "Back didn't return to the chart");
  await p.goForward();
  await p.waitForURL(/tab=numbers/);
  await until(async () => (await current("Cifras")) === "page", "Forward didn't return to Numbers");
  // Addresses from before the desk land on the new place, without an extra history entry.
  for (const [old, now] of [
    ["?tab=news", "?tab=filings"],
    ["?tab=overview", ""],
    ["?tab=business", "?tab=numbers&view=highlights"],
    ["?tab=numbers&view=income", "?tab=numbers&view=income"],
    ["?tab=numbers&view=dcf", "?tab=numbers&view=dcf"],
    ["?tab=insiders", "?tab=filings&view=insiders"],
  ]) {
    await p.goto(base + "/stock/ORCL" + old);
    await p.waitForURL((u) => u.search === now, { timeout: 5000 }).catch(() => {
      throw new Error(`${old} → ${new URL(p.url()).search}, expected ${now}`);
    });
  }
  assert((await current("Informes")) === "page", "the old insiders link");
  await p.context().close();
});

await test("desk: → opens the next company in the same view, running through the list opens only the one you stop on; the list, its keys and its place", async () => {
  const p = await page({ watchlist: ["MSFT", "KO", "NVDA", "ORCL"], lang: "en", user: newUser(), secSample: true });
  const opened = [];
  const events = [];
  p.on("request", (r) => {
    if (r.url().endsWith("/api/events")) events.push(r.postData());
    const m = r.url().match(/\/stock\/([A-Z]+)\?.*_rsc=/);
    if (m && !r.headers()["next-router-prefetch"]) opened.push(m[1]);
  });
  await p.goto(base + "/stock/MSFT?tab=numbers&view=cashflow&per=quarterly");
  const list = p.getByTestId("company-list");
  const on = () => list.locator("[data-on]").innerText().then((s) => s.split("\n")[0]);
  await p.getByRole("region", { name: /^Cash flow/ }).waitFor();
  assert((await on()) === "MSFT", `the list marks ${await on()}`);
  await list.getByRole("link", { name: /^KO\s+10-Q, / }).waitFor(); // each row's latest filing
  // One key: the next company, the same statement, the same periods.
  await p.keyboard.press("ArrowRight");
  await p.waitForURL((u) => u.pathname === "/stock/KO");
  assert(new URL(p.url()).search === "?tab=numbers&view=cashflow&per=quarterly", `the view was lost: ${p.url()}`);
  await p.getByRole("heading", { level: 1, name: /Coca-Cola/ }).waitFor();
  await p.getByRole("region", { name: /^Cash flow/ }).waitFor();
  // Two quick presses: the one in between is never opened (its price is never asked for).
  opened.length = 0;
  await p.keyboard.press("ArrowRight");
  await p.keyboard.press("ArrowRight");
  await until(async () => (await on()) === "ORCL", async () => `the highlight didn't follow the keys: ${await on()}`, 250);
  await p.waitForURL((u) => u.pathname === "/stock/ORCL");
  assert(!opened.includes("NVDA"), `opened on the way: ${opened.join(", ")}`);
  await p.getByRole("heading", { level: 1, name: /Oracle/ }).waitFor();
  await p.keyboard.press("ArrowRight"); // the end holds
  await p.waitForTimeout(500);
  assert(new URL(p.url()).pathname === "/stock/ORCL", "the end of the list doesn't hold");
  // Up and down inside the list; Back returns to the company before.
  await list.getByRole("link", { name: /^ORCL/ }).focus();
  await p.keyboard.press("ArrowUp");
  await p.waitForURL((u) => u.pathname === "/stock/NVDA");
  assert(await list.getByRole("link", { name: /^NVDA/ }).evaluate((el) => el === document.activeElement), "the focus left the list");
  await p.goBack();
  await p.waitForURL((u) => u.pathname === "/stock/ORCL");
  // A company typed or searched opens in the same view, and joins the list as recent.
  await p.locator("#stock-title").click();
  await p.keyboard.type("jpm");
  await p.getByRole("option", { name: /JPM/ }).first().waitFor();
  await p.keyboard.press("Enter");
  await p.waitForURL((u) => u.pathname === "/stock/JPM");
  assert(new URL(p.url()).searchParams.get("view") === "cashflow", `the view was lost: ${p.url()}`);
  // Moves are counted, never which company.
  assert(events.some((e) => e.includes("company_switched") && e.includes('"by":"keys"')) && !events.some((e) => /MSFT|KO|NVDA|ORCL|JPM/.test(e)), `events: ${events.join(" ")}`);
  await until(async () => (await on()) === "JPM", "the company opened isn't in the list");
  await axe(p);
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();
});

await test("desk: a figure opens the filing behind it beside the table, with every year; the 10-K reads in the panel; the next company keeps the same line", async () => {
  const p = await page({ width: 1440, watchlist: ["MSFT", "KO"], lang: "en", user: newUser(), secSample: true });
  await p.goto(base + "/stock/MSFT?tab=numbers");
  const table = p.getByRole("region", { name: /^Income statement/ });
  const row = (name) => table.getByRole("row", { name });
  await row(/^Net income/).waitFor();
  // The figure and its filing, checked against the API the table reads.
  const api = await p.evaluate(() => fetch("/api/sec/financials/MSFT").then((r) => r.json()));
  const net = api.data.annual.lines.netIncome;
  const last = net.length - 1;
  await row(/^Net income/).getByRole("button").nth(-2).click(); // the last column is the 12 months to date
  await p.waitForURL((u) => u.searchParams.get("line") === "netIncome");
  const card = p.getByTestId("figure-card");
  await card.waitFor();
  const shown = await p.getByTestId("figure-value").innerText();
  assert(shown === `$${(net[last].value / 1e9).toFixed(2)}B`, `the card shows ${shown}, the API ${net[last].value}`);
  const original = await card.getByRole("link", { name: /Original at the SEC/ }).getAttribute("href");
  assert(original.includes(net[last].accn.replace(/-/g, "")), `the card links ${original}, the figure came from ${net[last].accn}`);
  // Every year is a step to that year's figure and filing.
  const before = api.data.annual.periods[last - 1].label;
  await card.getByRole("button", { name: new RegExp(`^${before}`) }).click();
  await until(async () => (await p.getByTestId("figure-value").innerText()) === `$${(net[last - 1].value / 1e9).toFixed(2)}B`, "the year picked isn't shown");
  await axe(p);
  // The next company: the same line, as many years back.
  await p.keyboard.press("ArrowRight");
  await p.waitForURL((u) => u.pathname === "/stock/KO");
  const ko = await p.evaluate(() => fetch("/api/sec/financials/KO").then((r) => r.json()));
  const koNet = ko.data.annual.lines.netIncome;
  await until(async () => (await p.getByTestId("figure-value").innerText().catch(() => "")) === `$${(koNet.at(-2).value / 1e9).toFixed(2)}B`, "KO's figure isn't beside its table");
  // The panel hides and stays hidden on the next visit.
  await p.getByRole("button", { name: "Hide filings" }).first().click();
  await p.getByTestId("filing-panel").waitFor({ state: "hidden" });
  assert(!new URL(p.url()).searchParams.has("line"), "the figure stayed open");
  await p.goto(base + "/stock/MSFT");
  await p.getByRole("button", { name: "Show filings" }).waitFor();
  assert(!(await p.getByTestId("filing-panel").isVisible()), "the panel came back");
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();
});

await test("desk on a phone: a swipe moves to the next company; a figure's filing slides up as a sheet; no sideways scroll at 320 px", async () => {
  const p = await page({ width: 390, height: 844, touch: true, watchlist: ["MSFT", "KO", "NVDA"], lang: "es", user: newUser(), secSample: true });
  await p.goto(base + "/stock/MSFT?tab=numbers");
  const table = p.getByRole("region", { name: /^Resultados/ });
  await table.getByRole("row", { name: /^Beneficio neto/ }).waitFor();
  // It opens on the newest figures, not on the columns after them.
  const seen = await table.evaluate((el) => {
    const th = el.querySelector("[data-newest]").getBoundingClientRect();
    const box = el.getBoundingClientRect();
    return th.left >= box.left && th.right <= box.right + 1;
  });
  assert(seen, "the newest figures are out of view");
  // Real touches through the browser's own protocol: from the middle to the left, over the title.
  const cdp = await p.context().newCDPSession(p);
  const swipe = async (y, from, to) => {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: from, y }] });
    for (let i = 1; i <= 5; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: from + ((to - from) * i) / 5, y }] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };
  const title = await p.locator("#stock-title").boundingBox();
  await swipe(title.y + title.height / 2, 260, 60);
  await p.waitForURL((u) => u.pathname === "/stock/KO");
  assert(new URL(p.url()).searchParams.get("tab") === "numbers", "the swipe lost the view");
  await table.getByRole("row", { name: /^Beneficio neto/ }).waitFor();
  // Across the table the gesture scrolls the table: the company stays.
  const cell = await table.getByRole("row", { name: /^Beneficio neto/ }).boundingBox();
  await swipe(cell.y + 10, 200, 340);
  await p.waitForTimeout(500);
  assert(new URL(p.url()).pathname === "/stock/KO", "scrolling the table changed the company");
  // A figure: its filing in a sheet; closing it gives the table back.
  await table.getByRole("row", { name: /^Beneficio neto/ }).getByRole("button").last().tap();
  const sheet = p.getByRole("dialog");
  await sheet.getByTestId("figure-card").waitFor();
  await axe(p);
  await sheet.getByRole("button", { name: "Ocultar informes" }).tap();
  await sheet.waitFor({ state: "detached" });
  await p.waitForURL((u) => !u.searchParams.has("line"));
  await p.setViewportSize({ width: 320, height: 760 });
  for (const search of ["", "?tab=numbers", "?tab=numbers&view=compare&with=KO", "?tab=filings", "?tab=filings&view=filings", "?tab=research"]) {
    await p.goto(base + "/stock/MSFT" + search);
    await p.locator("#stock-title").waitFor();
    await p.waitForTimeout(250);
    const over = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert(over <= 0, `${search || "chart"} overflows by ${over}px at 320`);
  }
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();
});

await test("desk: a plan with unsaved changes is never lost to a key press; you choose to leave it", async () => {
  const p = await page({ watchlist: ["MSFT", "KO"], lang: "en", user: newUser() });
  await p.goto(base + "/stock/MSFT?tab=research");
  const text = p.locator("textarea").first();
  await text.fill("Cloud keeps compounding.");
  await p.locator("#stock-title").click();
  await p.keyboard.press("ArrowRight");
  await p.getByText("What you wrote about MSFT isn't saved.").waitFor();
  assert(new URL(p.url()).pathname === "/stock/MSFT", "the page changed without asking");
  assert((await text.inputValue()) === "Cloud keeps compounding.", "the text was lost");
  await p.getByRole("button", { name: "Go to KO without saving" }).click();
  await p.waitForURL((u) => u.pathname === "/stock/KO");
  assert(new URL(p.url()).searchParams.get("tab") === "research", p.url());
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
  const p = await page({ width: 1760 }); // the three controls side by side; narrower, they are one menu
  await p.route(/\/api\/sec\/financials\//, (r) => r.fulfill(json(financialsPayload())));
  await p.goto(base + "/stock/ORCL?tab=numbers&view=highlights");
  const fin = p.locator("main");
  await fin.getByText(/^Los ingresos crecieron un 10% al año entre FY2020 y FY2025/).waitFor();
  await fin.getByText("Por cada dólar de beneficio generó $1.42 de flujo de caja libre en los últimos 5 años.").waitFor();
  await fin.getByText(/^Tiene más caja que deuda: caja neta de \$10B al cierre de FY2025\./).waitFor();
  await pick(p, "Resultados");
  await p.waitForURL(/view=income/);
  await p.getByRole("columnheader", { name: "US$, miles de millones" }).waitFor();
  await p.getByText("No reportado desde FY2024").waitFor();
  await p.getByText("Acciones y BPA de años anteriores ajustados por el split 4:1 de 2022, para que los años se puedan comparar.").waitFor();
  const table = p.getByRole("region", { name: "Resultados · Anual" });
  assert((await table.getByRole("row", { name: /^Ingresos/ }).innerText()).includes("161.1"), "revenue in billions");
  await p.getByRole("button", { name: "% de ingresos" }).click();
  await p.getByText("Cada línea como porcentaje de los ingresos del mismo período.").waitFor();
  await until(async () => (await table.getByRole("row", { name: /^Costo de ventas/ }).innerText()).includes("60.0%"), "common size");
  await p.getByRole("button", { name: "Variación" }).click();
  await until(async () => (await table.getByRole("row", { name: /^Ingresos/ }).innerText()).includes("10.0%"), "growth");
  await axe(p);
  assert(new URL(p.url()).searchParams.get("as") === "growth", "how the statement reads isn't in the address");
  await pick(p, "Flujo de caja");
  await p.waitForURL(/view=cashflow/);
  await p.getByRole("button", { name: "Valores" }).click();
  const capex = p.getByRole("region", { name: "Flujo de caja · Anual" }).getByRole("row", { name: /^Inversión en activos/ });
  await until(async () => (await capex.innerText()).includes("(5.0)"), async () => `payments in parentheses: ${await capex.innerText()}`);
  await p.context().close();

  const phone = await page({ width: 360, height: 780, touch: true });
  await phone.route(/\/api\/sec\/financials\//, (r) => r.fulfill(json(financialsPayload())));
  for (const view of ["highlights", "income"]) {
    await phone.goto(base + `/stock/ORCL?tab=numbers&view=${view}`);
    await phone.getByText(view === "income" ? "US$, miles de millones" : /^Los ingresos crecieron/).waitFor();
    const over = await phone.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert(over <= 0, `${view}: page overflows by ${over}px`);
  }
  await axe(phone);
  await phone.context().close();
});

await test("overview: the condition score says why when no source can answer", async () => {
  const p = await page();
  await p.goto(base + "/stock/ORCL");
  await p.locator("#condition").getByText("La fuente de datos no está configurada.").first().waitFor();
  await p.context().close();
});

await test("overview: the condition score on the SEC sample: the score and its industry, six parts with their evidence, price apart", async () => {
  const p = await page({ lang: "en", secSample: true });
  await p.goto(base + "/stock/KO");
  const card = p.locator("#condition");
  await card.getByRole("heading", { name: "Business condition" }).waitFor();
  const c = await p.evaluate(() => fetch("/api/sec/condition/KO").then((r) => r.json()));
  assert(c.ok && c.data.score !== null, `condition: ${JSON.stringify(c).slice(0, 200)}`);
  assert((await card.getByTestId("condition-score").innerText()) === String(c.data.score), "the headline is the API's score");
  await card.getByText(new RegExp(`^Better than ${Math.round(c.data.betterThan * 100)}% of the other ${c.data.scored - 1} companies`)).waitFor();
  for (const part of c.data.parts) {
    const shown = await card.getByTestId(`condition-part-${part.key}`).innerText();
    assert(shown.replace(/\s/g, "") === (part.score === null ? "—" : `${part.score}/10`), `${part.key}: ${shown}`);
  }
  // A part opens its evidence: each measure with the industry median, and the filing lines behind them.
  const quality = card.locator("li[data-part=quality] > button");
  await quality.click();
  assert((await quality.getAttribute("aria-expanded")) === "true", "the part says it's open");
  const table = card.getByRole("region", { name: "Cash and earnings quality: each measure against the industry" });
  await table.getByRole("row", { name: /Operating cash flow \/ net income/ }).getByText(/^median /).waitFor();
  const filing = card.getByRole("link", { name: /^10-K filed / }).first();
  assert(/^https:\/\/www\.sec\.gov\/Archives\/edgar\/data\/21344\//.test(await filing.getAttribute("href")), "links the filing at the SEC");
  // Price stays apart, and in the demo it says why there's no reading.
  await card.getByTestId("condition-price").getByText(/^This needs real market prices\./).waitFor();
  assert((await card.getByRole("link", { name: "How it's calculated" }).getAttribute("href")) === "/methodology#condition", "methodology link");
  assert((await card.getByRole("link", { name: "Compare with another company" }).getAttribute("href")) === "/stock/KO?tab=numbers&view=compare", "compare link");
  // The year-on-year change says which part moved.
  await card.getByTestId("condition-change").waitFor();
  await axe(p);
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();

  const phone = await page({ lang: "es", width: 320, height: 760, touch: true, secSample: true });
  await phone.goto(base + "/stock/KO");
  await phone.locator("#condition").getByRole("heading", { name: "Estado del negocio" }).waitFor();
  await phone.locator("#condition li[data-part=strength] > button").click();
  await phone.getByRole("region", { name: "Solidez financiera: cada medida frente a la industria" }).waitFor();
  const over = await phone.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert(over <= 0, `page overflows by ${over}px`);
  const h = await phone.locator("#condition li[data-part] > button").first().evaluate((b) => b.getBoundingClientRect().height);
  assert(h >= 44, `part row is ${h}px tall`);
  await axe(phone);
  await phone.context().close();
});

await test("compare: another company beside this one inside Numbers; tickers are checked; old addresses land there", async () => {
  const p = await page({ lang: "en", secSample: true, watchlist: ["MSFT", "KO"], user: newUser() });
  await p.goto(base + "/compare?a=MSFT&b=ORCL");
  await p.waitForURL((u) => u.pathname === "/stock/MSFT" && u.searchParams.get("view") === "compare" && u.searchParams.get("with") === "ORCL");
  await p.getByTestId("compare-score-ORCL").waitFor();
  const [a, b] = await p.evaluate(() => Promise.all(["MSFT", "ORCL"].map((s) => fetch(`/api/sec/condition/${s}`).then((r) => r.json()))));
  for (const [s, c] of [["MSFT", a], ["ORCL", b]]) {
    const shown = (await p.getByTestId(`compare-score-${s}`).innerText()).replace(/\s/g, "");
    assert(shown === `${c.data.score}/10`, `${s}: ${shown}`);
  }
  const table = p.getByRole("region", { name: "Condition scores of MSFT and ORCL" });
  await table.getByRole("row", { name: /^Financial strength/ }).waitFor();
  await table.getByRole("row", { name: /^Debt \/ equity/ }).getByText(/^median /).first().waitFor();
  // The same ticker twice, or junk, is refused in place.
  const field = p.getByLabel("Compare with");
  const go = p.getByRole("button", { name: "Compare", exact: true });
  await field.fill("msft");
  await go.click();
  await p.getByRole("alert").getByText("That's the company on screen. Pick another one.").waitFor();
  await field.fill("12");
  await go.click();
  await p.getByRole("alert").getByText(/^Type a ticker/).waitFor();
  // One of your companies is one click.
  await p.getByRole("group", { name: "Your companies" }).getByRole("button", { name: "KO", exact: true }).click();
  await p.waitForURL((u) => u.searchParams.get("with") === "KO");
  await p.getByTestId("compare-score-KO").waitFor();
  await axe(p);
  await p.getByRole("link", { name: "Open KO" }).click();
  await p.waitForURL((u) => u.pathname === "/stock/KO");
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();

  const phone = await page({ lang: "es", width: 320, height: 760, touch: true, secSample: true });
  await phone.goto(base + "/stock/KO?tab=numbers&view=compare&with=NVDA");
  await phone.getByTestId("compare-score-NVDA").waitFor();
  const over = await phone.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert(over <= 0, `page overflows by ${over}px`);
  await axe(phone);
  await phone.context().close();
});

await test("condition score in lists: a column in your companies and in the screener, sortable and filtered by a minimum", async () => {
  const p = await page({ lang: "en", secSample: true, user: newUser(), watchlist: ["KO", "ORCL", "JPM"] });
  const want = await p.request.get(base + "/api/sec/condition?s=KO,ORCL,JPM").then((r) => r.json());
  assert(want.ok, `batch: ${JSON.stringify(want).slice(0, 200)}`);
  const score = (s) => want.data.items[s]?.score ?? null;
  await p.goto(base + "/");
  for (const s of ["KO", "ORCL", "JPM"]) {
    const cell = p.getByTestId(`condition-${s}`);
    await p.waitForFunction((s) => document.querySelector(`[data-testid="condition-${s}"]`)?.textContent.trim().length > 0, s);
    const shown = (await cell.locator("[aria-hidden=true]").first().innerText()).replace(/\s/g, "");
    assert(shown === (score(s) === null ? "—" : `${score(s)}/10`), `${s}: ${shown} vs ${score(s)}`);
  }
  await axe(p);

  // The screener: sorted by the score, best first; a minimum keeps only those at or above it.
  const all = (await (await fetch(base + "/api/sec/screener?size=all")).json()).data.rows;
  const scored = all.filter((r) => r.condition !== null).sort((a, b) => b.condition - a.condition);
  assert(scored.length >= 20, `scored: ${scored.length}`);
  await p.goto(base + "/screener?size=all&sort=condition");
  const cells = p.getByTestId("screener-condition");
  await p.waitForFunction(() => !document.querySelector("[aria-busy=true]") && document.querySelector("[data-testid=screener-condition]"));
  const first = (await cells.first().innerText()).trim();
  assert(first === String(scored[0].condition), `top ${first} vs ${scored[0].condition}`);
  await p.getByLabel("Condition: minimum (1–10)").fill("8");
  await p.waitForURL(/cs=8/);
  await p.waitForFunction(() => !document.querySelector("[aria-busy=true]"));
  await p.getByText(`${all.filter((r) => r.condition !== null && r.condition >= 8).length} of ${all.length} companies match`).waitFor();
  const shown = (await cells.allInnerTexts()).map((t) => Number(t.trim()));
  assert(shown.length > 0 && shown.every((n) => n >= 8), `shown ${shown}`);
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();
});

await test("filing watch: the Filings tab opens on a timeline of reports with their red flags, figures against a year before folded, what was checked; phones from 320 px", async () => {
  const p = await page({ lang: "en", secSample: true });
  const w = await p.request.get(base + "/api/sec/watch/NVDA").then((r) => r.json());
  assert(w.ok, `watch: ${JSON.stringify(w).slice(0, 200)}`);
  const flags = w.data.cards.reduce((n, c) => n + c.flags.length, 0);
  await p.goto(base + "/stock/NVDA?tab=filings");
  const view = p.getByTestId("watch");
  await view.getByRole("heading", { name: "Filing watch" }).waitFor();
  await view.getByTestId("watch-summary").getByText(flags === 1 ? "One red flag in the last two years." : `${flags} red flags in the last two years.`).waitFor();
  // Every card the API gives, each flag with its words, and each card's filing at the SEC.
  assert((await view.locator("[data-testid^=watch-card-]").count()) === w.data.cards.length, "a card per filing");
  const late = w.data.cards.find((c) => c.flags.some((f) => f.kind === "lateFiling"));
  if (late) {
    const card = view.getByTestId(`watch-card-${late.id}`);
    await card.locator("[data-flag=lateFiling]").getByText(/^Filed late\./).waitFor();
    // A report opens beside the timeline; anything the reader doesn't show, at the SEC.
    if (late.doc) await card.getByRole("button", { name: new RegExp(`^Read the ${late.form} of `) }).waitFor();
    else assert((await card.getByRole("link", { name: new RegExp(`^${late.form} of .* at the SEC$`) }).getAttribute("href")) === late.url, "links the filing");
  }
  // The figures fold open into their table.
  const report = w.data.cards.find((c) => c.figures.some((f) => f.before !== null));
  const fold = view.getByTestId(`watch-card-${report.id}`).getByTestId("watch-figures");
  await fold.locator("summary").click();
  await fold.getByRole("region", { name: new RegExp(`^${report.form} of .*: figures against the same period a year before$`) }).getByRole("row", { name: /^Revenue/ }).waitFor();
  // Only the flagged cards, when asked.
  await view.getByLabel("Only cards with red flags").check();
  assert((await view.locator("[data-testid^=watch-card-]").count()) === w.data.cards.filter((c) => c.flags.length).length, "only flagged cards");
  // What wasn't read is said once, not on every card.
  await view.getByTestId("watch-checked").getByText("not in the demo sample").first().waitFor();
  assert((await view.getByText(/didn't record reports' text/).count()) === 0, "the demo note is said once, under what was checked");
  assert((await view.getByRole("link", { name: "How each red flag is found" }).getAttribute("href")) === "/methodology#filing-watch", "methodology link");
  await axe(p);
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();

  // A company whose recent list doesn't reach two years back says where the timeline starts.
  const phone = await page({ lang: "es", width: 320, height: 760, touch: true, secSample: true });
  await phone.goto(base + "/stock/JPM?tab=filings&view=watch");
  await phone.getByTestId("watch-covered").getByText(/^Esta empresa presenta tantos documentos/).waitFor();
  await phone.getByTestId("watch-figures").first().locator("summary").click();
  const over = await phone.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert(over <= 0, `page overflows by ${over}px`);
  const h = await phone.getByTestId("watch-figures").first().locator("summary").evaluate((e) => e.getBoundingClientRect().height);
  assert(h >= 44, `fold is ${h}px tall`);
  await axe(phone);
  await phone.context().close();
});

await test("management: ten years of where the cash went, read year by year with the keys, what the years add up to and capital efficiency; a bank says why there are no shares; phones from 320 px", async () => {
  const p = await page({ lang: "en", secSample: true });
  const fin = await p.request.get(base + "/api/sec/financials/NVDA").then((r) => r.json());
  assert(fin.ok, `financials: ${JSON.stringify(fin).slice(0, 200)}`);
  const labels = fin.data.annual.periods.map((x) => x.label).slice(-10);
  await p.goto(base + "/stock/NVDA?tab=numbers");
  await pick(p, "Management");
  await p.waitForURL(/view=management/);
  const view = p.getByTestId("management");
  await view.getByRole("heading", { name: "Where the cash went" }).waitFor();
  // The readout starts on the latest year; the keys walk the years.
  const readout = view.getByTestId("management-readout");
  await readout.getByText(new RegExp(`^${labels.at(-1)}: operating cash flow \\$`)).waitFor();
  const chart = view.getByTestId("management-chart");
  await chart.focus();
  await p.keyboard.press("ArrowLeft");
  await readout.getByText(new RegExp(`^${labels.at(-2)}: `)).waitFor();
  await p.keyboard.press("Home");
  await readout.getByText(new RegExp(`^${labels[0]}: `)).waitFor();
  // The sentences: the years they cover, the gap in capital spending NVDA's own tag leaves, the return.
  const says = view.getByTestId("management-says");
  await says.getByText(new RegExp(`^From ${labels[0]} to ${labels.at(-1)} the business brought in \\$`)).waitFor();
  await says.getByText(/^Where that cash went: \d+% to capital spending, \d+% to acquisitions, \d+% to dividends, and \d+% to buybacks\.$/).waitFor();
  await says.getByText(/the filings give no capital spending under the standard XBRL tags/).waitFor();
  await says.getByText(/each dollar reinvested added about \$/).waitFor();
  const eff = view.getByTestId("management-efficiency");
  for (const name of ["Return on money reinvested", "Share count, a year", "Stock pay ÷ free cash flow"]) await eff.getByText(name, { exact: true }).waitFor();
  // The figures by year: newest first, a missing figure as a dash.
  await view.getByText("See the figures by year").click();
  const table = view.getByRole("region", { name: "Where the cash went, NVDA" });
  await table.getByRole("row", { name: new RegExp(`^${labels.at(-1)} `) }).waitFor();
  assert((await view.getByRole("link", { name: "How each measure is worked out" }).getAttribute("href")) === "/methodology#management", "methodology link");
  await axe(p);
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();

  // A bank: operating cash flow nets to less than nothing, so no shares; the chart and the share count stay.
  const phone = await page({ lang: "es", width: 320, height: 760, touch: true, secSample: true });
  await phone.goto(base + "/stock/JPM?tab=numbers&view=management");
  const bank = phone.getByTestId("management");
  await bank.getByTestId("management-says").getByText(/^El flujo de caja operativo sumó −\$.* así que no hay una parte que repartir/).waitFor();
  await bank.getByTestId("management-efficiency").getByText("Faltan las cifras de algún año en los informes").first().waitFor();
  await bank.getByTestId("management-chart").tap();
  const over = await phone.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert(over <= 0, `page overflows by ${over}px`);
  await axe(phone);
  await phone.context().close();
});

// ---- Metrics: every line a chart (lib/metricSeries.ts) ---------------------------------------------

/** A line's yearly figures as the app prints them, from the financials payload the page itself reads. */
async function figures(p, symbol, line) {
  const { annual } = (await p.request.get(base + "/api/sec/financials/" + symbol).then((r) => r.json())).data;
  return annual.periods.map(({ label }, i) => ({ label, text: `$${(annual.lines[line][i].value / 1e9).toFixed(2)}B` }));
}

await test("metrics: a line's name charts it and a company beside it is one more click; the keys read each period; a figure opens its filing; Back closes the chart", async () => {
  const p = await page({ lang: "en", width: 1440, height: 1000, watchlist: ["MSFT", "NVDA", "KO"], secSample: true });
  const chart = p.getByTestId("chart-above");
  const line = (s) => chart.locator(`li[data-symbol=${s}]`);
  const table = p.getByRole("region", { name: "Income statement" });
  await p.goto(base + "/stock/MSFT?tab=numbers&view=income");
  await table.waitFor();
  // Two clicks: the line, the company.
  await table.locator("[data-chart=revenue]").click();
  await chart.getByTestId("chart-companies").getByRole("button", { name: "NVDA" }).click();
  await p.waitForURL((u) => u.searchParams.get("m") === "revenue" && u.searchParams.get("vs") === "NVDA");
  const newest = await figures(p, "MSFT", "revenue");
  await until(async () => (await line("NVDA").innerText()).includes("$"), "NVDA's line has no figure");
  assert((await line("MSFT").innerText()).includes(newest.at(-1).text), `the chart says ${await line("MSFT").innerText()}, the filing ${newest.at(-1).text}`);
  // The left arrow reads the period before, on the company's own fiscal year.
  const plot = chart.getByTestId("line-plot");
  await plot.focus();
  await plot.press("Home");
  await until(async () => (await line("MSFT").innerText()).includes(newest.at(-10).label), async () => `Home reads ${await line("MSFT").innerText()}, not ${newest.at(-10).label}`);
  assert(new URL(p.url()).pathname === "/stock/MSFT", "the arrows moved to another company");
  await axe(p);
  // The same figures as a table.
  await chart.getByText("See the figures").click();
  await chart.getByRole("row", { name: new RegExp(`${newest.at(-1).label}.*${newest.at(-1).text.replace(/[$.]/g, "\\$&")}`) }).waitFor();
  // Its figure opens beside the page, where the filing is one click away.
  await plot.press("End");
  await line("MSFT").getByRole("button", { name: /See the filing it comes from/ }).click();
  await p.getByTestId("figure-card").getByTestId("figure-value").getByText(newest.at(-1).text).waitFor();
  // The next company keeps the chart; the one now on the page isn't beside itself.
  await p.keyboard.press("Escape");
  await p.goto(base + "/stock/MSFT?tab=numbers&view=income&m=revenue&vs=NVDA");
  await line("NVDA").waitFor();
  await p.getByTestId("company-list").getByRole("link", { name: /NVDA/ }).first().click();
  await p.waitForURL((u) => u.pathname === "/stock/NVDA" && u.searchParams.get("m") === "revenue" && !u.searchParams.has("vs"));
  await line("NVDA").waitFor();
  // The close button, and Back.
  await chart.getByRole("button", { name: "Close the chart" }).click();
  await chart.waitFor({ state: "detached" });
  await p.goBack();
  await chart.waitFor();
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();
});

await test("metrics: one figure, one value: the table, its card, the chart, the ratios, the score and the screener agree; a line in another unit says so instead of a second axis", async () => {
  const p = await page({ lang: "en", width: 1440, height: 1000, watchlist: ["MSFT", "KO"], secSample: true });
  await p.goto(base + "/stock/KO?tab=numbers&view=ratios&m=roic&line=roic");
  const row = p.locator("[data-row=roic]");
  const newest = row.getByRole("button", { name: /^ROIC.*, FY/ }).last();
  const said = (await newest.innerText()).trim();
  assert(/^\d+\.\d%$/.test(said), `return on capital reads ${said}`);
  await p.getByTestId("figure-value").getByText(said, { exact: true }).waitFor();
  await until(async () => (await p.getByTestId("chart-above").locator("li[data-symbol=KO]").innerText()).includes(said), "the chart shows another value");
  // The card says how it's worked out, from lines that open their own filing.
  const inputs = p.getByTestId("figure-inputs").getByRole("button");
  assert((await inputs.count()) >= 3, `${await inputs.count()} lines behind it`);
  await axe(p);
  await inputs.first().click();
  await p.waitForURL((u) => u.searchParams.get("line") === "operatingIncome" && u.searchParams.get("view") === "ratios");
  await p.getByTestId("figure-excerpt").waitFor();
  // The score and the screener read the same figure (the score states it in points).
  const score = await p.evaluate(() => fetch("/api/sec/condition/KO").then((r) => r.json()));
  const inScore = JSON.stringify(score.data).match(/"key":"roic"[^{}]*?"value":(-?[\d.]+)/);
  const screener = (await p.evaluate(() => fetch("/api/sec/ratios/KO").then((r) => r.json()))).data;
  assert(inScore && `${(inScore[1] * 100).toFixed(1)}%` === said, `the score reads ${inScore?.[1]}, the table ${said}`);
  assert(screener.industry.roic && screener.group.size >= 10, "no industry to compare with");
  // Dollars beside a percentage: named, not drawn, with a way to read them together.
  await p.goto(base + "/stock/KO?tab=numbers&view=income&m=revenue&vs=~epsDiluted");
  const other = p.getByTestId("chart-above").locator("li[data-line=epsDiluted]");
  await other.getByText(/is in another unit than the first line, so it isn't drawn/).waitFor();
  await other.getByRole("button", { name: "Read them as change" }).click();
  await p.waitForURL((u) => u.searchParams.get("as") === "growth");
  await until(async () => /%/.test(await other.innerText()), "the change isn't drawn");
  // By quarter, what needs twelve months of income says so.
  await p.goto(base + "/stock/KO?tab=numbers&view=ratios&per=quarterly");
  await p.getByTestId("ratios-view").getByText(/^Not shown by quarter, because they need twelve months of income: .*ROIC/).waitFor();
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();
});

await test("segments: ten years and by quarter from each past filing; where a company measures a line another way the table marks it, the chart breaks and both say why; a phone at 320 px", async () => {
  const p = await page({ lang: "en", width: 1440, height: 1000, watchlist: ["MSFT"], secSample: true });
  // Every sample company's past reports give at least ten years of its present breakdown, each with its filing.
  for (const s of ["MSFT", "NVDA", "KO", "JPM", "ORCL"]) {
    const r = await p.request.get(base + `/api/sec/segments/${s}/history`).then((x) => x.json());
    assert(r.ok && r.data.pending === 0 && r.data.failed === 0, `${s} segments: ${JSON.stringify(r).slice(0, 200)}`);
    const lines = r.data.lines.filter((l) => l.annual.points.at(-1));
    assert(lines.length >= 3 && lines.some((l) => l.annual.points.filter(Boolean).length >= 8), `${s}: ${lines.length} lines today`);
    assert(lines.every((l) => l.annual.points.every((x) => !x || r.data.reports[x.accn])), `${s}: a figure without its filing`);
  }
  await p.goto(base + "/stock/MSFT?tab=numbers&view=segments");
  const view = p.getByTestId("segments-view");
  const table = view.getByRole("region", { name: "Segments of MSFT" });
  await table.waitFor();
  await view.getByTestId("segments-says").getByText(/^Productivity and Business Processes is the largest: \d+% of revenue in FY\d{4}\.$/).waitFor();
  // The year Microsoft moved products between segments: said with both figures, and marked in the table.
  await view.getByTestId("segments-notes").getByText(/^Segments: measured another way from FY2023 on\. The 10-Q filed Oct 30, 2024 gives FY2024 again: .*Intelligent Cloud, \$[\d.]+B instead of \$[\d.]+B/).first().waitFor();
  assert((await table.locator("td[data-break]").count()) >= 3, "the table doesn't mark the break");
  await table.locator("[data-chart='segments:IntelligentCloudMember']").click();
  const chart = p.getByTestId("chart-above");
  await chart.getByTestId("chart-breaks").getByText(/^Intelligent Cloud is measured another way from FY2023\. For FY2024 the earlier filing gave \$[\d.]+B/).waitFor();
  const runs = await chart.locator("[data-testid=line-plot] svg path").count();
  assert(runs >= 2, `the line is joined across the break (${runs} run)`);
  await axe(p);
  // Growth is never worked out across it.
  await p.goto(base + "/stock/MSFT?tab=numbers&view=segments&as=growth");
  const grown = p.locator("[data-row='segments:IntelligentCloudMember']");
  await grown.getByRole("button", { name: /FY2026: \+/ }).waitFor();
  assert((await p.request.get(base + "/api/sec/segments/MSFT/history").then((x) => x.json())).data.lines.find((l) => l.id === "segments:IntelligentCloudMember").annual.points.every((x) => !x || x.base === null || x.base > 0), "a base below zero");
  // By quarter, a figure opens the filing that gives it.
  await p.goto(base + "/stock/MSFT?tab=numbers&view=segments&per=quarterly&by=products");
  const linkedin = p.locator("[data-row='products:LinkedInCorporationMember']").getByRole("button", { name: /^LinkedIn, Q\d/ }).last();
  await linkedin.click();
  await p.getByTestId("figure-card").getByRole("button", { name: /^Open it in the 10-[KQ]$/ }).click();
  await p.getByTestId("reader").waitFor();
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();

  // The address the management view used to hold them at still answers; a phone picks the cut and scrolls inside the table.
  const phone = await page({ lang: "es", width: 320, height: 760, touch: true, secSample: true });
  await phone.goto(base + "/stock/KO?tab=numbers&view=segments");
  const ko = phone.getByTestId("segments-view");
  await ko.getByRole("region", { name: "Segmentos de KO" }).getByRole("row", { name: /^Eliminaciones entre segmentos/ }).waitFor();
  const cuts = await ko.getByRole("group", { name: "Repartir los ingresos por" }).getByRole("button").all();
  assert(cuts.length === 3, `${cuts.length} ways to break revenue down`);
  for (const b of cuts) {
    const box = await b.boundingBox();
    assert(box.height >= 44 && box.x >= 0 && box.x + box.width <= 320, `picker button ${JSON.stringify(box)}`);
  }
  await ko.getByRole("button", { name: "Regiones" }).tap();
  await ko.getByRole("region", { name: "Regiones de KO" }).getByRole("row", { name: /^Estados Unidos/ }).waitFor();
  const over = await phone.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert(over <= 0, `page overflows by ${over}px`);
  await axe(phone);
  await phone.context().close();
});

await test("company figures: “msft azure growth” in the command box charts it; the figure shows its sentence and the report opens there; a name nothing matches says so", async () => {
  const p = await page({ lang: "en", width: 1440, height: 1000, watchlist: ["MSFT", "KO"], user: newUser(), secSample: true });
  await p.goto(base + "/");
  await p.getByTestId("company-MSFT").waitFor();
  await p.keyboard.press("Control+k");
  await p.getByRole("combobox", { name: /command/i }).fill("msft azure growth");
  await p.getByRole("option", { name: /MSFT · .*azure growth/i }).first().waitFor();
  await p.keyboard.press("Enter");
  await p.waitForURL((u) => u.pathname === "/stock/MSFT" && u.searchParams.get("m") === "kpi:azure-revenue" && !u.searchParams.has("find"));
  const chart = p.getByTestId("chart-above");
  await chart.locator("li").getByText("+41%").waitFor();
  // The figure, in Microsoft's words, in its 10-K.
  await p.locator("[data-row='kpi:azure-revenue']").getByRole("button", { name: /FY2026: \+41%/ }).click();
  const card = p.getByTestId("figure-card");
  await card.getByTestId("figure-quote").getByText("Azure and other cloud services revenue increased 41%.").waitFor();
  await card.getByText(/^SEC EDGAR \(the text of the report\)/).waitFor();
  await axe(p);
  await card.getByRole("button", { name: /^Open it in the 10-K$/ }).click();
  const place = p.getByTestId("reader").getByText("Azure and other cloud services revenue increased 41%.").first();
  await place.waitFor();
  await until(async () => place.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const b = el.closest("[data-scroller]").getBoundingClientRect();
    return r.top >= b.top && r.bottom <= b.bottom;
  }), "the sentence is out of view");
  // Nothing by that name: said, with what the company does report still there.
  await p.goto(base + "/stock/KO?tab=numbers&view=segments&find=azure+growth");
  await p.getByTestId("find-missing").getByText("No line of KO matches “azure growth”.").waitFor();
  await p.getByRole("region", { name: "Segments of KO" }).waitFor();
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();
});

await test("boards: a chart saved in two clicks is on the board with its newest figure; a new filing's figure says so once; taking one off can be undone; a board is renamed and deleted; a phone at 320 px", async () => {
  const p = await page({ lang: "en", width: 1440, height: 1000, watchlist: ["MSFT", "NVDA"], secSample: true });
  await p.goto(base + "/boards");
  await p.getByTestId("boards-empty").getByRole("link", { name: "Open MSFT's numbers" }).click();
  await p.waitForURL((u) => u.pathname === "/stock/MSFT" && u.searchParams.get("m") === "revenue");
  await until(() => p.getByTestId("save-chart").isEnabled(), "the chart can't be saved");
  await p.getByTestId("save-chart").click();
  await p.getByRole("button", { name: "Create and save" }).click();
  await p.getByTestId("save-chart").getByText("Saved on My charts").waitFor();
  await p.keyboard.press("Escape");
  // A second one, of two companies, by last 12 months.
  await p.goto(base + "/stock/NVDA?tab=numbers&view=ratios&per=ttm&m=roic&vs=MSFT");
  await until(() => p.getByTestId("save-chart").isEnabled(), "the second chart can't be saved");
  await p.getByTestId("save-chart").click();
  await p.getByRole("button", { name: /^My charts/ }).click();
  await p.getByTestId("save-chart").getByText("Saved on My charts").waitFor();
  await p.goto(base + "/boards");
  const charts = p.getByTestId("saved-chart");
  await until(async () => (await charts.count()) === 2, "the board doesn't hold both");
  const revenue = (await figures(p, "MSFT", "revenue")).at(-1);
  const first = p.locator("[data-testid=saved-chart][data-line=revenue]");
  await first.getByText(revenue.text).first().waitFor();
  await first.getByText(new RegExp(`^${revenue.label} · 10-K filed `)).waitFor();
  assert((await p.getByTestId("chart-new").count()) === 0, "a chart just saved says it's new");
  await axe(p);
  // The last visit was before this year's 10-K: it says so, and not the next time.
  await until(async () => p.evaluate(() => JSON.parse(localStorage.getItem("iep.boards.v1"))[0].charts.every((c) => c.seen)), "what was seen isn't kept");
  await p.evaluate(() => {
    const b = JSON.parse(localStorage.getItem("iep.boards.v1"));
    b[0].charts[0].seen = "2025-06-30";
    localStorage.setItem("iep.boards.v1", JSON.stringify(b));
  });
  await p.reload();
  await first.getByText("New since your last visit").waitFor();
  await p.reload();
  await first.getByText(revenue.text).first().waitFor();
  assert((await p.getByTestId("chart-new").count()) === 0, "it says new twice");
  // Off the board and back, in its place.
  await first.getByRole("button", { name: /^Options for / }).click();
  await p.getByRole("menuitem", { name: "Take off the board" }).click();
  await until(async () => (await charts.count()) === 1, "it stays on the board");
  await p.getByRole("button", { name: "Undo" }).click();
  await until(async () => (await charts.first().getAttribute("data-line")) === "revenue", "it isn't back in its place");
  // It opens with its table, read the same way.
  await p.locator("[data-testid=saved-chart][data-line=roic]").getByRole("heading").getByRole("link").click();
  await p.waitForURL((u) => u.pathname === "/stock/NVDA" && u.searchParams.get("per") === "ttm" && u.searchParams.get("m") === "roic" && u.searchParams.get("vs") === "MSFT");
  await p.goto(base + "/boards");
  await p.getByRole("button", { name: "Rename" }).click();
  await p.getByRole("textbox", { name: "Board name" }).fill("Software");
  await p.getByRole("button", { name: "Done" }).click();
  await p.getByRole("region", { name: "Software" }).waitFor();
  await p.getByRole("button", { name: "Delete board" }).click();
  await p.getByText("Delete “Software” and its 2 charts?").waitFor();
  await p.getByRole("button", { name: "Delete", exact: true }).click();
  await p.getByTestId("boards-empty").waitFor();
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();

  const phone = await page({ lang: "es", width: 320, height: 760, touch: true, watchlist: ["KO"], secSample: true });
  await phone.goto(base + "/stock/KO?tab=numbers&view=income&m=revenue&vs=MSFT,NVDA,JPM,ORCL");
  const c = phone.getByTestId("chart-above");
  await until(async () => (await c.locator("li").allInnerTexts()).filter((x) => x.includes("$")).length === 5, "the phone doesn't draw five lines");
  await c.getByText("En un gráfico caben cinco líneas. Quita una para añadir otra.").waitFor();
  await phone.getByTestId("save-chart").tap();
  await phone.getByRole("button", { name: "Crear y guardar" }).tap();
  await phone.goto(base + "/boards");
  await phone.getByTestId("saved-chart").locator("li").first().getByText(/\$/).waitFor();
  const over = await phone.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert(over <= 0, `the board overflows by ${over}px`);
  await axe(phone);
  await phone.context().close();
});

await test("promises against results: last year's 10-K outlook beside this year's figures; with AI on, each claim quotes its sentence and the figures it was checked against; a company with one 10-K says so; phones from 320 px", async () => {
  // Without an AI key (the demo): the sentences and the figures, side by side, and why there's no matching.
  const p = await page({ lang: "en", secSample: true });
  await p.goto(base + "/stock/NVDA?tab=numbers&view=management");
  const nvda = p.getByTestId("promises");
  await nvda.getByRole("heading", { name: "Promises against results" }).waitFor();
  await nvda.getByText(/^What the FY2025 10-K said the company expected, against what the FY2026 10-K reports\./).waitFor();
  await nvda.getByText(/^\d+ sentences from the MD&A about what the company expected, and \d+ figures from the next 10-K\.$/).waitFor();
  await nvda.getByText(/isn't switched on here/).waitFor();
  const all = nvda.getByTestId("promises-all");
  await all.getByText(/^Everything read: \d+ sentences and \d+ figures$/).click();
  await all.getByText(/We expect to increase capital expenditures in fiscal year 2026/).waitFor();
  await all.getByText(/^Capital spending · FY2026: /).waitFor();
  assert((await nvda.getByRole("link", { name: "How the outlook is read and matched" }).getAttribute("href")) === "/methodology#promises", "methodology link");
  await axe(p);
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();

  // With AI on (stubbed: no real call): asked for, written, and every claim shows what it rests on.
  const on = await page({ lang: "en", secSample: true });
  let real = null;
  await on.route(/\/api\/promises\/ORCL/, async (r) => {
    if (!real) real = await (await r.fetch({ method: "GET" })).json();
    const d = { ...real.data, canGenerate: true };
    delete d.why;
    if (r.request().method() !== "POST") return r.fulfill(json({ ...real, data: d }));
    const s = d.statements.find((x) => /cloud services revenues relative to our total revenues/.test(x.text));
    const f = d.facts.find((x) => x.label === "Revenue · FY2026");
    assert(s && f, "the ORCL sample's sentence and figure");
    r.fulfill(json({ ...real, data: { ...d, generatedAt: "2026-12-08T15:00:00Z", model: "claude-opus-5-5", claims: [
      { expected: "Cloud would keep growing as a share of revenue.", sentences: [s.id], outcome: "unclear", happened: "The figures give total revenue, not cloud services on their own.", results: [] },
      { expected: "Revenue would keep rising.", sentences: [s.id], outcome: "met", happened: "Revenue rose.", results: [f.id] },
    ] } }));
  });
  await on.goto(base + "/stock/ORCL?tab=numbers&view=management");
  const orcl = on.getByTestId("promises");
  await orcl.getByRole("button", { name: "Check them against the results" }).click();
  const claims = orcl.getByRole("list", { name: "What was expected, and what happened" });
  await claims.getByText("Can't tell", { exact: true }).waitFor();
  await claims.getByText("Met", { exact: true }).waitFor();
  await claims.locator("blockquote", { hasText: /cloud services revenues relative to our total revenues/ }).first().waitFor();
  await claims.getByText(/^Revenue · FY2026: /).waitFor();
  await orcl.getByText(/^Matched by Claude \(claude-opus-5-5\)/).waitFor();
  await axe(on);
  assert(on.errors.length === 0, on.errors.join(" | "));
  await on.context().close();

  // A phone: a company whose filings list holds one 10-K says so; another's sentences fit at 320 px.
  const phone = await page({ lang: "es", width: 320, height: 760, touch: true, secSample: true });
  await phone.goto(base + "/stock/JPM?tab=numbers&view=management");
  await phone.getByTestId("promises").getByText(/^Por ahora solo hay un 10-K/).waitFor();
  await phone.goto(base + "/stock/KO?tab=numbers&view=management");
  await phone.getByTestId("promises-all").getByText(/^Todo lo leído: /).tap();
  await phone.getByTestId("promises-all").getByText(/^Ingresos · FY2025: /).first().waitFor();
  const over = await phone.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert(over <= 0, `page overflows by ${over}px`);
  await axe(phone);
  await phone.context().close();
});

await test("methodology: the condition score's track record is drawn from past years' filings", async () => {
  const p = await page({ lang: "en", secSample: true });
  await p.goto(base + "/methodology#condition-track-record");
  const section = p.locator("#condition-track-record");
  const t = await p.evaluate(() => fetch("/api/sec/condition/track-record").then((r) => r.json()));
  assert(t.ok && t.data.years.length > 0, `track record: ${JSON.stringify(t).slice(0, 200)}`);
  const table = section.getByRole("region", { name: new RegExp(`scores from ${t.data.years[0]} to ${t.data.years.at(-1)}$`) });
  for (let score = 1; score <= 10; score++) await table.getByRole("row", { name: new RegExp(`^${score} `) }).waitFor();
  await section.getByText(/survivorship bias/).waitFor();
  await axe(p);
  await p.context().close();
});

// ---- Data tabs (the shared resource state machine, lib/resource.ts) -----------------------------

await test("data tabs: an expired beta session asks to sign in again and comes back to the same tab", async () => {
  const p = await page();
  // The gate answers 401 without our envelope; before, most tabs showed an empty message.
  await p.route(/\/api\/sec\/(financials|ratios)\//, (r) => r.fulfill(json({ error: "beta_required" }, 401)));
  await p.goto(base + "/stock/ORCL?tab=numbers&view=ratios");
  await p.getByText("Tu acceso a la beta caducó. Vuelve a entrar para ver esta sección.").first().waitFor();
  const link = p.getByRole("link", { name: "Volver a entrar a la beta" }).first();
  const href = await link.getAttribute("href");
  assert(href === "/beta?next=%2Fstock%2FORCL%3Ftab%3Dnumbers%26view%3Dratios", `href ${href}`);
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
  // The filing panel beside the page says the same of its own source (every SEC route is blocked here).
  await p.locator("section").getByText("La fuente de datos no está configurada.").waitFor();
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
  await p.locator("[data-price-basis=none]").getByText("Price unavailable").waitFor();
  const none = p.locator("[data-price-note=none]");
  assert((await none.innerText()).includes("isn't included in the current data plan"), await none.innerText());
  await p.locator("#price").waitFor();
  assert((await p.getByRole("navigation", { name: "Views of HIMS" }).getByRole("link").count()) === 4, "views missing");
  await axe(p);
  // Last daily close and stored price: the price is shown, labelled with what it is.
  await p.goto(base + "/stock/SMCI");
  await p.locator("[data-price-basis=close]").getByText(/^Close, /).waitFor();
  await p.locator("[data-price-note=close]").getByText(/^Closing price of/).waitFor();
  await p.goto(base + "/stock/AMD");
  await p.locator("[data-price-basis=stored]").getByText(/^Stored, /).waitFor();
  const stored = p.locator("[data-price-note=stored]");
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
  // The history records it; the chart view says it against the price (below).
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
  await p.getByRole("navigation", { name: "Views of KO" }).getByRole("link", { name: "Chart" }).click();
  await p.locator("#research-card").getByText(thesisText).waitFor();
  await p.getByTestId("fair-value-line").getByText("Your fair value: $75.00").waitFor();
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

  // Step 3: how much to risk, from the plan's own entry and stop: the money, the share at risk and the distance to the stop.
  const sizing = guide.locator("#size");
  await sizing.getByTestId("size-from-plan").getByText(`stop $${stopValue.toFixed(2)}`, { exact: false }).waitFor();
  await sizing.getByText("Type the money you invest with.").waitFor();
  await sizing.getByLabel("Money you invest with").fill("10000");
  const atRisk = async () => (await sizing.locator("dt", { hasText: "Money at risk" }).locator("xpath=following-sibling::dd[1]").innerText()).split("\n")[0];
  await sizing.locator("dt", { hasText: "Money at risk" }).waitFor();
  assert(/^\$(99\.9\d|100\.00)$/.test(await atRisk()), `1% at risk: ${await atRisk()}`);
  await sizing.getByText(/^If it reaches your target \(\$[\d,.]+\), you'd gain \$[\d,.]+: [\d.]+ times what you risk\.$/).waitFor();
  await sizing.getByLabel("Share of your money at risk").fill("2");
  await until(async () => /^\$(199\.9\d|200\.00)$/.test(await atRisk()) || (await sizing.getByText(/^Your money covers/).count()) > 0, "2% at risk");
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
  assert((await p.getByTestId("risk-compare-link").count()) === 0, "a followed list has no result to compare");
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

await test("portfolio risk: your holdings weighted by value at the last close, and the way to your result against SPY and QQQ on the home page; with nothing held, an offer to try the followed list", async () => {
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
    return { KO: await h("KO"), MSFT: await h("MSFT") };
  });
  // 30 KO and 6 MSFT, valued at the last shared close.
  const w = riskFromCloses([data.KO, data.MSFT], [0.5, 0.5], 1);
  const value = { KO: 30 * w.lastClose[0], MSFT: 6 * w.lastClose[1] };
  const total = value.KO + value.MSFT;
  const rows = Object.fromEntries((await p.getByTestId("risk-holding").allInnerTexts()).map((t) => [t.split(/\s/)[0], t]));
  for (const s of ["KO", "MSFT"]) assert(rows[s]?.includes(fixedPct(value[s] / total)), `${s} weight: ${rows[s]} vs ${fixedPct(value[s] / total)}`);
  const want = riskFromCloses([data.KO, data.MSFT], [value.KO / total, value.MSFT / total], 1);
  assert((await p.getByTestId("risk-volatility").innerText()) === fixedPct(want.vol), `volatility ${await p.getByTestId("risk-volatility").innerText()} vs ${fixedPct(want.vol)}`);
  await axe(p);
  // Your result against SPY and QQQ is told once, in the home page's summary: the risk page links there.
  await p.getByTestId("risk-compare-link").click();
  await p.waitForURL((u) => u.pathname === "/" && u.hash === "#portfolio-summary");
  await p.locator("#portfolio-summary").getByTestId("bench-SPY").waitFor();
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

await test("institutions: a company's 13F holders on the SEC sample, the quarter and its 45-day lag first; each holder's part worked out again from the shares; reached from the Filings tab; outside the sample said so; 320 px in Spanish", async () => {
  const p = await page({ lang: "en", theme: "dark", colorScheme: "dark", secSample: true });
  await p.goto(base + "/stock/KO?tab=filings");
  await pick(p, "Institutions");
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
  await p.getByTestId("stats-desk").getByText("Moved to another company").waitFor();
  await axe(p);
  await p.context().close();
});

await test("error tracking: an uncaught error in the browser reaches /stats as its route's pattern with the ticker and amounts taken out; the endpoint refuses other sites and junk; provider failures have their own table", async () => {
  const p = await page({ lang: "en" });
  await p.goto(base + "/stock/MSFT");
  await p.getByRole("navigation", { name: "Views of MSFT" }).waitFor();
  const stamp = Date.now().toString(36).replace(/\d/g, "");
  const sent = p.waitForResponse((r) => r.url().endsWith("/api/errors") && r.request().method() === "POST");
  // The tab is in the server's HTML; the reporter starts once the page hydrates. Until then a throw
  // goes unheard, so throw until one is (the same message is reported once).
  const boom = () => p.evaluate((word) => setTimeout(() => { throw new TypeError(`Boom ${word} for MSFT at $430.25 from "Microsoft" via https://example.com/x?symbol=MSFT`); }), stamp).catch(() => {});
  const again = setInterval(boom, 300);
  await boom();
  const body = await sent.then((r) => r.request().postData()).finally(() => clearInterval(again));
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
  await p.goto(base + "/stock/NVDA?tab=numbers&view=highlights");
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
  await p.goto(base + "/stock/ORCL?tab=numbers&view=highlights");
  await sec.getByText("Altman Z″-score", { exact: true }).waitFor();
  await sec.getByText(/^\d+\.\d\d$/).first().waitFor();
  await sec.getByText("Can't compute without gross profit.").first().waitFor();
  // A bank gets none of them, and is told why.
  await p.goto(base + "/stock/JPM?tab=numbers&view=highlights");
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
  await axe(p);
  // Its reports open beside the page.
  await card.getByRole("button", { name: "Read the 10-K" }).click();
  await p.waitForURL((u) => u.searchParams.get("doc") === "10-K_0001341439-26-000026");
  await p.goBack();
  await card.getByRole("button", { name: /Earnings release/ }).click();
  await p.waitForURL((u) => u.searchParams.get("doc") === "release_0001341439-26-000025");
  await p.context().close();
});

// ---- Chart generator --------------------------------------------------------------------------

// ---- Journeys in both languages and themes ------------------------------------------------

for (const [lang, theme] of [["es", "light"], ["en", "dark"]]) {
  await test(`journey (${lang}, ${theme}): search → stock → follow → your companies, accessible on the way`, async () => {
    const p = await page({ lang, theme, width: 390, height: 844, touch: true, user: newUser() });
    await p.goto(base + "/");
    await axe(p);
    const box = searchBox(p);
    await box.fill("oracle");
    await p.getByRole("option").first().waitFor();
    await box.press("Enter");
    await p.waitForURL(/\/stock\//);
    await p.getByRole("heading", { level: 1 }).waitFor();
    await p.getByRole("heading", { name: lang === "es" ? "Estado del negocio" : "Business condition" }).first().waitFor();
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
  await p.getByRole("heading", { name: "Estado del negocio" }).first().waitFor();
  await p.getByRole("button", { name: /^ES,/ }).click();
  await p.getByRole("heading", { name: "Business condition" }).first().waitFor();
  assert((await p.evaluate(() => document.documentElement.lang)) === "en", "html lang not updated");
  await p.reload();
  await p.getByRole("heading", { name: "Business condition" }).first().waitFor(); // remembered (cookie)
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();
});

await test("slow network: home shows search and skeletons before quotes arrive", async () => {
  const p = await page({ width: 390, height: 844, touch: true, watchlist: ["KO", "MSFT"], user: newUser() });
  await p.context().addCookies([{ name: "iep.followed", value: "KO,MSFT", url: base }]);
  const cdp = await p.context().newCDPSession(p);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 400, downloadThroughput: 50_000, uploadThroughput: 20_000 });
  await p.goto(base + "/", { waitUntil: "commit" });
  await p.getByRole("heading", { level: 1 }).waitFor();
  await p.getByRole("button", { name: "Buscar" }).waitFor();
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
  await p.goto(base + "/stock/MSFT?tab=numbers&view=income");
  await p.getByRole("note").getByText(/SEC figures for MSFT, NVDA, KO, JPM and ORCL are real, recorded/).waitFor();
  const table = p.getByRole("region", { name: /^Income statement · Annual/ });
  await table.getByRole("row", { name: /^Revenue/ }).waitFor();
  assert((await table.innerText()).includes(last), `the latest fiscal year (${last}) is a column`);
  assert((await table.getByRole("row", { name: /^Revenue/ }).innerText()).includes(revenue), `MSFT's ${last} revenue (${revenue}B) from the sample`);
  await p.getByText(/^Source: SEC EDGAR/).first().waitFor();
  // A bank's quality checks, from the same sample.
  await p.goto(base + "/stock/JPM");
  await p.getByRole("heading", { name: "Business condition" }).first().waitFor();
  assert(!(await p.getByText("The data source isn't configured.").count()), "no 'not configured' on a sample company");
  // A company outside the sample says so; it isn't "not found" or "not configured".
  await p.goto(base + "/stock/HIMS?tab=numbers&view=highlights");
  await p.getByText(/^Not in the demo's SEC sample\./).first().waitFor();
  // Valuation needs real prices: it explains why it's off instead of mixing in simulated ones.
  await p.goto(base + "/stock/MSFT?tab=numbers&view=comps");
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
    await p.goto(base + "/stock/MSFT?tab=numbers&view=history");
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
  await p.goto(base + "/stock/MSFT?tab=numbers&view=dcf");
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

await test("how much to risk: the plan's entry and stop sized by a fixed share or Kelly, with refusals explained; an ATR stop goes into the plan; old /size links open it", async () => {
  const p = await page({ lang: "en", theme: "dark", user: newUser(), width: 390, height: 844, touch: true });
  await p.goto(base + "/stock/KO?tab=research");
  const box = p.locator("#size");
  await box.getByRole("heading", { name: "How much to risk?" }).waitFor();
  const stat = async (name) => (await box.locator("dt", { hasText: name }).locator("xpath=following-sibling::dd[1]").innerText()).split("\n")[0];
  await box.getByLabel("Money you invest with (USD)").fill("10000");
  // The levels are the plan's: typed in the plan, read by the sizing.
  await box.getByText("Set an entry price in the plan.").waitFor();
  await p.getByLabel("Entry", { exact: true }).fill("50");
  await box.getByText("Set a stop in the plan, or place one with the ATR.").waitFor();
  await p.getByLabel("Stop", { exact: true }).fill("48");
  await box.getByTestId("size-from-plan").getByText("It rises · entry $50.00 · stop $48.00").waitFor();
  // 1 % of 10,000 ÷ (50 − 48) = 50 shares.
  await box.locator("dt", { hasText: "Shares" }).waitFor();
  assert((await stat("Shares")) === "50", `shares ${await stat("Shares")}`);
  assert((await stat("Position value")) === "$2,500.00", await stat("Position value"));
  assert((await stat("Money at risk")) === "$100.00", await stat("Money at risk"));
  assert((await stat("Share of your money")) === "25%", await stat("Share of your money"));
  // With a target, what the size would gain there: 50 × (56 − 50) = 300, three times the 100 at risk.
  await p.getByLabel("Target", { exact: true }).fill("56");
  await box.getByText("If it reaches your target ($56.00), you'd gain $300.00: 3 times what you risk.").waitFor();
  // A stop on the winning side is refused, and said why.
  const expect = p.getByRole("group", { name: "What you expect" }).first();
  await expect.getByRole("button", { name: "It falls" }).click();
  await box.getByText("If you expect a fall, the stop goes above the entry.").waitFor();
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

  // ATR stop from the stock's price history: n × ATR below the entry, then put into the plan.
  const stopRule = box.getByRole("group", { name: "How the stop is placed" });
  await stopRule.getByRole("button", { name: "ATR from the entry" }).click();
  const line = box.getByText(/^ATR \(average true range, 14 days\) \$[\d.]+ on .+ 2 × \$[\d.]+ = \$[\d.]+ below the entry: stop \$[\d.]+\.$/);
  await line.waitFor();
  const text = await line.innerText();
  const atrValue = Number(text.match(/14 days\) \$([\d.]+)/)[1]);
  const stopValue = Number(text.match(/stop \$([\d.]+)\.$/)[1]);
  assert(Math.abs(stopValue - (50 - 2 * atrValue)) < 0.011, `ATR stop ${stopValue} vs 50 − 2 × ${atrValue}`);
  await box.getByText(`If the price reaches $${stopValue.toFixed(2)}`, { exact: false }).waitFor();
  await box.getByRole("button", { name: `Use $${stopValue.toFixed(2)} as the plan's stop` }).click();
  await until(async () => Number(await p.getByLabel("Stop", { exact: true }).inputValue()) === stopValue, "the ATR stop didn't go into the plan");
  assert((await stopRule.getByRole("button", { name: "My plan's stop" }).getAttribute("aria-pressed")) === "true", "back on the plan's stop");
  await box.getByTestId("size-from-plan").getByText(`stop $${stopValue.toFixed(2)}`, { exact: false }).waitFor();
  assert(await p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), "no sideways scroll at 390 px");
  await axe(p);
  assert(p.errors.length === 0, p.errors.join(" | "));
  await p.context().close();

  // The calculator's old page: a company's link opens its plan's sizing, a bare one the research hub.
  const q = await page({ lang: "es", theme: "light", user: newUser() });
  await q.goto(base + "/size?s=ko");
  await q.waitForURL((u) => u.pathname === "/stock/KO" && u.search === "?tab=research" && u.hash === "#size");
  await q.locator("#size").getByRole("heading", { name: "¿Cuánto arriesgar?" }).waitFor();
  await q.goto(base + "/size");
  await q.waitForURL((u) => u.pathname === "/");
  assert(q.errors.length === 0, q.errors.join(" | "));
  await q.context().close();
});

await browser.close();
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
