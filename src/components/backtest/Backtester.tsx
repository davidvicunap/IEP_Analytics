"use client";

// /backtest: a simple rule on past daily prices. The prices come from the price store
// (/api/backtest/prices); the test runs here, in the browser (quant/backtest.ts). The settings live
// in the address, so a test can be shared and Back works.
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useDeferredValue, useEffect, useId, useMemo, useState } from "react";
import {
  benchmarkOver,
  costsOf,
  exitsOf,
  gridOf,
  IN_SAMPLE,
  LIMITS,
  marketOf,
  OUT_OF_SAMPLE,
  parseSettings,
  ruleOf,
  RULES,
  settingsProblem,
  underwater,
  validNumber,
  warmup,
  writeSettings,
  type BacktestPayload,
  type Benchmark,
  type NumKey,
  type RuleKind,
  type Settings,
  type Universe,
} from "@/lib/backtestLab";
import { fmtAsOf, fmtDate, fmtFixed, fmtNum } from "@/lib/format";
import { fill, useI18n } from "@/lib/i18n";
import { fmtMoney } from "@/lib/money";
import type { Q } from "@/lib/quant";
import { metrics, simulate, walkForward, type Market, type Rule, type Trip, type WalkForward } from "@/lib/quant/backtest";
import { useSavedScreens } from "@/lib/screens";
import { useResource } from "@/lib/useResource";
import { useHydrated, useWatchlist } from "@/lib/watchlist";
import { ChartFrame } from "../ui/chart";
import { Stat, StatList } from "../ui/stat";
import { DataTable, RowHeader, Td, Th } from "../ui/table";
import { buttonClass, IssueNote, Segmented, Skeleton, SourceNote } from "../ui";
import { NumberField } from "../valuation/fields";

type Lang = "es" | "en";
const pct = (v: number, lang: Lang, digits = 1) => `${fmtFixed(v * 100, lang, digits)}%`;
const signedPct = (v: number, lang: Lang, digits = 1) => `${fmtFixed(v * 100, lang, digits, true)}%`;
const signedMoney = (v: number, lang: Lang) => {
  const zero = Math.round(v * 100) === 0;
  return `${zero ? "" : v > 0 ? "+" : "−"}${fmtMoney(zero ? 0 : Math.abs(v), "USD", lang)}`;
};
const tone = (v: number) => (v > 0 ? "text-up" : v < 0 ? "text-down" : undefined);
/** Under about three months after the rule's first decision, a result says nothing. */
const MIN_DAYS = 63;
const TRADES_SHOWN = 20;
const RULE_FIELDS: Record<RuleKind, NumKey[]> = { ma: ["fast", "slow"], rsi: ["period", "below", "above"], breakout: ["entry", "exit"], momentum: ["top"] };
const EXIT_FIELDS: NumKey[] = ["stop", "take", "fee", "bps", "slip", "capital"];
const DIGITS: Partial<Record<NumKey, number>> = { below: 1, above: 1, stop: 1, take: 1, fee: 2, bps: 1, slip: 1, capital: 0 };

/** "2.2 years" or "8 months". */
function span(from: string, to: string, B: { years: string; months: string }, lang: Lang): string {
  const days = (Date.parse(to) - Date.parse(from)) / 86_400_000;
  const y = days / 365.25;
  if (y >= 0.95) return fill(B.years, { n: fmtNum(y, lang, 1) });
  return fill(B.months, { n: Math.max(1, Math.round(days / 30.44)) });
}

export default function Backtester() {
  const { t, lang } = useI18n();
  const B = t.backtest;
  const params = useSearchParams();
  const path = usePathname();
  // The settings are kept here and copied to the address, so typing never waits on navigation.
  const [s, setS] = useState<Settings>(() => parseSettings(params));
  // Values typed that can't be used yet (out of range, or not a number): shown, not applied.
  const [draft, setDraft] = useState<Partial<Record<NumKey, number | null>>>({});
  // "Store more and run again": a new address, so the browser's short cache doesn't answer.
  const [round, setRound] = useState(0);
  useEffect(() => {
    const q = writeSettings(s);
    const target = q ? `${path}?${q}` : path;
    // The native call (Next keeps its router in step): synchronous, so quick edits never race.
    if (target !== `${window.location.pathname}${window.location.search}`) window.history.replaceState(window.history.state, "", target);
  }, [s, path]);
  const shown = useDeferredValue(s);
  const set = (patch: Partial<Settings>) => setS((prev) => ({ ...prev, ...patch }));
  const id = useId();

  const hydrated = useHydrated();
  const watch = useWatchlist();
  const followed = useMemo(() => [...watch.list].sort(), [watch.list]);
  const screens = useSavedScreens();
  // A screen named in the address, or the first saved one when none is named.
  const screen = s.universe !== "screen" ? null : s.screen === null ? (screens.list[0] ?? null) : (screens.list.find((x) => x.name === s.screen) ?? null);

  const field = (k: NumKey) => {
    const nullable = k === "stop" || k === "take";
    const bad = k in draft;
    const value = bad ? (draft[k] ?? null) : s[k];
    const l = LIMITS[k];
    const msgId = `${id}-${k}`;
    return (
      <div key={k} className="min-w-0">
        <NumberField
          label={B.fields[k]}
          value={value}
          digits={DIGITS[k] ?? 0}
          placeholder={nullable ? B.off : undefined}
          invalid={bad}
          describedBy={msgId}
          onChange={(n) => {
            if (n === null ? nullable : validNumber(k, n)) {
              setDraft(({ [k]: _, ...rest }) => rest);
              set({ [k]: n } as Partial<Settings>);
            } else setDraft((d) => ({ ...d, [k]: n }));
          }}
        />
        {bad && (
          <p id={msgId} className="mt-1 text-2xs leading-snug text-down" data-testid={`bt-invalid-${k}`}>
            {fill(B.invalid, { min: fmtNum(l.min, lang, 2), max: fmtNum(l.max, lang, 2), whole: l.whole ? B.whole : "" })}
          </p>
        )}
      </div>
    );
  };

  const problem = settingsProblem(s);
  const months = s.look === 126 ? 6 : 12;
  const how = fill(B.ruleHow[s.rule], { fast: s.fast, slow: s.slow, period: s.period, below: s.below, above: s.above, entry: s.entry, exit: s.exit, top: s.top, months });

  let url: string | null = null;
  let body: React.ReactNode = null;
  if (s.universe === "funds") url = "/api/backtest/prices?u=funds";
  else if (!hydrated) body = <ResultsSkeleton />;
  else if (s.universe === "yours") url = followed.length ? `/api/backtest/prices?s=${followed.map(encodeURIComponent).join(",")}` : "/api/backtest/prices";
  else if (screens.list.length === 0)
    body = (
      <Empty
        text={B.noScreens}
        action={
          <Link href="/screener" className={buttonClass("secondary")}>
            {B.toScreener}
          </Link>
        }
      />
    );
  else if (!screen) body = <Empty text={B.empty.screenMissing} />;
  else url = `/api/backtest/prices?u=screen&q=${encodeURIComponent(screen.query)}`;
  if (url) {
    const full = round ? `${url}${url.includes("?") ? "&" : "?"}again=${round}` : url;
    body = <Data key={full} url={full} s={shown} onMore={() => setRound((r) => r + 1)} onFunds={() => set({ universe: "funds" })} />;
  }

  return (
    <div className="space-y-8">
      <header>
        <h1 className="page-title">{B.title}</h1>
        <p className="mt-2 max-w-[68ch] text-ui leading-relaxed text-muted-foreground">{B.intro}</p>
      </header>

      <section aria-label={B.rule.label} className="space-y-6" data-testid="bt-settings">
        <div className="flex flex-wrap items-end gap-x-6 gap-y-4">
          <Control label={B.universe.label} className="w-full sm:w-auto">
            <Segmented
              fill
              label={B.universe.label}
              value={s.universe}
              onChange={(u: Universe) => set({ universe: u })}
              options={(["yours", "screen", "funds"] as const).map((u) => ({ value: u, label: B.universe[u] }))}
            />
          </Control>
          {s.universe === "screen" && screens.list.length > 0 && (
            <div className="flex w-full flex-col gap-1 sm:w-64">
              <label htmlFor={`${id}-screen`} className="control-label text-muted-foreground">
                {B.screenPick}
              </label>
              <select
                id={`${id}-screen`}
                value={screen?.name ?? ""}
                onChange={(e) => set({ screen: e.target.value })}
                className="h-11 w-full rounded-lg border border-input bg-card px-2 text-sm sm:h-9"
                data-testid="bt-screen"
              >
                {!screen && <option value="">—</option>}
                {screens.list.map((x) => (
                  <option key={x.name} value={x.name}>
                    {x.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        <div>
          <Control label={B.rule.label}>
            <Segmented fill className="max-[359px]:grid-flow-row max-[359px]:grid-cols-2" label={B.rule.label} value={s.rule} onChange={(r: RuleKind) => set({ rule: r })} options={RULES.map((r) => ({ value: r, label: B.rule[r] }))} />
          </Control>
          <p className="mt-3 max-w-[68ch] text-ui leading-relaxed" data-testid="bt-how">
            {how}
          </p>
          <div className="mt-3 grid grid-cols-2 items-start gap-3 sm:grid-cols-4 lg:grid-cols-6">
            {s.rule === "momentum" && (
              <Control label={B.fields.look} className="col-span-2 sm:col-span-1">
                <Segmented
                  fill
                  label={B.fields.look}
                  value={String(s.look) as "126" | "252"}
                  onChange={(v) => set({ look: v === "126" ? 126 : 252 })}
                  options={(["126", "252"] as const).map((v) => ({ value: v, label: B.look[v] }))}
                />
              </Control>
            )}
            {RULE_FIELDS[s.rule].map(field)}
          </div>
          {problem && (
            <p role="alert" className="mt-2 text-ui text-down" data-testid="bt-problem">
              {B.problems[problem]}
            </p>
          )}
        </div>

        <div>
          <h2 className="text-sm font-semibold">{B.exitsTitle}</h2>
          <p className="mt-1 max-w-[68ch] text-xs leading-relaxed text-muted-foreground">{B.exitsHow}</p>
          <div className="mt-3 grid grid-cols-2 items-start gap-3 sm:grid-cols-3 lg:grid-cols-6">{EXIT_FIELDS.map(field)}</div>
        </div>
      </section>

      <Survivorship universe={s.universe} />
      {body}
    </div>
  );
}

function Control({ label, className, children }: { label: string; className?: string; children: React.ReactNode }) {
  return (
    <div className={className}>
      <p className="control-label mb-1.5 text-muted-foreground" aria-hidden="true">
        {label}
      </p>
      {children}
    </div>
  );
}

function Empty({ text, action }: { text: string; action?: React.ReactNode }) {
  return (
    <div className="max-w-[68ch]" data-testid="bt-empty">
      <p className="text-ui leading-relaxed">{text}</p>
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

function Survivorship({ universe }: { universe: Universe }) {
  const { t } = useI18n();
  const S = t.backtest.survivorship;
  return (
    <div role="note" className="max-w-[80ch] rounded-lg bg-warn-bg px-4 py-3 text-ui leading-relaxed" data-testid="bt-survivorship">
      <p className="font-medium text-warn">{S.title}</p>
      <p className="mt-0.5 text-fg">{S[universe]}</p>
    </div>
  );
}

/** The results' own shape, so nothing jumps when they arrive. */
function ResultsSkeleton() {
  const { t } = useI18n();
  return (
    <div aria-busy="true" data-testid="bt-loading">
      <p role="status" className="sr-only">
        {t.ux.loading}
      </p>
      <Skeleton className="h-5 w-56" />
      <div className="mt-4 grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i}>
            <Skeleton className="h-5 w-28" />
            <Skeleton className="mt-1 h-6 w-20" />
            <Skeleton className="mt-1.5 h-4 w-32 max-w-full" />
          </div>
        ))}
      </div>
      <Skeleton className="mt-10 h-64 w-full" />
    </div>
  );
}

function Data({ url, s, onMore, onFunds }: { url: string; s: Settings; onMore: () => void; onFunds: () => void }) {
  const { t } = useI18n();
  const B = t.backtest;
  const { state, retry } = useResource<BacktestPayload>(url);
  if (state.status === "loading") return <ResultsSkeleton />;
  if (state.status === "error") return <IssueNote issue={state.issue} onRetry={retry} />;
  const p = state.data;
  if (p.companies.length === 0) {
    // Nothing to test (or only coins, which run on another calendar): the way forward.
    if (p.universe === "yours" && p.leftOut.every((l) => l.reason === "crypto"))
      return (
        <div className="space-y-4">
          <Empty
            text={B.empty.yours}
            action={
              <button type="button" className={buttonClass("secondary")} onClick={onFunds}>
                {B.universe.funds}
              </button>
            }
          />
          <LeftOut items={p.leftOut} onMore={onMore} />
        </div>
      );
    return (
      <div className="space-y-4">
        <Empty text={B.empty.noCompanies} />
        <LeftOut items={p.leftOut} onMore={onMore} />
      </div>
    );
  }
  return <Results p={p} s={s} onMore={onMore} />;
}

function LeftOut({ items, onMore }: { items: BacktestPayload["leftOut"]; onMore: () => void }) {
  const { t, lang } = useI18n();
  const L = t.backtest.leftOut;
  if (!items.length) return null;
  const why = (l: BacktestPayload["leftOut"][number]) =>
    l.reason === "not_stored" ? L.not_stored : l.reason === "crypto" ? L.crypto : l.reason === "stale" && l.through ? fill(L.stale, { d: fmtDate(l.through, lang) }) : L.other;
  const more = items.some((l) => l.reason === "not_stored");
  return (
    <div className="max-w-[68ch] text-ui leading-relaxed" data-testid="bt-left-out">
      <p className="font-medium">{L.title}</p>
      <p className="text-muted-foreground">{items.map((l) => `${l.symbol} (${why(l)})`).join(", ")}</p>
      {more && (
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2">
          <button type="button" className={buttonClass("secondary")} onClick={onMore} data-testid="bt-store-more">
            {L.storeMore}
          </button>
          <span className="text-xs text-muted-foreground">{L.more}</span>
        </div>
      )}
    </div>
  );
}

function Results({ p, s, onMore }: { p: BacktestPayload; s: Settings; onMore: () => void }) {
  const { t, lang } = useI18n();
  const B = t.backtest;
  const R = B.results;
  const m = useMemo(() => marketOf(p), [p]);
  const n = p.companies.length;
  const problem = settingsProblem(s);
  const rule = ruleOf(s, n);
  const from = warmup(rule);
  const to = p.dates.length - 1;
  const enough = to - from >= MIN_DAYS;
  const run = useMemo(
    () => (problem || !enough ? null : simulate(m, ruleOf(s, n), { capital: s.capital, costs: costsOf(s), exits: exitsOf(s), from: warmup(ruleOf(s, n)), to })),
    [m, s, n, problem, enough, to],
  );
  const bench = useMemo(() => (run?.ok && p.spy ? benchmarkOver(p.dates, p.spy, from, to, s.capital) : null), [run, p, from, to, s.capital]);
  const srcName = B.priceSources[p.source as keyof typeof B.priceSources] ?? p.source;
  const source = {
    name: fill(B.source, { src: srcName, d: fmtDate(p.dates[to], lang), at: p.pricesAt ? fmtAsOf(p.pricesAt, lang) : "—" }),
  };
  const notes = (
    <>
      {p.matched !== undefined && p.matched > n && (
        <p className="max-w-[68ch] text-ui text-muted-foreground" data-testid="bt-matched">
          {fill(B.matched, { n, m: p.matched })}
        </p>
      )}
      <LeftOut items={p.leftOut} onMore={onMore} />
    </>
  );

  if (problem)
    return (
      <div className="space-y-4">
        <p className="text-ui text-muted-foreground">{B.problems[problem]}</p>
        {notes}
      </div>
    );
  if (!enough || !run)
    return (
      <div className="space-y-4">
        <Empty text={fill(B.tooShort, { have: span(p.dates[0], p.dates[to], B, lang), need: from })} />
        {notes}
      </div>
    );
  if (!run.ok)
    return (
      <div className="space-y-4">
        <Empty text={B.wf.fail} />
        {notes}
      </div>
    );

  const r = run.value;
  const mt = metrics(r);
  const na = (q: Q<unknown>) => (q.ok ? undefined : (R.na[q.reason as keyof typeof R.na] ?? R.na.other));
  const closed = r.trips.filter((x) => x.exitDate !== null).length;

  return (
    <div className="space-y-12" data-testid="bt-results">
      <section aria-labelledby="bt-headline" className="space-y-5">
        <div>
          <h2 id="bt-headline" className="text-base font-semibold">
            {R.title}
          </h2>
          <p className="num mt-1 text-ui text-muted-foreground" data-testid="bt-period">
            {fill(n === 1 ? R.periodOne : R.period, { from: fmtDate(r.dates[0], lang), to: fmtDate(r.dates[r.dates.length - 1], lang), n })}
          </p>
        </div>
        {notes}
        <StatList className="grid-cols-2 gap-x-6 gap-y-6 sm:grid-cols-4" data-testid="bt-stats">
          <Stat
            label={R.yearly}
            value={mt.cagr.ok ? <span data-testid="bt-cagr">{signedPct(mt.cagr.value, lang)}</span> : null}
            meta={
              mt.cagr.ok
                ? [fill(R.total, { p: signedPct(mt.totalReturn, lang) }), bench ? `${R.spyYearly}: ${bench.cagr.ok ? signedPct(bench.cagr.value, lang) : "—"}` : null].filter(Boolean).join(" · ")
                : na(mt.cagr)
            }
          />
          <Stat
            label={R.worst}
            value={mt.maxDrawdown.ok ? <span data-testid="bt-drawdown">{signedPct(-mt.maxDrawdown.value.depth, lang)}</span> : null}
            meta={mt.maxDrawdown.ok ? (bench?.maxDrawdown.ok ? fill(R.spyWorst, { p: signedPct(-bench.maxDrawdown.value.depth, lang) }) : undefined) : na(mt.maxDrawdown)}
          />
          <Stat
            label={R.sharpe}
            value={mt.sharpe.ok ? <span data-testid="bt-sharpe">{fmtFixed(mt.sharpe.value, lang, 2)}</span> : null}
            meta={mt.sharpe.ok ? (bench?.sharpe.ok ? fill(R.spySharpe, { v: fmtFixed(bench.sharpe.value, lang, 2) }) : undefined) : na(mt.sharpe)}
          />
          <Stat label={R.sortino} value={mt.sortino.ok ? fmtFixed(mt.sortino.value, lang, 2) : null} meta={na(mt.sortino)} />
          <Stat
            size="sm"
            label={R.winRate}
            value={mt.winRate.ok ? pct(mt.winRate.value, lang, 0) : null}
            meta={
              mt.winRate.ok
                ? fill(R.winMeta, { w: mt.avgWin.ok ? signedPct(mt.avgWin.value, lang) : "—", l: mt.avgLoss.ok ? signedPct(mt.avgLoss.value, lang) : "—" })
                : na(mt.winRate)
            }
          />
          <Stat size="sm" label={R.exposure} value={pct(mt.exposure, lang, 0)} meta={R.exposureMeta} />
          <Stat size="sm" label={R.turnover} value={mt.turnover.ok ? `${fmtFixed(mt.turnover.value, lang, 1)}×` : null} meta={mt.turnover.ok ? R.turnoverMeta : na(mt.turnover)} />
          <Stat
            size="sm"
            label={R.trades}
            value={<span data-testid="bt-trade-count">{fmtNum(r.trips.length, lang, 0)}</span>}
            meta={fill(R.tradesMeta, { c: closed, o: r.trips.length - closed })}
          />
        </StatList>
        <div className="max-w-[68ch] space-y-1 text-xs leading-relaxed text-muted-foreground">
          <p>
            {fill(R.fees, { f: fmtMoney(mt.fees, "USD", lang) })} {R.ratioNote}
            {!bench && ` ${R.noSpy}`}
          </p>
          <p className="font-medium text-fg" data-testid="bt-past">
            {B.past}
          </p>
        </div>
      </section>

      <EquityChart dates={r.dates} rule={r.equity} spy={bench?.equity ?? null} capital={s.capital} source={source} />

      <Trades trips={r.trips} />

      <WalkForwardPanel m={m} p={p} s={s} n={n} />

      <SourceNote
        source={source.name}
        how={
          <>
            <p>{R.ratioNote}</p>
            <p>
              <Link href="/methodology#backtester" className="link">
                {B.methodology}
              </Link>
            </p>
          </>
        }
      />
    </div>
  );
}

// ---- Value against SPY ----------------------------------------------------------------------------

function niceStep(range: number): number {
  for (const st of [0.02, 0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 5, 10, 20]) if (range / st <= 5) return st;
  return 50;
}

function bounds(values: number[]) {
  let lo = 0;
  let hi = 0;
  for (const v of values) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  return { lo, hi };
}

function EquityChart({ dates, rule, spy, capital, source }: { dates: string[]; rule: number[]; spy: number[] | null; capital: number; source: { name: string } }) {
  const { t, lang } = useI18n();
  const K = t.backtest.chart;
  const n = dates.length;
  const [sel, setSel] = useState(n - 1);
  const i = Math.min(sel, n - 1);
  const ddRule = useMemo(() => underwater(rule), [rule]);
  const ddSpy = useMemo(() => (spy ? underwater(spy) : null), [spy]);
  const g = (v: number) => v / capital - 1;
  const { lo: lo0, hi: hi0 } = bounds([...rule, ...(spy ?? [])].map(g));
  const step = niceStep(hi0 - lo0 || 0.1);
  const lo = Math.floor(lo0 / step) * step;
  const hi = Math.ceil(hi0 / step) * step;
  const ticks: number[] = [];
  for (let v = lo; v <= hi + 1e-9; v += step) ticks.push(Math.round(v * 1000) / 1000);
  const ddLo0 = bounds([...ddRule, ...(ddSpy ?? [])]).lo;
  const ddStep = niceStep(-ddLo0 || 0.1);
  const ddLo = Math.floor(ddLo0 / ddStep) * ddStep || -ddStep;
  const x = (k: number) => (n > 1 ? (k / (n - 1)) * 100 : 0);
  const y = (v: number) => ((hi - g(v)) / (hi - lo)) * 100;
  const yd = (d: number) => (d / ddLo) * 100;
  const path = (vs: number[], f: (v: number) => number) => vs.map((v, k) => `${k ? "L" : "M"}${x(k).toFixed(3)},${f(v).toFixed(3)}`).join("");
  const ddArea = `${path(ddRule, yd)}L100,0L0,0Z`;
  const pick = (clientX: number, el: HTMLElement) => {
    const box = el.getBoundingClientRect();
    const f = Math.min(1, Math.max(0, (clientX - box.left) / box.width));
    setSel(Math.round(f * (n - 1)));
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      setSel(Math.min(n - 1, Math.max(0, i + (e.key === "ArrowRight" ? 1 : -1))));
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      setSel(e.key === "Home" ? 0 : n - 1);
    }
  };
  const money = (v: number) => fmtMoney(v, "USD", lang);
  const readout = fill(spy ? K.readout : K.readoutNoSpy, {
    d: fmtDate(dates[i], lang),
    a: money(rule[i]),
    ap: signedPct(g(rule[i]), lang),
    b: spy ? money(spy[i]) : "",
    bp: spy ? signedPct(g(spy[i]), lang) : "",
  });
  // A label at each year's first day; the first only when it isn't crowded by the next.
  const years = useMemo(() => {
    const out: { k: number; label: string }[] = [];
    for (let k = 1; k < n; k++) if (dates[k].slice(0, 4) !== dates[k - 1].slice(0, 4)) out.push({ k, label: dates[k].slice(0, 4) });
    return out.filter((l) => x(l.k) < 94);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- x depends on n only
  }, [dates, n]);
  const monthEnds = useMemo(() => {
    const out: number[] = [];
    for (let k = 0; k < n; k++) if (k === n - 1 || dates[k].slice(0, 7) !== dates[k + 1].slice(0, 7)) out.push(k);
    return out;
  }, [dates, n]);
  const dot = (left: number, top: number, color: string, key: string) => (
    <span
      key={key}
      aria-hidden="true"
      className="absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-background"
      style={{ left: `${left}%`, top: `${top}%`, background: color }}
    />
  );
  const plot = "relative cursor-crosshair touch-pan-y";

  return (
    <ChartFrame
      title={K.title}
      level={2}
      description={`${fill(K.description, { m: money(capital) })} ${t.backtest.past}`}
      legend={[
        { label: K.rule, mark: "line", color: "var(--chart-1)" },
        ...(spy ? [{ label: K.spy, mark: "line" as const, color: "var(--series-2)" }] : []),
      ]}
      tableLabel={K.tableLabel}
      table={() => (
        <DataTable label={K.tableLabel} bleed="none" density="compact" className="max-w-3xl" maxHeight="24rem">
          <thead>
            <tr>
              <Th>{K.cols.month}</Th>
              <Th num>{K.cols.rule}</Th>
              {spy && <Th num>{K.cols.spy}</Th>}
              <Th num>{K.cols.ruleDd}</Th>
              {ddSpy && <Th num>{K.cols.spyDd}</Th>}
            </tr>
          </thead>
          <tbody>
            {monthEnds.map((k) => (
              <tr key={k}>
                <RowHeader>{fmtDate(dates[k], lang)}</RowHeader>
                <Td num>{money(rule[k])}</Td>
                {spy && <Td num>{money(spy[k])}</Td>}
                <Td num>{signedPct(ddRule[k], lang)}</Td>
                {ddSpy && <Td num>{signedPct(ddSpy[k], lang)}</Td>}
              </tr>
            ))}
          </tbody>
        </DataTable>
      )}
      source={source}
    >
      <p aria-live="polite" className="num min-h-10 max-w-[68ch] text-ui" data-testid="bt-readout">
        {readout}
      </p>
      <div className="mt-2 grid grid-cols-[auto_1fr] gap-x-2" data-testid="bt-chart">
        <div className="relative h-56 w-12 sm:h-64" aria-hidden="true">
          {ticks.map((v) => (
            <span key={v} className="num absolute right-0 -translate-y-1/2 text-2xs text-muted-foreground" style={{ top: `${((hi - v) / (hi - lo)) * 100}%` }}>
              {signedPct(v, lang, 0)}
            </span>
          ))}
        </div>
        <div
          className={`${plot} h-56 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-64`}
          tabIndex={0}
          role="group"
          aria-label={`${K.title}. ${K.keys}`}
          data-own-keys=""
          data-testid="bt-equity"
          onPointerMove={(e) => pick(e.clientX, e.currentTarget)}
          onPointerDown={(e) => pick(e.clientX, e.currentTarget)}
          onKeyDown={onKey}
        >
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible" aria-hidden="true">
            {ticks.map((v) => (
              <line
                key={v}
                x1={0}
                x2={100}
                y1={((hi - v) / (hi - lo)) * 100}
                y2={((hi - v) / (hi - lo)) * 100}
                stroke={v === 0 ? "var(--border-strong)" : "var(--border)"}
                strokeWidth={1}
                vectorEffect="non-scaling-stroke"
              />
            ))}
            {spy && <path d={path(spy, y)} fill="none" stroke="var(--series-2)" strokeWidth={1.5} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />}
            <path d={path(rule, y)} fill="none" stroke="var(--chart-1)" strokeWidth={2} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
            <line x1={x(i)} x2={x(i)} y1={0} y2={100} stroke="var(--chart-reference)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
          </svg>
          {spy && dot(x(i), y(spy[i]), "var(--series-2)", "spy")}
          {dot(x(i), y(rule[i]), "var(--chart-1)", "rule")}
        </div>

        <div />
        <p className="mt-5 text-2xs text-muted-foreground" aria-hidden="true">
          {K.drawdown}
        </p>
        <div className="relative mt-1 h-20 w-12 sm:h-24" aria-hidden="true">
          <span className="num absolute bottom-0 right-0 translate-y-1/2 text-2xs text-muted-foreground">{signedPct(ddLo, lang, 0)}</span>
        </div>
        <div
          className={`${plot} mt-1 h-20 sm:h-24`}
          aria-hidden="true"
          data-testid="bt-drawdown-chart"
          onPointerMove={(e) => pick(e.clientX, e.currentTarget)}
          onPointerDown={(e) => pick(e.clientX, e.currentTarget)}
        >
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible">
            <line x1={0} x2={100} y1={0} y2={0} stroke="var(--border-strong)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
            <line x1={0} x2={100} y1={100} y2={100} stroke="var(--border)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
            <path d={ddArea} fill="color-mix(in oklab, var(--chart-1) 22%, transparent)" stroke="none" />
            {ddSpy && <path d={path(ddSpy, yd)} fill="none" stroke="var(--series-2)" strokeWidth={1.5} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />}
            <path d={path(ddRule, yd)} fill="none" stroke="var(--chart-1)" strokeWidth={1.5} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
            <line x1={x(i)} x2={x(i)} y1={0} y2={100} stroke="var(--chart-reference)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
          </svg>
        </div>

        <div />
        <div className="relative mt-1 h-5 text-2xs text-muted-foreground" aria-hidden="true">
          {years.map((l, k) => (
            <span key={l.k} className={`num absolute -translate-x-1/2 whitespace-nowrap ${years.length > 4 && k % 2 === 1 ? "max-sm:hidden" : ""}`} style={{ left: `${x(l.k)}%` }}>
              {l.label}
            </span>
          ))}
        </div>
      </div>
      <p className="num mt-2 text-xs text-muted-foreground" data-testid="bt-under">
        {K.drawdown}: {signedPct(ddRule[i], lang)}
        {ddSpy && ` · SPY ${signedPct(ddSpy[i], lang)}`}
      </p>
    </ChartFrame>
  );
}

// ---- Trades ---------------------------------------------------------------------------------------

function Trades({ trips }: { trips: Trip[] }) {
  const { t, lang } = useI18n();
  const T = t.backtest.trades;
  const [all, setAll] = useState(false);
  const sorted = useMemo(() => [...trips].sort((a, b) => b.entryDate.localeCompare(a.entryDate) || a.symbol.localeCompare(b.symbol)), [trips]);
  const rows = all ? sorted : sorted.slice(0, TRADES_SHOWN);
  const money = (v: number) => fmtMoney(v, "USD", lang);
  return (
    <section aria-labelledby="bt-trades" data-testid="bt-trades">
      <h2 id="bt-trades" className="text-sm font-semibold">
        {T.title}
      </h2>
      <p className="mt-1 max-w-[68ch] text-xs leading-relaxed text-muted-foreground">
        {T.description} {t.backtest.past}
      </p>
      {trips.length === 0 ? (
        <p className="mt-3 text-ui">{T.none}</p>
      ) : (
        <>
          <DataTable label={T.tableLabel} bleed="page" density="compact" className="mt-3" minWidth="44rem">
            <thead>
              <tr>
                <Th pin>{T.cols.company}</Th>
                <Th>{T.cols.bought}</Th>
                <Th num>{T.cols.buyPrice}</Th>
                <Th>{T.cols.sold}</Th>
                <Th num>{T.cols.sellPrice}</Th>
                <Th num>{T.cols.ret}</Th>
                <Th num>{T.cols.pnl}</Th>
                <Th>{T.cols.why}</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((x, k) => (
                <tr key={`${x.symbol}-${x.entryDate}-${k}`}>
                  <RowHeader pin className="font-medium">
                    {x.symbol}
                  </RowHeader>
                  <Td className="num whitespace-nowrap">{fmtDate(x.entryDate, lang)}</Td>
                  <Td num>{money(x.entryPrice)}</Td>
                  <Td className="num whitespace-nowrap">{x.exitDate ? fmtDate(x.exitDate, lang) : "—"}</Td>
                  <Td num>{x.exitPrice !== null ? money(x.exitPrice) : "—"}</Td>
                  <Td num className={tone(x.ret)}>
                    {signedPct(x.ret, lang)}
                  </Td>
                  <Td num className={tone(x.pnl)}>
                    {signedMoney(x.pnl, lang)}
                  </Td>
                  <Td className="whitespace-nowrap">{x.reason ? T.why[x.reason] : T.why.open}</Td>
                </tr>
              ))}
            </tbody>
          </DataTable>
          {sorted.length > TRADES_SHOWN && !all && (
            <button type="button" className={`${buttonClass("secondary")} mt-3`} onClick={() => setAll(true)} data-testid="bt-trades-all">
              {fill(T.showAll, { n: sorted.length })}
            </button>
          )}
        </>
      )}
    </section>
  );
}

// ---- Out of sample --------------------------------------------------------------------------------

type WfState = { sig: string; status: "running" } | { sig: string; status: "done"; result: Q<WalkForward> };

function WalkForwardPanel({ m, p, s, n }: { m: Market; p: BacktestPayload; s: Settings; n: number }) {
  const { t, lang } = useI18n();
  const B = t.backtest;
  const W = B.wf;
  const grid = useMemo(() => gridOf(s.rule, n), [s.rule, n]);
  const start = Math.max(...grid.map(warmup));
  const days = m.dates.length;
  const sig = JSON.stringify([s.rule, n, s.capital, s.fee, s.bps, s.slip, s.stop, s.take]);
  const [state, setState] = useState<WfState | null>(null);
  const current = state && state.sig === sig ? state : null;
  const settingsText = (r: Rule) => {
    const S = B.settingsText;
    if (r.kind === "ma") return fill(S.ma, { fast: r.fast, slow: r.slow });
    if (r.kind === "rsi") return fill(S.rsi, { period: r.period, below: r.below, above: r.above });
    if (r.kind === "breakout") return fill(S.breakout, { entry: r.entry, exit: r.exit });
    return fill(S.momentum, { top: r.top, months: r.lookback === 126 ? 6 : 12 });
  };
  const go = () => {
    setState({ sig, status: "running" });
    // Let "Testing…" paint before the work starts.
    window.setTimeout(() => {
      const result = walkForward(m, grid, { capital: s.capital, costs: costsOf(s), exits: exitsOf(s), inSample: IN_SAMPLE, outOfSample: OUT_OF_SAMPLE, from: start });
      setState({ sig, status: "done", result });
    }, 30);
  };
  const enough = days - start >= IN_SAMPLE + 21;

  return (
    <section aria-labelledby="bt-wf" data-testid="bt-wf">
      <h2 id="bt-wf" className="text-sm font-semibold">
        {W.title}
      </h2>
      <p className="mt-1 max-w-[68ch] text-ui leading-relaxed text-muted-foreground">{W.description}</p>
      <p className="mt-1 max-w-[68ch] text-xs leading-relaxed text-muted-foreground">{fill(W.grid, { list: grid.map(settingsText).join(" · ") })}</p>
      {!enough ? (
        <p className="mt-3 max-w-[68ch] text-ui" data-testid="bt-wf-short">
          {fill(W.short, { n: fmtNum((IN_SAMPLE + 21) / 252, lang, 1), have: start < days ? span(m.dates[start], m.dates[days - 1], B, lang) : span(m.dates[0], m.dates[days - 1], B, lang) })}
        </p>
      ) : current?.status === "done" ? (
        <WalkForwardResult wf={current.result} m={m} p={p} capital={s.capital} settingsText={settingsText} />
      ) : (
        <button type="button" className={`${buttonClass("secondary")} mt-3`} onClick={go} disabled={current?.status === "running"} aria-busy={current?.status === "running"} data-testid="bt-wf-run">
          {current?.status === "running" ? W.running : W.run}
        </button>
      )}
    </section>
  );
}

function WalkForwardResult({
  wf,
  m,
  p,
  capital,
  settingsText,
}: {
  wf: Q<WalkForward>;
  m: Market;
  p: BacktestPayload;
  capital: number;
  settingsText: (r: Rule) => string;
}) {
  const { t, lang } = useI18n();
  const B = t.backtest;
  const W = B.wf;
  const R = B.results;
  if (!wf.ok)
    return (
      <p className="mt-3 text-ui" data-testid="bt-wf-fail">
        {W.fail}
      </p>
    );
  const v = wf.value;
  const mt = metrics(v.run);
  const first = m.dates.indexOf(v.run.dates[0]);
  const bench: Benchmark | null = p.spy && first >= 0 ? benchmarkOver(m.dates, p.spy, first, m.dates.length - 1, capital) : null;
  const na = (q: Q<unknown>) => (q.ok ? undefined : (R.na[q.reason as keyof typeof R.na] ?? R.na.other));
  return (
    <div className="mt-5 space-y-6" data-testid="bt-wf-result">
      <div>
        <h3 className="text-ui font-semibold">{W.outTitle}</h3>
        <p className="num mt-0.5 text-xs text-muted-foreground">
          {fill(R.period, { from: fmtDate(v.windows[0].outFrom, lang), to: fmtDate(v.windows[v.windows.length - 1].outTo, lang), n: p.companies.length })}
        </p>
        <StatList className="mt-3 grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-4">
          <Stat
            label={R.yearly}
            value={mt.cagr.ok ? <span data-testid="bt-wf-cagr">{signedPct(mt.cagr.value, lang)}</span> : null}
            meta={
              mt.cagr.ok
                ? [fill(R.total, { p: signedPct(mt.totalReturn, lang) }), bench ? `${R.spyYearly}: ${bench.cagr.ok ? signedPct(bench.cagr.value, lang) : "—"}` : null].filter(Boolean).join(" · ")
                : na(mt.cagr)
            }
          />
          <Stat
            label={R.worst}
            value={mt.maxDrawdown.ok ? signedPct(-mt.maxDrawdown.value.depth, lang) : null}
            meta={mt.maxDrawdown.ok ? (bench?.maxDrawdown.ok ? fill(R.spyWorst, { p: signedPct(-bench.maxDrawdown.value.depth, lang) }) : undefined) : na(mt.maxDrawdown)}
          />
          <Stat
            label={R.sharpe}
            value={mt.sharpe.ok ? <span data-testid="bt-wf-sharpe">{fmtFixed(mt.sharpe.value, lang, 2)}</span> : null}
            meta={mt.sharpe.ok ? (bench?.sharpe.ok ? fill(R.spySharpe, { v: fmtFixed(bench.sharpe.value, lang, 2) }) : undefined) : na(mt.sharpe)}
          />
        </StatList>
      </div>
      <div className="text-muted-foreground">
        <h3 className="text-ui font-semibold">{W.inTitle}</h3>
        <p className="mt-0.5 text-xs">{W.inMeta}</p>
        <StatList className="mt-3 grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-4">
          <Stat size="sm" label={R.yearly} value={v.inSample.cagr !== null ? <span data-testid="bt-wf-in-cagr">{signedPct(v.inSample.cagr, lang)}</span> : null} />
          <Stat size="sm" label={R.sharpe} value={v.inSample.sharpe !== null ? fmtFixed(v.inSample.sharpe, lang, 2) : null} />
        </StatList>
      </div>
      <p className="text-xs font-medium">{B.past}</p>
      <DataTable label={W.windowsLabel} bleed="page" density="compact" minWidth="40rem">
        <thead>
          <tr>
            <Th>{W.cols.inSample}</Th>
            <Th>{W.cols.chosen}</Th>
            <Th num>{W.cols.inSharpe}</Th>
            <Th>{W.cols.outSample}</Th>
            <Th num>{W.cols.outReturn}</Th>
          </tr>
        </thead>
        <tbody>
          {v.windows.map((w) => (
            <tr key={w.outFrom}>
              <RowHeader className="num whitespace-nowrap font-normal">
                {fmtDate(w.inFrom, lang)} – {fmtDate(w.inTo, lang)}
              </RowHeader>
              <Td className="whitespace-nowrap">{settingsText(w.chosen)}</Td>
              <Td num>{w.inSharpe !== null ? fmtFixed(w.inSharpe, lang, 2) : W.noTrades}</Td>
              <Td className="num whitespace-nowrap">
                {fmtDate(w.outFrom, lang)} – {fmtDate(w.outTo, lang)}
              </Td>
              <Td num className={tone(w.outReturn)}>
                {signedPct(w.outReturn, lang)}
              </Td>
            </tr>
          ))}
        </tbody>
      </DataTable>
    </div>
  );
}
