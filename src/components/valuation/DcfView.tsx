"use client";

// Valuation › DCF: bear, base and bull on the FCFF engine, weighted by your probabilities, a
// WACC × terminal growth table, and "Save as my fair value" into the company's notebook. It all
// recalculates in the browser as you type (lib/dcfScenarios.ts); the starting figures and their
// sources come from the valuation payload.
import { useId, useMemo, useState } from "react";
import { waccOf } from "@/lib/dcfModel";
import {
  BOUNDS, SCENARIOS, SCENARIO_GROWTH_CAP, driverIssues, runScenario, scenarioDefaults, sensitivity, sharedIssues, toAssumptions, weightedValue,
  type DriverKey, type ScenarioKey, type ScenarioOutcome, type ScenarioSet, type Shared, type SharedKey, type Source,
} from "@/lib/dcfScenarios";
import { fmtAsOf, fmtDate, fmtNum, fmtPrice, fmtSignedPct } from "@/lib/format";
import { fill, useI18n } from "@/lib/i18n";
import { saveNote, useNote } from "@/lib/researchClient";
import { track } from "@/lib/track";
import type { ValuationPayload } from "@/lib/valuationData";
import { SourceNote, StatusMessage, buttonClass, toast } from "../ui";
import { Stat, StatList } from "../ui/stat";
import { DataTable, RowHeader, Td, Th, Tr } from "../ui/table";
import { NumberField } from "./fields";

type Lang = "es" | "en";
type Num = number | null;

const DRIVER_ROWS = ["growth1", "marginN", "reinvestment", "terminalGrowth", "probability"] as const;
const SHARED_FIELDS = ["rf", "beta", "erp", "costOfDebt", "taxRate"] as const;

interface Draft {
  shared: Record<SharedKey, Num>;
  drivers: Record<ScenarioKey, Record<DriverKey, Num>>;
}

const draftOf = (s: ScenarioSet): Draft => ({
  shared: { rf: s.shared.rf, beta: s.shared.beta, erp: s.shared.erp, costOfDebt: s.shared.costOfDebt, taxRate: s.shared.taxRate },
  drivers: { bear: { ...s.drivers.bear }, base: { ...s.drivers.base }, bull: { ...s.drivers.bull } },
});

/** An empty field is NaN to the engine, which reports it as missing. */
const n = (v: Num) => (v === null ? Number.NaN : v);
const setOf = (d: Draft, fixed: Pick<Shared, "margin0" | "daPct">): ScenarioSet => ({
  shared: { ...fixed, rf: n(d.shared.rf), beta: n(d.shared.beta), erp: n(d.shared.erp), costOfDebt: n(d.shared.costOfDebt), taxRate: n(d.shared.taxRate) },
  drivers: Object.fromEntries(
    SCENARIOS.map((k) => [k, { growth1: n(d.drivers[k].growth1), marginN: n(d.drivers[k].marginN), reinvestment: n(d.drivers[k].reinvestment), terminalGrowth: n(d.drivers[k].terminalGrowth), probability: n(d.drivers[k].probability) }]),
  ) as ScenarioSet["drivers"],
});

const pct = (v: number, lang: Lang, d = 1) => `${v < 0 ? "−" : ""}${fmtNum(Math.abs(v) * 100, lang, d)}%`;

export default function DcfView({ v, fetchedAt, symbol }: { v: ValuationPayload; fetchedAt: string; symbol: string }) {
  const { t } = useI18n();
  const D = t.valuation.dcf;
  const { maker } = v;
  const message =
    maker.issue === "notApplicable" ? D.notApplicable : maker.issue === "noRevenue" ? D.noRevenue : !maker.base || !maker.defaults || !maker.data ? D.noBase : null;
  return (
    <section aria-labelledby="dcf-title" id="dcf" className="space-y-8">
      <header>
        <h2 id="dcf-title" className="section-title">
          {D.title}
        </h2>
        <p className="mt-1 max-w-[68ch] text-ui text-muted-foreground">{D.intro}</p>
      </header>
      {message ? <StatusMessage className="max-w-[68ch]">{message}</StatusMessage> : <Model v={v} fetchedAt={fetchedAt} symbol={symbol} />}
    </section>
  );
}

function Model({ v, fetchedAt, symbol }: { v: ValuationPayload; fetchedAt: string; symbol: string }) {
  const { t, lang } = useI18n();
  const D = t.valuation.dcf;
  const { maker } = v;
  const base = maker.base!;
  const defaults = maker.defaults!;
  const data = maker.data!;
  const history = maker.scenarioHistory ?? null;
  const start = useMemo(() => scenarioDefaults(defaults, data, history), [defaults, data, history]);
  const [draft, setDraft] = useState<Draft>(() => draftOf(start.set));
  const issuesId = useId();

  const set = setOf(draft, start.set.shared);
  const outcomes = Object.fromEntries(SCENARIOS.map((k) => [k, runScenario(base, set, k)])) as Record<ScenarioKey, ScenarioOutcome>;
  const weighted = weightedValue(base, set, outcomes);
  const sens = sensitivity(base, set, "base");
  const shIssues = sharedIssues(draft.shared);
  const drIssues = Object.fromEntries(SCENARIOS.map((k) => [k, driverIssues(draft.drivers[k])])) as Record<ScenarioKey, ReturnType<typeof driverIssues>>;
  const w = Object.keys(shIssues).length ? null : waccOf(base, toAssumptions(set.shared, set.drivers.base));

  const fmtBound = (k: DriverKey | SharedKey, x: number) => (k === "beta" ? fmtNum(x, lang, 2) : pct(x, lang, 0));
  const messages: string[] = [];
  for (const k of SHARED_FIELDS) {
    const i = shIssues[k];
    if (i) messages.push(fill(D.issues[i], { f: D.rates[k], lo: fmtBound(k, BOUNDS[k][0]), hi: fmtBound(k, BOUNDS[k][1]) }));
  }
  for (const k of SCENARIOS) {
    for (const f of DRIVER_ROWS) {
      const i = drIssues[k][f];
      if (i) messages.push(fill(D.issues[i], { f: fill(D.inputLabel, { s: D.names[k], f: D.rows[f] }), lo: fmtBound(f, BOUNDS[f][0]), hi: fmtBound(f, BOUNDS[f][1]) }));
    }
  }
  // The WACC is shared: a bad one is said once, not per scenario.
  let rateSaid = false;
  for (const k of SCENARIOS) {
    const o = outcomes[k];
    if (o.ok || o.issue === "inputs" || (o.issue === "badRate" && rateSaid)) continue;
    rateSaid ||= o.issue === "badRate";
    messages.push(fill(D.issues[o.issue], { s: D.names[k], g: pct(set.drivers[k].terminalGrowth, lang), w: o.wacc === null ? "—" : pct(o.wacc, lang) }));
  }
  if (!weighted.ok && weighted.issue === "probabilities") messages.push(fill(D.issues.probabilities, { p: Number.isFinite(weighted.sum) ? pct(weighted.sum, lang) : "—" }));
  if (!weighted.ok && weighted.issue === "scenario") messages.push(fill(D.issues.scenario, { list: weighted.failed.map((k) => D.names[k]).join(", ") }));

  const setDriver = (k: ScenarioKey, f: DriverKey, x: Num) => setDraft((d) => ({ ...d, drivers: { ...d.drivers, [k]: { ...d.drivers[k], [f]: x } } }));
  const setShared = (f: SharedKey, x: Num) => setDraft((d) => ({ ...d, shared: { ...d.shared, [f]: x } }));
  const badCell = (k: ScenarioKey, f: DriverKey) => !!drIssues[k][f] || (f === "terminalGrowth" && !outcomes[k].ok && outcomes[k].issue === "rateBelowGrowth");

  return (
    <>
      <div className="space-y-4">
        <StatList className="grid-cols-2 gap-x-8 gap-y-6 sm:grid-cols-4">
          <Stat
            className="border-t border-line pt-4"
            label={D.weighted}
            value={weighted.ok ? fmtPrice(weighted.perShare, lang) : null}
            meta={weighted.ok ? fill(D.vsPrice, { d: fmtSignedPct(weighted.upside, lang), p: fmtPrice(base.price, lang) }) : undefined}
          />
          {SCENARIOS.map((k) => {
            const o = outcomes[k];
            const p = draft.drivers[k].probability;
            return (
              <Stat
                key={k}
                className="border-t border-line pt-4"
                label={D.names[k]}
                value={o.ok ? fmtPrice(o.perShare, lang) : null}
                meta={p !== null && Number.isFinite(p) ? fill(D.probOf, { p: pct(p, lang, 0) }) : undefined}
              />
            );
          })}
        </StatList>
        <SaveRow symbol={symbol} value={weighted.ok ? weighted.perShare : null} price={base.price} noteText={() => noteText()} onReset={() => setDraft(draftOf(start.set))} />
      </div>

      <div>
        <h3 className="text-ui font-medium">{D.driversTitle}</h3>
        <DataTable label={D.driversLabel} bleed="page" minWidth="27rem" className="mt-2 sm:max-w-4xl">
          <thead>
            <tr>
              <Th pin>{D.driver}</Th>
              {SCENARIOS.map((k) => (
                <Th num key={k}>
                  {D.names[k]}
                </Th>
              ))}
            </tr>
          </thead>
          <tbody>
            {DRIVER_ROWS.map((f) => (
              <Tr key={f}>
                <RowHeader pin className="w-[8.5rem] align-top sm:w-auto sm:max-w-[16rem]">
                  {D.rows[f]}
                  {f !== "probability" && (
                    <span className="block text-2xs font-normal leading-snug text-muted-foreground">
                      {f === "marginN" ? fill(D.rows.marginNHint, { m: pct(start.set.shared.margin0, lang) }) : D.rows[`${f}Hint` as const]}
                    </span>
                  )}
                </RowHeader>
                {SCENARIOS.map((k) => (
                  <Td num key={k} className="align-top">
                    <NumberField
                      srLabel
                      label={fill(D.inputLabel, { s: D.names[k], f: D.rows[f] })}
                      value={draft.drivers[k][f]}
                      onChange={(x) => setDriver(k, f, x)}
                      scale={100}
                      digits={1}
                      suffix="%"
                      signed={f !== "probability"}
                      invalid={badCell(k, f)}
                      describedBy={issuesId}
                      className="ml-auto w-[4.75rem] sm:w-24"
                    />
                  </Td>
                ))}
              </Tr>
            ))}
            <Tr rule="strong">
              <RowHeader pin>{D.rows.value}</RowHeader>
              {SCENARIOS.map((k) => {
                const o = outcomes[k];
                return (
                  <Td num key={k} className="font-medium">
                    {o.ok ? fmtPrice(o.perShare, lang) : "—"}
                  </Td>
                );
              })}
            </Tr>
            <Tr>
              <RowHeader pin>{D.rows.upside}</RowHeader>
              {SCENARIOS.map((k) => {
                const o = outcomes[k];
                return (
                  <Td num key={k}>
                    {o.ok ? fmtSignedPct(o.upside, lang) : "—"}
                  </Td>
                );
              })}
            </Tr>
            <Tr>
              <RowHeader pin>{D.rows.terminalShare}</RowHeader>
              {SCENARIOS.map((k) => {
                const o = outcomes[k];
                return (
                  <Td num key={k}>
                    {o.ok ? pct(o.terminalShare, lang, 0) : "—"}
                  </Td>
                );
              })}
            </Tr>
          </tbody>
        </DataTable>
        <div id={issuesId} aria-live="polite">
          {messages.length > 0 && (
            <ul className="mt-3 max-w-[72ch] space-y-1 text-sm">
              {messages.map((m) => (
                <li key={m} className="text-warn">
                  {m}
                </li>
              ))}
            </ul>
          )}
        </div>
        <Sources sources={start.sources} conventions={maker.conventions} ttmLabel={maker.ttmLabel} />
      </div>

      <div>
        <h3 className="text-ui font-medium">{D.ratesTitle}</h3>
        <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-3 lg:grid-cols-5">
          {SHARED_FIELDS.map((f) => (
            <div key={f}>
              <NumberField
                label={D.rates[f]}
                value={draft.shared[f]}
                onChange={(x) => setShared(f, x)}
                scale={f === "beta" ? 1 : 100}
                digits={2}
                suffix={f === "beta" ? undefined : "%"}
                signed
                invalid={!!shIssues[f]}
                describedBy={issuesId}
              />
              <p className="mt-1 text-2xs leading-snug text-muted-foreground">{rateSource(f)}</p>
            </div>
          ))}
        </div>
        {w && w.wacc > 0 && (
          <p className="num mt-3 text-ui">
            {fill(D.waccLine, { w: pct(w.wacc, lang), we: pct(w.weightEquity, lang, 0), ke: pct(w.costOfEquity, lang), wd: pct(w.weightDebt, lang, 0), kd: pct(w.afterTaxCostOfDebt, lang) })}
          </p>
        )}
      </div>

      <div>
        <h3 className="text-ui font-medium">{D.sensTitle}</h3>
        {sens ? (
          <>
            <DataTable label={D.sensLabel} bleed="page" minWidth="30rem" className="mt-2 sm:max-w-3xl">
              <thead>
                <tr>
                  <Th pin>{D.sensCorner}</Th>
                  {sens.waccs.map((x) => (
                    <Th num key={x}>
                      {pct(x, lang)}
                    </Th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sens.growths.map((g, i) => (
                  <Tr key={g}>
                    <RowHeader pin className="num">
                      {pct(g, lang)}
                    </RowHeader>
                    {sens.cells[i].map((c, j) => (
                      <Td num key={j} className={i === 2 && j === 2 ? "font-semibold text-fg" : undefined}>
                        {c === null ? "—" : fmtPrice(c, lang)}
                        {i === 2 && j === 2 && <span className="sr-only"> ({D.sensYours})</span>}
                      </Td>
                    ))}
                  </Tr>
                ))}
              </tbody>
            </DataTable>
            <p className="mt-2 max-w-[72ch] text-xs text-muted-foreground">{D.sensBlank}</p>
          </>
        ) : (
          <p className="mt-2 text-sm text-muted-foreground">{D.sensNone}</p>
        )}
      </div>

      <SourceNote
        source={fill(D.source, { t: maker.ttmLabel ?? "—", q: fmtAsOf(v.quoteAt, lang) })}
        asOf={fetchedAt}
        how={D.method.map((m) => (
          <p key={m.slice(0, 24)}>{m}</p>
        ))}
      />
    </>
  );

  function rateSource(f: SharedKey): string {
    const conv = (x: string) => fill(D.rateSources.convention, { v: x });
    switch (f) {
      case "rf":
        return maker.rf ? fill(D.rateSources.rf, { d: fmtDate(maker.rf.date, lang) }) : conv(pct(defaults.rf, lang));
      case "erp":
        return maker.erp ? fill(D.rateSources.erp, { d: fmtDate(maker.erp.date, lang) }) : conv(pct(defaults.erp, lang));
      case "beta":
        return maker.beta ? fill(D.rateSources.beta, { n: String(maker.beta.months) }) : conv(fmtNum(defaults.beta, lang, 2));
      case "costOfDebt":
        return maker.conventions.includes("costOfDebt") ? conv(pct(defaults.costOfDebt, lang)) : D.rateSources.costOfDebt;
      case "taxRate":
        return maker.conventions.includes("taxRate") ? conv(pct(defaults.taxRate, lang)) : D.rateSources.taxRate;
    }
  }

  function noteText(): string {
    const val = (k: ScenarioKey) => {
      const o = outcomes[k];
      return o.ok ? fmtPrice(o.perShare, lang) : "—";
    };
    const b = set.drivers.base;
    return fill(D.noteText, {
      date: fmtDate(new Date().toISOString().slice(0, 10), lang),
      v: weighted.ok ? fmtPrice(weighted.perShare, lang) : "—",
      wb: D.weighted.toLowerCase(),
      a: val("bear"),
      b: val("base"),
      c: val("bull"),
      pa: pct(set.drivers.bear.probability, lang, 0),
      pb: pct(b.probability, lang, 0),
      pc: pct(set.drivers.bull.probability, lang, 0),
      g: pct(b.growth1, lang),
      tg: pct(b.terminalGrowth, lang),
      m: pct(b.marginN, lang),
      r: pct(b.reinvestment, lang, 0),
      w: w ? pct(w.wacc, lang) : "—",
      p: fmtPrice(base.price, lang),
    });
  }
}

/** Where each starting figure comes from, one line each. */
function Sources({ sources, conventions, ttmLabel }: { sources: ReturnType<typeof scenarioDefaults>["sources"]; conventions: string[]; ttmLabel: string | null }) {
  const { t, lang } = useI18n();
  const D = t.valuation.dcf;
  const S = D.sources;
  const name = (k: ScenarioKey) => (lang === "es" ? D.names[k].toLowerCase() : D.names[k]);
  const line = (k: ScenarioKey, field: "growth1" | "marginN", s: Source): string | null => {
    const vars = { s: name(k) };
    switch (s.kind) {
      case "cagr5":
        return fill(S.cagr5, vars);
      case "ttm":
        return k === "base" && conventions.includes("ebitMargin") ? S.convBaseMargin : fill(S.ttm, { ...vars, t: ttmLabel ?? "—" });
      case "slowest":
        return fill(s.capped ? S.cappedSlow : S.slowest, { ...vars, y: s.label, v: pct(s.raw, lang), c: pct(SCENARIO_GROWTH_CAP[0], lang, 0) });
      case "fastest":
        return fill(s.capped ? S.cappedGrowth : S.fastest, { ...vars, y: s.label, v: pct(s.raw, lang), c: pct(SCENARIO_GROWTH_CAP[1], lang, 0) });
      case "lowest":
        return fill(S.lowest, { ...vars, y: s.label, v: pct(s.raw, lang) });
      case "highest":
        return fill(S.highest, { ...vars, y: s.label, v: pct(s.raw, lang) });
      case "convention":
        if (k === "base") return field === "growth1" ? S.convBaseGrowth : S.convBaseMargin;
        return fill(field === "growth1" ? S.convGrowth : S.convMargin, vars);
      default:
        return null;
    }
  };
  const lines = [
    ...SCENARIOS.map((k) => line(k, "growth1", sources[k].growth1)),
    ...SCENARIOS.map((k) => line(k, "marginN", sources[k].marginN)),
    sources.base.reinvestment.kind === "ttm" ? S.reinvestTtm : S.reinvestConv,
    S.terminal,
    S.probabilities,
  ].filter((x): x is string => !!x);
  return (
    <details className="mt-3">
      <summary className="inline-flex min-h-11 cursor-pointer select-none items-center text-xs text-muted-foreground underline decoration-line-strong decoration-dotted underline-offset-4 hover:text-fg sm:min-h-7">
        {D.sourcesTitle}
      </summary>
      <ul className="mt-1 max-w-[72ch] space-y-1 text-xs leading-relaxed text-muted-foreground">
        {[...new Set(lines)].map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
    </details>
  );
}

/** "Save as my fair value": the weighted value and the assumptions, into the notebook. */
function SaveRow({ symbol, value, price, noteText, onReset }: { symbol: string; value: number | null; price: number; noteText: () => string; onReset: () => void }) {
  const { t, lang } = useI18n();
  const D = t.valuation.dcf;
  const { state } = useNote(symbol);
  const [status, setStatus] = useState<"idle" | "saving" | "failed" | "conflict">("idle");
  const positive = value !== null && value > 0;
  const save = async () => {
    if (!positive || state.status !== "ok") return;
    const note = state.data;
    const fair = Math.round(value * 100) / 100;
    setStatus("saving");
    const r = await saveNote(symbol, { fairValue: fair, fairValueSource: "dcf", price, addNote: noteText(), baseUpdatedAt: note.updatedAt });
    if (!r.ok) return setStatus(r.error === "conflict" ? "conflict" : "failed");
    setStatus("idle");
    track("fair_value_set", { first: note.fairValue === null, from: "dcf" });
    toast({ message: fill(D.saved, { v: fmtPrice(fair, lang), s: symbol }), link: { label: D.savedLink, href: `/stock/${encodeURIComponent(symbol)}?tab=research` } });
  };
  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <button type="button" className={buttonClass("primary")} onClick={save} disabled={!positive || state.status !== "ok" || status === "saving"}>
          {status === "saving" ? D.saving : D.save}
        </button>
        <button type="button" className={buttonClass("ghost")} onClick={onReset}>
          {D.reset}
        </button>
      </div>
      <div aria-live="polite">
        {value !== null && !positive && <p className="mt-2 text-sm text-muted-foreground">{D.saveNonPositive}</p>}
        {status === "failed" && <p className="mt-2 text-sm text-down">{D.saveFailed}</p>}
        {status === "conflict" && <p className="mt-2 text-sm text-down">{D.saveConflict}</p>}
      </div>
    </div>
  );
}
