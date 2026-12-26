"use client";

// One thing that happened, and the documents it left at the SEC: a quarter's results (the press
// release and the 10-Q), the yearly meeting, a month of insider forms. The full list and the
// panel beside the page use the same row, so a report opens the same way from both.
import { useState } from "react";
import { nameOf, readable } from "@/lib/filingDoc";
import { periodOf, type FilingEvent } from "@/lib/filingEvents";
import { filingDocUrl, filingIndexUrl, type Filing } from "@/lib/filingsShared";
import { fmtDate, fmtMonth } from "@/lib/format";
import { fill, useI18n } from "@/lib/i18n";
import { useFormLabel } from "../filingsHooks";
import { ChevronDownIcon, ExternalIcon, FileTextIcon } from "../icons";
import { docLabel, subjects } from "./labels";

/** More documents than this fold behind a button. */
const SHOWN = 3;

export default function EventRow({ event: e, cik, onRead, onTrades, compact = false }: { event: FilingEvent; cik: number; /** Opens a report beside the page. */ onRead: (name: string) => void; /** Where the insiders' trades are read. */ onTrades?: () => void; compact?: boolean }) {
  const { t, lang } = useI18n();
  const T = t.filings;
  const label = useFormLabel();
  const [open, setOpen] = useState(false);
  const folded = e.kind === "insiders" || e.kind === "offerings" || e.kind === "ownership";
  const lead = e.filings[0];
  const alone = e.filings.length === 1;
  const period = e.kind === "results" ? periodOf(e) : null;

  const title = e.kind === "news" ? subjects(lead, T.items) || label(lead) : folded || e.kind === "results" || e.kind === "meeting" || e.kind === "late" ? T.events[e.kind] : label(lead);
  const detail =
    e.kind === "results"
      ? period
        ? fill(period.annual ? T.yearTo : T.quarterTo, { d: fmtDate(period.end, lang) })
        : T.reportPending
      : folded
        ? alone
          ? label(lead)
          : fill(T.folded, { n: e.filings.length, m: fmtMonth(e.date, lang) })
        : e.kind === "meeting" || e.kind === "news"
          ? null
          : lead.form === title
            ? null
            : lead.form;
  const direct = folded && !alone ? [] : e.filings.slice(0, open ? undefined : SHOWN);
  const more = folded && !alone ? e.filings.length : e.filings.length - SHOWN;

  return (
    <li data-event={e.kind} data-id={e.id} className={`border-t border-border first:border-t-0 ${compact ? "py-3" : "py-3.5 sm:grid sm:grid-cols-[7rem_minmax(0,1fr)_auto] sm:gap-x-4"}`}>
      {!compact && <p className="text-xs leading-6 text-muted-foreground tabular-nums sm:text-ui">{fmtDate(e.date, lang)}</p>}
      <div className="min-w-0">
        <p className="flex items-baseline justify-between gap-3 text-ui font-medium leading-6">
          <span className="min-w-0">{title}</span>
          {compact && <span className="shrink-0 text-xs font-normal text-muted-foreground tabular-nums">{fmtDate(e.date, lang)}</span>}
        </p>
        {detail && <p className="text-xs leading-5 text-muted-foreground">{detail}</p>}
      </div>
      <div className={`flex flex-wrap items-center gap-1.5 ${compact ? "mt-1.5" : "mt-1.5 sm:mt-0 sm:max-w-md sm:justify-end"}`}>
        {direct.map((f) => (
          <Doc key={f.accn} f={f} cik={cik} text={docLabel(t, f)} date={f.filed !== e.date ? fmtDate(f.filed, lang) : null} onRead={onRead} />
        ))}
        {e.kind === "insiders" && onTrades && (
          <button type="button" onClick={onTrades} className="link inline-flex min-h-11 items-center px-1 text-ui sm:min-h-8">
            {T.seeTrades}
          </button>
        )}
        {more > 0 && (!compact || !folded) && (
          <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="inline-flex min-h-11 items-center gap-1 rounded-md px-2 text-ui text-muted-foreground hover:bg-muted hover:text-foreground sm:min-h-8">
            {open ? T.fewer : fill(folded ? T.showAll : T.moreHere, { n: more })}
            <ChevronDownIcon size={13} className={open ? "rotate-180" : ""} />
          </button>
        )}
      </div>
      {folded && !alone && open && (
        <ul className="mt-2 sm:col-span-2 sm:col-start-2">
          {e.filings.map((f) => (
            <li key={f.accn} className="flex items-baseline gap-3 border-t border-border py-1.5 text-ui">
              <span className="w-24 shrink-0 text-xs text-muted-foreground tabular-nums">{fmtDate(f.filed, lang)}</span>
              <a href={filingDocUrl(cik, f)} target="_blank" rel="noopener noreferrer" className="link inline-flex min-h-11 min-w-0 items-center gap-1 sm:min-h-6">
                {label(f)} ({f.form})
                <ExternalIcon size={12} className="shrink-0" />
              </a>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

/** A document of the event: opens beside the page when the reader can show it, at the SEC when it can't. */
function Doc({ f, cik, text, date, onRead }: { f: Filing; cik: number; text: string; date: string | null; onRead: (name: string) => void }) {
  const { t } = useI18n();
  const cls = "inline-flex min-h-11 items-center gap-1.5 rounded-md border border-border-strong bg-card px-2.5 text-ui font-medium hover:bg-muted sm:min-h-8";
  const inside = (
    <>
      {text}
      {date && <span className="text-xs font-normal text-muted-foreground tabular-nums">{date}</span>}
    </>
  );
  if (readable(f))
    return (
      <button type="button" onClick={() => onRead(nameOf(f))} className={cls} data-form={f.form}>
        <FileTextIcon size={13} className="text-muted-foreground" />
        {inside}
      </button>
    );
  return (
    <a href={f.primaryDocument ? filingDocUrl(cik, f) : filingIndexUrl(cik, f.accn)} target="_blank" rel="noopener noreferrer" className={cls} aria-label={fill(t.filings.openAtSec, { f: text })} data-form={f.form}>
      {inside}
      <ExternalIcon size={12} className="text-muted-foreground" />
    </a>
  );
}
