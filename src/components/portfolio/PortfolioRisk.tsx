"use client";

// /portfolio: how much your holdings move, together and against the market, from the price
// store's daily closes (lib/portfolioRisk.ts, /api/portfolio/risk). The look-back and whether it's
// your holdings or your followed list at equal weights live in the address, so a view can be
// shared and Back works.
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { fmtDate, fmtFixed, fmtNum } from "@/lib/format";
import { fill, useI18n } from "@/lib/i18n";
import { fmtMoney } from "@/lib/money";
import { HEAT_MAP_MAX, isLookback, LOOKBACKS, MIN_RETURNS, type Lookback, type RiskAnswer, type RiskBasis, type RiskReport } from "@/lib/portfolioRisk";
import type { Band, Q } from "@/lib/quant";
import type { DataSource } from "@/lib/types";
import { useResource } from "@/lib/useResource";
import { useHydrated, useWatchlist } from "@/lib/watchlist";
import { ChartFrame } from "../ui/chart";
import { Stat, StatList } from "../ui/stat";
import { DataTable, RowHeader, Td, Th } from "../ui/table";
import { buttonClass, IssueNote, Segmented, Skeleton, SourceNote } from "../ui";

type Lang = "es" | "en";
type Payload = { answer: RiskAnswer; source: DataSource };
// Fixed decimals throughout, so figures read side by side line up ("18.0%" beside "18.6%").
const pct = (v: number, lang: Lang, digits = 1) => `${fmtFixed(v * 100, lang, digits)}%`;
const signedPct = (v: number, lang: Lang, digits = 1) => `${fmtFixed(v * 100, lang, digits, true)}%`;
const loss = (v: number, lang: Lang) => signedPct(-v, lang);
/** Below this, a beta says the portfolio hardly follows the market rather than "0.1 times". */
const BETA_FLAT = 0.2;
const DEFAULT_YEARS: Lookback = 3;

export default function PortfolioRisk() {
  const { t } = useI18n();
  const R = t.risk;
  const params = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  const asked = Number(params.get("years"));
  const years: Lookback = isLookback(asked) ? asked : DEFAULT_YEARS;
  const basis: RiskBasis = params.get("basis") === "followed" ? "followed" : "holdings";
  const set = (next: { years?: Lookback; basis?: RiskBasis }) => {
    const q = new URLSearchParams(params);
    const y = next.years ?? years;
    const b = next.basis ?? basis;
    if (y === DEFAULT_YEARS) q.delete("years");
    else q.set("years", String(y));
    if (b === "holdings") q.delete("basis");
    else q.set("basis", b);
    const s = q.toString();
    router.replace(s ? `${path}?${s}` : path, { scroll: false });
  };
  const hydrated = useHydrated();
  const watch = useWatchlist();
  const followed = useMemo(() => [...watch.list].sort(), [watch.list]);

  let body: React.ReactNode;
  if (basis === "followed" && !hydrated) body = <ReportSkeleton />;
  else if (basis === "followed" && followed.length === 0) body = <Empty title={R.empty.followed} hint={R.empty.followedHint} />;
  else {
    const url = basis === "followed" ? `/api/portfolio/risk?basis=followed&years=${years}&s=${followed.map(encodeURIComponent).join(",")}` : `/api/portfolio/risk?years=${years}`;
    body = <Report key={url} url={url} onFollowed={followed.length > 0 ? () => set({ basis: "followed" }) : null} />;
  }

  return (
    <div className="space-y-8">
      <header>
        <h1 className="page-title">{R.title}</h1>
        <p className="mt-2 max-w-[68ch] text-ui leading-relaxed text-muted-foreground">{R.intro}</p>
        <div className="mt-5 flex flex-wrap items-end gap-x-6 gap-y-3">
          <div>
            <p className="control-label mb-1.5 text-muted-foreground" aria-hidden="true">
              {R.basis.label}
            </p>
            <Segmented
              label={R.basis.label}
              value={basis}
              onChange={(b) => set({ basis: b })}
              options={[
                { value: "holdings", label: R.basis.holdings },
                { value: "followed", label: R.basis.followed },
              ]}
            />
          </div>
          <div>
            <p className="control-label mb-1.5 text-muted-foreground" aria-hidden="true">
              {R.years.label}
            </p>
            <Segmented
              label={R.years.label}
              value={String(years) as `${Lookback}`}
              onChange={(y) => set({ years: Number(y) as Lookback })}
              options={LOOKBACKS.map((n) => ({
                value: String(n) as `${Lookback}`,
                label: `${n}Y`,
                title: n === 1 ? R.years.one : fill(R.years.many, { n }),
              }))}
            />
          </div>
        </div>
      </header>
      {body}
    </div>
  );
}

function Empty({ title, hint, action }: { title: string; hint: string; action?: React.ReactNode }) {
  return (
    <div className="max-w-[68ch]" data-testid="risk-empty">
      <p className="text-base font-medium">{title}</p>
      <p className="mt-1 text-ui leading-relaxed text-muted-foreground">{hint}</p>
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

/** The report's own shape, so nothing moves when it arrives. */
function ReportSkeleton() {
  const { t } = useI18n();
  return (
    <div aria-busy="true" data-testid="risk-loading">
      <p role="status" className="sr-only">
        {t.risk.loading}
      </p>
      <div className="grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i}>
            <Skeleton className="h-5 w-28" />
            <Skeleton className="mt-1 h-6 w-20" />
            <Skeleton className="mt-1.5 h-4 w-32 max-w-full" />
          </div>
        ))}
      </div>
      <Skeleton className="mt-10 h-5 w-72 max-w-full" />
      <Skeleton className="mt-2 h-4 w-full max-w-[68ch]" />
      <Skeleton className="mt-4 h-64 w-full" />
    </div>
  );
}

function Report({ url, onFollowed }: { url: string; onFollowed: (() => void) | null }) {
  const { t, lang } = useI18n();
  const R = t.risk;
  const { state, retry } = useResource<Payload>(url, { shared: true });
  if (state.status === "loading") return <ReportSkeleton />;
  if (state.status === "error") return <IssueNote issue={state.issue} onRetry={retry} />;
  const { answer, source } = state.data;
  if (answer.kind === "none") {
    if (answer.why === "empty")
      return (
        <Empty
          title={R.empty.holdings}
          hint={R.empty.holdingsHint}
          action={
            onFollowed && (
              <button type="button" className={buttonClass("secondary")} onClick={onFollowed}>
                {R.empty.tryFollowed}
              </button>
            )
          }
        />
      );
    return (
      <Empty
        title={R.empty.noPrices}
        hint={fill(R.notes.leftOut, {
          list: answer.leftOut.map((l) => l.symbol).join(", "),
        })}
      />
    );
  }
  if (answer.kind === "too_short")
    return (
      <Empty
        title={
          answer.newest
            ? fill(R.empty.tooShort, {
                s: answer.newest.symbol,
                d: fmtDate(answer.newest.since, lang),
                n: answer.returns,
                min: MIN_RETURNS,
              })
            : R.empty.noPrices
        }
        hint={R.intro}
      />
    );
  return <Figures r={answer.report} source={source} asOf={state.fetchedAt} />;
}

function failText(
  q: Q<unknown>,
  F: {
    too_short: string;
    zero_variance: string;
    missing_price: string;
    other: string;
  },
): string | undefined {
  if (q.ok) return undefined;
  return q.reason === "too_short" || q.reason === "zero_variance" || q.reason === "missing_price" ? F[q.reason] : F.other;
}

/** "2.2 years" or "8 months": how long the window is. */
function span(from: string, to: string, N: { years: string; oneYear: string; months: string }, lang: Lang): string {
  const days = (Date.parse(to) - Date.parse(from)) / 86_400_000;
  const y = days / 365.25;
  if (y >= 0.95) return Math.round(y * 10) === 10 ? N.oneYear : fill(N.years, { n: fmtNum(y, lang, 1) });
  return fill(N.months, { n: Math.max(1, Math.round(days / 30.44)) });
}

function Figures({ r, source, asOf }: { r: RiskReport; source: DataSource; asOf: string }) {
  const { t, lang } = useI18n();
  const R = t.risk;
  const sourceName = source === "DEMO" ? t.data.demoSource : "Financial Modeling Prep";
  const window = span(r.window.from, r.window.to, R.notes, lang);
  const short = r.holdings.filter((h) => h.short).sort((a, b) => b.since.localeCompare(a.since))[0];
  const oneDay = r.losses.find((l) => l.horizon === 1)!.historical;
  const money = (v: number) => fmtMoney(v, "USD", lang);
  const srcLine = {
    name: fill(r.calendar.year === 365 ? R.sourceCoins : R.source, {
      q: sourceName,
      from: fmtDate(r.window.from, lang),
      to: fmtDate(r.window.to, lang),
      n: r.window.returns,
    }),
    at: asOf,
  };

  return (
    <div className="space-y-10" data-testid="risk-report">
      {(short || r.leftOut.length > 0 || r.calendar.year === 365) && (
        <div className="max-w-[68ch] space-y-1 text-ui leading-relaxed" data-testid="risk-notes">
          {r.calendar.year === 365 && <p data-testid="risk-crypto">{R.notes.crypto}</p>}
          {short && (
            <p>
              {fill(R.notes.short, {
                s: short.symbol,
                d: fmtDate(short.since, lang),
                n: window,
              })}
            </p>
          )}
          {r.leftOut.length > 0 && (
            <p className="text-warn">
              {fill(R.notes.leftOut, {
                list: r.leftOut.map((l) => l.symbol).join(", "),
              })}
            </p>
          )}
        </div>
      )}

      <StatList className="grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-4" data-testid="risk-stats">
        <Stat
          label={R.stats.volatility}
          value={r.volatility.ok ? <span data-testid="risk-volatility">{pct(r.volatility.value, lang)}</span> : null}
          meta={failText(r.volatility, R.fail) ?? R.stats.volatilityMeta}
        />
        <Stat
          label={R.stats.beta}
          value={r.beta.ok ? <span data-testid="risk-beta">{fmtFixed(r.beta.value, lang, 2)}</span> : null}
          meta={
            !r.beta.ok
              ? failText(r.beta, R.fail)
              : Math.abs(r.beta.value) < BETA_FLAT
                ? R.stats.betaFlat
                : r.beta.value < 0
                  ? R.stats.betaAgainst
                  : fill(R.stats.betaMeta, {
                      b: fmtFixed(r.beta.value, lang, 1),
                    })
          }
        />
        <Stat
          label={R.stats.drawdown}
          value={r.drawdown.ok ? <span data-testid="risk-drawdown">{loss(r.drawdown.value.depth, lang)}</span> : null}
          meta={
            r.drawdown.ok
              ? `${fill(R.stats.drawdownMeta, { from: fmtDate(r.drawdown.value.peak, lang), to: fmtDate(r.drawdown.value.trough, lang) })} · ${r.drawdown.value.recovery ? fill(R.stats.recovered, { d: fmtDate(r.drawdown.value.recovery, lang) }) : R.stats.notRecovered}`
              : failText(r.drawdown, R.fail)
          }
        />
        <Stat
          label={R.stats.bad}
          value={oneDay.ok ? <span data-testid="risk-var">{loss(oneDay.value.var, lang)}</span> : null}
          meta={
            oneDay.ok
              ? [
                  R.stats.badMeta,
                  r.value !== null
                    ? fill(R.stats.badMoney, {
                        m: money(oneDay.value.var * r.value),
                      })
                    : null,
                ]
                  .filter(Boolean)
                  .join(" · ")
              : failText(oneDay, R.fail)
          }
        />
      </StatList>

      {r.monteCarlo.ok && <Outcomes mc={r.monteCarlo.value} value={r.value} month={r.calendar.month} source={srcLine} />}

      {r.timeWeighted && <Record twr={r.timeWeighted} />}

      <Holdings r={r} />

      <Correlation r={r} source={srcLine} />

      <Losses r={r} />

      <SourceNote
        source={srcLine.name}
        asOf={asOf}
        how={
          <>
            {R.how.map((line, i) => (
              <p key={i}>{line}</p>
            ))}
            <p>
              <Link href="/methodology#portfolio-risk" className="link">
                {R.methodology}
              </Link>
            </p>
          </>
        }
      />
    </div>
  );
}

// ---- A year from now ------------------------------------------------------------------------------

function niceStep(span: number): number {
  for (const s of [0.05, 0.1, 0.2, 0.25, 0.5, 1, 2]) if (span / s <= 6) return s;
  return 5;
}

function Outcomes({
  mc,
  value,
  month: MONTH,
  source,
}: {
  mc: {
    paths: number;
    bands: Band[];
    lossChances: { loss: number; chance: number }[];
  };
  value: number | null;
  /** Daily returns in a month: 21, or 30 for coins only. */
  month: number;
  source: { name: string; at: string };
}) {
  const { t, lang } = useI18n();
  const M = t.risk.mc;
  const points = useMemo(() => [{ step: 0, p5: 1, p50: 1, p95: 1 }, ...mc.bands], [mc.bands]);
  const [sel, setSel] = useState(points.length - 1);
  const [lossAt, setLossAt] = useState<"any" | "10" | "20" | "30">("10");
  const months = points[points.length - 1].step / MONTH;
  const lo0 = Math.min(0, ...points.map((p) => p.p5 - 1));
  const hi0 = Math.max(0, ...points.map((p) => p.p95 - 1));
  const step = niceStep(hi0 - lo0 || 0.1);
  const lo = Math.floor(lo0 / step) * step;
  const hi = Math.ceil(hi0 / step) * step;
  const ticks: number[] = [];
  for (let v = lo; v <= hi + 1e-9; v += step) ticks.push(Math.round(v * 1000) / 1000);
  const x = (s: number) => (s / MONTH / months) * 100;
  const y = (g: number) => ((hi - (g - 1)) / (hi - lo)) * 100;
  const line = (k: "p5" | "p50" | "p95") => points.map((p, i) => `${i ? "L" : "M"}${x(p.step)},${y(p[k])}`).join(" ");
  const band = `${line("p95")} ${[...points]
    .reverse()
    .map((p) => `L${x(p.step)},${y(p.p5)}`)
    .join(" ")} Z`;
  const p = points[sel];
  const m = p.step / MONTH;
  const signed = (g: number) => signedPct(g - 1, lang);
  const readout = fill(value !== null ? M.readoutMoney : M.readout, {
    n: m,
    mid: signed(p.p50),
    m: value !== null ? fmtMoney(value * p.p50, "USD", lang) : "",
    lo: signed(p.p5),
    hi: signed(p.p95),
  });
  const chosen = mc.lossChances.find((l) => (lossAt === "any" ? l.loss === 0 : Math.round(l.loss * 100) === Number(lossAt)));
  const pick = (clientX: number, el: HTMLElement) => {
    const box = el.getBoundingClientRect();
    const f = Math.min(1, Math.max(0, (clientX - box.left) / box.width));
    const target = f * months * MONTH;
    let best = 0;
    points.forEach((q, i) => {
      if (Math.abs(q.step - target) < Math.abs(points[best].step - target)) best = i;
    });
    setSel(best);
  };
  const labels = [0, 3, 6, 9, 12].filter((n) => n <= months);

  return (
    <ChartFrame
      title={M.title}
      level={2}
      description={fill(M.description, { n: fmtNum(mc.paths, lang, 0) })}
      legend={[
        { label: M.median, mark: "line", color: "var(--chart-1)" },
        {
          label: M.range,
          mark: "bar",
          color: "color-mix(in oklab, var(--chart-1) 22%, transparent)",
        },
        { label: M.start, mark: "dash", color: "var(--chart-reference)" },
      ]}
      tableLabel={M.tableLabel}
      table={() => (
        <DataTable label={M.tableLabel} bleed="none" density="compact" className="max-w-xl">
          <thead>
            <tr>
              <Th>{M.cols.month}</Th>
              <Th num>{M.cols.p5}</Th>
              <Th num>{M.cols.p50}</Th>
              <Th num>{M.cols.p95}</Th>
            </tr>
          </thead>
          <tbody>
            {mc.bands.map((b) => (
              <tr key={b.step}>
                <RowHeader num>{b.step / MONTH}</RowHeader>
                <Td num>{signed(b.p5)}</Td>
                <Td num>{signed(b.p50)}</Td>
                <Td num>{signed(b.p95)}</Td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      )}
      source={source}
    >
      <p aria-live="polite" className="num min-h-10 max-w-[68ch] text-ui" data-testid="mc-readout">
        {m === 0 ? `${M.now}: ${signed(1)}` : readout}
      </p>
      <div className="mt-2 grid grid-cols-[auto_1fr] gap-x-2">
        <div className="relative h-56 w-11 sm:h-64" aria-hidden="true">
          {ticks.map((v) => (
            <span key={v} className="num absolute right-0 -translate-y-1/2 text-2xs text-muted-foreground" style={{ top: `${y(1 + v)}%` }}>
              {signedPct(v, lang, 0)}
            </span>
          ))}
        </div>
        <div
          className="relative h-56 cursor-crosshair touch-pan-y rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-64"
          tabIndex={0}
          role="group"
          aria-label={`${M.title}. ${M.keys}`}
          data-own-keys=""
          data-testid="mc-chart"
          onPointerMove={(e) => pick(e.clientX, e.currentTarget)}
          onPointerDown={(e) => pick(e.clientX, e.currentTarget)}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
              e.preventDefault();
              setSel((i) => Math.min(points.length - 1, Math.max(0, i + (e.key === "ArrowRight" ? 1 : -1))));
            } else if (e.key === "Home" || e.key === "End") {
              e.preventDefault();
              setSel(e.key === "Home" ? 0 : points.length - 1);
            }
          }}
        >
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible" aria-hidden="true">
            {ticks.map((v) => (
              <line key={v} x1={0} x2={100} y1={y(1 + v)} y2={y(1 + v)} stroke="var(--border)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
            ))}
            <path d={band} fill="color-mix(in oklab, var(--chart-1) 22%, transparent)" stroke="none" />
            <line x1={0} x2={100} y1={y(1)} y2={y(1)} stroke="var(--chart-reference)" strokeWidth={1} strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />
            <path d={line("p50")} fill="none" stroke="var(--chart-1)" strokeWidth={2} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
            <line x1={x(p.step)} x2={x(p.step)} y1={0} y2={100} stroke="var(--chart-reference)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
          </svg>
          {(["p5", "p50", "p95"] as const).map((k) => (
            <span
              key={k}
              aria-hidden="true"
              className="absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-background"
              style={{
                left: `${x(p.step)}%`,
                top: `${y(p[k])}%`,
                background: k === "p50" ? "var(--chart-1)" : "var(--chart-reference)",
              }}
            />
          ))}
        </div>
        <div />
        <div className="relative mt-1 h-5 text-2xs text-muted-foreground" aria-hidden="true">
          {labels.map((n, i) => (
            <span
              key={n}
              className={`num absolute whitespace-nowrap ${i === 0 ? "" : i === labels.length - 1 ? "-translate-x-full" : "-translate-x-1/2"} ${i % 2 === 1 ? "max-sm:hidden" : ""}`}
              style={{ left: `${(n / months) * 100}%` }}
            >
              {n === 0 ? M.now : fill(M.month, { n })}
            </span>
          ))}
        </div>
      </div>
      <div className="mt-5 flex flex-wrap items-end gap-x-4 gap-y-2">
        <div>
          <p className="control-label mb-1.5 text-muted-foreground" aria-hidden="true">
            {M.lossLabel}
          </p>
          <Segmented
            label={M.lossLabel}
            value={lossAt}
            onChange={setLossAt}
            options={(["any", "10", "20", "30"] as const).map((k) => ({
              value: k,
              label: M.loss[k],
            }))}
          />
        </div>
        {chosen && (
          <p className="num pb-2.5 text-ui" data-testid="mc-chance">
            {lossAt === "any"
              ? fill(M.chanceAny, { p: pct(chosen.chance, lang, 0) })
              : fill(M.chance, {
                  p: pct(chosen.chance, lang, 0),
                  x: `${lossAt}%`,
                })}
          </p>
        )}
      </div>
    </ChartFrame>
  );
}

// ---- Your record ----------------------------------------------------------------------------------

function Record({ twr }: { twr: NonNullable<RiskReport["timeWeighted"]> }) {
  const { t, lang } = useI18n();
  const T = t.risk.twr;
  const signed = (v: number) => signedPct(v, lang);
  const tone = (v: number) => (v > 0 ? "text-up" : v < 0 ? "text-down" : undefined);
  return (
    <section aria-labelledby="risk-twr" data-testid="risk-twr">
      <h2 id="risk-twr" className="text-sm font-semibold">
        {T.title}
      </h2>
      <p className="mt-1 max-w-[68ch] text-xs leading-relaxed text-muted-foreground">{T.description}</p>
      {twr.ok ? (
        <StatList className="mt-3 grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))] gap-x-6 gap-y-5 sm:grid-cols-3">
          <Stat
            label={T.yours}
            value={
              <span className={tone(twr.value.portfolio)} data-testid="twr-yours">
                {signed(twr.value.portfolio)}
              </span>
            }
            meta={[fill(T.since, { d: fmtDate(twr.value.from, lang) }), twr.value.annualized !== null ? fill(T.yearly, { p: signed(twr.value.annualized) }) : null].filter(Boolean).join(" · ")}
          />
          {twr.value.compare.map((c) => (
            <Stat
              key={c.symbol}
              label={c.symbol}
              value={c.ret === null ? null : <span className={tone(c.ret)}>{signed(c.ret)}</span>}
              meta={c.annualized !== null ? fill(T.yearly, { p: signed(c.annualized) }) : fill(T.since, { d: fmtDate(twr.value.from, lang) })}
            />
          ))}
        </StatList>
      ) : (
        <p className="mt-3 max-w-[68ch] text-ui text-muted-foreground">
          {twr.reason === "missing_price" || twr.reason === "invalid_input" || twr.reason === "empty" ? T.fail[twr.reason] : T.fail.other}
        </p>
      )}
    </section>
  );
}

// ---- What each holding adds -----------------------------------------------------------------------

function Holdings({ r }: { r: RiskReport }) {
  const { t, lang } = useI18n();
  const H = t.risk.holdings;
  // The holding whose share of the risk is furthest above its share of the money.
  const gap = r.holdings.filter((h) => h.riskShare !== null).sort((a, b) => b.riskShare! - b.weight - (a.riskShare! - a.weight))[0];
  const showGap = r.holdings.length > 1 && gap && gap.riskShare! - gap.weight >= 0.05;
  return (
    <section aria-labelledby="risk-holdings">
      <h2 id="risk-holdings" className="text-sm font-semibold">
        {H.title}
      </h2>
      <p className="mt-1 max-w-[68ch] text-xs leading-relaxed text-muted-foreground">{H.description}</p>
      {showGap && (
        <p className="num mt-3 text-ui" data-testid="risk-mismatch">
          {fill(H.mismatch, {
            s: gap.symbol,
            w: pct(gap.weight, lang, 0),
            r: pct(gap.riskShare!, lang, 0),
          })}
        </p>
      )}
      <DataTable label={H.label} bleed="page" className="mt-3">
        <thead>
          <tr>
            <Th pin>{H.cols.holding}</Th>
            {r.value !== null && <Th num>{H.cols.value}</Th>}
            <Th num>{H.cols.weight}</Th>
            <Th num>{H.cols.risk}</Th>
            <Th num>{H.cols.volatility}</Th>
            <Th num>{H.cols.beta}</Th>
            <Th num>{H.cols.since}</Th>
          </tr>
        </thead>
        <tbody>
          {r.holdings.map((h) => (
            <tr key={h.symbol} data-testid="risk-holding">
              <RowHeader pin>
                <Link href={`/stock/${encodeURIComponent(h.symbol)}`} className="link font-medium">
                  {h.symbol}
                </Link>
              </RowHeader>
              {r.value !== null && <Td num>{h.value !== null ? fmtMoney(h.value, "USD", lang) : "—"}</Td>}
              <Td num>{pct(h.weight, lang)}</Td>
              <Td num>{h.riskShare !== null ? pct(h.riskShare, lang) : "—"}</Td>
              <Td num>{h.volatility !== null ? pct(h.volatility, lang) : "—"}</Td>
              <Td num>{h.beta !== null ? fmtFixed(h.beta, lang, 2) : "—"}</Td>
              <Td num>
                {fmtDate(h.since, lang)}
                {h.short && <span className="block text-2xs text-warn">{H.short}</span>}
              </Td>
            </tr>
          ))}
        </tbody>
      </DataTable>
    </section>
  );
}

// ---- How they move together -----------------------------------------------------------------------

/** A tint of the measure's colour (in step) or the negative one (opposite), never past half strength so the figure on it stays readable. */
const heat = (c: number | null) => (c === null ? "transparent" : `color-mix(in oklab, ${c >= 0 ? "var(--chart-1)" : "var(--chart-negative)"} ${Math.round(Math.abs(c) * 50)}%, transparent)`);

function Correlation({ r, source }: { r: RiskReport; source: { name: string; at: string } }) {
  const { t, lang } = useI18n();
  const C = t.risk.corr;
  const c = r.correlation;
  const f = (v: number | null) => (v === null ? "—" : fmtFixed(v, lang, 2));
  if (!c)
    return (
      <section aria-labelledby="risk-corr">
        <h2 id="risk-corr" className="text-sm font-semibold">
          {C.title}
        </h2>
        <p className="mt-1 text-ui text-muted-foreground">{C.one}</p>
      </section>
    );
  const pairs: { a: string; b: string; v: number }[] = [];
  c.matrix.forEach((row, i) => row.forEach((v, j) => j > i && v !== null && pairs.push({ a: c.symbols[i], b: c.symbols[j], v })));
  pairs.sort((x, y) => y.v - x.v);
  const most = pairs[0];
  const least = pairs[pairs.length - 1];
  const n = Math.min(HEAT_MAP_MAX, c.symbols.length);
  const shown = c.symbols.slice(0, n);
  return (
    <ChartFrame
      title={C.title}
      level={2}
      description={
        <>
          {C.description}
          {most && least && pairs.length > 1 && (
            <span className="mt-1 block text-fg" data-testid="corr-alike">
              {fill(C.alike, {
                a: most.a,
                b: most.b,
                c: f(most.v),
                d: least.a,
                e: least.b,
                f: f(least.v),
              })}
            </span>
          )}
        </>
      }
      tableLabel={C.tableLabel}
      table={() => (
        <DataTable label={C.tableLabel} bleed="none" density="compact">
          <thead>
            <tr>
              <Th pin>
                <span className="sr-only">{t.risk.holdings.cols.holding}</span>
              </Th>
              {c.symbols.map((s) => (
                <Th key={s} num>
                  {s}
                </Th>
              ))}
            </tr>
          </thead>
          <tbody>
            {c.matrix.map((row, i) => (
              <tr key={c.symbols[i]}>
                <RowHeader pin>{c.symbols[i]}</RowHeader>
                {row.map((v, j) => (
                  <Td key={j} num>
                    {f(v)}
                  </Td>
                ))}
              </tr>
            ))}
          </tbody>
        </DataTable>
      )}
      source={source}
    >
      {/* A picture of the table behind the disclosure, which carries every figure for screen readers. */}
      <div className="overflow-hidden" aria-hidden="true" data-testid="corr-heat">
        <div
          className="grid justify-start gap-0.5"
          style={{
            gridTemplateColumns: `minmax(2.75rem,auto) repeat(${n}, minmax(0,3.5rem))`,
          }}
        >
          <span />
          {shown.map((s) => (
            <span key={s} className="truncate pb-1 text-center text-2xs text-muted-foreground">
              {s}
            </span>
          ))}
          {shown.map((s, i) => (
            <div key={s} className="contents">
              <span className="truncate pr-1.5 text-right text-2xs leading-7 text-muted-foreground">{s}</span>
              {shown.map((_, j) => {
                const v = c.matrix[i][j];
                return (
                  <span key={j} className="num grid aspect-square min-h-6 place-items-center rounded-sm text-2xs" style={{ background: i === j ? "var(--muted)" : heat(v) }}>
                    {i === j ? "" : v === null ? "—" : fmtFixed(v, lang, 1)}
                  </span>
                );
              })}
            </div>
          ))}
        </div>
        <div className="mt-3 flex max-w-xs items-center gap-2 text-2xs text-muted-foreground">
          <span>{C.scale.neg}</span>
          <span
            className="h-2 flex-1 rounded-sm"
            style={{
              background: `linear-gradient(to right, ${heat(-1)}, transparent, ${heat(1)})`,
            }}
          />
          <span>{C.scale.pos}</span>
        </div>
      </div>
      {c.symbols.length > HEAT_MAP_MAX && <p className="mt-2 text-xs text-muted-foreground">{fill(C.more, { n: HEAT_MAP_MAX })}</p>}
    </ChartFrame>
  );
}

// ---- Losses on bad days ---------------------------------------------------------------------------

function Losses({ r }: { r: RiskReport }) {
  const { t, lang } = useI18n();
  const L = t.risk.losses;
  const cell = (q: Q<{ var: number; cvar: number }>, k: "var" | "cvar") => {
    if (!q.ok) return <span className="text-muted-foreground">—</span>;
    return (
      <>
        {loss(q.value[k], lang)}
        {r.value !== null && <span className="block text-2xs text-muted-foreground">{fmtMoney(-q.value[k] * r.value, "USD", lang)}</span>}
      </>
    );
  };
  return (
    <section aria-labelledby="risk-losses">
      <h2 id="risk-losses" className="text-sm font-semibold">
        {L.title}
      </h2>
      <p className="mt-1 max-w-[68ch] text-xs leading-relaxed text-muted-foreground">{L.description}</p>
      <DataTable label={L.label} bleed="page" className="mt-3">
        <thead>
          <tr>
            <Th pin>{L.cols.horizon}</Th>
            <Th num>{L.cols.hvar}</Th>
            <Th num>{L.cols.hcvar}</Th>
            <Th num>{L.cols.pvar}</Th>
            <Th num>{L.cols.pcvar}</Th>
          </tr>
        </thead>
        <tbody>
          {r.losses.map((l) => (
            <tr key={l.horizon} data-testid={`losses-${l.horizon}`}>
              <RowHeader pin>{L.horizon[String(l.horizon) as "1" | "10"]}</RowHeader>
              <Td num>{cell(l.historical, "var")}</Td>
              <Td num>{cell(l.historical, "cvar")}</Td>
              <Td num>{cell(l.parametric, "var")}</Td>
              <Td num>{cell(l.parametric, "cvar")}</Td>
            </tr>
          ))}
        </tbody>
      </DataTable>
    </section>
  );
}
