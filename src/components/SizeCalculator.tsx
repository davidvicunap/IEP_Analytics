"use client";

// How much to risk: the plan's own sizing (the guided plan's third step, and the saved plan in My
// research). Shares for your money from the plan's entry and stop (or a stop n ATRs from the entry,
// which it can put into the plan) and a risk rule (a fixed share, or a fraction of Kelly from odds
// you type or from your own closed trades). The levels are the plan's: it keeps none of its own.
// The maths is lib/sizer.ts over quant/sizing.ts. The price history (for the ATR) and your trades
// are asked for only once a rule needs them. Text: `size` in the deep dictionary.
import { useEffect, useId, useMemo, useState } from "react";
import { fill, useI18n } from "@/lib/i18n";
import { fmtAsOf, fmtDate, fmtNum, fmtPrice } from "@/lib/format";
import { capitalInUsd, useFx } from "@/lib/fxClient";
import { atr as averageTrueRange } from "@/lib/levels";
import { fmtMoney } from "@/lib/money";
import { kellyFraction } from "@/lib/quant/sizing";
import { riskStore, useRisk } from "@/lib/riskClient";
import { DEFAULT_ATR_MULTIPLE, DEFAULT_KELLY, KELLY_MULTIPLES, MIN_TRADES, sizePosition, tradeOdds, type KellyMultiple, type SizerInput, type SizerIssue, type TradeOddsOutcome } from "@/lib/sizer";
import { useSymbolInfo } from "@/lib/symbolsClient";
import type { Direction } from "@/lib/thesis";
import { book } from "@/lib/trades";
import { useTrades } from "@/lib/tradesClient";
import type { PriceHistory } from "@/lib/types";
import { useResource } from "@/lib/useResource";
import { IssueNote, Panel, Segmented, Skeleton, SourceNote, buttonClass } from "./ui";
import { Stat, StatList } from "./ui/stat";
import { NumberField } from "./valuation/fields";
import MoneySettings from "./research/MoneySettings";

type StopKind = "price" | "atr";
type RiskKind = "fixed" | "kelly";
type OddsKind = "typed" | "trades";
const FRACTION_KEY: Record<KellyMultiple, "full" | "half" | "quarter"> = { 1: "full", 0.5: "half", 0.25: "quarter" };
const cents = (v: number) => Math.round(v * 100) / 100;

/** What the ATR rule knows so far: the price history is asked for only when the rule is picked. */
type AtrState = { status: "none" } | { status: "loading" } | { status: "error"; node: React.ReactNode } | { status: "ok"; atr: number | null; date: string | null; fetchedAt: string };

/** The plan's levels the size is worked out from. */
export interface PlanLevels {
  direction: Direction;
  entry: number | null;
  stop: number | null;
  target: number | null;
}

export default function SizeCalculator({
  symbol,
  plan,
  onStop,
  boxed = false,
}: {
  symbol: string;
  plan: PlanLevels;
  onStop: (stop: number) => void;
  /** In its own box with a title (the saved plan); the guided plan's step has its own. */
  boxed?: boolean;
}) {
  const { t } = useI18n();
  const S = t.size;
  const [stopKind, setStopKind] = useState<StopKind>("price");
  const [multiple, setMultiple] = useState<number | null>(DEFAULT_ATR_MULTIPLE);
  const risk = useRisk();
  const [riskKind, setRiskKind] = useState<RiskKind>("fixed");
  const [pct, setPct] = useState<number | null>(risk.pct);
  const [oddsKind, setOddsKind] = useState<OddsKind>("typed");
  const [winRate, setWinRate] = useState<number | null>(null);
  const [payoff, setPayoff] = useState<number | null>(null);
  const [fraction, setFraction] = useState<KellyMultiple>(DEFAULT_KELLY);
  const issuesId = useId();

  // Opened from the palette (…?tab=research#size): bring the sizing into view once it's here.
  useEffect(() => {
    if (window.location.hash === "#size") document.getElementById("size")?.scrollIntoView({ block: "start" });
  }, []);

  // A fixed share you settle on is remembered with your money, up to the 10 % the settings keep
  // (the trades panel suggests sizes with it).
  const choosePct = (v: number | null) => {
    setPct(v);
    if (v !== null && v > 0 && v <= 0.1) riskStore.write({ ...risk, pct: v });
  };
  const form: Form = { ...plan, stopPrice: plan.stop, stopKind, multiple, riskKind, pct, oddsKind, winRate, payoff, fraction };
  const useStop = (stop: number) => {
    onStop(stop);
    setStopKind("price");
  };
  const body = (
    <div>
      <div className="@container">
        <div className="grid gap-x-10 gap-y-8 @3xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
          <Inputs
            symbol={symbol}
            form={form}
            issuesId={issuesId}
            onStop={useStop}
            set={{ setStopKind, setMultiple, setRiskKind, setPct: choosePct, setOddsKind, setWinRate, setPayoff, setFraction }}
          />
          <div className="@3xl:sticky @3xl:top-24 @3xl:self-start">
            <h3 className="control-label mb-2">{S.resultLabel}</h3>
            <div aria-live="polite">
              <WithAtr symbol={symbol} on={stopKind === "atr"}>
                {(atr) => (
                  <WithOdds on={riskKind === "kelly" && oddsKind === "trades"}>{(odds) => <Result form={form} atr={atr} odds={odds} issuesId={issuesId} />}</WithOdds>
                )}
              </WithAtr>
            </div>
            <p className="mt-4 text-xs text-muted-foreground">{S.note}</p>
          </div>
        </div>
      </div>
      <SourceNote
        className="mt-6"
        source={S.source}
        how={S.method.map((m) => (
          <p key={m.slice(0, 24)}>{m}</p>
        ))}
      />
    </div>
  );
  return boxed ? (
    <Panel title={t.plan.sizeTitle} description={S.intro} id="size">
      {body}
    </Panel>
  ) : (
    body
  );
}

type Form = {
  direction: Direction;
  entry: number | null;
  target: number | null;
  stopKind: StopKind;
  stopPrice: number | null;
  multiple: number | null;
  riskKind: RiskKind;
  pct: number | null;
  oddsKind: OddsKind;
  winRate: number | null;
  payoff: number | null;
  fraction: KellyMultiple;
};
type Setters = {
  setStopKind: (v: StopKind) => void;
  setMultiple: (v: number | null) => void;
  setRiskKind: (v: RiskKind) => void;
  setPct: (v: number | null) => void;
  setOddsKind: (v: OddsKind) => void;
  setWinRate: (v: number | null) => void;
  setPayoff: (v: number | null) => void;
  setFraction: (v: KellyMultiple) => void;
};

function Inputs({ symbol, form: f, set, issuesId, onStop }: { symbol: string; form: Form; set: Setters; issuesId: string; onStop: (stop: number) => void }) {
  const { t, lang } = useI18n();
  const S = t.size;
  const P = t.plan;
  const risk = useRisk();
  const fx = useFx(risk.currency);
  const capital = capitalInUsd(risk, fx.state);
  const pctText = (v: number) => `${fmtNum(v * 100, lang, 1)}%`;
  // Ranges the engine refuses, marked on their field as soon as they're typed (empty fields aren't errors).
  const bad = {
    multiple: f.multiple !== null && !(f.multiple > 0 && f.multiple <= 10),
    pct: f.pct !== null && !(f.pct > 0 && f.pct <= 1),
    winRate: f.winRate !== null && !(f.winRate > 0 && f.winRate < 1),
    payoff: f.payoff !== null && !(f.payoff > 0),
  };
  const kellyOf = (w: number | null, b: number | null) => {
    if (w === null || b === null) return null;
    const k = kellyFraction(w, b);
    return k.ok ? k.value : null;
  };
  const kellyText = (k: number | null) =>
    k === null || k <= 0 ? null : f.fraction === 1 ? fill(S.kellyFull, { f: pctText(k) }) : fill(S.kellyLine, { f: pctText(k), m: S.fractions[FRACTION_KEY[f.fraction]], c: pctText(k * f.fraction) });

  return (
    <div className="space-y-6" role="group" aria-label={S.inputsLabel}>
      <div>
        <div className="flex flex-wrap items-end gap-4">
          <NumberField label={fill(P.accountIn, { c: risk.currency })} value={risk.account} onChange={(v) => riskStore.write({ ...risk, account: v !== null && v > 0 ? v : null })} className="w-48" />
          <MoneySettings />
        </div>
        {capital.rate && capital.usd !== null && (
          <p className="num mt-1.5 text-xs text-muted-foreground">{fill(P.converted, { v: fmtPrice(capital.usd, lang), r: fmtNum(capital.rate.perUsd, lang, 2), c: risk.currency, src: t.portfolio.fxSource[capital.rate.source], t: fmtAsOf(capital.rate.asOf, lang) })}</p>
        )}
        {capital.issue && <p className="mt-1.5 text-xs text-warn">{fill(P.fxFailed, { c: risk.currency })}</p>}
        <p className="mt-1.5 text-xs text-muted-foreground">{P.accountHint}</p>
      </div>

      <FromPlan form={f} />

      <div>
        <p className="control-label mb-1.5">{S.stop}</p>
        <Segmented label={S.stopRule} value={f.stopKind} onChange={set.setStopKind} options={(["price", "atr"] as const).map((k) => ({ value: k, label: S.stopKinds[k] }))} />
        <div className={f.stopKind === "atr" ? "mt-3" : undefined}>
          {f.stopKind === "atr" && (
            <>
              <NumberField label={S.atrMultiple} value={f.multiple} onChange={set.setMultiple} digits={1} invalid={bad.multiple} describedBy={issuesId} className="w-36" />
              <WithAtr symbol={symbol} on>
                {(a) => <AtrLine atr={a} form={f} onStop={onStop} />}
              </WithAtr>
            </>
          )}
        </div>
      </div>

      <div>
        <p className="control-label mb-1.5">{S.risk}</p>
        <Segmented label={S.risk} value={f.riskKind} onChange={set.setRiskKind} options={(["fixed", "kelly"] as const).map((k) => ({ value: k, label: S.riskKinds[k] }))} />
        <div className="mt-3 space-y-4">
          {f.riskKind === "fixed" ? (
            <NumberField label={S.pct} value={f.pct} onChange={set.setPct} scale={100} digits={2} suffix="%" invalid={bad.pct} describedBy={issuesId} className="w-36" />
          ) : (
            <>
              <div>
                <p className="control-label mb-1.5">{S.odds}</p>
                <Segmented label={S.odds} value={f.oddsKind} onChange={set.setOddsKind} options={(["typed", "trades"] as const).map((k) => ({ value: k, label: S.oddsKinds[k] }))} />
              </div>
              {f.oddsKind === "typed" ? (
                <>
                  <div className="flex flex-wrap gap-4">
                    <div>
                      <NumberField label={S.winRate} value={f.winRate} onChange={set.setWinRate} scale={100} digits={1} suffix="%" invalid={bad.winRate} describedBy={issuesId} className="w-36" />
                      <p className="mt-1 max-w-[16rem] text-2xs leading-snug text-muted-foreground">{S.winRateHint}</p>
                    </div>
                    <div>
                      <NumberField label={S.payoff} value={f.payoff} onChange={set.setPayoff} digits={2} invalid={bad.payoff} describedBy={issuesId} className="w-36" />
                      <p className="mt-1 max-w-[16rem] text-2xs leading-snug text-muted-foreground">{S.payoffHint}</p>
                    </div>
                  </div>
                  {kellyText(kellyOf(f.winRate, f.payoff)) && <p className="num text-sm">{kellyText(kellyOf(f.winRate, f.payoff))}</p>}
                </>
              ) : (
                <WithOdds on>
                  {(odds) =>
                    odds === null ? null : odds.status === "loading" ? (
                      <p className="text-sm text-muted-foreground">{S.tradesLoading}</p>
                    ) : odds.status === "error" ? (
                      odds.node
                    ) : (
                      <OddsLine odds={odds.odds} kellyText={kellyText} kellyOf={kellyOf} />
                    )
                  }
                </WithOdds>
              )}
              <div>
                <p className="control-label mb-1.5">{S.fraction}</p>
                <Segmented
                  label={S.fraction}
                  value={String(f.fraction)}
                  onChange={(v) => set.setFraction(Number(v) as KellyMultiple)}
                  options={KELLY_MULTIPLES.map((m) => ({ value: String(m), label: S.fractions[FRACTION_KEY[m]] }))}
                />
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function OddsLine({ odds, kellyText, kellyOf }: { odds: TradeOddsOutcome; kellyText: (k: number | null) => string | null; kellyOf: (w: number | null, b: number | null) => number | null }) {
  const { t, lang } = useI18n();
  const S = t.size;
  const pctText = (v: number) => `${fmtNum(v * 100, lang, 1)}%`;
  if (!odds.ok) {
    const msg = odds.issue === "tooFew" ? fill(S.tradesTooFew, { min: MIN_TRADES, n: odds.n }) : fill(odds.issue === "noWins" ? S.tradesNoWins : S.tradesNoLosses, { n: odds.n });
    return <p className="text-sm text-muted-foreground">{msg}</p>;
  }
  const o = odds.value;
  const k = kellyText(kellyOf(o.winRate, o.payoff));
  return (
    <div className="space-y-1.5 text-sm">
      <p className="num">{fill(S.tradesLine, { n: o.n, from: fmtDate(o.from, lang), to: fmtDate(o.to, lang), w: pctText(o.winRate), b: fmtNum(o.payoff, lang, 2), g: pctText(o.avgWin), l: pctText(o.avgLoss) })}</p>
      {k && <p className="num">{k}</p>}
    </div>
  );
}

/** The plan's levels this size is worked out from: changed in the plan itself. */
function FromPlan({ form: f }: { form: Form }) {
  const { t, lang } = useI18n();
  const S = t.size;
  const money = (v: number | null) => (v === null ? S.notSet : fmtPrice(v, lang));
  return (
    <p className="num max-w-[68ch] text-sm" data-testid="size-from-plan">
      <span className="text-muted-foreground">{S.fromPlan} </span>
      {fill(f.target === null ? S.planLevels : S.planLevelsTarget, { d: t.thesis.directions[f.direction], e: money(f.entry), s: money(f.stopPrice), t: money(f.target) })}
    </p>
  );
}

function AtrLine({ atr, form: f, onStop }: { atr: AtrState; form: Form; onStop: (stop: number) => void }) {
  const { t, lang } = useI18n();
  const S = t.size;
  if (atr.status === "none") return null;
  if (atr.status === "loading") return <p className="mt-2 text-xs text-muted-foreground">{S.atrLoading}</p>;
  if (atr.status === "error") return <div className="mt-2">{atr.node}</div>;
  if (atr.atr === null || !atr.date) return <p className="mt-2 text-xs text-muted-foreground">{S.atrMissing}</p>;
  const n = f.multiple;
  if (n === null || !(n > 0) || f.entry === null || !(f.entry > 0)) return null;
  const x = n * atr.atr;
  const stop = cents(f.direction === "up" ? f.entry - x : f.entry + x);
  return (
    <div className="mt-2 max-w-[60ch]">
      <p className="num text-xs leading-relaxed text-muted-foreground">
        {fill(S.atrLine, { a: fmtPrice(atr.atr, lang), d: fmtDate(atr.date, lang), n: fmtNum(n, lang, 1), x: fmtPrice(x, lang), side: S.atrSide[f.direction], s: fmtPrice(stop, lang) })}
      </p>
      {stop > 0 && stop !== f.stopPrice && (
        <button type="button" onClick={() => onStop(stop)} className={`${buttonClass("secondary", true)} mt-2`}>
          {fill(S.useStop, { s: fmtPrice(stop, lang) })}
        </button>
      )}
    </div>
  );
}

/** The ATR from the shared price history, asked for only when `on` (a stock page view spends no call on it otherwise). */
function WithAtr({ symbol, on, children }: { symbol: string; on: boolean; children: (a: AtrState) => React.ReactNode }) {
  if (!on) return <>{children({ status: "none" })}</>;
  return <AtrFetch symbol={symbol}>{children}</AtrFetch>;
}

function AtrFetch({ symbol, children }: { symbol: string; children: (a: AtrState) => React.ReactNode }) {
  const { state, retry } = useResource<PriceHistory>(`/api/history/${encodeURIComponent(symbol)}`, { shared: true });
  const a = useMemo<AtrState>(() => {
    if (state.status === "loading") return { status: "loading" };
    if (state.status === "error") return { status: "error", node: <IssueNote issue={state.issue} onRetry={retry} /> };
    const bars = state.data.days;
    return { status: "ok", atr: averageTrueRange(bars), date: bars.length ? bars[bars.length - 1].time : null, fetchedAt: state.fetchedAt };
  }, [state, retry]);
  return <>{children(a)}</>;
}

type OddsState = null | { status: "loading" } | { status: "error"; node: React.ReactNode } | { status: "ok"; odds: TradeOddsOutcome };

/** Your closed trades' win rate and payoff, asked for only when the Kelly rule reads them. */
function WithOdds({ on, children }: { on: boolean; children: (o: OddsState) => React.ReactNode }) {
  if (!on) return <>{children(null)}</>;
  return <OddsFetch>{children}</OddsFetch>;
}

function OddsFetch({ children }: { children: (o: OddsState) => React.ReactNode }) {
  const { state, retry } = useTrades();
  const trades = state.status === "ok" ? state.data : null;
  const symbols = useMemo(() => [...new Set((trades ?? []).map((x) => x.symbol))], [trades]);
  const info = useSymbolInfo(symbols);
  const o = useMemo<OddsState>(() => {
    if (state.status === "loading") return { status: "loading" };
    if (state.status === "error") return { status: "error", node: <IssueNote issue={state.issue} onRetry={retry} /> };
    return { status: "ok", odds: tradeOdds(book(state.data, info.splits).closed) };
  }, [state, retry, info.splits]);
  return <>{children(o)}</>;
}

function Result({ form: f, atr, odds, issuesId }: { form: Form; atr: AtrState; odds: OddsState; issuesId: string }) {
  const { t, lang } = useI18n();
  const S = t.size;
  const risk = useRisk();
  const fx = useFx(risk.currency);
  const capital = capitalInUsd(risk, fx.state);
  const pctText = (v: number) => `${fmtNum(v * 100, lang, 1)}%`;

  if (capital.loading || (f.stopKind === "atr" && atr.status === "loading") || odds?.status === "loading")
    return (
      <div className="space-y-3" aria-hidden="true">
        <Skeleton className="h-8 w-1/2" />
        <Skeleton className="h-4 w-2/3" />
      </div>
    );

  // The odds for Kelly: typed, or your trades' (none when there are too few).
  const tradeOddsValue = odds?.status === "ok" && odds.odds.ok ? odds.odds.value : null;
  const winRate = f.oddsKind === "trades" ? (tradeOddsValue?.winRate ?? null) : f.winRate;
  const payoff = f.oddsKind === "trades" ? (tradeOddsValue?.payoff ?? null) : f.payoff;
  const atrValue = atr.status === "ok" ? atr.atr : null;
  const input: SizerInput = {
    account: capital.usd,
    entry: f.entry,
    direction: f.direction,
    stop: f.stopKind === "price" ? { kind: "price", price: f.stopPrice } : { kind: "atr", atr: atrValue, multiple: f.multiple },
    risk: f.riskKind === "fixed" ? { kind: "fixed", pct: f.pct } : { kind: "kelly", winRate, payoff, multiple: f.fraction },
    fractions: risk.fractions,
    target: f.target,
  };
  const r = sizePosition(input);

  if (!r.ok) {
    if ("noEdge" in r)
      return <p className="text-sm">{fill(S.noEdge, { w: pctText(winRate!), b: fmtNum(payoff!, lang, 2), k: pctText(r.kelly) })}</p>;
    const missing = (i: SizerIssue) =>
      (i === "account" && risk.account === null) ||
      (i === "entry" && f.entry === null) ||
      (i === "stop" && f.stopPrice === null) ||
      (i === "winRate" && winRate === null) ||
      (i === "payoff" && payoff === null) ||
      i === "atr";
    const text = (i: SizerIssue) => {
      if (i === "stopSide") return S.issues.stopSide[f.direction];
      if (i === "atr") return S.issues.atr; // why, under the field
      if ((i === "winRate" || i === "payoff") && f.oddsKind === "trades") return null; // said under the odds
      if (i === "account" && capital.issue) return null; // the rate failed: said under the account
      return S.issues[i];
    };
    const lines = [...new Set(r.issues)].map((i) => ({ i, text: text(i), warn: !missing(i) })).filter((l): l is { i: SizerIssue; text: string; warn: boolean } => !!l.text);
    return (
      <ul id={issuesId} className="space-y-1 text-sm">
        {lines.map((l) => (
          <li key={l.i} className={l.warn ? "text-warn" : "text-muted-foreground"}>
            {l.text}
          </li>
        ))}
      </ul>
    );
  }

  const v = r.value;
  const s = v.size;
  // Shown in your currency; dollars beside it when that isn't the dollar.
  const local = (usd: number) => (capital.rate ? fmtMoney(usd * capital.rate.perUsd, risk.currency, lang) : fmtPrice(usd, lang));
  const usdNote = (usd: number) => (capital.rate ? fill(S.inUsd, { v: fmtPrice(usd, lang) }) : undefined);
  const word = (n: number) => (n === 1 ? t.plan.shareWord.one : t.plan.shareWord.many);
  return (
    <div className="space-y-4">
      <StatList className="grid-cols-2 gap-x-6 gap-y-5">
        <Stat label={S.shares} value={fmtNum(s.shares, lang, risk.fractions && s.shares % 1 ? 3 : 0)} />
        <Stat label={S.value} value={local(s.positionValue)} meta={usdNote(s.positionValue)} />
        <Stat label={S.atRisk} value={local(s.moneyAtRisk)} meta={`${fill(S.atStop, { s: fmtPrice(v.stop, lang) })} · ${fill(S.ofRisk, { p: pctText(s.moneyAtRisk / input.account!) })}`} />
        <Stat label={S.ofAccount} value={pctText(s.fractionOfAccount)} meta={S.inOne} />
      </StatList>
      <div className="space-y-1.5 text-sm">
        {s.shares === 0 && <p className="text-warn">{S.zero}</p>}
        {s.shares > 0 && s.capped && <p>{fill(S.capped, { n: fmtNum(s.shares, lang, risk.fractions && s.shares % 1 ? 3 : 0), w: word(s.shares) })}</p>}
        {v.kellyHigh && <p className="text-warn">{fill(S.kellyHigh, { c: local(input.account! * v.riskFraction) })}</p>}
        {s.shares > 0 && v.reward && f.target !== null && <p>{fill(t.plan.reward, { t: fmtPrice(f.target, lang), v: local(v.reward.money), r: fmtNum(v.reward.ratio, lang, 1) })}</p>}
        {s.shares > 0 && v.concentrated && <p className="text-warn">{t.plan.concentrated}</p>}
      </div>
    </div>
  );
}
