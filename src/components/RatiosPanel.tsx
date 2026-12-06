"use client";

import { fill, useI18n } from "@/lib/i18n";
import { fmtNum } from "@/lib/format";
import type { RatioGroup, RatioKey } from "@/lib/ratios";
import type { RatioRow, RatiosPayload } from "@/lib/ratiosData";
import type { Level } from "@/lib/scoring";
import { useResource } from "@/lib/useResource";
import { IssueNote, LevelBadge, Panel, SourceNote } from "./ui";
import { DataTable, RowHeader, Td, Th, Tr } from "./ui/table";

const GROUPS: RatioGroup[] = ["profitability", "returns", "health", "growth"];
type Lang = "es" | "en";

function fmtRatio(key: RatioKey, v: number | null | undefined, lang: Lang): string {
  if (v === null || v === undefined) return "—";
  if (key === "debtToEquity") return `${fmtNum(v, lang, 2)}x`;
  return `${fmtNum(v * 100, lang, 1)}%`;
}

/** Traffic light from where the value sits, turned around for "lower is better" ratios. */
export function ratioLevel(r: Pick<RatioRow, "better" | "sector" | "own">): Level | null {
  const p = r.sector?.percentile ?? r.own?.percentile;
  if (p === undefined) return null;
  const q = r.better === "higher" ? p : 100 - p;
  return q >= 67 ? "good" : q <= 33 ? "bad" : "ok";
}

export default function RatiosPanel({ symbol }: { symbol: string }) {
  const { t, lang } = useI18n();
  const { state, retry } = useResource<RatiosPayload>(`/api/sec/ratios/${encodeURIComponent(symbol)}`);

  if (state.status === "loading") {
    return (
      <Panel title={t.ratios.title}>
        <p role="status" className="text-sm text-muted-foreground">{t.ratios.loading}</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2" aria-hidden="true">
          {[0, 1, 2, 3].map((i) => <div key={i} className="h-36 rounded-lg bg-panel-2 animate-pulse" />)}
        </div>
      </Panel>
    );
  }
  if (state.status === "error") {
    return (
      <Panel title={t.ratios.title}>
        <IssueNote issue={state.issue} onRetry={retry} />
      </Panel>
    );
  }

  const d = state.data;
  const notApplicable = d.ratios.filter((r) => !r.applicable).map((r) => t.ratios.names[r.key]);
  const typeLabel = t.ratios.types[d.businessType];

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <h2 className="section-title">{t.ratios.title}</h2>
        <p className="text-sm">
          {d.sicDescription ? (
            <>
              {t.ratios.industry}: <span className="font-medium">{d.sicDescription}</span>
              <span className="text-muted-foreground"> · SIC {d.sic}</span>
            </>
          ) : (
            <span className="text-muted-foreground">{t.ratios.noSic}</span>
          )}
          {typeLabel && <span className="ml-2 rounded-md bg-panel-2 text-muted-foreground px-1.5 py-0.5 text-2xs font-medium">{typeLabel}</span>}
        </p>
        {d.period && <p className="text-xs text-muted-foreground">{d.period.label}</p>}
      </div>

      <RatiosTable payload={d} lang={lang} />

      <SourceNote
        source={t.ratios.source}
        asOf={state.fetchedAt}
        how={
          <>
            <dl className="space-y-2">
              {d.ratios
                .filter((r) => r.applicable)
                .map((r) => (
                  <div key={r.key}>
                    <dt className="font-medium text-fg">{t.ratios.names[r.key]}</dt>
                    <dd>
                      {t.ratios.what[r.key]} = {t.ratios.formulas[r.key]}
                    </dd>
                  </div>
                ))}
            </dl>
            {notApplicable.length > 0 && <p className="pt-1">{fill(t.ratios.notApplicable, { list: notApplicable.join(", ") })}</p>}
            {d.peersYear && <p>{fill(t.ratios.method, { year: d.peersYear })}</p>}
          </>
        }
      />
    </div>
  );
}

/**
 * Every ratio in one table: the company's figure, the industry's median and where the company
 * stands among those companies, and the same against its own last 10 years. Grouped by section;
 * each figure's yearly values open in place.
 */
function RatiosTable({ payload: d, lang }: { payload: RatiosPayload; lang: Lang }) {
  const { t } = useI18n();
  const R = t.ratios;
  const C = R.cols;
  return (
    <DataTable label={R.title} bleed="page" fit>
      <thead>
        <tr>
          <Th pin>{C.metric}</Th>
          <Th num>{C.value}</Th>
          <Th num>{C.industry}</Th>
          <Th>{C.standing}</Th>
          <Th>{C.history}</Th>
        </tr>
      </thead>
      {GROUPS.map((g) => {
        const rows = d.ratios.filter((r) => r.group === g && r.applicable);
        if (rows.length === 0) return null;
        return (
          <tbody key={g}>
            <Tr rule="strong">
              <Th scope="colgroup" colSpan={5} pin className="pt-4 pb-1.5 font-semibold">
                {R.groups[g]}
              </Th>
            </Tr>
            {rows.map((r) => {
              // No standing on a figure the SEC data itself disagrees about.
              const ambiguous = r.note === "revenueAmbiguous";
              const level = r.value === null || ambiguous ? null : ratioLevel(r);
              return (
                <tr key={r.key} data-ratio={r.key}>
                  <RowHeader pin className="font-normal">
                    {/* Narrow on phones so the company's figure shows beside it; the rest scrolls. */}
                    <div className="max-w-[9.5rem] sm:max-w-none">
                      <span className="font-medium">{R.names[r.key]}</span>
                      {r.note && <span className="block max-w-[28ch] text-xs text-warn">{R.notes[r.note]}</span>}
                      <History r={r} lang={lang} />
                    </div>
                  </RowHeader>
                  <Td num className={`font-semibold ${r.value !== null && r.value < 0 ? "text-down" : ""}`}>
                    {r.value === null ? <span className="font-normal text-muted-foreground" title={R.noValue}>—</span> : fmtRatio(r.key, r.value, lang)}
                  </Td>
                  <Td num>{r.sector && !ambiguous ? fmtRatio(r.key, r.sector.median, lang) : "—"}</Td>
                  <Td>
                    {r.value !== null && r.sector && !ambiguous ? (
                      <>
                        <span className="flex items-center gap-2 whitespace-nowrap">
                          {fill(R.higherThan, { p: r.sector.percentile })}
                          {level && <LevelBadge level={level} />}
                        </span>
                        <span className="block text-xs text-muted-foreground">
                          {fill(R.ofCompanies, { n: r.sector.n, sic: `${r.sector.sicPrefix}${"x".repeat(4 - r.sector.sicPrefix.length)}` })}
                        </span>
                      </>
                    ) : (
                      <span className="block max-w-[26ch] text-xs text-muted-foreground">{r.value === null ? R.noValue : d.sic ? R.noSector : R.noSic}</span>
                    )}
                  </Td>
                  <Td>
                    {r.value !== null && r.own ? (
                      <>
                        <span className="block whitespace-nowrap">{fill(R.ownMedian, { m: fmtRatio(r.key, r.own.median, lang) })}</span>
                        <span className="block text-xs text-muted-foreground">{fill(R.ownHigher, { p: r.own.percentile })}</span>
                      </>
                    ) : (
                      <span className="block max-w-[24ch] text-xs text-muted-foreground">{r.value === null ? "—" : R.shortHistory}</span>
                    )}
                  </Td>
                </tr>
              );
            })}
          </tbody>
        );
      })}
    </DataTable>
  );
}

function History({ r, lang }: { r: RatioRow; lang: Lang }) {
  const { t } = useI18n();
  const points = r.history.filter((h) => h.value !== null);
  if (points.length < 2) return null;
  return (
    <details className="text-xs">
      <summary className="cursor-pointer select-none link inline-flex min-h-11 items-center font-normal sm:min-h-6">{t.ratios.seeHistory}</summary>
      <table className="num mt-1 w-full">
        <caption className="sr-only">{t.ratios.names[r.key]}</caption>
        <thead>
          <tr className="text-muted-foreground">
            <th scope="col" className="text-left font-normal">{t.ratios.year}</th>
            <th scope="col" className="text-right font-normal">{t.ratios.names[r.key]}</th>
          </tr>
        </thead>
        <tbody>
          {r.history.map((h) => (
            <tr key={h.label}>
              <td>{h.label}</td>
              <td className={`text-right ${h.value !== null && h.value < 0 ? "text-down" : ""}`}>{fmtRatio(r.key, h.value, lang)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}
