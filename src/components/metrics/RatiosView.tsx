"use client";

// Numbers › Ratios: every ratio of the catalogue (lib/metrics.ts) that fits the company, period by
// period, with the industry's median and where the company stands beside its latest year. The same
// formulas and the same comparison as the condition score, so one ratio never has two values.
//
// Primary action: chart a ratio. Hierarchy: the latest year; the years before it; the industry.
// Left out: a verdict or traffic light per ratio (the score does that job, with its reasons), and
// each ratio's explanation inside the table: it opens with the figure.
import { useMemo } from "react";
import type { DeskState } from "@/lib/desk";
import { fmtDate } from "@/lib/format";
import { fill, useI18n } from "@/lib/i18n";
import { fmtLine } from "@/lib/metricFormat";
import { DERIVED_KEYS, METRICS, METRIC_GROUPS, unitOf, type DerivedKey } from "@/lib/metrics";
import { isMetric, metricIn, usable } from "@/lib/metricSeries";
import type { RatiosPayload } from "@/lib/ratiosData";
import type { RatioNote } from "@/lib/ratios";
import { backOf, shownColumns, statementColumns } from "@/lib/statementColumns";
import { useResource } from "@/lib/useResource";
import type { DeskActions } from "../desk/useDeskState";
import { useFinancials } from "../financialsHooks";
import { IssueNote, Skeleton, SourceNote } from "../ui";
import { Td, Th } from "../ui/table";
import ChartAbove from "./ChartAbove";
import Controls from "./Controls";
import LinesTable, { type LineRow } from "./LinesTable";
import { useMetricOptions } from "./options";
import { shortName } from "./useLines";

/** Where a company stands on each ratio among its SEC industry: shared by the table and a figure's card. */
export const useIndustry = (symbol: string | null) => useResource<RatiosPayload>(symbol && `/api/sec/ratios/${encodeURIComponent(symbol)}`, { shared: true });

export default function RatiosView({ symbol, title, state: desk, go }: { symbol: string; title: React.ReactNode; state: DeskState; go: DeskActions }) {
  const { t, lang } = useI18n();
  const R = t.ratios;
  const { per, years } = desk;
  const { state, retry } = useFinancials(symbol);
  const industry = useIndustry(symbol);
  // Ratios are read as they are; a share of revenue or a change of a ratio says little.
  const reading = useMemo(() => ({ per, years, mode: "values" as const }), [per, years]);
  const options = useMetricOptions(state.status === "ok" ? state.data : null, { ...desk, mode: "values" });
  const fin = state.status === "ok" ? state.data : null;
  const cols = useMemo(() => (fin ? statementColumns(fin, per) : null), [fin, per]);

  const head = (
    <div className="flex min-h-11 items-center justify-between gap-x-3 sm:min-h-9">
      {title}
      <Controls per={per} years={years} mode="values" modes={false} go={go} />
    </div>
  );
  if (state.status === "error")
    return (
      <div>
        {head}
        <IssueNote className="mt-4" issue={state.issue} onRetry={retry} />
      </div>
    );
  if (!fin || !cols)
    return (
      <div aria-busy="true">
        {head}
        <p role="status" className="sr-only">
          {R.loading}
        </p>
        <Skeleton className="mt-3 h-6 w-full" />
        {Array.from({ length: 14 }, (_, i) => (
          <div key={i} className="flex h-9 items-center justify-between border-t border-border">
            <Skeleton className="h-3.5 w-40" />
            <Skeleton className="h-3.5 w-1/2" />
          </div>
        ))}
      </div>
    );

  const columns = shownColumns(cols, per, years);
  const ind = industry.state.status === "ok" ? industry.state.data : null;
  const annual = per === "annual";
  const fits = (k: DerivedKey) => usable(k, fin.type, "annual");
  const left = DERIVED_KEYS.filter((k) => !fits(k));
  const needYear = DERIVED_KEYS.filter((k) => fits(k) && !usable(k, fin.type, per));
  const names = (ks: readonly DerivedKey[]) => new Intl.ListFormat(lang === "es" ? "es" : "en", { type: "conjunction" }).format(ks.map((k) => shortName(R.names[k])));

  const groups = METRIC_GROUPS.map((g) => ({
    key: g,
    label: R.groups[g],
    rows: DERIVED_KEYS.filter((k) => METRICS[k].group === g && usable(k, fin.type, per)).flatMap((k): LineRow[] => {
      const cells = columns.map((c) => {
        const value = metricIn(c, k, "values");
        return { value, text: fmtLine(k, value, unitOf(k), "values", lang), back: backOf(cols, c) };
      });
      if (!cells.some((c) => c.value !== null)) return [];
      const note: RatioNote | undefined = annual ? (ind?.notes as Partial<Record<DerivedKey, RatioNote>> | undefined)?.[k] : undefined;
      // Two revenue totals: the company is left out of comparisons on revenue, as others like it are.
      const i = note === "revenueAmbiguous" ? undefined : ind?.industry[k];
      return [
        {
          key: k,
          id: k,
          name: R.names[k],
          sub: note && <span className="text-warn">{R.notes[note]}</span>,
          cells,
          after: annual && (
            <>
              <Td num className="pl-6 text-muted-foreground">
                {i ? fmtLine(k, i.median, unitOf(k), "values", lang) : "—"}
              </Td>
              <Td num className="whitespace-nowrap pl-4 text-muted-foreground">
                {i ? fill(R.higherValue, { p: i.percentile, n: i.n }) : "—"}
              </Td>
            </>
          ),
        },
      ];
    }),
  })).filter((g) => g.rows.length > 0);

  const type = R.types[fin.type];
  const against = !annual
    ? R.byYear
    : industry.state.status === "error"
      ? R.noIndustry
      : !ind
        ? null
        : !ind.sic
          ? R.noSic
          : !ind.group
            ? R.noSector
            : fill(R.against, { i: ind.sicDescription ?? "", n: ind.group.size, sic: ind.group.sic });

  return (
    <div data-testid="ratios-view">
      {head}
      {desk.chart && <ChartAbove symbol={symbol} ask={desk.chart} reading={reading} options={options} go={go} />}
      {(type || against) && <p className="mt-2 max-w-[80ch] text-ui text-muted-foreground">{[type && `${type}.`, against].filter(Boolean).join(" ")}</p>}
      <div className="mt-1">
        <LinesTable
          caption={fill(R.table, { s: symbol })}
          corner={<span className="sr-only">{t.fin.lineItem}</span>}
          periods={columns.map((c) => ({ key: `${c.kind}-${c.period.end}`, label: c.period.label, title: fmtDate(c.period.end, lang), tint: c === cols.ttm }))}
          after={
            annual && (
              <>
                <Th num className="pl-6 font-medium">
                  {R.median}
                </Th>
                <Th num className="pl-4 font-medium">
                  {R.higher}
                </Th>
              </>
            )
          }
          afterCount={annual ? 2 : 0}
          groups={groups}
          picked={desk.line && !desk.doc && isMetric(desk.line) ? { line: desk.line, back: desk.back } : null}
          onPick={go.figure}
          charted={desk.chart?.line ?? null}
          onChart={go.chart}
        />
      </div>
      <SourceNote
        className="mt-4"
        source={R.source}
        asOf={state.status === "ok" ? state.fetchedAt : undefined}
        how={
          <>
            <dl className="space-y-2">
              {DERIVED_KEYS.filter(fits).map((k) => (
                <div key={k}>
                  <dt className="font-medium text-foreground">{R.names[k]}</dt>
                  <dd>
                    {R.what[k]} = {R.formulas[k]}
                  </dd>
                </div>
              ))}
            </dl>
            <p>{R.method}</p>
          </>
        }
      />
      <div className="mt-2 max-w-[80ch] space-y-1 text-2xs leading-relaxed text-muted-foreground">
        <p>{R.pickNote}</p>
        {needYear.length > 0 && <p>{fill(R.needYear, { list: names(needYear) })}</p>}
        {left.length > 0 && <p>{fill(R.notApplicable, { list: names(left) })}</p>}
      </div>
    </div>
  );
}
