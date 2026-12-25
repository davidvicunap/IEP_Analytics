"use client";

// The admin funnel (/stats): people, activity and each step of the path the product is built on.
import { fill, useI18n } from "@/lib/i18n";
import { fmtNum } from "@/lib/format";
import { DESK_TASKS, FUNNEL_STEPS, PATH_STEPS, type Funnel } from "@/lib/funnel";
import { EXPECTED_FAILURES, type ErrorCount, type FailureCount } from "@/lib/errorReports";
import type { ProviderUsage } from "@/lib/quota";
import { EmptyState, Panel, StatusMessage } from "./ui";
import { DataTable, RowHeader, Td, Th } from "./ui/table";
import { Stat, StatList } from "./ui/stat";

export type ErrorsToday = { failures: FailureCount[]; errors: ErrorCount[] };

export default function StatsView({ data, fmp, errors }: { data: Funnel | null; fmp: ProviderUsage | null; errors: ErrorsToday | null }) {
  const { t, lang } = useI18n();
  const S = t.stats;
  const pct = (a: number, b: number) => (b > 0 ? `${fmtNum((a / b) * 100, lang, 0)}%` : "—");
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div>
        <h1 className="page-title">{S.title}</h1>
        <p className="mt-1 text-body text-muted-foreground">{S.intro}</p>
      </div>
      <Usage fmp={fmp} />
      <Errors today={errors} />
      {!data ? (
        <StatusMessage tone="warn">{S.unavailable}</StatusMessage>
      ) : data.people === 0 ? (
        <Panel>
          <EmptyState title={S.title}>{S.none}</EmptyState>
        </Panel>
      ) : (
        <>
          <Panel>
            <StatList className="grid-cols-3 gap-4" data-testid="stats-people">
              {(
                [
                  [S.people, data.people],
                  [S.active7, data.active7],
                  [S.active30, data.active30],
                ] as const
              ).map(([k, v]) => (
                <Stat key={k} label={k} value={v} />
              ))}
            </StatList>
          </Panel>
          <Panel title={S.funnel} id="funnel">
            <ol className="space-y-3" data-testid="stats-funnel">
              {FUNNEL_STEPS.map((k, i) => {
                const n = data.steps[k];
                const prev = i === 0 ? data.people : data.steps[FUNNEL_STEPS[i - 1]];
                return (
                  <li key={k}>
                    <div className="flex items-baseline justify-between gap-3 text-sm">
                      <span>{S.steps[k]}</span>
                      <span className="num font-semibold">{n}</span>
                    </div>
                    <div className="mt-1 h-2 rounded-full bg-panel-2" aria-hidden="true">
                      <div className="h-2 rounded-full bg-chart-1" style={{ width: `${data.people ? (n / data.people) * 100 : 0}%` }} />
                    </div>
                    {i > 0 && <p className="mt-0.5 text-xs text-muted-foreground">{fill(S.ofPrev, { p: pct(n, prev) })}</p>}
                  </li>
                );
              })}
            </ol>
          </Panel>
          <Panel title={S.path} id="path" description={S.pathNote}>
            <ol className="space-y-3" data-testid="stats-path">
              {PATH_STEPS.map((k, i) => {
                const n = data.path[k];
                const prev = i === 0 ? data.people : data.path[PATH_STEPS[i - 1]];
                return (
                  <li key={k}>
                    <div className="flex items-baseline justify-between gap-3 text-sm">
                      <span>{S.pathSteps[k]}</span>
                      <span className="num font-semibold">{n}</span>
                    </div>
                    <div className="mt-1 h-2 rounded-full bg-panel-2" aria-hidden="true">
                      <div className="h-2 rounded-full bg-chart-1" style={{ width: `${data.people ? (n / data.people) * 100 : 0}%` }} />
                    </div>
                    {i > 0 && <p className="mt-0.5 text-xs text-muted-foreground">{fill(S.ofPrev, { p: pct(n, prev) })}</p>}
                  </li>
                );
              })}
            </ol>
          </Panel>
          <Panel title={S.desk} id="desk" description={S.deskNote}>
            <StatList className="gap-4 sm:grid-cols-3" data-testid="stats-desk">
              {DESK_TASKS.map((k) => (
                <Stat key={k} label={S.deskTasks[k]} value={data.desk[k].times} meta={fill(data.desk[k].people === 1 ? S.byPerson : S.byPeople, { n: data.desk[k].people })} />
              ))}
            </StatList>
          </Panel>
          <Panel title={S.week2} id="week2">
            <p className="num text-2xl font-semibold">{fill(S.week2Value, { r: data.week2.returned, e: data.week2.eligible })}</p>
            <p className="mt-1 text-xs text-muted-foreground">{S.week2Note}</p>
          </Panel>
        </>
      )}
    </div>
  );
}

/** Today's FMP calls against the plan's daily limit, and which endpoints spent them. */
function Usage({ fmp }: { fmp: ProviderUsage | null }) {
  const { t, lang } = useI18n();
  const U = t.stats.usage;
  return (
    <Panel title={U.title} id="fmp-usage">
      {!fmp ? (
        <p className="text-sm text-muted-foreground">{U.unavailable}</p>
      ) : (
        <>
          <p className="num text-sm" data-testid="fmp-calls">
            {fill(U.line, { n: fmtNum(fmp.calls, lang, 0), l: fmtNum(fmp.limit, lang, 0) })}
          </p>
          {fmp.byEndpoint.length === 0 ? (
            <p className="mt-2 text-sm text-muted-foreground">{U.none}</p>
          ) : (
            <DataTable label={U.byEndpoint} bleed="none" density="compact" className="mt-3 max-w-md">
              <thead>
                <tr>
                  <Th>{U.endpoint}</Th>
                  <Th num>{U.calls}</Th>
                </tr>
              </thead>
              <tbody>
                {fmp.byEndpoint.map((e) => (
                  <tr key={e.endpoint}>
                    <RowHeader className="font-mono font-normal">{e.endpoint}</RowHeader>
                    <Td num>{fmtNum(e.calls, lang, 0)}</Td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
          )}
          <p className="mt-2 text-xs text-muted-foreground">{U.note}</p>
        </>
      )}
    </Panel>
  );
}

function Errors({ today }: { today: ErrorsToday | null }) {
  const { t, lang } = useI18n();
  const E = t.stats.errors;
  return (
    <Panel title={E.title} id="errors">
      {!today ? (
        <p className="text-sm text-muted-foreground">{E.unavailable}</p>
      ) : (
        <>
          <h3 className="text-sm font-semibold">{E.failures}</h3>
          {today.failures.length === 0 ? (
            <p className="mt-1 text-sm text-muted-foreground">{E.noFailures}</p>
          ) : (
            <DataTable label={E.failures} bleed="none" density="compact" className="mt-2">
              <thead>
                <tr>
                  <Th>{E.provider}</Th>
                  <Th>{E.endpoint}</Th>
                  <Th>{E.kind}</Th>
                  <Th num>{E.count}</Th>
                </tr>
              </thead>
              <tbody>
                {today.failures.map((f) => (
                  <tr key={`${f.provider}|${f.endpoint}|${f.kind}`} data-testid="failure-row">
                    <RowHeader>{f.provider === "fmp" ? "FMP" : "SEC"}</RowHeader>
                    <Td className="font-mono">{f.endpoint}</Td>
                    <Td className="font-mono">
                      {f.kind}
                      {EXPECTED_FAILURES.has(f.kind) && <span className="ml-1.5 font-sans text-muted-foreground">({E.expected})</span>}
                    </Td>
                    <Td num>{fmtNum(f.count, lang, 0)}</Td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
          )}
          <h3 className="mt-5 text-sm font-semibold">{E.app}</h3>
          {today.errors.length === 0 ? (
            <p className="mt-1 text-sm text-muted-foreground">{E.noErrors}</p>
          ) : (
            <DataTable label={E.app} bleed="none" density="compact" className="mt-2">
              <thead>
                <tr>
                  <Th>{E.where}</Th>
                  <Th>{E.what}</Th>
                  <Th num>{E.count}</Th>
                </tr>
              </thead>
              <tbody>
                {today.errors.map((e) => (
                  <tr key={JSON.stringify(e)} data-testid="error-row">
                    <RowHeader className="font-normal">
                      <span className="block font-medium">{E.sides[e.side]}</span>
                      <span className="block font-mono text-xs">{e.route}</span>
                      <span className="block text-xs text-muted-foreground">{E.kinds[e.kind]}</span>
                    </RowHeader>
                    <Td className="whitespace-normal">
                      <span className="block">
                        {e.name}: {e.message}
                      </span>
                      {e.frame && <span className="block break-all font-mono text-xs text-muted-foreground">{e.frame}</span>}
                    </Td>
                    <Td num>{fmtNum(e.count, lang, 0)}</Td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
          )}
          <p className="mt-2 text-xs text-muted-foreground">{E.note}</p>
        </>
      )}
    </Panel>
  );
}
