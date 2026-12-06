"use client";

import { useId, useState } from "react";
import { fill, useI18n } from "@/lib/i18n";
import type { CoreDict } from "@/lib/i18n/es";
import { fmtAsOf, fmtDate, fmtNum, fmtPrice } from "@/lib/format";
import type { ResearchNote } from "@/lib/research";
import { dismissAlert, saveNote, useThesis, type SaveIssue } from "@/lib/researchClient";
import { alertText, kpiPeriodText, kpiValueText, pctText, splitRatioText } from "@/lib/thesisText";
import { CHECK_LIMIT, RESULTS_DAYS, isWatched, previewPlan, thesisReturn, type CheckBody, type CheckType, type Direction, type KpiGapNote, type Outcome, type StoredAlert, type ThesisStatus } from "@/lib/thesis";
import { KPI_DIGITS, KPI_KEEP, KPI_KEYS, KPI_UNIT, kpiBroken, validKpiLevel, type KpiKey } from "@/lib/kpis";
import { kpisUrl } from "@/lib/apiUrls";
import { useResource } from "@/lib/useResource";
import { filingIndexUrl } from "@/lib/filingsShared";
import type { KpisPayload } from "@/app/api/sec/kpis/[symbol]/route";
import { VERDICT_KEYS, type VerdictKey } from "@/lib/verdict";
import { AlertIcon, CheckIcon, ClockIcon, CloseIcon, PlusIcon } from "../icons";
import { NumberField } from "../valuation/fields";
import { Badge, IssueNote, Panel, Segmented, Skeleton, StatusMessage, buttonClass } from "../ui";

type Lang = "es" | "en";
type T = CoreDict["thesis"];
export type DraftCheck = CheckBody & { id?: string };

const BADGE: Record<ThesisStatus, "bad" | "warn" | "good" | "neutral"> = { atRisk: "bad", review: "warn", onTrack: "good", closed: "neutral", idle: "neutral" };

/** One word for the thesis, with a mark so it doesn't rely on colour alone. */
export function StatusBadge({ status, className = "" }: { status: ThesisStatus; className?: string }) {
  const { t } = useI18n();
  const Icon = status === "atRisk" || status === "review" ? AlertIcon : status === "onTrack" ? CheckIcon : ClockIcon;
  return (
    <Badge tone={BADGE[status]} className={className}>
      <Icon size={11} aria-hidden="true" />
      {t.thesis.status[status]}
    </Badge>
  );
}

export { alertText };

/** A condition the user set, in words. */
export function describeCheck(c: DraftCheck, T: T, lang: Lang): string {
  switch (c.type) {
    case "price":
      return fill(T.describe.price[c.op], { v: fmtPrice(c.value, lang) });
    case "move":
      return fill(T.describe.move, { p: fmtNum(c.pct, lang, 2) });
    case "verdict":
      return fill(T.describe.verdict[c.min], { a: T.areas[c.area] });
    case "report":
      return T.describe.report;
    case "results":
      return fill(T.describe.results, { n: c.days });
    case "kpi":
      return fill(T.describe.kpi[c.keep], { m: T.kpi.names[c.metric], l: kpiValueText(c.metric, c.value, lang) });
  }
}

/** "Can't check gross margin for the 12 months to Q1 FY2027: no gross profit…" */
export function gapText(g: KpiGapNote, T: T): string {
  return fill(T.kpi.gap, { m: T.kpi.names[g.metric], p: kpiPeriodText(g.basis, g.label, T), why: T.kpi.gaps[g.gap] });
}

/** The top of "My research": what the thesis says today, its alerts, and closing or reopening it. */
export function ThesisSummary({ symbol, note, price }: { symbol: string; note: ResearchNote; price: number | null }) {
  const { t, lang } = useI18n();
  const T = t.thesis;
  const { state, retry } = useThesis(symbol);
  const [closing, setClosing] = useState(false);
  const [reopenIssue, setReopenIssue] = useState<SaveIssue | null>(null);
  const view = state.status === "ok" ? state.data : state.status === "loading" ? state.previous?.data : undefined;

  if (note.closed) {
    const c = note.closed;
    const r = thesisReturn(note.direction, note.opened?.price, c.price);
    return (
      <Panel title={T.statusTitle} action={<StatusBadge status="closed" />}>
        <p className="text-sm">{fill(T.closed, { d: fmtDate(c.at.slice(0, 10), lang), o: T.outcomes[c.outcome] })}</p>
        {r !== null && note.opened?.price && c.price && (
          <p className="mt-1 text-sm text-muted-foreground num">{fill(T.result, { a: fmtPrice(note.opened.price, lang), b: fmtPrice(c.price, lang), r: pctText(r * 100, lang) })}</p>
        )}
        {c.lesson && <p className="mt-3 whitespace-pre-wrap rounded-lg bg-panel-2 px-3 py-2 text-sm">{c.lesson}</p>}
        <button
          type="button"
          className={buttonClass("secondary", true, "mt-4")}
          onClick={async () => {
            setReopenIssue(null);
            const res = await saveNote(symbol, { reopen: true, price, baseUpdatedAt: note.updatedAt });
            if (!res.ok) setReopenIssue(res.error);
          }}
        >
          {T.reopen}
        </button>
        {reopenIssue && <StatusMessage tone="warn" className="mt-2">{t.research.saveFailed}</StatusMessage>}
      </Panel>
    );
  }

  const watched = isWatched(note);
  const status: ThesisStatus = view?.status ?? (watched ? "onTrack" : "idle");
  return (
    <Panel title={T.statusTitle} action={watched && view ? <StatusBadge status={status} /> : undefined} id="thesis-status">
      {!watched ? (
        <p className="text-sm text-muted-foreground">{T.statusHint.idle}</p>
      ) : state.status === "error" ? (
        <IssueNote issue={state.issue} onRetry={retry} />
      ) : !view ? (
        <>
          <p role="status" className="sr-only">{t.ux.loading}</p>
          <Skeleton className="h-12 w-full rounded-lg" />
        </>
      ) : (
        <div aria-live="polite">
          <p className="text-sm">{T.statusHint[status]}</p>
          {view.alerts.length > 0 && <AlertList symbol={symbol} alerts={view.alerts} T={T} lang={lang} />}
          {view.unchecked.length > 0 && (
            <StatusMessage tone="warn" className="mt-3">
              {fill(T.unchecked, { list: [...new Set(view.unchecked.map((k) => T.uncheckedNames[k]))].join(", ") })}
            </StatusMessage>
          )}
          {(view.gaps ?? []).map((g) => (
            <StatusMessage key={g.id} tone="warn" className="mt-3">
              {gapText(g, T)}
            </StatusMessage>
          ))}
          <p className="mt-3 text-xs text-muted-foreground">
            {state.status === "ok" && fill(T.checked, { t: fmtAsOf(state.fetchedAt, lang) })}
            {view.priceAt && ` · ${fill(T.priceAt, { t: fmtAsOf(view.priceAt, lang) })}`}
          </p>
        </div>
      )}
      {watched &&
        (closing ? (
          <CloseForm symbol={symbol} note={note} price={price} onDone={() => setClosing(false)} />
        ) : (
          <button type="button" className={buttonClass("ghost", true, "mt-3 -ml-2 text-muted-foreground")} onClick={() => setClosing(true)}>
            {T.close}
          </button>
        ))}
    </Panel>
  );
}

function AlertList({ symbol, alerts, T, lang }: { symbol: string; alerts: StoredAlert[]; T: T; lang: Lang }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  return (
    <>
      <ul className="mt-3 space-y-1">
        {alerts.map((a) => {
          const text = alertText(a, T, lang);
          const seen = !!a.dismissedAt;
          return (
            <li key={`${a.key}-${a.firedAt}`} className={`flex items-start gap-2 text-sm ${seen ? "text-muted-foreground" : ""}`}>
              <span className={`mt-[9px] h-2 w-2 shrink-0 rounded-full ${seen ? "bg-line-strong" : a.tone === "risk" ? "bg-down" : a.tone === "good" ? "bg-up" : "bg-warn"}`} aria-hidden="true" />
              <span className="min-w-0 flex-1 py-1">
                <span className="sr-only">{T.tones[a.tone]}: </span>
                <span className="num">{text}</span>
                {a.kind === "kpi" && a.data.cik && a.data.accn && (
                  <>
                    {" "}
                    <a href={filingIndexUrl(a.data.cik, a.data.accn)} target="_blank" rel="noopener noreferrer" className="link text-xs">
                      {T.kpi.filingLink}
                    </a>
                  </>
                )}
                <span className="text-xs text-muted-foreground"> · {fill(T.since, { d: fmtAsOf(a.firedAt, lang) })}</span>
                {seen && <span className="text-xs text-muted-foreground"> · {T.seen}</span>}
              </span>
              {!seen && (
                <button
                  type="button"
                  disabled={busy === a.key}
                  onClick={async () => {
                    setBusy(a.key);
                    setFailed(false);
                    const r = await dismissAlert(symbol, a.key);
                    setBusy(null);
                    if (!r.ok) setFailed(true);
                  }}
                  className={buttonClass("ghost", true, "shrink-0 text-xs text-muted-foreground")}
                  aria-label={fill(T.dismissLabel, { a: text })}
                >
                  <CheckIcon size={14} />
                  <span className="hidden sm:inline">{T.dismiss}</span>
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {failed && <StatusMessage tone="warn" className="mt-2">{T.dismissFailed}</StatusMessage>}
    </>
  );
}

function CloseForm({ symbol, note, price, onDone }: { symbol: string; note: ResearchNote; price: number | null; onDone: () => void }) {
  const { t, lang } = useI18n();
  const T = t.thesis;
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [lesson, setLesson] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const id = useId();
  return (
    <form
      className="mt-4 space-y-3 rounded-lg border border-line p-4"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!outcome) return;
        setBusy(true);
        setFailed(false);
        const r = await saveNote(symbol, { close: { outcome, lesson }, price, baseUpdatedAt: note.updatedAt });
        setBusy(false);
        if (r.ok) onDone();
        else setFailed(true);
      }}
    >
      <p className="text-sm font-medium">{T.close}</p>
      <p className="text-xs text-muted-foreground">{fill(T.closeIntro, { p: price === null ? "—" : fmtPrice(price, lang) })}</p>
      <div>
        <p className="control-label mb-1.5">{T.outcome}</p>
        <Segmented label={T.outcome} value={outcome ?? ("" as Outcome)} onChange={setOutcome} options={(["right", "mixed", "wrong"] as const).map((o) => ({ value: o, label: T.outcomes[o] }))} />
      </div>
      <div>
        <label htmlFor={id} className="control-label mb-1.5 block">
          {T.lesson}
        </label>
        <textarea id={id} value={lesson} onChange={(e) => setLesson(e.target.value)} rows={3} maxLength={2000} className="w-full rounded-lg border border-input bg-card px-3 py-2 text-sm" />
      </div>
      {failed && <StatusMessage tone="warn">{t.research.saveFailed}</StatusMessage>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={!outcome || busy} className={buttonClass("primary", true)}>
          {T.close}
        </button>
        <button type="button" onClick={onDone} className={buttonClass("ghost", true)}>
          {T.cancel}
        </button>
      </div>
    </form>
  );
}

export interface WatchValue {
  direction: Direction;
  reviewBy: string | null;
  checks: DraftCheck[];
}

/** "What to watch": the direction the user expects, a review date and their own conditions. */
export function WatchEditor({ symbol, value, onChange }: { symbol: string; value: WatchValue; onChange: (v: WatchValue) => void }) {
  const { t, lang } = useI18n();
  const T = t.thesis;
  const [adding, setAdding] = useState(false);
  const set = (patch: Partial<WatchValue>) => onChange({ ...value, ...patch });
  return (
    <Panel title={T.more} description={T.watchIntro}>
      {value.checks.length === 0 ? (
        <p className="text-sm text-muted-foreground">{T.none}</p>
      ) : (
        <ul className="mt-4 divide-y divide-line border-y border-line">
          {value.checks.map((c, i) => {
            const text = describeCheck(c, T, lang);
            return (
              <li key={c.id ?? `new-${i}`} className="flex items-center gap-3 py-1.5">
                <span className="flex-1 text-sm">{text}</span>
                <button
                  type="button"
                  onClick={() => set({ checks: value.checks.filter((_, j) => j !== i) })}
                  className="grid h-11 w-11 sm:h-9 sm:w-9 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-panel-2 hover:text-fg"
                  aria-label={fill(T.remove, { c: text })}
                >
                  <CloseIcon size={15} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {adding ? (
        <AddCheck
          symbol={symbol}
          onAdd={(c) => {
            set({ checks: [...value.checks, c] });
            setAdding(false);
          }}
          onCancel={() => setAdding(false)}
        />
      ) : value.checks.length >= CHECK_LIMIT ? (
        <p className="mt-3 text-xs text-muted-foreground">{fill(T.limit, { n: CHECK_LIMIT })}</p>
      ) : (
        <button type="button" className={buttonClass("secondary", true, "mt-3")} onClick={() => setAdding(true)}>
          <PlusIcon size={15} />
          {T.add}
        </button>
      )}
    </Panel>
  );
}

const SELECT = "h-11 sm:h-9 w-full rounded-lg border border-input bg-card px-3 text-sm";

/** A small form for one new condition; nothing is saved until the notebook is. */
function AddCheck({ symbol, onAdd, onCancel }: { symbol: string; onAdd: (c: DraftCheck) => void; onCancel: () => void }) {
  const { t } = useI18n();
  const T = t.thesis;
  const ids = { type: useId(), op: useId(), area: useId(), min: useId(), days: useId(), metric: useId(), keep: useId() };
  const [type, setType] = useState<CheckType>("price");
  const [op, setOp] = useState<"below" | "above">("below");
  const [level, setLevel] = useState<number | null>(null);
  const [pct, setPct] = useState<number | null>(5);
  const [area, setArea] = useState<VerdictKey>("growth");
  const [min, setMin] = useState<"good" | "mid">("mid");
  const [days, setDays] = useState<number>(7);
  const [metric, setMetric] = useState<KpiKey>("revenueGrowth");
  const [keep, setKeep] = useState<"above" | "below">(KPI_KEEP.revenueGrowth);
  const [kpiLevel, setKpiLevel] = useState<number | null>(null);

  const draft: DraftCheck | null =
    type === "price"
      ? level !== null && level > 0
        ? { type, op, value: level }
        : null
      : type === "move"
        ? pct !== null && pct > 0 && pct <= 100
          ? { type, pct }
          : null
        : type === "verdict"
          ? { type, area, min }
          : type === "results"
            ? { type, days }
            : type === "kpi"
              ? kpiLevel !== null && validKpiLevel(metric, kpiLevel)
                ? { type, metric, keep, value: Math.round(kpiLevel * 100) / 100 }
                : null
              : { type: "report" };

  return (
    <div className="mt-4 space-y-3 rounded-lg border border-line p-4">
      <div>
        <label htmlFor={ids.type} className="control-label mb-1.5 block">
          {T.type}
        </label>
        <select id={ids.type} value={type} onChange={(e) => setType(e.target.value as CheckType)} className={SELECT}>
          {(["price", "move", "verdict", "report", "results", "kpi"] as const).map((k) => (
            <option key={k} value={k}>
              {T.types[k]}
            </option>
          ))}
        </select>
      </div>
      {type === "price" && (
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor={ids.op} className="control-label mb-1.5 block">
              {T.opLabel}
            </label>
            <select id={ids.op} value={op} onChange={(e) => setOp(e.target.value as "below" | "above")} className={SELECT}>
              <option value="below">{T.ops.below}</option>
              <option value="above">{T.ops.above}</option>
            </select>
          </div>
          <NumberField label={T.level} value={level} onChange={setLevel} suffix="$" />
        </div>
      )}
      {type === "move" && <NumberField label={T.pct} value={pct} onChange={setPct} suffix="%" digits={1} className="max-w-48" />}
      {type === "verdict" && (
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor={ids.area} className="control-label mb-1.5 block">
              {T.area}
            </label>
            <select id={ids.area} value={area} onChange={(e) => setArea(e.target.value as VerdictKey)} className={SELECT}>
              {VERDICT_KEYS.map((k) => (
                <option key={k} value={k}>
                  {T.areas[k]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor={ids.min} className="control-label mb-1.5 block">
              {T.min}
            </label>
            <select id={ids.min} value={min} onChange={(e) => setMin(e.target.value as "good" | "mid")} className={SELECT}>
              <option value="good">{T.mins.good}</option>
              <option value="mid">{T.mins.mid}</option>
            </select>
          </div>
        </div>
      )}
      {type === "results" && (
        <div className="max-w-48">
          <label htmlFor={ids.days} className="control-label mb-1.5 block">
            {T.days}
          </label>
          <select id={ids.days} value={days} onChange={(e) => setDays(Number(e.target.value))} className={SELECT}>
            {RESULTS_DAYS.map((n) => (
              <option key={n} value={n}>
                {fill(T.daysOpt, { n })}
              </option>
            ))}
          </select>
        </div>
      )}
      {type === "kpi" && (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label htmlFor={ids.metric} className="control-label mb-1.5 block">
                {T.kpi.metric}
              </label>
              <select
                id={ids.metric}
                value={metric}
                onChange={(e) => {
                  const m = e.target.value as KpiKey;
                  setMetric(m);
                  setKeep(KPI_KEEP[m]);
                }}
                className={SELECT}
              >
                {KPI_KEYS.map((k) => (
                  <option key={k} value={k}>
                    {T.kpi.names[k]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor={ids.keep} className="control-label mb-1.5 block">
                {T.kpi.keep}
              </label>
              <select id={ids.keep} value={keep} onChange={(e) => setKeep(e.target.value as "above" | "below")} className={SELECT}>
                <option value="above">{T.kpi.keeps.above}</option>
                <option value="below">{T.kpi.keeps.below}</option>
              </select>
            </div>
            <NumberField label={T.kpi.level} value={kpiLevel} onChange={setKpiLevel} suffix={KPI_UNIT[metric] === "pct" ? "%" : "×"} digits={KPI_DIGITS[KPI_UNIT[metric]]} signed />
          </div>
          <KpiNow symbol={symbol} metric={metric} keep={keep} level={kpiLevel} />
        </>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={!draft} onClick={() => draft && onAdd(draft)} className={buttonClass("secondary", true)}>
          <PlusIcon size={15} />
          {T.add}
        </button>
        <button type="button" onClick={onCancel} className={buttonClass("ghost", true)}>
          {T.cancel}
        </button>
      </div>
    </div>
  );
}

/**
 * The figure as the latest report has it, so a line is set against the real value, and whether
 * that line would already count as crossed.
 */
function KpiNow({ symbol, metric, keep, level }: { symbol: string; metric: KpiKey; keep: "above" | "below"; level: number | null }) {
  const { t, lang } = useI18n();
  const T = t.thesis;
  const { state, retry } = useResource<KpisPayload>(kpisUrl(symbol), { shared: true });
  if (state.status === "error") return <IssueNote issue={state.issue} onRetry={retry} />;
  if (state.status !== "ok") {
    return (
      <p role="status" className="text-xs text-muted-foreground">
        {T.kpi.loading}
      </p>
    );
  }
  const k = state.data.snapshot;
  const r = k?.values[metric];
  const filed = k?.filing?.form && k.filing.filed ? fill(T.kpi.nowFrom, { f: k.filing.form, d: fmtDate(k.filing.filed, lang) }) : null;
  return (
    <div className="space-y-1 text-xs text-muted-foreground">
      {!k || !r ? null : r.value === null ? (
        <p>{fill(T.kpi.gapNow, { why: T.kpi.gaps[r.gap] })}</p>
      ) : (
        <p className="num">
          <span className="font-medium text-fg">{fill(T.kpi.now, { r: kpiValueText(metric, r.value, lang), p: kpiPeriodText(k.basis, k.label, T) })}</span>
          {filed && ` · ${filed}`}
        </p>
      )}
      {k && r?.value !== null && r?.value !== undefined && level !== null && validKpiLevel(metric, level) && kpiBroken(r.value, keep, level) && (
        <p className="text-warn">{fill(T.alerts.kpi[keep], { m: T.kpi.names[metric], r: kpiValueText(metric, r.value, lang), p: kpiPeriodText(k.basis, k.label, T), l: kpiValueText(metric, level, lang) })}</p>
      )}
      <p>{T.kpi.hint}</p>
    </div>
  );
}

/** What happened to the thesis, newest first: when it started, each alert, closing and reopening. */
export function ThesisHistory({ symbol, note }: { symbol: string; note: ResearchNote }) {
  const { t, lang } = useI18n();
  const T = t.thesis;
  const { state } = useThesis(symbol);
  const history = state.status === "ok" ? state.data.history : state.status === "loading" ? (state.previous?.data.history ?? []) : [];
  type Row = { at: string; text: string; tone?: "risk" | "attention" | "good" | "muted" };
  const rows: Row[] = [];
  for (const e of note.log) {
    if (e.kind === "split") rows.push({ at: e.at, text: fill(T.events.split, { r: splitRatioText(e.ratio, T) }), tone: "attention" });
    if (e.kind !== "status") continue;
    const at = e.price !== null ? ` · ${fill(T.atPrice, { p: fmtPrice(e.price, lang) })}` : "";
    const text = e.to === "closed" ? fill(T.events.closed, { o: e.outcome ? T.outcomes[e.outcome] : "" }) : T.events[e.to];
    rows.push({ at: e.at, text: text + at });
  }
  // Closing a thesis ends its alerts; they didn't stop being true, so that isn't listed.
  const closings = note.log.filter((e) => e.kind === "status" && e.to === "closed").map((e) => e.at);
  const endedByClosing = (a: StoredAlert) => !!a.clearedAt && closings.some((c) => c >= a.firedAt && c <= a.clearedAt!);
  for (const a of history) {
    rows.push({ at: a.firedAt, text: alertText(a, T, lang), tone: a.tone });
    if (a.clearedAt && !endedByClosing(a)) rows.push({ at: a.clearedAt, text: `${T.events.cleared}: ${alertText(a, T, lang)}`, tone: "muted" });
  }
  if (rows.length === 0) return null;
  rows.sort((a, b) => b.at.localeCompare(a.at));
  return (
    <Panel title={T.history}>
      <ol className="divide-y divide-line border-y border-line">
        {rows.slice(0, 60).map((r, i) => (
          <li key={`${r.at}-${i}`} className="flex items-start gap-3 py-2.5">
            <time dateTime={r.at} className="num w-28 shrink-0 pt-0.5 text-xs text-muted-foreground">
              {fmtAsOf(r.at, lang)}
            </time>
            <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${r.tone === "risk" ? "bg-down" : r.tone === "good" ? "bg-up" : r.tone === "attention" ? "bg-warn" : "bg-line-strong"}`} aria-hidden="true" />
            <p className={`min-w-0 flex-1 text-sm num ${r.tone === "muted" ? "text-muted-foreground" : ""}`}>{r.text}</p>
          </li>
        ))}
      </ol>
    </Panel>
  );
}

/** "What you expect" and the review date, at the top of the plan. */
export function PlanControls({ direction, reviewBy, onChange }: { direction: Direction; reviewBy: string | null; onChange: (v: { direction?: Direction; reviewBy?: string | null }) => void }) {
  const { t } = useI18n();
  const T = t.thesis;
  const dateId = useId();
  return (
    <div className="mb-4 flex flex-wrap items-end gap-4">
      <div>
        <p className="control-label mb-1.5">{T.direction}</p>
        <Segmented label={T.direction} value={direction} onChange={(d) => onChange({ direction: d })} options={(["up", "down"] as const).map((d) => ({ value: d, label: T.directions[d] }))} />
      </div>
      <div>
        <label htmlFor={dateId} className="control-label mb-1.5 block">
          {T.reviewBy}
        </label>
        <input id={dateId} type="date" value={reviewBy ?? ""} onChange={(e) => onChange({ reviewBy: e.target.value || null })} className="h-11 sm:h-9 rounded-lg border border-input bg-card px-3 text-sm" />
      </div>
    </div>
  );
}

/** One sentence per level: how far it is from the price and what will raise its alert; a warning when it would fire at once. */
export function PlanPreview({ plan, price }: { plan: { direction: Direction; fairValue: number | null; stop: number | null; target: number | null }; price: number | null }) {
  const { t, lang } = useI18n();
  const T = t.thesis;
  const R = t.research;
  const any = plan.fairValue !== null || plan.stop !== null || plan.target !== null;
  if (!any) return null;
  if (!price) return <p className="mt-4 text-sm text-muted-foreground">{T.preview.noPrice}</p>;
  const items = previewPlan(plan, price);
  const pct = (v: number) => fill(v < 0 ? T.preview.below : T.preview.above, { p: `${fmtNum(Math.abs(v) * 100, lang, 1)}%` });
  return (
    <ul className="mt-4 space-y-2 text-sm" aria-live="polite" data-testid="plan-preview">
      {items.map((i) =>
        i.trigger === "now" ? (
          <li key={i.kind} className="flex items-start gap-2 rounded-lg bg-warn-bg px-3 py-2 text-warn">
            <AlertIcon size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>
              <span className="font-medium num">
                {R[i.kind]} {fmtPrice(i.level, lang)}
              </span>
              {" · "}
              {(i.kind === "stop" ? T.preview.stopNow : T.preview.targetNow)[plan.direction]}
            </span>
          </li>
        ) : (
          <li key={i.kind} className="flex items-start gap-2">
            <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${i.kind === "stop" ? "bg-down" : i.kind === "target" ? "bg-up" : "bg-info"}`} aria-hidden="true" />
            <span>
              <span className="font-medium num">
                {R[i.kind]} {fmtPrice(i.level, lang)}
              </span>
              <span className="text-muted-foreground num"> · {pct(i.pct)}</span>: {T.preview[i.trigger]}.
            </span>
          </li>
        ),
      )}
    </ul>
  );
}
