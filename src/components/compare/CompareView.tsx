"use client";

// Numbers › Side by side: this company's condition score beside another's (lib/condition.ts, one
// request each to /api/sec/condition/[symbol], public SEC data). Each score stays within the
// company's own SEC industry; the page says so rather than pretend two industries share a scale.
//
// Primary action: put another company beside this one. Hierarchy: the two scores; the six parts
// in two columns; each part's measures with their industry medians. Left out: charts, a
// "winner", any blended total.
import Link from "next/link";
import { Fragment, useId, useState } from "react";
import { PARTS, type ConditionMeasure, type Part } from "@/lib/condition";
import type { ConditionPayload, PartPayload } from "@/lib/conditionData";
import { fmtMeasure } from "@/lib/conditionFormat";
import { fmtAsOf, fmtDate } from "@/lib/format";
import { fill, useI18n } from "@/lib/i18n";
import type { Resource } from "@/lib/resource";
import { useResource } from "@/lib/useResource";
import { useDesk } from "../desk/DeskContext";
import { DataTable, RowHeader, Td, Th, Tr } from "../ui/table";
import { buttonClass, IssueNote, Skeleton } from "../ui";

const TICKER = /^[A-Z][A-Z.\-]{0,9}$/;
/** How many of your companies are offered as one-click choices. */
const OFFERED = 8;

export default function CompareView({ symbol, other, onOther }: { symbol: string; other: string | null; onOther: (symbol: string) => void }) {
  const { t } = useI18n();
  const P = t.compare;
  const ready = other !== null && other !== symbol;
  return (
    <div className="space-y-6">
      <div>
        <p className="max-w-[68ch] text-ui leading-relaxed text-muted-foreground">{P.intro}</p>
        <Picker key={`${symbol}|${other ?? ""}`} symbol={symbol} other={other} onOther={onOther} />
      </div>
      {ready ? <Comparison a={symbol} b={other} /> : <p className="text-ui text-muted-foreground">{fill(P.empty, { s: symbol })}</p>}
    </div>
  );
}

/** Your companies as one-click choices, and a field for any other ticker. */
function Picker({ symbol, other, onOther }: { symbol: string; other: string | null; onOther: (symbol: string) => void }) {
  const { t } = useI18n();
  const P = t.compare;
  const { order } = useDesk();
  const offered = order.filter((s) => s !== symbol).slice(0, OFFERED);
  const [text, setText] = useState(other && other !== symbol ? other : "");
  const [error, setError] = useState<string | null>(null);
  const id = useId();
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const s = text.trim().toUpperCase();
    if (!TICKER.test(s)) return setError(P.invalid);
    if (s === symbol) return setError(P.same);
    setError(null);
    onOther(s);
  };
  return (
    <form onSubmit={submit} className="mt-4 flex flex-wrap items-end gap-x-5 gap-y-3" noValidate>
      <div>
        <label htmlFor={id} className="control-label mb-1.5 block">
          {P.with}
        </label>
        <span className="flex gap-2">
          <input
            id={id}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={P.placeholder}
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-err` : undefined}
            className="h-11 w-36 rounded-lg border border-input bg-card px-3 text-sm uppercase placeholder:normal-case placeholder:text-muted-foreground aria-invalid:border-down sm:h-9"
          />
          <button type="submit" className={buttonClass(other ? "secondary" : "primary", true)}>
            {P.go}
          </button>
        </span>
      </div>
      {offered.length > 0 && (
        <div role="group" aria-label={P.yours} className="flex flex-wrap gap-1.5">
          {offered.map((s) => (
            <button key={s} type="button" aria-pressed={s === other} onClick={() => onOther(s)} className="h-11 rounded-md border border-border px-2.5 text-ui font-medium hover:bg-muted aria-pressed:border-foreground aria-pressed:bg-muted sm:h-9">
              {s}
            </button>
          ))}
        </div>
      )}
      <p id={`${id}-err`} role={error ? "alert" : undefined} className={error ? "basis-full text-xs text-down" : "sr-only"}>
        {error ?? ""}
      </p>
    </form>
  );
}

type Res = { state: Resource<ConditionPayload>; retry: () => void };

function Comparison({ a, b }: { a: string; b: string }) {
  const { t, lang } = useI18n();
  const P = t.compare;
  const C = t.condition;
  const ra: Res = useResource<ConditionPayload>(`/api/sec/condition/${encodeURIComponent(a)}`, { shared: true });
  const rb: Res = useResource<ConditionPayload>(`/api/sec/condition/${encodeURIComponent(b)}`, { shared: true });
  const both = [
    { s: a, r: ra },
    { s: b, r: rb },
  ];
  if (both.some((x) => x.r.state.status === "loading"))
    return (
      <div aria-busy="true">
        <p role="status" className="sr-only">
          {C.loading}
        </p>
        <Skeleton className="h-[420px] w-full" />
      </div>
    );

  const data = both.map((x) => (x.r.state.status === "ok" ? x.r.state.data : null));
  const parts = (d: ConditionPayload | null, k: Part): PartPayload | undefined => d?.parts.find((p) => p.key === k);
  // The measures of each part, in order, across both companies (a bank and a manufacturer differ).
  const measuresOf = (k: Part): ConditionMeasure[] => [...new Set(data.flatMap((d) => parts(d, k)?.measures.map((m) => m.key) ?? []))];
  const cell = (d: ConditionPayload | null, k: Part, m: ConditionMeasure) => parts(d, k)?.measures.find((x) => x.key === m);

  return (
    <div className="space-y-4">
      {both.map((x) =>
        x.r.state.status === "error" ? (
          <div key={x.s}>
            <p className="text-ui font-medium">{x.s}</p>
            <IssueNote issue={x.r.state.issue} onRetry={x.r.retry} className="mt-1" />
          </div>
        ) : null,
      )}
      <DataTable label={fill(P.caption, { a, b })} bleed="page">
        <thead>
          <tr>
            <Th pin>
              <span className="sr-only">{C.table.measure}</span>
            </Th>
            {both.map((x) => (
              <Th key={x.s} num>
                <Link href={`/stock/${encodeURIComponent(x.s)}`} className="link" aria-label={fill(P.open, { s: x.s })}>
                  {x.s}
                </Link>
              </Th>
            ))}
          </tr>
        </thead>
        <tbody>
          <Tr>
            <RowHeader pin className="whitespace-normal">{P.score}</RowHeader>
            {data.map((d, i) => (
              <Td key={i} num>
                {d?.score != null ? (
                  <span className="text-xl font-semibold tabular-nums" data-testid={`compare-score-${both[i].s}`}>
                    {d.score}
                    <span className="text-xs font-normal text-muted-foreground">/10</span>
                  </span>
                ) : (
                  <span className="text-muted-foreground">—</span>
                )}
              </Td>
            ))}
          </Tr>
          <Tr>
            <RowHeader pin className="whitespace-normal">{P.industry}</RowHeader>
            {data.map((d, i) => (
              <Td key={i} num className="whitespace-normal text-xs text-muted-foreground">
                {d?.group ? `${d.group.name ?? "SIC"} (${d.group.sic})` : "—"}
              </Td>
            ))}
          </Tr>
          <Tr>
            <RowHeader pin className="whitespace-normal">{P.rank}</RowHeader>
            {data.map((d, i) => (
              <Td key={i} num>
                {d?.rank != null ? fill(C.rank, { r: d.rank, n: d.scored }) : "—"}
              </Td>
            ))}
          </Tr>
          {PARTS.map((k) => (
            <Fragment key={k}>
              <Tr rule="strong">
                <RowHeader pin className="whitespace-normal font-medium">
                  {C.parts[k]}
                </RowHeader>
                {data.map((d, i) => {
                  const p = parts(d, k);
                  return (
                    <Td key={i} num className="font-medium">
                      {!p ? "—" : !p.applies ? <span className="text-xs font-normal text-muted-foreground">{C.doesNotApply}</span> : p.score === null ? "—" : `${p.score}/10`}
                    </Td>
                  );
                })}
              </Tr>
              {measuresOf(k).map((m) => (
                <Tr key={m}>
                  <RowHeader pin className="whitespace-normal pl-4 text-xs text-muted-foreground">
                    {C.measures[m]}
                  </RowHeader>
                  {data.map((d, i) => {
                    const e = cell(d, k, m);
                    return (
                      <Td key={i} num className="text-xs">
                        {e ? (
                          <>
                            <span className="block">{fmtMeasure(m, e.value, lang)}</span>
                            <span className="block text-2xs text-muted-foreground">{fill(P.median, { v: fmtMeasure(m, e.median, lang) })}</span>
                          </>
                        ) : (
                          "—"
                        )}
                      </Td>
                    );
                  })}
                </Tr>
              ))}
            </Fragment>
          ))}
        </tbody>
      </DataTable>
      <p className="text-xs text-muted-foreground">
        {both
          .map((x) => (x.r.state.status === "ok" ? `${x.s}: ${fill(C.source, { y: x.r.state.data.end ? fmtDate(x.r.state.data.end, lang) : x.r.state.data.year, q: "", d: fmtAsOf(x.r.state.fetchedAt, lang) })}` : null))
          .filter(Boolean)
          .join(" ")}{" "}
        <Link href="/methodology#condition" className="link">
          {C.how}
        </Link>
      </p>
    </div>
  );
}
