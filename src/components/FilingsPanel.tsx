"use client";

import { useMemo, useState } from "react";
import { fill, useI18n } from "@/lib/i18n";
import { fmtDate } from "@/lib/format";
import { filingDocUrl, filingIndexUrl, formGroup, xbrlViewerUrl, type FormGroup } from "@/lib/filingsShared";
import { shown as shownData } from "@/lib/resource";
import { IssueNote, Panel } from "./ui";

const PAGE = 100;
const GROUPS: ("all" | FormGroup)[] = ["all", "annual", "quarterly", "current", "proxy", "insiders", "ownership", "registration", "other"];

export { useFilings, useFormLabel } from "./filingsHooks";
import { useFilings, useFormLabel } from "./filingsHooks";
import { DataTable, Td, Th } from "./ui/table";

/** `onRead` opens a 10-K beside the list. */
export default function FilingsPanel({ symbol, onRead }: { symbol: string; onRead: (accn: string) => void }) {
  const { t, lang } = useI18n();
  const [older, setOlder] = useState(false);
  const { state, retry } = useFilings(symbol, older);
  const current = shownData(state); // stays on screen while older filings load
  const [group, setGroup] = useState<"all" | FormGroup>("all");
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState(PAGE);
  const label = useFormLabel();

  const filtered = useMemo(() => {
    if (!current) return [];
    const q = query.trim().toLowerCase();
    return current.data.filings.filter((f) => {
      if (group !== "all" && formGroup(f.form) !== group) return false;
      if (!q) return true;
      const text = `${f.form} ${label(f)} ${f.items.map((i) => t.filings.items[i] ?? i).join(" ")}`.toLowerCase();
      return text.includes(q);
    });
  }, [current, group, query, label, t]);

  if (state.status === "error") {
    return (
      <Panel title={t.filings.title}>
        <IssueNote issue={state.issue} onRetry={retry} />
      </Panel>
    );
  }
  if (!current) {
    return (
      <Panel title={t.filings.title}>
        <p role="status" className="text-sm text-muted-foreground">{t.filings.loading}</p>
        <div className="mt-3 h-64 rounded-lg bg-panel-2 animate-pulse" aria-hidden="true" />
      </Panel>
    );
  }
  const { cik, older: olderInfo } = current.data;
  const loadingOlder = state.status === "loading";
  const visible = filtered.slice(0, shown);
  const chip = (on: boolean) =>
    `h-11 sm:h-8 px-3 rounded-full text-ui font-medium border ${on ? "bg-panel-2 text-fg border-line-strong" : "border-transparent text-muted-foreground hover:text-fg hover:bg-panel-2"}`;

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <h2 className="section-title">{t.filings.title}</h2>
        <p className="text-sm">{t.filings.intro}</p>
      </div>

      <Panel>
        <div role="group" aria-label={t.filings.filterLabel} className="flex flex-wrap gap-2">
          {GROUPS.map((g) => (
            <button key={g} type="button" aria-pressed={group === g} className={chip(group === g)} onClick={() => { setGroup(g); setShown(PAGE); }}>
              {t.filings.groups[g]}
            </button>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <div className="flex flex-col gap-1">
            <label htmlFor="filings-search" className="text-2xs text-muted-foreground">{t.filings.search}</label>
            <input
              id="filings-search"
              value={query}
              onChange={(e) => { setQuery(e.target.value); setShown(PAGE); }}
              placeholder={t.filings.searchPlaceholder}
              className="h-11 w-64 max-w-full rounded-lg border border-input bg-card px-2 text-sm sm:h-9"
            />
          </div>
          <p className="text-xs text-muted-foreground" role="status">{fill(t.filings.count, { n: filtered.length })}</p>
        </div>
      </Panel>

      <Panel>
        {visible.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t.filings.none}</p>
        ) : (
          <DataTable label={t.filings.title} minWidth="44rem">
            <thead>
              <tr>
                <Th>{t.filings.cols.date}</Th>
                <Th>{t.filings.cols.form}</Th>
                <Th>{t.filings.cols.what}</Th>
                <Th>{t.filings.cols.period}</Th>
                <Th num>{t.filings.cols.links}</Th>
              </tr>
            </thead>
            <tbody>
              {visible.map((f) => (
                <tr key={f.accn}>
                  <Td className="whitespace-nowrap">{fmtDate(f.filed, lang)}</Td>
                  <Td>
                    <span className="inline-block rounded bg-panel-2 px-1.5 py-0.5 text-xs font-semibold whitespace-nowrap">{f.form}</span>
                  </Td>
                  <Td>
                    {label(f)}
                    {f.items.length > 0 && (
                      <span className="block text-2xs text-muted-foreground">{f.items.map((i) => t.filings.items[i] ?? i).join(" · ")}</span>
                    )}
                  </Td>
                  <Td className="whitespace-nowrap text-muted-foreground">{f.reportDate ? fmtDate(f.reportDate, lang) : "—"}</Td>
                  <Td num>
                    {f.form === "10-K" && (
                      <>
                        <button type="button" className="link font-medium" onClick={() => onRead(f.accn)} title={t.filings.readTitle}>
                          {t.filings.read}
                        </button>
                        <span className="text-muted-foreground"> · </span>
                      </>
                    )}
                    <a className="link" href={filingDocUrl(cik, f)} target="_blank" rel="noopener noreferrer">{t.filings.doc}</a>
                    <span className="text-muted-foreground"> · </span>
                    <a className="link" href={filingIndexUrl(cik, f.accn)} target="_blank" rel="noopener noreferrer">{t.filings.index}</a>
                    {f.inlineXbrl && (
                      <>
                        <span className="text-muted-foreground"> · </span>
                        <a className="link" href={xbrlViewerUrl(cik, f)} target="_blank" rel="noopener noreferrer" title={t.filings.xbrlTitle}>
                          {t.filings.xbrl}
                        </a>
                      </>
                    )}
                  </Td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          {filtered.length > shown && (
            <button type="button" onClick={() => setShown((n) => n + PAGE)} className="h-11 sm:h-9 px-3.5 rounded-lg text-ui font-medium border border-line bg-panel hover:bg-panel-2">
              {fill(t.filings.more, { n: filtered.length - shown })}
            </button>
          )}
          {olderInfo.available && !olderInfo.loaded && (
            <button
              type="button"
              onClick={() => setOlder(true)}
              disabled={loadingOlder}
              aria-busy={loadingOlder}
              className="h-11 sm:h-9 px-3.5 rounded-lg text-ui font-medium border border-line bg-panel hover:bg-panel-2 disabled:opacity-60"
            >
              {loadingOlder ? t.filings.loading : fill(t.filings.older, { date: olderInfo.from ? fmtDate(olderInfo.from, lang) : "—" })}
            </button>
          )}
        </div>
      </Panel>
      <p className="text-2xs text-muted-foreground">{t.filings.source}</p>
    </div>
  );
}
