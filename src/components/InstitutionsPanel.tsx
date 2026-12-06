"use client";

// A company's institutional holders from the SEC's Form 13F data sets: the latest quarter loaded,
// how many managers hold it and how many shares they report, what changed from the quarter before,
// and the largest holders. The quarter and its 45-day lag come first: these are old by design.
import type { InstitutionsAnswer, InstitutionsReport } from "@/lib/institutionsData";
import { fmtBig, fmtDate, fmtFixed, fmtNum, fmtSignedPct } from "@/lib/format";
import { fill, useI18n } from "@/lib/i18n";
import { useResource } from "@/lib/useResource";
import { IssueNote, Skeleton, SourceNote } from "./ui";
import { Stat, StatList } from "./ui/stat";
import { DataTable, RowHeader, Td, Th } from "./ui/table";

type Lang = "es" | "en";
const signedInt = (v: number, lang: Lang) => (v === 0 ? "0" : `${v > 0 ? "+" : "−"}${fmtNum(Math.abs(v), lang, 0)}`);
const signedBig = (v: number) => (v === 0 ? "0" : `${v > 0 ? "+" : "−"}${fmtBig(Math.abs(v))}`);

export default function InstitutionsPanel({ symbol }: { symbol: string }) {
  const { t } = useI18n();
  const I = t.institutions;
  const { state, retry } = useResource<InstitutionsAnswer>(`/api/sec/institutions/${encodeURIComponent(symbol)}`);

  let body: React.ReactNode;
  if (state.status === "loading") body = <Loading />;
  else if (state.status === "error") body = <IssueNote issue={state.issue} onRetry={retry} />;
  else if (state.data.kind === "none")
    body = (
      <div className="max-w-[68ch] space-y-2 text-ui leading-relaxed" data-testid="inst-none">
        <p>{fill(I.none[state.data.why], { s: symbol })}</p>
        {state.data.newer && <Newer period={state.data.newer.period} />}
      </div>
    );
  else body = <Report r={state.data} />;

  return (
    <section aria-labelledby="inst-title" className="space-y-6" data-testid="institutions">
      <h2 id="inst-title" className="section-title">
        {I.title}
      </h2>
      {body}
    </section>
  );
}

function Loading() {
  return (
    <div aria-busy="true" className="space-y-6" data-testid="inst-loading">
      <Skeleton className="h-4 w-full max-w-[60ch]" />
      <div className="grid grid-cols-2 gap-x-6 gap-y-6 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i}>
            <Skeleton className="h-4 w-24" />
            <Skeleton className="mt-2 h-7 w-20" />
          </div>
        ))}
      </div>
      <Skeleton className="h-72 w-full" />
    </div>
  );
}

function Newer({ period }: { period: string }) {
  const { t, lang } = useI18n();
  return (
    <p role="note" className="max-w-[68ch] rounded-lg bg-warn-bg px-4 py-3 text-ui leading-relaxed" data-testid="inst-newer">
      {fill(t.institutions.newer, { d: fmtDate(period, lang) })}
    </p>
  );
}

function Report({ r }: { r: InstitutionsReport }) {
  const { t, lang } = useI18n();
  const I = t.institutions;
  const o = r.ownership;
  const q = r.quarter;
  const prev = "missing" in r.previous ? null : r.previous.period;
  const prevDate = fmtDate(r.previous.period, lang);
  const vs = (c: string) => fill(I.vs, { c, d: prevDate });
  const sharesChange = o.previous && o.previous.shares > 0 ? o.shares / o.previous.shares - 1 : null;

  return (
    <div className="space-y-8">
      <div className="max-w-[68ch] space-y-2 text-ui leading-relaxed">
        <p data-testid="inst-quarter">
          {fill(q.publishedAt ? I.quarter : I.quarterNoDate, {
            d: fmtDate(q.period, lang),
            due: fmtDate(q.due, lang),
            from: fmtDate(q.receivedFrom, lang),
            to: fmtDate(q.receivedTo, lang),
            pub: q.publishedAt ? fmtDate(q.publishedAt, lang) : "",
          })}
        </p>
        {r.newer && <Newer period={r.newer.period} />}
        {!prev && (
          <p className="text-muted-foreground" data-testid="inst-no-previous">
            {fill(I.previousMissing, { d: prevDate })}
          </p>
        )}
      </div>

      <StatList className="grid-cols-2 gap-x-6 gap-y-6 lg:grid-cols-4" data-testid="inst-stats">
        <Stat
          label={I.stats.holders}
          value={<span data-testid="inst-holders">{fmtNum(o.holders, lang, 0)}</span>}
          change={o.previous ? vs(signedInt(o.holders - o.previous.holders, lang)) : undefined}
          meta={o.started !== null && o.exited !== null ? fill(I.stats.flows, { started: fmtNum(o.started, lang, 0), exited: fmtNum(o.exited, lang, 0) }) : undefined}
        />
        <Stat
          label={I.stats.shares}
          value={<span data-testid="inst-shares">{fmtBig(o.shares)}</span>}
          change={o.previous && sharesChange !== null ? vs(`${fmtSignedPct(sharesChange, lang)} (${signedBig(o.shares - o.previous.shares)})`) : undefined}
        />
        <Stat label={I.stats.value} value={`$${fmtBig(o.value)}`} meta={I.stats.valueMeta} />
        <Stat
          label={I.stats.added}
          value={o.more !== null ? <span data-testid="inst-added">{fmtNum(o.more, lang, 0)}</span> : null}
          meta={o.more !== null && o.fewer !== null ? fill(I.stats.addedMeta, { n: fmtNum(o.fewer, lang, 0) }) : fill(I.previousMissing, { d: prevDate })}
        />
      </StatList>

      <div className="space-y-3">
        <h3 className="text-sm font-semibold" id="inst-top">
          {fill(I.table.title, { n: o.top.length })}
        </h3>
        <DataTable label={fill(I.table.title, { n: o.top.length })} bleed="page" minWidth="40rem">
          <thead>
            <tr>
              <Th pin>{I.table.manager}</Th>
              <Th num>{I.table.shares}</Th>
              <Th num>{I.table.part}</Th>
              <Th num>{prev ? fill(I.table.change, { d: prevDate }) : I.table.changeNone}</Th>
              <Th num>{I.table.value}</Th>
            </tr>
          </thead>
          <tbody data-testid="inst-top">
            {o.top.map((h) => {
              const was = h.previous;
              const change =
                was === null ? "—" : was === 0 ? I.table.new : h.shares === was ? I.table.same : `${signedBig(h.shares - was)} (${fmtSignedPct(h.shares / was - 1, lang)})`;
              return (
                <tr key={h.cik}>
                  <RowHeader pin className="min-w-[8.5rem] max-w-[10rem] sm:max-w-[20rem]">
                    {h.name || `CIK ${h.cik}`}
                  </RowHeader>
                  <Td num>{fmtNum(h.shares, lang, 0)}</Td>
                  <Td num>{fmtFixed(h.part * 100, lang, 1)}%</Td>
                  <Td num>{change}</Td>
                  <Td num>${fmtBig(h.value)}</Td>
                </tr>
              );
            })}
          </tbody>
        </DataTable>
      </div>

      <SourceNote
        source={fill(I.source, { file: q.file, cusip: r.cusip })}
        asOf={r.loadedAt}
        how={
          <>
            <p>{I.how.who}</p>
            <p>{I.how.counted}</p>
            <p>{I.how.missing}</p>
            <p>{I.how.cusip}</p>
          </>
        }
      />
    </div>
  );
}
