"use client";

// Everything a company filed, by what happened: a quarter's results are one row with the press
// release and the 10-Q, and a month of insider forms is another.
// Primary action: open a report beside the page. Hierarchy: what happened and when; its
// documents; the filters. Left out: form codes as the main label, a column of SEC links per row.
import { useMemo, useState } from "react";
import { EVENT_KINDS, filingEvents, type EventKind } from "@/lib/filingEvents";
import { fmtDate } from "@/lib/format";
import { fill, useI18n } from "@/lib/i18n";
import { shown as shownData } from "@/lib/resource";
import EventRow from "./filings/EventRow";
import { docLabel } from "./filings/labels";
import { useFilings, useFormLabel } from "./filingsHooks";
import { IssueNote, Skeleton, buttonClass } from "./ui";

const PAGE = 60;

/** `onRead` opens a report beside the list; `onTrades` shows what the insiders bought and sold. */
export default function FilingsPanel({ symbol, onRead, onTrades }: { symbol: string; onRead: (name: string) => void; onTrades: () => void }) {
  const { t, lang } = useI18n();
  const T = t.filings;
  const [older, setOlder] = useState(false);
  const { state, retry } = useFilings(symbol, older);
  const current = shownData(state); // stays on screen while older filings load
  const [kind, setKind] = useState<"all" | EventKind>("all");
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState(PAGE);
  const label = useFormLabel();
  const filings = current?.data.filings;

  const events = useMemo(() => (filings ? filingEvents(filings) : []), [filings]);
  const kinds = useMemo(() => EVENT_KINDS.filter((k) => events.some((e) => e.kind === k)), [events]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return events.filter((e) => {
      if (kind !== "all" && e.kind !== kind) return false;
      if (!q) return true;
      return `${T.events[e.kind]} ${e.filings.slice(0, 40).map((f) => `${f.form} ${label(f)} ${docLabel(t, f)} ${f.items.map((i) => T.items[i] ?? i).join(" ")}`).join(" ")}`.toLowerCase().includes(q);
    });
  }, [events, kind, query, label, t, T]);

  const head = (
    <div className="space-y-1">
      <h2 className="section-title">{T.title}</h2>
      <p className="max-w-[68ch] text-ui leading-relaxed text-muted-foreground">{T.intro}</p>
    </div>
  );
  if (state.status === "error")
    return (
      <div className="space-y-4">
        {head}
        <IssueNote issue={state.issue} onRetry={retry} />
      </div>
    );
  if (!current)
    return (
      <div className="space-y-4" aria-busy="true">
        {head}
        <p role="status" className="sr-only">
          {T.loading}
        </p>
        {Array.from({ length: 8 }, (_, i) => (
          <Skeleton key={i} className="h-11 w-full" />
        ))}
      </div>
    );

  const { cik, older: olderInfo } = current.data;
  const loadingOlder = state.status === "loading";
  const chip = (on: boolean) => `h-11 rounded-full border px-3 text-ui font-medium sm:h-8 ${on ? "border-border-strong bg-muted text-foreground" : "border-transparent text-muted-foreground hover:bg-muted hover:text-foreground"}`;
  const pick = (k: "all" | EventKind) => {
    setKind(k);
    setShown(PAGE);
  };

  return (
    <div className="space-y-4" data-testid="filings-list">
      {head}
      <div role="group" aria-label={T.filterLabel} className="-ml-3 flex flex-wrap gap-1">
        {(["all", ...kinds] as const).map((k) => (
          <button key={k} type="button" aria-pressed={kind === k} className={chip(kind === k)} onClick={() => pick(k)}>
            {T.events[k]}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <input
          type="search"
          value={query}
          aria-label={T.search}
          onChange={(e) => {
            setQuery(e.target.value);
            setShown(PAGE);
          }}
          placeholder={T.searchPlaceholder}
          className="h-11 w-72 max-w-full rounded-lg border border-input bg-card px-3 text-base sm:h-9 sm:text-ui"
        />
        <p className="text-xs text-muted-foreground tabular-nums" role="status">
          {fill(T.count, { e: filtered.length, n: filtered.reduce((n, e) => n + e.filings.length, 0) })}
        </p>
      </div>
      {filtered.length === 0 ? (
        <p className="text-ui text-muted-foreground">{T.none}</p>
      ) : (
        <ol className="border-y border-border">
          {filtered.slice(0, shown).map((e) => (
            <EventRow key={e.id} event={e} cik={cik} onRead={onRead} onTrades={onTrades} />
          ))}
        </ol>
      )}
      <div className="flex flex-wrap gap-2">
        {filtered.length > shown && (
          <button type="button" onClick={() => setShown((n) => n + PAGE)} className={buttonClass("secondary", true)}>
            {fill(T.more, { n: filtered.length - shown })}
          </button>
        )}
        {olderInfo.available && !olderInfo.loaded && (
          <button type="button" onClick={() => setOlder(true)} disabled={loadingOlder} aria-busy={loadingOlder} className={buttonClass("secondary", true)}>
            {loadingOlder ? T.loading : fill(T.older, { date: filings!.at(-1) ? fmtDate(filings!.at(-1)!.filed, lang) : "—" })}
          </button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">{T.source}</p>
    </div>
  );
}
