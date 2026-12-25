"use client";

// The overview's first summary: the company's condition, 1–10 within its SEC industry, from its
// filings (lib/condition.ts, /api/sec/condition/[symbol]). Six parts, each opening its evidence:
// every measure against the industry median, and the filing lines the figures came from. Price
// against the company's own history sits apart, below a rule, never blended into the score.
//
// Primary action: read the score and open a part's evidence. Hierarchy: the score and its one
// comparison; the six parts; then the latest change, the price line and the sources. Left out:
// gauges, radar charts, traffic-light colours, a box around each part.
import Link from "next/link";
import { useId, useState } from "react";
import { fill, useI18n } from "@/lib/i18n";
import { fmtAsOf, fmtBig, fmtDate, fmtFixed, fmtPrice } from "@/lib/format";
import { LOWER_BETTER, type ConditionMeasure, type Part } from "@/lib/condition";
import type { ConditionChange, ConditionPayload, MeasureEvidence, PartPayload, SourceLine } from "@/lib/conditionData";
import { fmtMeasure } from "@/lib/conditionFormat";
import type { PricePositionPayload } from "@/lib/pricePosition";
import { useResource } from "@/lib/useResource";
import { ChevronDownIcon, ExternalIcon } from "./icons";
import { DataTable, RowHeader, Td, Th, Tr } from "./ui/table";
import { IssueNote, Panel, Skeleton } from "./ui";

export default function ConditionCard({ symbol }: { symbol: string }) {
  const { t, lang } = useI18n();
  const C = t.condition;
  const { state, retry } = useResource<ConditionPayload>(`/api/sec/condition/${encodeURIComponent(symbol)}`, { shared: true });

  if (state.status === "loading") return <ConditionSkeleton />;
  if (state.status === "error")
    return (
      <Panel bare className="lg:pt-6" title={C.title} id="condition">
        <IssueNote issue={state.issue} onRetry={retry} />
        <PricePosition symbol={symbol} />
      </Panel>
    );

  const d = state.data;
  const groupLine = d.group ? (d.group.name ? fill(C.group, { g: d.group.name, s: d.group.sic }) : fill(C.groupNoName, { s: d.group.sic })) : null;
  const quarters = d.quarters.length ? fill(C.sourceQuarters, { from: d.quarters[0].replace("CY", ""), to: d.quarters.at(-1)!.replace("CY", "") }) : "";
  return (
    <Panel bare className="lg:pt-6" title={C.title} id="condition">
      {d.score !== null ? (
        <div>
          <p className="flex items-baseline gap-1">
            <span className="text-figure font-semibold leading-none tracking-tight tabular-nums" data-testid="condition-score">
              {d.score}
            </span>
            <span className="text-body text-muted-foreground tabular-nums">/10</span>
          </p>
          <p className="mt-2 max-w-[60ch] text-body leading-snug">{fill(C.headline, { p: `${Math.round((d.betterThan ?? 0) * 100)}%`, n: d.scored - 1 })}</p>
          <p className="mt-1 text-xs text-muted-foreground tabular-nums">
            {groupLine}
            {d.rank !== null && ` · ${fill(C.rank, { r: d.rank, n: d.scored })}`}
          </p>
        </div>
      ) : (
        <div>
          <p className="text-body leading-snug">{d.group ? C.noScore.parts : C.noScore.noGroup}</p>
          {groupLine && <p className="mt-1 text-xs text-muted-foreground">{groupLine}</p>}
        </div>
      )}

      <ul className="-mx-2 mt-4 space-y-0.5" aria-label={C.title}>
        {d.parts.map((p) => (
          <PartRow key={p.key} part={p} cik={d.cik} type={d.type} />
        ))}
      </ul>

      {d.change && <ChangeLine change={d.change} />}
      <History yearly={d.history.yearly} />

      <div className="mt-4 border-t border-line pt-4">
        <PricePosition symbol={symbol} />
      </div>

      <p className="mt-4 border-t border-line pt-3 text-xs leading-relaxed text-muted-foreground">
        {fill(C.source, { y: d.end ? fmtDate(d.end, lang) : d.year, q: quarters, d: fmtAsOf(state.fetchedAt, lang) })}{" "}
        <Link href="/methodology#condition" className="link">
          {C.how}
        </Link>
        {" · "}
        <Link href="/methodology#condition-track-record" className="link">
          {C.trackRecord}
        </Link>
        {" · "}
        <Link href={`/compare?a=${encodeURIComponent(symbol)}`} className="link">
          {C.compareWith}
        </Link>
      </p>
    </Panel>
  );
}

/** Ten steps, filled up to the score: the figure beside it says the same, so it is decoration for sighted readers. */
function Meter({ score }: { score: number | null }) {
  return (
    <span className="flex gap-0.5" aria-hidden="true">
      {Array.from({ length: 10 }, (_, i) => (
        <span key={i} className={`h-2 w-1.5 rounded-[1px] ${score !== null && i < score ? "bg-chart-1" : "bg-muted"}`} />
      ))}
    </span>
  );
}

function PartRow({ part, cik, type }: { part: PartPayload; cik: number; type: ConditionPayload["type"] }) {
  const { t } = useI18n();
  const C = t.condition;
  const [open, setOpen] = useState(false);
  const id = useId();
  const name = C.parts[part.key];
  if (!part.applies) {
    return (
      <li className="flex min-h-11 items-center justify-between gap-3 px-2 py-2 text-muted-foreground">
        <span className="text-body">{name}</span>
        <span className="text-xs">{C.doesNotApply}</span>
      </li>
    );
  }
  return (
    <li data-part={part.key}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
        className="group flex w-full min-h-11 items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors hover:bg-muted"
      >
        <span className="min-w-0 flex-1">
          <span className="block text-body leading-snug">{name}</span>
          <span className="block text-xs text-muted-foreground">{C.hints[part.key]}</span>
        </span>
        <Meter score={part.score} />
        <span className="w-12 shrink-0 text-right text-body tabular-nums" data-testid={`condition-part-${part.key}`}>
          {part.score !== null ? (
            <>
              {part.score}
              <span className="text-xs text-muted-foreground">/10</span>
            </>
          ) : (
            <span className="text-xs text-muted-foreground">—</span>
          )}
        </span>
        <ChevronDownIcon size={16} className={`shrink-0 text-muted-foreground transition-transform duration-150 ${open ? "rotate-180" : ""}`} />
      </button>
      <span className="sr-only">{part.score === null ? C.notScored : ""}</span>
      {open && (
        <div id={id} className="px-2 pb-4 pt-1">
          <Evidence part={part.key} measures={part.measures} cik={cik} type={type} />
        </div>
      )}
    </li>
  );
}

function measureName(C: ReturnType<typeof useI18n>["t"]["condition"], m: ConditionMeasure, type: ConditionPayload["type"]) {
  return m === "payoutCover" && (type === "bank" || type === "insurance") ? C.payoutCoverBanks : C.measures[m];
}

function Evidence({ part, measures, type }: { part: Part; measures: MeasureEvidence[]; cik: number; type: ConditionPayload["type"] }) {
  const { t, lang } = useI18n();
  const C = t.condition;
  const filings = byFiling(measures.flatMap((m) => m.sources));
  return (
    <div className="space-y-4">
      {/* Three columns fit the overview's narrow column: the median sits under the company's figure. */}
      <DataTable label={fill(C.table.caption, { part: C.parts[part] })} bleed="none" density="compact">
        <thead>
          <tr>
            <Th>{C.table.measure}</Th>
            <Th num>{C.table.value}</Th>
            <Th num>{C.table.score}</Th>
          </tr>
        </thead>
        <tbody>
          {measures.map((m) => (
            <Tr key={m.key}>
              <RowHeader className="whitespace-normal">
                <span className="block">{measureName(C, m.key, type)}</span>
                {LOWER_BETTER.has(m.key) && <span className="block text-2xs text-muted-foreground">{C.lowerBetter}</span>}
              </RowHeader>
              <Td num>
                <span className="block">{fmtMeasure(m.key, m.value, lang)}</span>
                <span className="block text-2xs text-muted-foreground">{fill(C.medianOf, { v: fmtMeasure(m.key, m.median, lang) })}</span>
              </Td>
              <Td num>{m.decile ?? "—"}</Td>
            </Tr>
          ))}
        </tbody>
      </DataTable>
      <div>
        <p className="text-xs font-medium">{C.sources}</p>
        {filings.length ? (
          <ul className="mt-1 space-y-3">
            {filings.map((f) => (
              <li key={f.accn} className="text-xs leading-relaxed">
                <a href={f.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-6 items-center gap-1 link">
                  {f.form && f.filed ? fill(C.filedLine, { form: f.form, filed: fmtDate(f.filed, lang) }) : fill(C.filingLine, { accn: f.accn })}
                  <ExternalIcon size={12} className="shrink-0" />
                </a>
                <ul className="mt-0.5 space-y-0.5 text-muted-foreground">
                  {f.lines.map((s) => (
                    <li key={`${s.concept}-${s.end}-${s.start ?? ""}`} className="flex flex-wrap justify-between gap-x-3">
                      <span className="min-w-0 [overflow-wrap:anywhere]">{s.concept}</span>
                      <span className="tabular-nums">
                        {figure(s, lang)} · {period(C, s, lang)}
                      </span>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-1 text-xs text-muted-foreground">{C.noSources}</p>
        )}
      </div>
    </div>
  );
}

/** The figures grouped by the filing they came from, each figure once (several measures read the same ones). */
function byFiling(lines: SourceLine[]): { accn: string; form: string | null; filed: string | null; url: string; lines: SourceLine[] }[] {
  const out = new Map<string, { accn: string; form: string | null; filed: string | null; url: string; lines: SourceLine[] }>();
  const seen = new Set<string>();
  for (const s of lines) {
    const k = `${s.accn}|${s.concept}|${s.end}|${s.start ?? ""}`;
    if (seen.has(k)) continue;
    seen.add(k);
    const f = out.get(s.accn) ?? { accn: s.accn, form: s.form, filed: s.filed, url: s.url, lines: [] };
    f.lines.push(s);
    out.set(s.accn, f);
  }
  // Newest filing first.
  return [...out.values()].sort((a, b) => (b.filed ?? "").localeCompare(a.filed ?? ""));
}

/** A filing figure in its unit: shares without a dollar sign, per-share amounts in dollars and cents, the rest in dollars. */
function figure(s: SourceLine, lang: "es" | "en"): string {
  if (s.value === null) return "—";
  if (s.input === "dilutedShares") return fmtBig(s.value);
  if (s.input === "eps" || s.input === "epsPrev") return fmtPrice(s.value, lang);
  return `${s.value < 0 ? "−" : ""}$${fmtBig(Math.abs(s.value))}`;
}

function period(C: ReturnType<typeof useI18n>["t"]["condition"], s: SourceLine, lang: "es" | "en") {
  return s.start ? fill(C.periodYear, { a: fmtDate(s.start, lang), b: fmtDate(s.end, lang) }) : fill(C.periodAt, { b: fmtDate(s.end, lang) });
}

function ChangeLine({ change }: { change: ConditionChange }) {
  const { t, lang } = useI18n();
  const C = t.condition;
  const dash = C.change.none;
  const n = (v: number | null) => (v === null ? dash : String(v));
  const dr = change.driver;
  const part = dr ? (C.parts[dr.part as Part] ?? dr.part) : "";
  const base = { from: n(change.from), to: n(change.to), part, a: n(dr?.from ?? null), b: n(dr?.to ?? null) };
  let text: string;
  if (change.kind === "year") text = fill(C.change.year, { ...base, y0: change.fromYear ?? "", y1: (change.fromYear ?? 0) + 1 });
  else if (change.cause === "peers") text = fill(C.change.peers, { ...base, d: change.at ? fmtDate(change.at, lang) : "" });
  else if (change.form && change.filed) text = fill(C.change.filing, { ...base, form: change.form, d: fmtDate(change.filed, lang) });
  else text = fill(C.change.filingNoForm, { ...base, d: change.at ? fmtDate(change.at, lang) : "" });
  const measure = dr?.measure ? fill(C.change.measure, { m: (C.measures as Record<string, string>)[dr.measure] ?? dr.measure, ma: n(dr.mFrom), mb: n(dr.mTo) }) : "";
  return (
    <p className="mt-4 max-w-[60ch] text-xs leading-relaxed" data-testid="condition-change">
      {change.url ? (
        <a href={change.url} target="_blank" rel="noopener noreferrer" className="link">
          {text}
        </a>
      ) : (
        text
      )}
      {measure}.
    </p>
  );
}

function History({ yearly }: { yearly: ConditionPayload["history"]["yearly"] }) {
  const { t } = useI18n();
  const C = t.condition;
  const shown = yearly.filter((y) => y.score !== null);
  if (shown.length < 2) return null;
  return (
    <details className="mt-3 text-xs">
      <summary className="inline-flex min-h-11 cursor-pointer items-center link sm:min-h-8">{C.history}</summary>
      <div className="mt-2">
        <DataTable label={C.historyCaption} bleed="none" density="compact">
          <thead>
            <tr>
              <Th>{C.year}</Th>
              {shown.map((y) => (
                <Th key={y.year} num>
                  {y.year}
                </Th>
              ))}
            </tr>
          </thead>
          <tbody>
            <Tr>
              <RowHeader>{C.score}</RowHeader>
              {shown.map((y) => (
                <Td key={y.year} num>
                  {y.score}
                </Td>
              ))}
            </Tr>
          </tbody>
        </DataTable>
      </div>
    </details>
  );
}

/** Price against the company's own history: its own request, behind the beta gate, so the score never waits for it. */
function PricePosition({ symbol }: { symbol: string }) {
  const { t, lang } = useI18n();
  const C = t.condition.price;
  const G = t.glance;
  const { state, retry } = useResource<PricePositionPayload>(`/api/condition/price/${encodeURIComponent(symbol)}`, { shared: true });
  return (
    <div data-testid="condition-price">
      <p className="flex items-baseline justify-between gap-3">
        <span className="text-body">{C.title}</span>
        {state.status === "ok" && (
          <span className="text-body tabular-nums">
            {state.data.score}
            <span className="text-xs text-muted-foreground">/10</span>
          </span>
        )}
      </p>
      {state.status === "loading" && <Skeleton className="mt-2 h-3 w-3/4" />}
      {state.status === "error" && <IssueNote issue={state.issue} onRetry={retry} className="mt-2" />}
      {state.status === "ok" && (
        <>
          <p className="mt-1 text-xs tabular-nums">
            {fill(C.line, {
              m: G.metrics[state.data.multiple],
              v: fmtFixed(state.data.current, lang, 1),
              med: fmtFixed(state.data.median, lang, 1),
              lo: fmtFixed(state.data.min, lang, 1),
              hi: fmtFixed(state.data.max, lang, 1),
            })}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {C.scale} {fill(C.at, { d: fmtAsOf(state.fetchedAt, lang), n: state.data.months, from: fmtDate(state.data.from, lang) })}
          </p>
        </>
      )}
      <p className="mt-1 max-w-[60ch] text-xs text-muted-foreground">{C.apart}</p>
    </div>
  );
}

/** Shaped like the loaded card (the score, its sentence, six parts, the price line) so nothing below moves. */
export function ConditionSkeleton() {
  const { t } = useI18n();
  return (
    <Panel bare className="lg:pt-6" title={t.condition.title} id="condition">
      <div aria-busy="true">
        <p role="status" className="sr-only">
          {t.condition.loading}
        </p>
        <div aria-hidden="true">
          <Skeleton className="h-10 w-20" />
          <Skeleton className="mt-3 h-4 w-11/12" />
          <Skeleton className="mt-2 h-3 w-1/2" />
          <ul className="mt-4 space-y-0.5">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <li key={i} className="flex min-h-11 items-center gap-3 py-2">
                <span className="flex-1 space-y-1.5">
                  <Skeleton className="h-4 w-1/2" />
                  <Skeleton className="h-3 w-2/3" />
                </span>
                <Skeleton className="h-2 w-20" />
              </li>
            ))}
          </ul>
          <div className="mt-4 border-t border-line pt-4">
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="mt-2 h-3 w-5/6" />
          </div>
        </div>
      </div>
    </Panel>
  );
}
