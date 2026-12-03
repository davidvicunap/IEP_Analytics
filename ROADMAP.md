# IEP roadmap: UI/UX, fundamental analysis and quant tools

**Status:** proposal, waiting for your approval. Nothing here is built yet. · **Date:** 2026-12-03 · **Based on:** [AUDIT.md](AUDIT.md)

**How items are ranked**
- **Impact** (1–5): how much it changes what an investor can do or how fast they get an answer.
- **Effort** is a relative size: **S** is a few commits, **M** is a focused feature, **L** is several features' worth, **XL** is the largest. It's not a calendar promise.
- Items are ordered by impact per effort, then by what they unblock.
- Each item lists its **FMP cost**. The free plan allows 250 calls a day, so a cold-cache budget comes with every item.

**Rules for every item** (from your brief and AGENTS.md)
- One feature per commit, with tests.
- Quant maths lives in a pure module (`src/lib/quant/`). Every formula is tested against a published reference value.
- Responses are cached and API keys stay server-side.
- Every number shows its source and "as of" time.
- The "not financial advice" disclaimer stays on every page; no buy/sell language.
- No AAPL in any sample data.
- Each feature ships with loading, empty and error states, works at 320 px, has WCAG AA contrast in both themes, and is in ES and EN.

---

## Decisions I need from you first

| # | Decision | Options | My recommendation |
|---|---|---|---|
| **D1** | **Price data for the whole market.** Universe-wide value and momentum factors, market-wide movers and survivorship-safe backtests need daily prices for ~5,000 stocks, including delisted ones. | (a) Stay on free data. Quant runs on *your* companies, saved screens up to ~50 names, and ETFs (SPY, QQQ…); survivorship bias is labeled. (b) Paid FMP plan with bulk end-of-day prices. (c) Another provider (point-in-time, delisted coverage). | **(a) now.** Build everything so a bulk source plugs in later; revisit when the backtester lands. |
| **D2** | **Options data.** IV rank needs an OPRA-licensed options feed. | (a) Payoff diagrams and Greeks from inputs you type (IV included); no IV rank. (b) Add a provider. | **(a).** It's useful without any data. |
| **D3** | **Dark mode by default.** Today the theme follows the OS. | (a) Dark on first visit; the toggle is remembered. (b) Keep following the OS. | **(a), as you asked.** People on a light OS see dark until they switch once. |
| **D4** | **Bring back the DCF builder.** It was cut in November to simplify Valuation; its engine (`lib/dcfModel.ts`) is still there. | (a) Return it as a scenario model (bull/base/bear) next to the reverse DCF. (b) Keep reverse DCF only. | **(a).** |
| **D5** | **Crypto scope.** | (a) BTC and ETH (and a few more): quotes, charts, holdings and portfolio analytics; no fundamentals. (b) More. | **(a).** Whether FMP's free plan covers crypto quotes must be confirmed from its docs, not by spending quota. |
| **D6** | **Options were "out of scope"** (decision #7, 2026-11-06). | Confirm the reversal for D2 (a). | Confirm. |

Unchanged blockers for a public launch: the FMP display license, and Vercel Pro before charging.

---

## Ranked list

| Rank | ID | Item | Area | Impact | Effort | FMP cost | Depends on |
|---|---|---|---|---|---|---|---|
| 1 | F1 | No AAPL in sample data | Foundations | 2 | S | 0 | — |
| 2 | F5 | Fast, stable home page (CLS, batched requests, no waterfall) | UI/UX | 4 | S | 0 | — |
| 3 | F2 | Quant module with reference tests | Quant | 5 | M | 0 | — |
| 4 | Q1 | Position sizing calculator (Kelly, fixed-fractional, ATR) | Quant | 3 | S | 0 | F2 |
| 5 | A3 | Thesis KPIs on fundamentals | Analysis | 5 | M | 0 | — |
| 6 | A1 | Piotroski F, Altman Z, Beneish M | Analysis | 4 | M | 0 | — |
| 7 | U1 | Design system v2 + dark by default | UI/UX | 4 | M | 0 | D3 |
| 8 | F4 | Demo mode with a real SEC sample | Foundations | 3 | M | 0 | F1 |
| 9 | A2 | Interactive DCF with bull/base/bear + sensitivity | Analysis | 4 | M | 0 new | D4 |
| 10 | F3 | Daily price store (split-adjusted closes) | Foundations | 5 | L | ≤ 1/symbol/day | — |
| 11 | U3 | Our own price chart with your levels and trades | UI/UX | 4 | M | 0 new (uses F3) | F3 |
| 12 | U2 | Dashboard: portfolio summary, your companies, movers, earnings this week | UI/UX | 5 | L | ≤ 1/company/day for earnings | F3, U1 |
| 13 | Q2 | Portfolio analytics (allocation, correlation, beta, vol, VaR, drawdown, vs SPY/QQQ, Monte Carlo) | Quant | 5 | L | 0 new (uses F3) | F2, F3 |
| 14 | U4 | Keyboard shortcuts | UI/UX | 2 | S | 0 | — |
| 15 | Q5 | Options lab (payoff, Greeks) | Quant | 3 | M | 0 | F2, D2 |
| 16 | Q3 | Screener v2: factor scores, saved multi-factor screens | Quant | 4 | M (L with D1 b/c) | 0 now | A1, F3 |
| 17 | F6 | Error tracking | Foundations | 3 | S | 0 | — |
| 18 | Q4 | Backtester with costs, walk-forward and bias guards | Quant | 4 | XL | 0 new (uses F3) | F2, F3, D1 |
| 19 | Q6 | Crypto (BTC, ETH) alongside stocks | Quant | 2 | M | ≤ 1/coin per quote TTL | F3, D5 |
| 20 | A4 | Institutional ownership (SEC 13F) | Analysis | 3 | L | 0 | — |

### Proposed milestones

| Milestone | Items | Ends with |
|---|---|---|
| **M0 Foundations** | F1, F5, F2, U1, F4 | A faster, dark-by-default app on one design system, a tested quant core, and a demo that shows the analysis tabs |
| **M1 Analysis** | A3, A1, A2, Q1 | KPI-watching theses, forensic scores, the scenario DCF and a sizing calculator |
| **M2 Prices and dashboard** | F3, U3, U2, U4, F6 | A real dashboard and our own charts on stored prices |
| **M3 Quant** | Q2, Q5, Q3 | Portfolio risk, an options lab and a multi-factor screener |
| **M4 Data-dependent** | Q4, Q6, A4 | Backtests, crypto and 13F (scope set by D1 and D5) |

I'd stop for your review at the end of each milestone, with screenshots, test results and the FMP budget.

---

## Already done, so not rebuilt

These were in your brief and exist today: skeletons, empty states and error messages with retry; `/` to search and ⌘K; WCAG AA in both themes; 44 px targets and no horizontal scroll from 320 px; source and time on numbers; the disclaimer; 10-year IS/BS/CF with margins, ROIC, FCF, growth and share count; comps; multiples against their 5-year history; reverse DCF; insiders; thesis notes with price, verdict and event alerts; saved screens; fixed-fractional sizing and ATR stops in the plan builder. The items below extend these rather than duplicate them.

---

## Items and acceptance criteria

### F1 · No AAPL in sample data (S)
AAPL appears in demo data (`lib/mock.ts`), placeholders, hints, the command palette example, the canvas default, unit tests and browser checks.
- [ ] `grep -rwn "AAPL\|Apple" src e2e scripts` finds nothing in demo data, fixtures, placeholders, examples, defaults or tests. Real searches for AAPL still work.
- [ ] Demo and tests use other tickers (e.g. MSFT, NVDA, KO, JPM, PEP); the canvas default is "no symbol, pick one".
- [ ] All unit tests and journeys pass.

### F5 · Fast, stable home page (S)
- [ ] The thesis-alerts box no longer pushes the list down: its space is reserved, or it renders from the server. CLS < 0.05 on phone and desktop (`e2e/measure.mjs`).
- [ ] One batched SEC summary request for all companies on screen instead of one per company; no duplicate requests. ≤ 8 API requests for 16 companies.
- [ ] Quotes no longer wait on notebooks, theses and trades. First price < 1.5 s on the throttled phone profile (today 3.1 s).
- [ ] The phone-alert settings move to a settings sheet, shown on the home page only until alerts are set up once.

### F2 · Quant module with reference tests (M)
`src/lib/quant/`: pure TypeScript, no I/O, documented on `/methodology`.
- [ ] Returns (simple, log), CAGR, annualized volatility (252 trading days for stocks, 365 for crypto), Sharpe, Sortino, max drawdown and its duration, beta and correlation, covariance matrix, historical and parametric VaR and CVaR, Kelly fraction, Black-Scholes price and Greeks, ATR (moved from the plan builder), SMA, EMA, RSI.
- [ ] Each function has a test against a published or hand-verified reference value, cited in the test. For example:
  - Black-Scholes: Hull's S = 42, K = 40, r = 10 %, σ = 20 %, T = 0.5 gives a call of 4.76 and a put of 0.81, and put-call parity holds.
  - Kelly: p = 0.6 at even odds gives 0.20.
  - Sharpe, Sortino, max drawdown and VaR are checked on a fixed series computed independently in a spreadsheet.
- [ ] Edge cases return `null` with a reason, never `NaN` or 0: empty input, zero variance, fewer observations than the window.
- [ ] Existing statistics (`marketBeta`, `seriesStats`) use the module; their tests still pass.

### Q1 · Position sizing calculator (S)
- [ ] A standalone tool (palette, stock page, canvas window) and the same maths inside the plan builder.
- [ ] Fixed-fractional: account × % at risk ÷ (entry − stop).
- [ ] ATR stop: entry ∓ n × ATR from the stored history (n editable, default 2).
- [ ] Kelly: full, half and quarter, from a win rate and payoff ratio you type, or from your own closed trades once there are ≥ 20. Half-Kelly is the default; a warning shows above 25 % of the account.
- [ ] Shows shares, position value, money at risk and % of account, in your currency. Plain language, no "buy".
- [ ] Unit tests against the F2 reference values; a journey covers the calculator.

### A3 · Thesis KPIs on fundamentals (M)
The differentiator, extended: a thesis watches the business, not only the price.
- [ ] New check types on SEC figures: revenue growth year on year, gross / operating / FCF margin, ROIC, diluted share-count change, net debt ÷ EBITDA, plus "stays above" or "stays below" a threshold you set.
- [ ] Checked when a new 10-Q or 10-K is filed (the cron already detects reports). The alert names the figure, its value, your threshold, the period and a link to the filing. "Couldn't check" is said when the figure is missing.
- [ ] Shown in the thesis, the hub alerts and the phone push; up to the existing 8 checks per thesis.
- [ ] Unit tests for each KPI on fixtures, including a missing-figure case; a journey adds a KPI and sees it break.

### A1 · Piotroski F, Altman Z, Beneish M (M)
- [ ] Computed from SEC annual statements for the last 5 years. Each score shows its components, the inputs and the filings used.
- [ ] **Piotroski F (0–9):** the 9 signals from Piotroski (2000).
- [ ] **Altman Z:** the original 1968 Z for manufacturers; Z″ (1995) for non-manufacturers; not shown for banks and insurers, with the reason.
- [ ] **Beneish M:** the 8-variable model (1999), with its −1.78 threshold explained as "a pattern to check, not a verdict".
- [ ] A missing input means "can't compute: missing X". A gap is never filled with 0.
- [ ] Tests on hand-built statement fixtures, cross-checked in a spreadsheet; the coefficients are cited.
- [ ] Shown under Finanzas › Lo esencial (or Quality), and available to the screener (Q3).

### U1 · Design system v2 and dark by default (M)
- [ ] Tokens for a spacing scale (4 px grid) and a type scale (sizes, weights, line heights, tracking) in `globals.css`, next to the color tokens.
- [ ] New primitives: `Table` (sticky header, right-aligned tabular numbers, sort, row density, phone layout), `Stat` (label, value, change, source and time), `ChartFrame` (title, legend, source and time, table view), and chart theme tokens shared by every chart we draw.
- [ ] Existing tables (comps, statements, screener, insiders, hub) moved onto `Table`; no one-off font sizes outside the scale.
- [ ] Dark is the default on first visit (D3); the choice is remembered. The TradingView embed follows the theme.
- [ ] The screen audit (`e2e/audit.mjs`) stays at zero findings in both themes; before/after screenshots.

### F4 · Demo mode with a real SEC sample (M)
- [ ] Recorded SEC responses (public domain) for 4–5 companies, none of them AAPL, ship as demo fixtures. In demo mode Finanzas, Lo esencial, Último trimestre, Valuation and the screener show real figures, labeled with their source and filing date.
- [ ] Journeys exercise these tabs on the sample instead of only on stubs.
- [ ] Demo data is never mixed with live data.

### A2 · Interactive DCF with bull/base/bear (M)
- [ ] Under Valuation, beside "what the price assumes". FCFF model on the existing engine.
- [ ] Editable inputs: revenue growth path, operating margin, reinvestment rate, tax, WACC (with its parts), terminal growth.
- [ ] Defaults come from the company's own history and current rates, each with its source.
- [ ] Three scenarios with editable probabilities. The weighted value and each scenario's value per share are shown against the price.
- [ ] A sensitivity table (WACC × terminal growth).
- [ ] Clearly invalid inputs (terminal growth ≥ WACC, negative WACC) are refused with an explanation.
- [ ] "Save as my fair value" writes the value and its assumptions to the notebook, so the thesis can watch it.
- [ ] Engine tests against a hand-computed example and a check that reverse and forward DCF agree.

### F3 · Daily price store (L)
- [ ] A Postgres table of daily OHLCV per symbol, split-adjusted with the existing split records, with source and fetch time per row.
- [ ] Filled from FMP's 5-year history on first use, then appended at most once per symbol per trading day, only for symbols in use (companies listed by someone, holdings) plus benchmarks (SPY, QQQ).
- [ ] A second view of a symbol on the same day costs 0 FMP calls. Calls per endpoint stay visible on `/stats`. The cold-cache budget in AGENTS.md is updated.
- [ ] Gaps (holidays, halts, missing days) are kept as gaps, never interpolated.
- [ ] Demo mode seeds deterministic series.
- [ ] Unit tests: append, split adjustment, gap handling. A cron refreshes after the close.

### U3 · Our own price chart (M)
- [ ] `lightweight-charts` (already a dependency): candles or line, volume, and 1M / 3M / 6M / 1Y / 5Y timeframes from the price store.
- [ ] SMA and EMA overlays (20, 50, 200) and RSI in a pane, saved like today's indicators.
- [ ] Your levels drawn as labeled lines (entry, stop, target, fair value); your buys and sells as markers.
- [ ] It's the default chart on the stock page and in canvas windows. "Advanced chart (TradingView)" stays one click away. If TradingView fails to load, a message says so and our chart stays.
- [ ] Accessible: a text summary (range, change, where the price sits against your levels) and a data table view; keyboard crosshair.
- [ ] JS added ≤ 60 KB gzip; interaction latency < 100 ms on the throttled phone.

### U2 · Dashboard (L)
The home page answers "how am I doing, and what needs me today?" in one screen.
- [ ] **Portfolio summary:** value, day change, total return, return since your first trade vs SPY and QQQ, allocation (by position and SEC sector), largest position.
- [ ] **Your companies:** a compact table (`Table`) with a 3-month sparkline, price and day change, your plan's status, next event. Empty columns are dropped.
- [ ] **Movers:** your companies and the benchmark ETFs, sorted by day move. A market-wide movers list only if FMP's plan offers it (D1); "not in your plan" is remembered, never retried.
- [ ] **Earnings in the next 14 days** for your companies: the FMP date, or the SEC-estimated date labeled as an estimate.
- [ ] Alerts strip at the top, without layout shift.
- [ ] A new user sees a guided empty state (search, follow, write a thesis).
- [ ] Skeleton matches the layout; CLS < 0.05; first price < 1.5 s on the throttled phone; works at 320 px; every number has its source and time.

### Q2 · Portfolio analytics (L)
- [ ] For your holdings (and optionally your followed list as a "what if" portfolio):
  - allocation
  - correlation matrix (heat map plus table)
  - portfolio beta vs SPY
  - annualized volatility
  - 1-day and 10-day VaR and CVaR at 95 %, historical and parametric
  - max drawdown
  - time-weighted return vs SPY and QQQ
- [ ] **Monte Carlo:** 1-year projection by bootstrapping daily portfolio returns. Shows the 5th, 50th and 95th percentile paths and the chance of a loss larger than X. It is labeled "a range of outcomes from past returns, not a forecast".
- [ ] The look-back window is editable (1, 3 or 5 years). Holdings with less history are flagged and their effect explained.
- [ ] All maths from F2; a journey checks the page against a fixture portfolio with known results.

### U4 · Keyboard shortcuts (S)
- [ ] `?` opens a shortcuts sheet.
- [ ] `g h` / `g s` / `g c` go home, to the screener and to canvases.
- [ ] `1`–`5` switch stock tabs; `j` / `k` move through lists; `Enter` opens.
- [ ] The palette lists them. They're ignored while typing and announced to screen readers.

### Q5 · Options lab (M)
- [ ] Build a position from legs (calls, puts, stock; long or short; strike, expiry, premium, quantity). Payoff at expiry and today (Black-Scholes with your IV), breakevens, max gain and max loss.
- [ ] Greeks (delta, gamma, theta, vega, rho) per leg and in total. Treasury rate from the existing rates call; dividend yield editable.
- [ ] Templates: covered call, protective put, collar, vertical spreads, straddle, iron condor.
- [ ] No IV rank unless D2 (b). The page says what it doesn't know (live chains, IV).
- [ ] Reference tests (Hull values, put-call parity, Greeks by finite differences).

### Q3 · Screener v2 (M; L with D1 b/c)
- [ ] Factor scores as percentiles within the SEC industry:
  - **quality:** ROIC, margins, Piotroski
  - **growth:** revenue, EPS, FCF
  - **financial health:** D/E, Altman Z
- [ ] A composite you can weight.
- [ ] **Value and momentum factors only with universe prices (D1).** Until then they're available for the companies in your lists, and the page says why.
- [ ] Saved multi-factor screens (already saved per account) gain the new filters; URL state kept.
- [ ] Filtering 7,000 companies stays < 300 ms on the server.

### F6 · Error tracking (S)
- [ ] Server and client errors reported to an error tracker (Sentry's free tier, or Vercel's built-in observability if enough), with no personal data or tickers in the payload.
- [ ] Provider failures (FMP, SEC) counted per endpoint next to the quota on `/stats`.

### Q4 · Backtester (XL)
- [ ] Rules-based strategies on daily bars over a universe you pick: your companies, a saved screen's members (≤ 50 with D1 a), or ETFs. Rules: moving-average cross, RSI thresholds, breakout of N-day high, momentum rank (top K by 6- or 12-month return), stop-loss and take-profit.
- [ ] **No look-ahead:** signals use data up to the close of day t and trade at the open of t+1. The engine only hands a strategy data ≤ t; a "peeking" canary test must fail to see the future.
- [ ] **Costs:** commission (fixed plus bps) and slippage (bps), editable; on by default.
- [ ] **Output:**
  - CAGR, Sharpe, Sortino, max drawdown, win rate, average win/loss, exposure, turnover, number of trades
  - equity curve and drawdown chart vs SPY
  - trade list
- [ ] **Walk-forward:** rolling in-sample / out-of-sample windows. Parameters are chosen in-sample and results are reported out-of-sample only, with the in-sample number beside it for contrast.
- [ ] **Survivorship bias:** when the universe comes from today's listings, a banner says results are likely overstated and why. It disappears only with a point-in-time source (D1 c).
- [ ] Engine tests: a known series with known trades and P&L, costs computed by hand, the look-ahead canary. "Past results don't predict future results" next to every output.

### Q6 · Crypto (M)
- [ ] BTC and ETH (more per D5): quote, chart (our chart on stored daily prices; TradingView as advanced), in holdings and portfolio analytics with a 365-day year.
- [ ] No fundamentals tab; the page says why.
- [ ] Source and time on every price. Quota cost documented after checking FMP's plan coverage in its documentation.
- [ ] COIN-style equities keep the stock page; a "related crypto" link where relevant is optional.

### A4 · Institutional ownership from 13F (L)
- [ ] From the SEC's quarterly Form 13F data sets (public): top holders, shares and quarter-over-quarter change, number of holders, for companies in use.
- [ ] Labeled with the quarter and the 45-day filing lag.
- [ ] The ingest runs outside a request (cron or a scheduled job sized for Vercel's limits); a failed quarter is shown as missing, not stale-as-new.

---

## Deliberately left out
- **Real-time streaming:** a paid feed and Vercel Pro would be needed; minute quotes are enough for swing and position use.
- **Analyst estimates and revisions:** not on the FMP free plan; they could come with D1 (b).
- **Social and news sentiment:** low signal, high noise, and licensing questions.
- **Brokerage connections:** CSV import and manual trades cover the beta.
