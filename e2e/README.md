# Browser checks

Run against a **local production build in demo mode**: deterministic data, no provider
quota, no database writes (the build's `db-setup` step does nothing without `DATABASE_URL`).
They use the Playwright and Chromium installed on the machine (`require("playwright")`).

```bash
env -u DATABASE_URL -u FMP_API_KEY npm run build
npm run start:demo            # http://localhost:3123
```

| Script | What it checks |
|---|---|
| `npm run e2e` | User journeys with network fixtures (about 55): search (races, failures, keyboard and touch, phone header); stock page (five tabs and views in the URL, old links rewritten, thesis-first header, Lo esencial, financial statements, quarter in review, next earnings date, stocks FMP can't price still open, 404 for unknown tickers); data tabs (an expired session asks to sign in again, retry in place); comps (peers without a price named in one line, left out of the medians, a value typed from another source); against its industry (one table: the figure, the industry median and standing, its own 10 years, gaps in words); your companies on the hub (theses, holdings and followed stocks in one list, one request for every SEC summary, quote pages of at most 30, missing prices and expired sessions said plainly, next event per row, follow and undo, /watchlist redirects, 320 px); holdings (splits restated, renamed and delisted tickers flagged); portfolio risk (volatility, worst fall, weights and your record against SPY worked out again from the same daily closes; the followed list at equal weights; look-back in the address; the year-ahead readout by keyboard; nothing held; 320 px); options lab (an iron condor's premiums checked against Black–Scholes, its cost, best and worst case and breakevens worked out again; a premium of your own; no company, everything typed, in Spanish; a leg it can't price named; 320 px); backtester (a moving-average rule on the funds with SPY's yearly return and the period worked out again from the same prices; a refused value explained and kept out of the address, a pair that can't go together named; costs on by default and off; momentum in the address and after a reload; the readout by keyboard; 20 trades, then all; the walk-forward windows counted again; your companies at 320 px in Spanish; no saved screens, then one; nothing to test offers the funds); institutions (a company's 13F holders on the SEC sample: the quarter and its 45-day lag, holders as the API counts them, each holder's part worked out again from the shares, reached from the Filings tab, outside the sample said so, 320 px in Spanish); research notebook, guided plan (levels from the price history, saved as a watched thesis), trades, live thesis (alerts, conditions, closing and reopening, retry); phone alerts (turn on, test, off; blocked browser; iPhone outside the app; shown only once something is watched; once on, a short line on the hub and the settings in a sheet); chart indicators (one menu, saved); screener (quick screens, filters and sorting in the request; factor scores on the SEC sample checked against the percentile rule worked out again, weights and minimums in the address, an out-of-range minimum refused, what's behind a score, saved screens with their factors, value and momentum refused with demo prices, 320 px in Spanish); filing reader; command palette; AI explanation (endpoint stubbed, never Claude; hidden when off); account sync (a list saved on one device appears on another; an unreachable account keeps edits locally); stats; methodology; navigation; installable app; slow network skeletons; full journeys in es/light and en/dark with axe. |
| `npm run e2e:smoke` | The few journeys CI runs on every PR (about 10 s): both full journeys (es/light, en/dark), following a stock into your companies, the thesis-first stock page and an expired session on a data tab. `ONLY="a|b"` picks journeys by name for any run. |
| `npm run e2e:audit` | Every main screen at 320, 390, 768, 1024, 1440 px, mobile landscape and 200 % zoom, in both languages and themes: horizontal overflow, axe-core (WCAG 2.2 AA + best practices), touch targets under 44 px. Screenshots with `--shots`. |
| `npm run e2e:measure` | Lab performance: TTFB, FCP, LCP, CLS, time to the first $ amount and to the first market quote (`data-quote`), JS and total bytes, requests. Mobile = 390 px, 4× CPU, 150 ms RTT / 1.6 Mbps; desktop = 1440 px, no throttling; cold cache; median of runs. |
| `npm run e2e:interactions` | Lab interaction latency (Event Timing API) for saved chart indicators, theme, tabs and statement views on a 4×-throttled phone. |

Measurement knobs (demo data only, never real data):

- `DEMO_LATENCY_MS=300` adds simulated provider latency per call;
- `DEMO_SLOW_SYMBOLS=IWM,TSLA DEMO_SLOW_MS=1200` makes some quotes slow (tail latency);
- `IEP_TRACE=1` logs every data-facade call, to count provider calls per journey.
- `DEMO_PRICE_FALLBACK=HIMS:none,SMCI:close,AMD:stored` makes those demo symbols behave as if FMP refused their quote (set by `npm run start:demo`).

SEC and valuation requests are stubbed as "not configured" unless a journey asks for the demo's recorded SEC sample (`page({ secSample: true })`): the "demo SEC sample" journey checks real statements for a sample company, the note naming the sample, a company outside it, valuation refusing simulated prices and the screener on the sample.

The demo's notebooks and trades live in the server's memory and outlive a run. A journey that needs a clean slate gets its own demo user (`page({ user: newUser() })`: the `iep.demo-user` cookie, honored only in demo mode with the gate off) and saves notebooks through the real API (`saveNote`). Don't stub `/api/research` or `/api/trades` for the home page: it reads them on the server.
