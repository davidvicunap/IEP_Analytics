# IEP audit: UI/UX, fundamental analysis and quant tools

**Date:** 2026-12-03 · **Code:** `main` @ `3225156` · **Scope:** Phase 1 of the "10x" plan. No app code was changed for this audit.

**How it was checked**
- Ran every check the repo has on a local production build in demo mode:
  - typecheck, lint, 457 unit tests, build
  - 53 browser journeys
  - lab performance (`e2e/measure.mjs`) and interaction latency (`e2e/interactions.mjs`)
  - the full screen audit (`e2e/audit.mjs`): 448 checks at 320–1440 px, both languages and themes, all clean
- Checked the analysis tabs on real SEC data from a local Postgres (no FMP calls).
- Read production runtime errors on Vercel for the last 7 days. This was read-only; nothing was sent to production.

> Not financial advice. IEP is an educational tool.

---

## 1. Summary

1. **The base is solid.**
   - The app is a strict-TypeScript Next.js 16 app with a pure, unit-tested `src/lib` (financial maths, state machines, data facade).
   - API keys stay server-side, responses are cached, and the FMP quota is guarded.
   - Every number carries its source and time, and accessibility checks are clean.
   - The research side is strong: 10-year SEC statements, quality checks, comps, multiples against their own history, "what the price assumes" (reverse DCF), insiders, a filing reader, and live theses with phone alerts.
2. **The quant side is almost empty.**
   - There is no backtester, portfolio analytics, Monte Carlo, options or crypto.
   - The screener has no valuation or momentum factors.
   - The scores investors expect (Piotroski, Altman, Beneish) are missing.
3. **The data layer is the bottleneck.** The app stores only the last quote per symbol: no daily price history. Every quant feature asked for needs stored daily prices, and universe-wide factors or backtests need a bulk price source that the FMP free plan (250 calls/day) can't provide.
4. **The home page is a list, not a dashboard.**
   - There's no portfolio summary beyond one sentence, and no market context (movers, indices, earnings this week).
   - The layout jumps as it loads (CLS 0.43 on a phone, 0.51 on desktop; the target is < 0.05).
   - The first price shows after 3.1 s on a throttled phone.
5. **The price chart is a third-party embed (TradingView).** It can't draw the user's own levels (stop, target, fair value, trades). If the embed is blocked (ad blockers, corporate networks), a ~650 px blank box is left with no message.

---

## 2. Stack and structure

| Layer | What's there |
|---|---|
| Framework | Next.js 16.4 (App Router, RSC, Turbopack), React 19.3, TypeScript 5.9 `strict` |
| Styling | Tailwind 4.3 with tokens in `src/app/globals.css` (Stone, Graphite, Sky, Sage ramps behind shadcn semantic names), shadcn/ui parts (Radix, Nova style) in `components/ui/`, app primitives in `components/ui/index.tsx` |
| Charts | TradingView embed (price chart, saved indicators); `lightweight-charts` 5.2 only for the 5-year multiples chart; hand-drawn SVG bars and sparklines elsewhere |
| State | Server components and route handlers for data. In the browser: a "resource" state machine (`lib/resource.ts`, `useResource`, `sharedLoader`), validated `localStorage` stores synced to the account (`lib/prefs*.ts`), and a shared quotes cache (`lib/quotesClient.ts`). No Redux or Zustand. |
| Data | **FMP** "stable" API (quotes, batch quotes, profile, earnings, 5-year daily history, Treasury rates, FX, market risk premium). **SEC EDGAR** (companyfacts XBRL, frames, submissions, Form 4, 10-K HTML), all public domain. **TradingView** widgets in the browser (chart, news). **Claude API** for "Explained by AI" (off unless configured). |
| Storage | Postgres (Neon, Drizzle; 18 migrations; 15 tables: securities, company metrics, insiders, last-price snapshots, research notes, prefs, theses alerts, push, trades, splits, events). Upstash Redis for rate limits, provider-call counters and remembered "not in your plan" answers. PGlite for local real-SEC checks. |
| Caching | `unstable_cache` per FMP path and parameters (prices 1 h, rates 12 h, fundamentals 24 h; quote TTL adapts to the market clock and the day's quota). SEC statements cached for a day. Only successes are cached. |
| Security | Keys only in server env vars. Private beta gate (`src/proxy.ts`, invite codes). Rate limits per IP and person. Cron routes need `CRON_SECRET`. |
| Deploy | Vercel (Hobby). 7 cron entries (securities, sector metrics, insiders, 4 thesis checks on weekdays). CI runs typecheck, lint, tests, build and a browser smoke test on every PR. |
| Size | 28,983 lines of app TS/TSX, 5,627 lines of unit tests (58 files), 37 API routes, 9 pages, ES and EN dictionaries |

---

## 3. Feature inventory

✅ = solid · 🟡 = partial · ❌ = missing

| Area | Feature | Status | Notes |
|---|---|---|---|
| Shell | Search with races handled, `/` to focus, ⌘K command palette | ✅ | `lib/search.ts`, `lib/commands.ts` |
| | ES/EN, light/dark (follows the OS), installable app, phone bottom nav | ✅ | Dark isn't the default; it follows the system setting |
| | Private beta gate | ✅ | |
| Home | "Your companies": theses, holdings and followed stocks in one list, with price, fair value and next event | ✅ | `home/Companies.tsx` |
| | Portfolio summary | 🟡 | One sentence (value, total gain). No allocation, day change, benchmark or chart. |
| | Market movers, indices, earnings this week, watchlist sparklines | ❌ | |
| | Thesis alerts box, phone-alert settings | ✅ | The settings box takes home-page space |
| Stock page | Header (price, change, source and time, market cap, 52-week range, volume), sticky tabs | ✅ | |
| | Price chart with timeframes and indicators | 🟡 | TradingView embed: good chart, but it can't overlay the user's levels or trades, and it has no fallback when blocked |
| | 10-year financials (IS/BS/CF, annual and quarterly), margins, ROIC, FCF, growth, share count | ✅ | From SEC XBRL, each figure linked to its filing |
| | Latest quarter vs the same quarter a year ago | ✅ | |
| | Ratios against the company's own 10 years and its SEC industry | ✅ | |
| | Quality checks | 🟡 | 11 Buffett-style checks with thresholds. **No Piotroski F, Altman Z or Beneish M.** |
| | Comps table (SEC shares × price, peers' medians) | ✅ | |
| | Multiples vs their 5-year history | ✅ | |
| | Reverse DCF ("what the price assumes") | ✅ | `valuation/PriceImplies.tsx` |
| | Interactive DCF with bull/base/bear | ❌ | The DCF builder was cut in November; `lib/dcfModel.ts` (the engine) remains |
| | Insiders (Form 4, 12-month summary) | ✅ | |
| | Institutional ownership (13F) | ❌ | |
| | Filings list, 10-K reader with risk-factor diff | ✅ | |
| | News | 🟡 | TradingView headlines plus SEC 8-K releases |
| | AI explanation citing SEC facts | 🟡 | Built, off unless `ANTHROPIC_API_KEY` is set |
| Research | Thesis notebook (thesis, bull/bear, fair value, plan), guided plan builder | ✅ | |
| | Live thesis checks: stop, target, fair value, review date, price, daily move, a verdict line, new report, results coming; phone push | ✅ | |
| | KPI checks on fundamentals (e.g. "gross margin stays ≥ 40 %") | ❌ | Conditions are price, verdict and event based only |
| | Trades per thesis, FIFO lots, splits, renamed and delisted tickers, track record | ✅ | |
| Canvas | Infinite canvas of linked windows (chart, statements, valuation, notes, plan) | ✅ | |
| Screener | Every SEC filer: growth, margins, ROIC, ROE, D/E, EPS growth, SEC industry; saved screens | 🟡 | **No value (P/E, EV/EBIT, FCF yield) or momentum factors**, no composite scores. Fundamentals only, because there are no prices for the whole universe. |
| Quant | Position sizing | 🟡 | Fixed-fractional (0.5/1/2 % at risk) and ATR stop suggestions inside the plan builder. No Kelly, no standalone calculator. |
| | Backtester | ❌ | |
| | Portfolio analytics (allocation, correlation, beta, volatility, VaR, drawdown, vs SPY/QQQ, Monte Carlo) | ❌ | `marketBeta()` exists for valuation only |
| | Options (payoff, Greeks, IV rank) | ❌ | Out of scope by the decision of 2026-11-06 (#7) |
| | Crypto | ❌ | US stocks only; COIN-style equities work like any stock |
| Trust | Source and "as of" time on numbers, "not financial advice" footer on every page, methodology page | ✅ | |

---

## 4. What works, what's broken, what's slow

**Works** (all on demo data)
- typecheck clean
- lint: 0 errors (23 known React Compiler warnings)
- 457 unit tests
- build in 21 s
- 53 of 53 browser journeys
- `npm audit --omit=dev`: 0 vulnerabilities
- production: 0 runtime errors in 7 days on Vercel (a private beta with little traffic, so weak evidence)
- interaction latency on a 4× throttled phone: 56–64 ms median (target < 200 ms)
- full screen audit: 448 checks, all clean (details at the end of this section)

**Broken or wrong**
1. **The home page jumps.** The thesis-alerts box is inserted above "Your companies" after the page loads, so the whole list moves down 200 px (CLS 0.43 mobile, 0.51 desktop).
2. **The price chart has no failure state.** When TradingView is blocked or slow, the chart area stays blank, with no message and no fallback.
3. **Demo mode has no SEC sample.** Finanzas, Valuation, Lo esencial and Último trimestre all show "data source not configured". A demo visitor or a screenshot sees an empty product, and the browser checks run those tabs on fixtures only.
4. **Duplicate requests on the home page.** `/api/sec/snapshot/{symbol}` is requested once per company (16 calls for 16 companies), and some symbols twice in the same load.
5. **AAPL is everywhere in samples.** Demo data (`lib/mock.ts`), search placeholders ("Apple, TSLA…"), not-found hints, the command palette example, the canvas default symbol, tests and browser checks. This conflicts with your new rule.

**Slow** (lab numbers: phone = 390 px, 4× CPU, Slow 4G; median of 5 cold loads)

| Page | TTFB | LCP | First price | CLS | JS | Requests (API) |
|---|---|---|---|---|---|---|
| Home, phone | 152 ms | 0.78 s | **3.09 s** | **0.43** | 230 KB | 51 (27) |
| Home, desktop | 13 ms | 0.08 s | 0.28 s | **0.51** | 230 KB | 51 (27) |
| Stock, phone | 152 ms | 0.80 s | 0.78 s | 0.035 | **486 KB** | 74 (8) |
| Stock, desktop | 15 ms | 0.09 s | 0.06 s | 0 | **1,175 KB** | **243** (8) |

- The home page was measured with the state the journeys leave behind: 16 companies, theses, holdings and one unseen alert, like an active user. Someone with no alert gets no shift.
- On the home page, quotes wait behind notebooks, theses, trades and listings (a request waterfall), then one snapshot request per company.
- The stock page's weight is mostly the TradingView embed. Counted by host on `/stock/MSFT`: TradingView makes 208 requests with about 1.8 MB of script (uncompressed); our own page makes 36 requests with 245 KB of script. Our own JS budget target was ≤ 170 KB per route.

**Full screen audit:** 448 checks (every main screen at 320, 390, 768, 1024 and 1440 px, phone landscape and 200 % zoom, in both languages and themes): 0 horizontal overflow, 0 axe violations, 0 touch targets under 44 px, 0 script errors. The SEC-backed tabs were checked on demo stubs only (finding 3 below).

---

## 5. Top 10 UI/UX problems

| # | Problem | Where / evidence | Why it matters |
|---|---|---|---|
| 1 | **The home page doesn't answer "how am I doing?"** Holdings, theses and follows share one long list; the portfolio is one sentence. There's no allocation, day change, benchmark or market context. | `/`, 1440 and 390 px | The first screen should summarize; today you must scroll and add up. |
| 2 | **Layout shift on load (CLS 0.43–0.51).** The thesis-alerts box pushes the list down after hydration. | measure.mjs, home | Mis-taps on phones, and it feels unstable. |
| 3 | **The chart can't show your plan.** The TradingView embed can't draw stop, target, fair value or buy/sell markers, and leaves a blank box when blocked. | Stock › Resumen, canvas chart windows | The chart is where a swing trader checks a plan. |
| 4 | **Too many columns are noise on the hub.** "Valor razonable: Añadir" and "Diferencia: —" repeat on almost every row. Rows have uneven heights; warnings wrap into 3–4 lines on phones. | `/` (every row) | Scanning a list of 15 companies is slow; empty cells dominate. |
| 5 | **The desktop home wastes a third of the width.** "Tus lienzos" sits empty in a right column when you have no canvases. | `/` at 1440 px | The space could hold the summary, movers or upcoming events. |
| 6 | **Settings live on the home page.** "Dónde te avisamos" (push settings) is a large card at the end of the hub, visible every visit. | `/` | It competes with content; belongs in settings, or shown once. |
| 7 | **The design system is half-explicit.** Color tokens are complete, but there are no spacing or type-scale tokens, no shared `Table` or `Stat` primitives (each table re-implements alignment, borders and numerals), and chart colors aren't applied consistently (TradingView embed vs our SVG vs lightweight-charts). | `components/*` | Consistency drifts with every feature, and dark mode differs between our charts and the embed. |
| 8 | **Dark mode isn't the default.** It follows the OS, which you asked to change. | `Toggles.tsx` | A product decision; see ROADMAP D3. |
| 9 | **Few keyboard shortcuts, and they're hard to find.** `/` and ⌘K exist, but there's no shortcuts sheet (`?`), no tab or list navigation keys, no `g h`-style jumps. | global | Power users (the swing-trader segment) live on the keyboard. |
| 10 | **Phones lose the key column or tab.** "Frente a su industria" cuts off the industry-median column at 390 px (it scrolls sideways inside the table), so the comparison the table exists for is hidden. The stock tab bar cuts "Mi análisis" with only a faint hint. Company names fall back to SEC capitals ("MICROSOFT CORP") in the header when the provider profile is missing; the screener already title-cases them. | Stock › Finanzas and the header at 390 px (real SEC data) | Phone is half the use for a beta like this. |

Already good, keep:
- skeletons that match the layout
- explicit error states with retry (`IssueNote`)
- empty states with a next step
- 44 px touch targets
- no horizontal scroll from 320 px
- AA contrast in both themes
- focus rings
- plain-language copy in both languages

---

## 6. Gaps against best-in-class tools

| Capability | Koyfin | TradingView | Finviz | Portfolio Visualizer | SA Quant | **IEP today** |
|---|---|---|---|---|---|---|
| Market dashboard (indices, movers, heat map) | ✅ | ✅ | ✅ | — | 🟡 | ❌ |
| Interactive price chart with overlays | ✅ | ✅ | 🟡 | — | 🟡 | 🟡 embed, no own overlays |
| 10-year+ financials, segment data | ✅ | 🟡 | 🟡 | — | ✅ | ✅ 10 years, no segments |
| Analyst estimates and revisions | ✅ | ✅ | 🟡 | — | ✅ | ❌ (not on the FMP free plan) |
| DCF / scenario valuation | 🟡 | — | — | — | 🟡 | 🟡 reverse DCF only |
| Multiples vs history and peers | ✅ | 🟡 | 🟡 | — | ✅ | ✅ |
| Quality and forensic scores (F, Z, M) | 🟡 | 🟡 | 🟡 | — | 🟡 | ❌ (own Buffett checks instead) |
| Factor grades vs sector (value, growth, profitability, momentum) | 🟡 | — | — | — | ✅ | 🟡 sector percentiles, no momentum or value |
| Screener: fundamental + valuation + technical | ✅ | ✅ | ✅ | — | ✅ | 🟡 fundamentals only |
| Insider transactions | ✅ | 🟡 | ✅ | — | ✅ | ✅ |
| Institutional ownership | ✅ | 🟡 | ✅ | — | ✅ | ❌ |
| Backtesting | 🟡 | ✅ (Pine) | 🟡 | ✅ | — | ❌ |
| Portfolio analytics, correlation, VaR, Monte Carlo | ✅ | 🟡 | 🟡 | ✅ | 🟡 | ❌ |
| Options payoff, Greeks, IV | 🟡 | ✅ | — | — | — | ❌ |
| Crypto | ✅ | ✅ | ✅ | ✅ | 🟡 | ❌ |
| **Thesis tracking that alerts when the idea breaks** | — | 🟡 price alerts | — | — | — | **✅ differentiator** |
| **Every number with its source and filing** | 🟡 | — | — | — | — | **✅ differentiator** |
| **Plain-language Spanish** | — | 🟡 | — | — | — | **✅ differentiator** |

The differentiators (live theses, sourced numbers, Spanish) are real and rare. The gaps sit almost entirely in market context and quant.

---

## 7. Tech debt and data-quality risks

**Data**
1. **No price history store.** Only the last good quote per symbol is kept. Daily history is fetched per symbol (5 years, cached 1 h) and thrown away. Backtests, portfolio risk, momentum and our own charts all need stored, split-adjusted daily closes.
2. **The FMP free plan has 250 calls per day.**
   - Fine for a beta, guarded well (adaptive quote TTLs, remembered "not in plan" answers, a pause when the quota runs low).
   - Universe-wide prices (screener valuation and momentum, factor backtests) and broad market movers can't fit in that quota.
   - QQQ, DIA and IWM did not answer on the free key in November.
3. **Licensing (open since November).** FMP's standard plans are for personal use. Showing FMP data publicly needs a display license before any public launch. Unchanged.
4. **Survivorship bias.** The SEC securities list only holds what trades today, and delisted price history isn't available for free. Any backtest on today's list is biased upward; it must be labeled, or a paid point-in-time source used.
5. **XBRL gaps.** Custom tags, restatements and fiscal-year shifts mean some figures are missing for some companies. The app shows gaps honestly. New scores (Piotroski, Altman, Beneish) must do the same, field by field, never filling a gap with 0.
6. **Market cap from SEC shares × price.** The share count lags (cover-page date). It's shown with that caveat, but beware for factor ranks.
7. **Demo data is synthetic and AAPL-heavy, with no SEC sample.** Reviewers and tests can't see the analysis tabs in demo mode.

**Code and operations**
1. **No error tracking.** There's no Sentry or equivalent, only JSON console logs. The November plan listed Sentry's free tier.
2. **Request fan-out on the home page.** There's one SEC snapshot request per company, with duplicates. A batched endpoint would cut 16+ requests to 1.
3. **Third-party dependence for the core chart.** TradingView adds 208 requests and about 1.8 MB of script (uncompressed) to the stock page. There's no fallback, and the user's levels can't be drawn on it.
4. **Lint warnings.** There are 23 React Compiler warnings, known and accepted (the compiler is off). Worth clearing before enabling the compiler.
5. **Big components.** `CanvasApp.tsx` (713 lines), `StockView.tsx` (590), `PlanBuilder.tsx` (580) are hard to change safely; split them when a feature touches them.
6. **Vercel Hobby is non-commercial.** It must move to Pro before charging (plan decision #3). Frequent intraday cron checks also need Pro.
7. **The quant maths has no home.** Statistics live in `valuation.ts` (beta, series stats) and `planBuilder.ts` (ATR). A dedicated pure module (`lib/quant/`) with reference-value tests should exist before backtests and risk metrics are added.

---

## 8. Constraints that shape the roadmap

- **The free data budget decides the quant scope.** With FMP free plus SEC, we can do quant on *your* companies, ETFs and benchmarks: portfolio analytics, backtests on a chosen list, sizing, options maths from your inputs. Universe-wide factors and survivorship-safe backtests need a paid bulk price source.
- **Options IV rank needs an options data provider** (OPRA-licensed). Payoff diagrams and Greeks don't: they're maths on inputs you type.
- **Earlier decisions this request reverses:** the DCF builder (cut in November), options (out of scope, decision #7) and dark-by-default. Each is listed in ROADMAP.md as a decision for you.
