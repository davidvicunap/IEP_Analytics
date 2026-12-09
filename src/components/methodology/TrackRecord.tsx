"use client";

// The condition score's track record on the methodology page: how companies with each score
// fared the next year on the fundamentals (lib/condition.ts trackRecord, /api/sec/condition/track-record).
import { fmtAsOf, fmtFixed } from "@/lib/format";
import { fill, useI18n } from "@/lib/i18n";
import type { TrackRecordPayload } from "@/lib/conditionData";
import { useResource } from "@/lib/useResource";
import { DataTable, RowHeader, Td, Th, Tr } from "../ui/table";
import { IssueNote, Skeleton } from "../ui";

export default function TrackRecord() {
  const { t, lang } = useI18n();
  const T = t.trackRecord;
  const { state, retry } = useResource<TrackRecordPayload>("/api/sec/condition/track-record", { shared: true });
  if (state.status === "loading")
    return (
      <div aria-busy="true">
        <p role="status" className="sr-only">
          {T.loading}
        </p>
        <Skeleton className="h-72 w-full" />
      </div>
    );
  if (state.status === "error") return <IssueNote issue={state.issue} onRetry={retry} />;
  const d = state.data;
  const pct = (v: number | null, sign = false) => (v === null ? "—" : `${fmtFixed(v * 100, lang, 1, sign)}${sign ? " pp" : "%"}`);
  const growth = (v: number | null) => (v === null ? "—" : `${fmtFixed(v * 100, lang, 1, true)}%`);
  const low = d.buckets.find((b) => b.score === 1);
  const high = d.buckets.find((b) => b.score === 10);
  const summary =
    low?.revenueGrowth != null && high?.revenueGrowth != null && low.loss != null && high.loss != null
      ? fill(T.summary, { g1: growth(low.revenueGrowth), g10: growth(high.revenueGrowth), l1: pct(low.loss), l10: pct(high.loss) })
      : null;
  if (!d.years.length) return <p className="text-ui text-muted-foreground">{T.none}</p>;
  return (
    <div className="space-y-2">
      {summary && <p className="text-body leading-7">{summary}</p>}
      <DataTable label={fill(T.caption, { from: d.years[0], to: d.years.at(-1)! })} bleed="page" density="compact">
        <thead>
          <tr>
            <Th>{T.cols.score}</Th>
            <Th num>{T.cols.companies}</Th>
            <Th num>{T.cols.growth}</Th>
            <Th num>{T.cols.loss}</Th>
            <Th num>{T.cols.margin}</Th>
          </tr>
        </thead>
        <tbody>
          {d.buckets.map((b) => (
            <Tr key={b.score}>
              <RowHeader>{b.score}</RowHeader>
              <Td num>{b.companies}</Td>
              <Td num>{growth(b.revenueGrowth)}</Td>
              <Td num>{pct(b.loss)}</Td>
              <Td num>{pct(b.marginChange, true)}</Td>
            </Tr>
          ))}
        </tbody>
      </DataTable>
      <p className="text-xs text-muted-foreground">
        {fill(T.source, { from: d.years[0], to: d.years.at(-1)!, n: d.companies, d: fmtAsOf(state.fetchedAt, lang) })}
      </p>
    </div>
  );
}
