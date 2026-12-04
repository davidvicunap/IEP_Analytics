# Working on Investment Edge Platform (IEP)

US stock analysis in plain language (ES/EN). Next.js 16 App Router on Vercel, React 19, TypeScript strict, Tailwind 4. Product plan: `PRODUCT_PLAN.md`.

## Check your change

```bash
npm run typecheck
npm run lint
npm test                                   # vitest, src/**/*.test.ts
env -u DATABASE_URL -u FMP_API_KEY npm run build
npm run start:demo                         # demo data on http://localhost:3123
npm run e2e                                # browser journeys (see e2e/README.md)
```

- Tests and browser checks run on **demo data**. No AAPL (or Apple) in demo data, fixtures, placeholders, examples or tests; use other tickers (MSFT, NVDA, KO, JPM, ORCL…). Never point them at production or spend the FMP quota (250 calls/day on the current plan).
- CI runs typecheck, lint, tests and build on every PR. Lint warnings from the React Compiler rules are known (the app does not enable the compiler); errors fail the build.

## Where things are

- `src/lib/`: data access, financial maths and state machines, all pure and unit-tested. Quant maths (returns, risk ratios, drawdown, VaR, Black–Scholes, sizing, indicators) lives in `src/lib/quant/`: no I/O, every formula tested against a published value or `scripts/reference/quant_reference.py` (Python's standard library), and a failed calculation returns its reason, never NaN or 0. `fmp.ts` and `sec*.ts` are the providers; `data.ts` is the facade; `resource.ts` holds the client fetch machine.
- `src/app/api/*`: JSON routes that return `Result<T>` (`{ ok, data, fetchedAt }` or `{ ok: false, error: DataIssue }`).
- `src/components/`: views. The home page is the research hub (`home/ResearchHub.tsx`: "Your companies": theses, holdings and followed stocks in one list (`home/Companies.tsx` over `lib/companies.ts`), and canvases; `/portfolio` and `/watchlist` redirect there). Stock page tabs live in `StockView.tsx` (Overview, Finanzas, Valuation (comps, history, DCF in `valuation/`), Filings, My research); Finanzas is `FinancialHighlights.tsx` + `FinancialStatements.tsx` over `lib/financialsView.ts`; the Trading Canvas (infinite canvas of windows, `/canvas`, `?s=MSFT` opens or starts one for a company; there is no default company) in `canvas/`, its model in `lib/canvas.ts`. Panels shown inside a canvas window render without their box under `<InWindow>`.
- Comps market values are SEC cover-page shares × price (`lib/marketCap.ts`); no paid market-cap feed.
- FMP quota (free plan: 250 calls/day): lists use one `batch-quote` call when the plan has it (per-symbol calls otherwise, `fmp.fmpQuotes`). Real calls are counted per endpoint in Redis and shown on `/stats`. Cold-cache budget for a company seen for the first time today:
  - stock page: quote 1, profile 1 (a day), earnings 1 (a day; "not in your plan" is remembered for a day; read with the page once the company is known and seeded to the header, `lib/stockSeed.ts`, so the line is in the first paint); a stock FMP can't price shows its last stored close (the price store, below).
  - Daily prices come from the price store (`lib/dailyPrices.ts` rules, `lib/dailyPricesData.ts` I/O; tables `daily_prices` and `price_series`): a company's 5-year history costs 1 call the first time it is read, then at most 1 per market day (after its bar settles at 18:00 New York, asking only for the days since), and 0 when the after-close refresh (`/api/cron/prices`, weekdays 23:37 UTC) has already stored the day. That refresh renews the symbols in use (notebooks, trades, followed lists) plus SPY and QQQ with what is left of the day's quota (keeping 10 calls, at most 60), and removes series nobody uses or has read for 60 days. Rows keep their source and fetch time; known splits apply on reading; days the provider didn't give stay missing.
  - Valuation: 5-year history (the price store, shared with the plan builder, the "What the data says" valuation line, the ATR stop and the health checks' Altman Z) and SPY's history, the 10-year Treasury and the risk premium (shared by every company). The DCF view (bear, base and bull, `lib/dcfScenarios.ts`) reads the same payload and calculates in the browser: no extra calls.
  - Health checks (Finanzas › Lo esencial, `lib/forensic.ts`, `/api/scores`): Piotroski F, Beneish M and Altman Z″ use no FMP calls; the original Altman Z (manufacturers, SIC 2000–3999) reads the shared 5-year history and the page's cached quote (to check the share count).
  - Comps: one quote per peer without a stored price from the last 24 h (up to 8).
  - The hub: one quote per company listed (cached 15 min while the market is open, an hour when the day's quota runs tight, 6 h when it's closed). Its notebooks and trades are read on the server and handed to the page (`lib/seed.tsx`: `useResource` starts from them), its prices are read with the page through the same cache and streamed in (no extra calls; the browser asks only if they're late), and every company's SEC summary comes in one request (`/api/sec/snapshots?s=…`): a list of 16 costs about 6 API calls from the browser.
  - Position size calculator (`components/SizeCalculator.tsx` over `lib/sizer.ts`: My research, a canvas window, `/size`): the canvas window and `/size?s=` read the company's cached quote (the stock page passes its own); the ATR stop reads the shared 5-year history only when picked; Kelly from your trades reads the notebook (no FMP).
  - Financial statements, filings, insiders, the screener, a thesis's business-figure checks (`lib/kpis.ts`) and canvases' SEC windows use no FMP calls; charts and news come from TradingView in the browser.
- Design reviews: the Playwright MCP server (`.mcp.json` → `scripts/playwright-mcp.sh`) gives a headless browser for screenshots and accessibility snapshots. Point it at the demo server, never production. It's pinned and locked down (see the script); its `browser_run_code_unsafe` tool is denied in `.claude/settings.json`. Claude Code asks you once to approve the server.
- Demo mode without a database reads the **SEC sample** (`demo/sec-sample/`, `lib/secSample.ts`): recorded SEC responses for MSFT, NVDA, KO, JPM and ORCL (statements, ratios, quality, quarter, filings, the hub's SEC lines) plus 60 industry peers' yearly figures (peer medians, the screener), in an in-memory PGlite, never the network. Its figures carry the recording time. Valuation, comps and the verdict's valuation line need real prices, so demo mode answers `demo_prices` rather than mix simulated prices with real filings; insiders and report text weren't recorded (`not_in_sample`, also any company outside the sample). Re-record with `npx tsx scripts/record-sec-sample.ts` (sec.gov only, about 800 requests; every trimmed response must parse exactly like the full one).
- Local checks on real SEC data without spending FMP calls: `LOCAL_PGLITE_DIR=.local/pg npm run db:local` fills an in-process Postgres (see `scripts/local-db.ts`); run the app with the same variable and `BETA_GATE=off`.
- `src/lib/i18n/`: `es.ts` / `en.ts` ship with every page; `esDeep.ts` / `enDeep.ts` hold the stock tabs' and charts' text, loaded under `<DeepI18n>`. Add every string in both languages.

## Rules

- **State machines:** read `docs/state-machines.md` first.
  - To fetch our API from a client component, use `useResource` (or `sharedLoader`) and render its three states.
  - Show errors with `<IssueNote issue onRetry>`.
  - Don't hand-roll `useEffect` + `fetch` + flags, and never cast to `DataIssue`.
- **Honest data:**
  - Every number shows its source and time.
  - A failure is shown as such, never filled with made-up or demo data.
  - Demo data is never mixed with real data.
- **Research notebooks, trades, phone-alert devices and account settings** (followed list, chart indicators, saved screens, risk, canvases; `lib/prefs.ts`) belong to the beta invite's label (`david:IEP-…` → `david`): renaming a label in `BETA_INVITE_CODES` starts that person empty. In demo mode without a database they live in memory.
- **Secrets:** they stay server-side, in env vars. The Web Push key pair comes from `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY` or is created once in the database. `/stats` shows to labels in `ADMIN_LABELS`. Demo mode reads `DEMO_SPLITS` and `DEMO_LISTINGS` for browser checks, and with the gate off the `iep.demo-user` cookie gives a check its own empty notebook (ignored with a data key or the gate on). The beta gate (`src/proxy.ts`) guards licensed data; only `/api/sec/*` (public domain), health and cron are open.
- **UI:**
  - Use the tokens in `globals.css` and the primitives in `components/ui/index.tsx` (`Panel`, `buttonClass`, `Segmented`, `Badge`, `IssueNote`…). They sit on the shadcn/ui parts beside them (`components/ui/*.tsx`: Radix, Nova style), which you add with `npx shadcn@latest add <name>`. After adding one, drop the 3 px focus halo and any backdrop blur, keep shadows only on overlays, and pass your own translated close button (`showCloseButton` is off).
  - Tables of figures use `DataTable` (`components/ui/table.tsx`, styles `.data-table`): a labelled, focusable region that scrolls sideways; cells say what they hold (`Th`/`RowHeader`/`Td` with `num` for figures, `pin` for the column that stays in view; `Tr rule="strong"` above totals, `mark` for the row compared against). Pick `bleed` by where it sits: `panel` in a boxed Panel, `page` on the page, `none` flush.
  - A single figure with its name is a `Stat` in a `StatList` (`components/ui/stat.tsx`: label, value, period, change, source and time). A chart we draw sits in a `ChartFrame` (`components/ui/chart.tsx`: title, legend, source and time, the figures as a table) and takes its colours from the chart tokens: `--chart-1` for the one measure, `--series-*` in order for categories, `--chart-reference` (a median, a target) and `--chart-band` (a range's edges) for lines that aren't data, `--chart-negative` below zero. Canvas charts read them through `lib/chartTheme.ts`. Status colours never draw data.
  - Palette: four ramps in `globals.css`, each with one job, behind shadcn's semantic names (`background`, `card`, `muted`, `muted-foreground`, `border`, `border-strong`, `input`, `primary`, `ring`). Stone (`--stone-*`) is the surface: paper, cards, borders. Graphite (`--graphite-*`) is the ink: text, `primary`, and the dark-mode surfaces. Sky (`--sky-*`) is information and data: `info`/`info-bg`, the focus ring, charts (`--chart-*`, `--series-1`) and the logo's data point. Sage (`--sage-*`) is success: `up`/`up-bg` (gains, checks that passed, a thesis on track). Use the semantic token, not the ramp step, unless you are drawing a ring or tint next to one. The older aliases (`bg`, `panel`, `panel-2`, `line`, `line-strong`, `fg`) still resolve. Secondary text is `text-muted-foreground` (#62615e in light mode, a touch darker than graphite-600 so it passes 4.5:1 on `muted`).
  - Follow the design standards in `CLAUDE.md`: warm neutral surfaces, hairline borders (`border-line`), no blur or decorative gradients, no box where whitespace already separates (`<Panel bare>`).
  - `primary` (graphite-900 ink; graphite-100 in dark mode) is for the single most important action on a screen; selection is shown in ink (`fg`); the focus ring is `ring` (Sky). Amber is for warnings, Sage/red for price direction and gains/losses (red and amber keep their own values until they get a ramp); charts use `--chart-*` and `--series-*`. Shadows (`shadow-pop`) only on menus, popovers and dialogs.
  - Dark is the default (`lib/theme.ts`): the head script applies the saved choice or dark before the first paint; only an explicit light choice is light, and the TradingView embeds and the phone's top bar follow it.
  - Type is Geist throughout. Every size is a step of the type scale in `globals.css` (`text-2xs` 11 px … `text-hero` 44 px; no `text-[Npx]`, a test checks); page titles use `.page-title` (30 px on phones, 36 px wider, weight 560, -0.035em), numbers use `tabular-nums`, and small control captions are Geist Mono capitals (`.control-label`). Icons come from Lucide through `components/icons.tsx`.
  - Touch targets of 44 px on phones; no horizontal scroll from 320 px.
- **Measurement:** product events are first-party and anonymous in content (`lib/funnel.ts`): add a name there before tracking it, never tickers or amounts.
- **Educational, not advice:** no buy/sell language.
