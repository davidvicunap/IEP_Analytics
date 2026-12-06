"use client";

// /options: the options lab. A position of calls, puts and stock, priced by Black–Scholes from the
// inputs on the page: the stock's last price (`?s=`), its past year's volatility, the Treasury
// rate at the expiry and a dividend yield, each replaceable. `?t=` starts from a template. No
// option quotes exist here, and the page says so. Rules: lib/optionsLab.ts; maths: quant/strategy.ts.
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useId, useMemo, useState } from "react";
import type { TreasuryCurve } from "@/lib/fmp";
import { fmtAsOf, fmtDate, fmtFixed, fmtNum } from "@/lib/format";
import { fill, useI18n } from "@/lib/i18n";
import { fmtMoney } from "@/lib/money";
import {
  badLegs,
  blankLeg,
  changeKind,
  DEFAULT_DAYS,
  MAX_DAYS,
  MAX_LEGS,
  pastVolatility,
  payoffCurve,
  priceRange,
  pricedLegs,
  rateForExpiry,
  readiness,
  templateToLab,
  whereAtExpiry,
  type LabLeg,
  type LabMissing,
} from "@/lib/optionsLab";
import { curveAt, expiryProfile, isTemplate, netCost, positionGreeks, TEMPLATES, type Greeks, type Leg, type LegKind, type Side, type TemplateId } from "@/lib/quant/strategy";
import { TICKER } from "@/lib/search";
import type { DataSource, PriceHistory } from "@/lib/types";
import { useQuotes } from "@/lib/useQuotes";
import { useResource } from "@/lib/useResource";
import { PlusIcon, TrashIcon } from "../icons";
import { buttonClass, Skeleton, SourceNote } from "../ui";
import { Stat, StatList } from "../ui/stat";
import { DataTable, RowHeader, Td, Th, Tr } from "../ui/table";
import { NumberField } from "../valuation/fields";
import PayoffChart, { fmtPnl } from "./PayoffChart";

type Lang = "es" | "en";
const SELECT = "h-11 w-full rounded-lg border border-input bg-card px-2 text-sm sm:h-9";
const DAY_MS = 86_400_000;
const isoIn = (days: number) => new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);

export default function OptionsLab() {
  const { t } = useI18n();
  const O = t.options;
  const params = useSearchParams();
  const raw = (params.get("s") ?? "").trim().toUpperCase();
  const symbol = raw && TICKER.test(raw) ? raw : null;
  const t0 = params.get("t");
  const template = isTemplate(t0) ? t0 : null;
  return (
    <div className="space-y-8">
      <header>
        <h1 className="page-title">{symbol ? fill(O.titleFor, { s: symbol }) : O.title}</h1>
        <p className="mt-2 max-w-[68ch] text-ui leading-relaxed text-muted-foreground">{O.intro}</p>
        <p className="mt-2 max-w-[68ch] text-xs leading-relaxed text-muted-foreground" data-testid="options-unknown">
          {O.unknown}
        </p>
      </header>
      <Sources key={symbol ?? ""} symbol={symbol} template={template} />
    </div>
  );
}

// ---- What the page starts from ------------------------------------------------------------------

type Why = string;
interface Start {
  spot: { value: number; at: string | undefined; source: DataSource | null } | null;
  spotWhy: Why | null;
  vol: number | null;
  volWhy: Why | null;
  curve: { data: TreasuryCurve; fetchedAt: string } | null;
  rateWhy: Why | null;
}

/** The rate, the stock's last price and its past volatility: the lab opens once each has answered. */
function Sources({ symbol, template }: { symbol: string | null; template: TemplateId | null }) {
  const rates = useResource<TreasuryCurve>("/api/rates", { shared: true });
  if (symbol) return <WithSymbol symbol={symbol} template={template} rates={rates.state} />;
  if (rates.state.status === "loading") return <LabSkeleton />;
  return <Lab symbol={null} template={template} start={{ spot: null, spotWhy: null, vol: null, volWhy: null, ...rateStart(rates.state) }} />;
}

function rateStart(s: ReturnType<typeof useResource<TreasuryCurve>>["state"]): Pick<Start, "curve" | "rateWhy"> {
  return s.status === "ok" ? { curve: { data: s.data, fetchedAt: s.fetchedAt }, rateWhy: null } : { curve: null, rateWhy: s.status === "error" ? s.issue : null };
}

function WithSymbol({ symbol, template, rates }: { symbol: string; template: TemplateId | null; rates: ReturnType<typeof useResource<TreasuryCurve>>["state"] }) {
  const q = useQuotes([symbol]);
  const h = useResource<PriceHistory>(`/api/history/${encodeURIComponent(symbol)}`, { shared: true });
  const item = q.items[0];
  if (rates.status === "loading" || h.state.status === "loading" || (q.loading && !item?.quote)) return <LabSkeleton />;
  const vol = h.state.status === "ok" ? pastVolatility(h.state.data.days.map((d) => d.close)) : null;
  const start: Start = {
    spot: item?.quote ? { value: item.quote.price, at: item.fetchedAt, source: q.source } : null,
    spotWhy: item?.quote ? null : (item?.error ?? q.issue ?? null),
    vol: vol?.ok ? vol.value : null,
    volWhy: h.state.status === "error" ? h.state.issue : vol && !vol.ok ? vol.reason : null,
    ...rateStart(rates),
  };
  return <Lab symbol={symbol} template={template} start={start} />;
}

function LabSkeleton() {
  return (
    <div className="space-y-6" aria-hidden="true" data-testid="options-loading">
      <div className="flex flex-wrap gap-4">
        {Array.from({ length: 5 }, (_, i) => (
          <Skeleton key={i} className="h-16 w-36" />
        ))}
      </div>
      <Skeleton className="h-11 w-full max-w-2xl" />
      <Skeleton className="h-40 w-full" />
      <Skeleton className="h-72 w-full" />
    </div>
  );
}

// ---- The lab ------------------------------------------------------------------------------------

function Lab({ symbol, template, start }: { symbol: string | null; template: TemplateId | null; start: Start }) {
  const { t, lang } = useI18n();
  const O = t.options;
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  // A short reason inside a sentence: "No Treasury rate here (needs real prices)".
  const why = (w: Why) => {
    const text = w === "beta_expired" ? O.notes.expired : ((t.data.issuesShort as Record<string, string>)[w] ?? O.notes.unavailable);
    return text.charAt(0).toLowerCase() + text.slice(1);
  };

  const [spot, setSpot] = useState<number | null>(start.spot?.value ?? null);
  const [spotTyped, setSpotTyped] = useState(false);
  const [days, setDays] = useState<number | null>(DEFAULT_DAYS);
  const [vol, setVol] = useState<number | null>(start.vol !== null ? Math.round(start.vol * 1000) / 1000 : null);
  const [volTyped, setVolTyped] = useState(false);
  const [typedRate, setTypedRate] = useState<number | null>(null);
  const [rateMode, setRateMode] = useState<"curve" | "typed">(start.curve ? "curve" : "typed");
  const [dividend, setDividend] = useState<number | null>(0);
  const [legs, setLegs] = useState<LabLeg[]>(() => (template && start.spot ? templateToLab(template, start.spot.value) : []));
  const [chosen, setChosen] = useState<TemplateId | null>(template && start.spot ? template : null);
  const [day, setDay] = useState(0);

  const curveRate = start.curve && days !== null && days >= 1 ? rateForExpiry(start.curve.data.points, days) : null;
  const rate = rateMode === "typed" ? typedRate : curveRate?.ok ? curveRate.value : null;
  const ready = readiness({ spot, days, vol, rate, dividendYield: dividend });
  const lastDay = ready.ok ? ready.days - 1 : 0;
  const valueDay = Math.min(day, lastDay);

  const pickTemplate = (id: TemplateId) => {
    if (spot === null || !(spot > 0)) return;
    setLegs(templateToLab(id, spot));
    setChosen(id);
    const next = new URLSearchParams(params.toString());
    next.set("t", id);
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  };
  const edit = (next: LabLeg[]) => {
    setLegs(next);
    setChosen(null);
  };

  const ids = { spot: useId(), vol: useId(), rate: useId(), days: useId() };
  const months = days ? Math.round((days / 365) * 12 * 10) / 10 : 0;
  const quoted = start.curve && days ? curveAt(start.curve.data.points, days / 365) : null;

  return (
    <div className="space-y-10">
      <section aria-labelledby="options-inputs">
        <h2 id="options-inputs" className="control-label mb-3 text-muted-foreground">
          {O.inputs.label}
        </h2>
        <div className="grid grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-3 lg:grid-cols-5" data-testid="options-inputs">
          <Field note={spotTyped || !symbol ? (spotTyped ? O.notes.spotTyped : null) : start.spot ? fill(O.notes.spotQuote, { s: symbol, src: start.spot.source === "DEMO" ? t.data.demoSource : "Financial Modeling Prep", at: fmtAsOf(start.spot.at, lang) }) : fill(O.notes.spotMissing, { s: symbol, why: why(start.spotWhy ?? "") })} id={ids.spot}>
            <NumberField
              label={O.inputs.spot}
              value={spot}
              onChange={(v) => {
                setSpot(v);
                setSpotTyped(true);
              }}
              suffix="$"
              invalid={!ready.ok && ready.missing.includes("spot") && spot !== null}
              describedBy={ids.spot}
            />
          </Field>
          <Field note={days && days >= 1 && days <= MAX_DAYS ? fill(O.notes.expires, { d: fmtDate(isoIn(days), lang) }) : null} id={ids.days}>
            <NumberField label={O.inputs.days} value={days} onChange={(v) => setDays(v === null ? null : v)} digits={0} invalid={!ready.ok && ready.missing.includes("days") && days !== null} describedBy={ids.days} />
          </Field>
          <Field
            id={ids.vol}
            note={volTyped ? O.notes.volTyped : start.vol !== null && symbol ? fill(O.notes.volPast, { s: symbol }) : symbol && start.volWhy ? fill(O.notes.volPastMissing, { s: symbol, why: why(start.volWhy) }) : O.notes.volMissing}
          >
            <NumberField
              label={O.inputs.vol}
              value={vol}
              onChange={(v) => {
                setVol(v);
                setVolTyped(true);
              }}
              scale={100}
              digits={1}
              suffix="%"
              invalid={!ready.ok && ready.missing.includes("vol") && vol !== null}
              describedBy={ids.vol}
            />
          </Field>
          <Field
            id={ids.rate}
            note={
              rateMode === "typed" ? (
                <>
                  {start.curve ? O.notes.rateTyped : fill(O.notes.rateMissing, { why: why(start.rateWhy ?? "") })}
                  {start.curve && (
                    <>
                      {" "}
                      <button type="button" className="link inline-flex min-h-11 items-center sm:min-h-0" onClick={() => setRateMode("curve")}>
                        {O.notes.rateUseCurve}
                      </button>
                    </>
                  )}
                </>
              ) : start.curve && quoted?.ok && rate !== null ? (
                fill(O.notes.rateCurve, { m: fmtFixed(months, lang, 1), y: `${fmtFixed(quoted.value * 100, lang, 2)}%`, r: `${fmtFixed(rate * 100, lang, 2)}%`, d: fmtDate(start.curve.data.date, lang) })
              ) : null
            }
          >
            <NumberField
              label={O.inputs.rate}
              value={rate}
              onChange={(v) => {
                setTypedRate(v);
                setRateMode("typed");
              }}
              scale={100}
              digits={2}
              suffix="%"
              signed
              invalid={!ready.ok && ready.missing.includes("rate") && rate !== null}
              describedBy={ids.rate}
            />
          </Field>
          <Field note={O.notes.dividend}>
            <NumberField label={O.inputs.dividend} value={dividend} onChange={setDividend} scale={100} digits={2} suffix="%" invalid={!ready.ok && ready.missing.includes("dividendYield") && dividend !== null} />
          </Field>
        </div>
      </section>

      <section aria-labelledby="options-templates">
        <h2 id="options-templates" className="control-label mb-2 text-muted-foreground">
          {O.templates.label}
        </h2>
        <div className="flex flex-wrap gap-2" data-testid="options-templates">
          {TEMPLATES.map((id) => (
            <button key={id} type="button" className={buttonClass("secondary", true)} aria-pressed={chosen === id} disabled={spot === null || !(spot > 0)} onClick={() => pickTemplate(id)}>
              {O.templates.names[id]}
            </button>
          ))}
        </div>
        {(spot === null || !(spot > 0)) && <p className="mt-2 text-xs text-muted-foreground">{O.templates.needSpot}</p>}
      </section>

      <Legs legs={legs} onChange={edit} spot={spot} ready={ready} />

      {/* The Treasury's rate waits on a valid expiry: name the expiry, not the rate. */}
      {legs.length > 0 && !ready.ok && <Missing missing={ready.missing.filter((m) => !(m === "rate" && rateMode === "curve" && start.curve && ready.missing.includes("days")))} />}
      {ready.ok && legs.length > 0 && badLegs(legs).length === 0 && (
        <Results
          legs={legs}
          ready={ready}
          valueDay={valueDay}
          lastDay={lastDay}
          setDay={setDay}
          source={{
            spot: spotTyped || !start.spot ? O.source.typed : fill(O.source.quote, { s: symbol ?? "", src: start.spot.source === "DEMO" ? t.data.demoSource : "Financial Modeling Prep" }),
            spotAt: spotTyped ? undefined : start.spot?.at,
            rate: rateMode === "curve" && start.curve ? fill(O.source.treasury, { d: fmtDate(start.curve.data.date, lang) }) : null,
          }}
        />
      )}
    </div>
  );
}

function Field({ note, id, children }: { note: React.ReactNode; id?: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      {children}
      {note && (
        <p id={id} className="mt-1 text-2xs leading-snug text-muted-foreground">
          {note}
        </p>
      )}
    </div>
  );
}

function Missing({ missing }: { missing: LabMissing[] }) {
  const { t } = useI18n();
  const M = t.options.missing;
  return (
    <p className="max-w-[68ch] text-ui" data-testid="options-missing" role="status">
      {M.title}: {missing.map((m) => M[m]).join("; ")}.
    </p>
  );
}

// ---- Legs ---------------------------------------------------------------------------------------

function Legs({ legs, onChange, spot, ready }: { legs: LabLeg[]; onChange: (l: LabLeg[]) => void; spot: number | null; ready: ReturnType<typeof readiness> }) {
  const { t, lang } = useI18n();
  const L = t.options.legs;
  const model = useMemo(() => (ready.ok && legs.length && badLegs(legs).length === 0 ? pricedLegs(legs, ready) : null), [legs, ready]);
  const set = (id: string, patch: Partial<LabLeg>) => onChange(legs.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  const bad = badLegs(legs);
  const typed = legs.some((l) => l.price !== null);
  return (
    <section aria-labelledby="options-legs">
      <h2 id="options-legs" className="text-sm font-semibold">
        {L.title}
      </h2>
      {legs.length === 0 ? (
        <p className="mt-1 text-ui text-muted-foreground" data-testid="legs-empty">
          {L.empty}
        </p>
      ) : (
        <ol className="mt-3 divide-y divide-line border-y border-line" data-testid="legs">
          {legs.map((l, i) => {
            const n = i + 1;
            const modelPrice = model?.ok ? model.value.legs[i].price : null;
            const stock = l.kind === "stock";
            return (
              <li key={l.id} data-testid="leg" className="py-3">
                <fieldset className="grid grid-cols-2 items-start gap-x-3 gap-y-2 sm:grid-cols-[7rem_7rem_6rem_7rem_9rem_auto]">
                  <legend className="sr-only">{fill(L.leg, { n })}</legend>
                  <label className="flex flex-col gap-1">
                    <span className="text-2xs leading-tight text-muted-foreground">{L.side}</span>
                    <select className={SELECT} value={l.side} onChange={(e) => set(l.id, { side: e.target.value as Side, price: null })}>
                      <option value="long">{L.sides.long}</option>
                      <option value="short">{L.sides.short}</option>
                    </select>
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-2xs leading-tight text-muted-foreground">{L.kind}</span>
                    <select className={SELECT} value={l.kind} onChange={(e) => onChange(legs.map((x) => (x.id === l.id ? changeKind(x, e.target.value as LegKind, spot, legs) : x)))}>
                      <option value="call">{L.kinds.call}</option>
                      <option value="put">{L.kinds.put}</option>
                      <option value="stock">{L.kinds.stock}</option>
                    </select>
                  </label>
                  <div>
                    <NumberField label={stock ? L.shares : L.contracts} value={l.quantity} onChange={(v) => set(l.id, { quantity: v })} digits={0} invalid={bad.includes(l.id) && !(l.quantity !== null && l.quantity > 0)} />
                    {!stock && l.quantity !== null && l.quantity > 0 && <p className="mt-1 text-2xs text-muted-foreground">{fill(L.covers, { n: fmtFixed(l.quantity * 100, lang, 0) })}</p>}
                  </div>
                  {stock ? <div className="max-sm:hidden" /> : <NumberField label={L.strike} value={l.strike} onChange={(v) => set(l.id, { strike: v })} suffix="$" invalid={bad.includes(l.id) && !(l.strike !== null && l.strike > 0)} />}
                  <NumberField
                    label={l.price === null ? (stock ? L.entryModel : L.premiumModel) : stock ? L.entry : L.premium}
                    value={l.price ?? modelPrice}
                    onChange={(v) => set(l.id, { price: v })}
                    suffix="$"
                    placeholder="—"
                  />
                  <div className="flex items-end self-stretch max-sm:justify-end">
                    <button type="button" className={buttonClass("ghost", true, "w-11 px-0 sm:w-9")} aria-label={fill(L.remove, { n })} onClick={() => onChange(legs.filter((x) => x.id !== l.id))}>
                      <TrashIcon className="size-4" />
                    </button>
                  </div>
                </fieldset>
              </li>
            );
          })}
        </ol>
      )}
      {bad.length > 0 && (
        <p className="mt-2 text-xs text-warn" role="status">
          {L.bad}
        </p>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" className={buttonClass("secondary", true)} disabled={legs.length >= MAX_LEGS} onClick={() => onChange([...legs, blankLeg(spot, legs)])}>
          <PlusIcon className="size-4" />
          {L.add}
        </button>
        {typed && (
          <button type="button" className={buttonClass("ghost", true)} onClick={() => onChange(legs.map((l) => ({ ...l, price: null })))}>
            {L.reprice}
          </button>
        )}
        {legs.length >= MAX_LEGS && <span className="text-xs text-muted-foreground">{fill(L.max, { n: MAX_LEGS })}</span>}
      </div>
    </section>
  );
}

// ---- Results ------------------------------------------------------------------------------------

function legName(l: Leg, t: ReturnType<typeof useI18n>["t"], lang: Lang): string {
  const L = t.options.legs;
  const words = L.kindWords[l.kind];
  const v = { side: L.sides[l.side], q: fmtFixed(l.quantity, lang, 0), kind: words[l.quantity === 1 ? 0 : 1], k: fmtNum(l.strike, lang, 2) };
  return fill(l.kind === "stock" ? L.name : L.nameStrike, v);
}

function Results({
  legs: lab,
  ready,
  valueDay,
  lastDay,
  setDay,
  source,
}: {
  legs: LabLeg[];
  ready: Extract<ReturnType<typeof readiness>, { ok: true }>;
  valueDay: number;
  lastDay: number;
  setDay: (d: number) => void;
  source: { spot: string; spotAt: string | undefined; rate: string | null };
}) {
  const { t, lang } = useI18n();
  const O = t.options;
  const R = O.result;
  const dayId = useId();
  const priced = pricedLegs(lab, ready);
  if (!priced.ok) return null;
  const legs = priced.value.legs;
  const profile = expiryProfile(legs);
  if (!profile.ok) return null;
  const P = profile.value;
  const cost = netCost(legs);
  const strikes = [...new Set(legs.filter((l) => l.kind !== "stock").map((l) => l.strike))];
  const range = priceRange(ready.spot, strikes, P.breakevens);
  const yearsLeft = (ready.days - valueDay) / 365;
  const curve = payoffCurve(legs, range, yearsLeft, ready.market);
  const greeks = positionGreeks(legs, ready.spot, yearsLeft, ready.market);
  const date = fmtDate(isoIn(valueDay), lang);
  const when = valueDay === 0 ? { label: O.chart.today, phrase: O.chart.dayToday } : { label: fill(O.chart.onDay, { date }), phrase: fill(O.chart.onDayPhrase, { date }) };
  const money = (v: number) => fmtMoney(v, "USD", lang);
  const where = (v: number | null) => {
    if (v === null) return R.where.rising;
    const runs = whereAtExpiry(legs, v).map((w) => {
      if (w.to === Infinity) return fill(R.where.above, { p: money(w.from) });
      if (w.from === 0 && w.to === 0) return R.where.zero;
      if (w.from === 0) return fill(R.where.below, { p: money(w.to) });
      if (w.from === w.to) return fill(R.where.at, { p: money(w.from) });
      return fill(R.where.between, { a: money(w.from), b: money(w.to) });
    });
    return runs.length ? runs.join(R.and) : undefined;
  };
  const sourceLine = [source.spot, source.rate, O.source.model].filter(Boolean).join(" · ");

  return (
    <div className="space-y-10" data-testid="options-results">
      <section aria-labelledby="options-result">
        <h2 id="options-result" className="sr-only">
          {R.label}
        </h2>
        <StatList className="grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-4" data-testid="options-stats">
          <Stat label={R.cost} value={<span className="whitespace-nowrap" data-testid="options-cost">{money(Math.abs(cost))}</span>} meta={Math.round(cost * 100) === 0 ? R.free : cost > 0 ? R.pay : R.receive} />
          <Stat label={R.maxGain} value={<span className="whitespace-nowrap" data-testid="options-gain">{P.maxGain === null ? R.unlimited : fmtPnl(P.maxGain, lang)}</span>} meta={where(P.maxGain)} />
          <Stat
            label={R.maxLoss}
            value={<span className="whitespace-nowrap" data-testid="options-loss">{P.maxLoss === null ? R.unlimited : P.maxLoss >= 0 ? R.noLoss : fmtPnl(P.maxLoss, lang)}</span>}
            meta={P.maxLoss !== null && P.maxLoss >= 0 ? undefined : where(P.maxLoss)}
          />
          <Stat
            label={R.breakevens}
            value={
              <span data-testid="options-breakevens">
                {P.breakevens.length
                  ? P.breakevens.map((b, i) => (
                      <span key={b}>
                        {i > 0 && R.and}
                        <span className="whitespace-nowrap">{money(b)}</span>
                      </span>
                    ))
                  : R.noBreakeven}
              </span>
            }
          />
        </StatList>
      </section>

      <div>
        <label htmlFor={dayId} className="control-label text-muted-foreground">
          {O.chart.day}
        </label>
        <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1">
          <input
            id={dayId}
            type="range"
            min={0}
            max={lastDay}
            step={1}
            value={valueDay}
            onChange={(e) => setDay(Number(e.target.value))}
            className="h-11 w-full max-w-md accent-[var(--chart-1)] sm:h-8"
            aria-valuetext={valueDay === 0 ? O.chart.dayToday : fill(O.chart.dayLater, { date, d: valueDay, n: ready.days })}
            data-testid="options-day"
          />
          <span className="num text-ui" aria-hidden="true">
            {valueDay === 0 ? O.chart.dayToday : fill(O.chart.dayLater, { date, d: valueDay, n: ready.days })}
          </span>
        </div>
      </div>

      {curve.ok && <PayoffChart curve={curve.value} spot={ready.spot} strikes={strikes} when={when} source={{ name: sourceLine, at: source.spotAt }} />}

      {greeks.ok && <GreeksTable legs={legs} greeks={greeks.value} when={valueDay === 0 ? O.greeks.when.today : fill(O.greeks.when.later, { date })} />}

      <SourceNote
        source={sourceLine}
        asOf={source.spotAt}
        how={
          <>
            {O.how.map((line, i) => (
              <p key={i}>{line}</p>
            ))}
            <p>
              <Link href="/methodology#options" className="link">
                {O.methodology}
              </Link>
            </p>
          </>
        }
      />
    </div>
  );
}

function GreeksTable({ legs, greeks, when }: { legs: Leg[]; greeks: { legs: Greeks[]; total: Greeks }; when: string }) {
  const { t, lang } = useI18n();
  const G = t.options.greeks;
  const signed = (v: number, d: number) => fmtFixed(v, lang, d, true);
  const dollars = (v: number) => fmtPnl(v, lang);
  const row = (g: Greeks) => (
    <>
      <Td num>{signed(g.delta, 1)}</Td>
      <Td num>{signed(g.gamma, 2)}</Td>
      <Td num>{dollars(g.theta)}</Td>
      <Td num>{dollars(g.vega)}</Td>
      <Td num>{dollars(g.rho)}</Td>
    </>
  );
  return (
    <section aria-labelledby="options-greeks">
      <h2 id="options-greeks" className="text-sm font-semibold">
        {G.title}
      </h2>
      <p className="mt-1 max-w-[68ch] text-xs leading-relaxed text-muted-foreground">{fill(G.description, { when })}</p>
      <DataTable label={G.label} bleed="page" className="mt-3">
        <thead>
          <tr>
            <Th pin>{G.cols.leg}</Th>
            <Th num>{G.cols.delta}</Th>
            <Th num>{G.cols.gamma}</Th>
            <Th num>{G.cols.theta}</Th>
            <Th num>{G.cols.vega}</Th>
            <Th num>{G.cols.rho}</Th>
          </tr>
        </thead>
        <tbody>
          {legs.map((l, i) => (
            <tr key={i}>
              <RowHeader pin className="whitespace-nowrap">{legName(l, t, lang)}</RowHeader>
              {row(greeks.legs[i])}
            </tr>
          ))}
          <Tr rule="strong" data-testid="greeks-total">
            <RowHeader pin>{G.total}</RowHeader>
            {row(greeks.total)}
          </Tr>
        </tbody>
      </DataTable>
    </section>
  );
}
