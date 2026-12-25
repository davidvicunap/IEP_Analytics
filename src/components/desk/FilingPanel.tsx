"use client";

// The filing beside the page: the figure you picked (where it comes from and every other year of
// it), a 10-K to read, or, with nothing picked, the latest reports. Beside the page from 1280 px,
// a sheet from the right below that, and from the bottom on phones. What it shows is in the
// address (`line=`, `back=`, `doc=`), so a link opens it and the next company keeps it.
//
// Primary action: check a figure in its filing. Hierarchy: the figure; its other years; the
// filing it came from. Left out: a second copy of the statement, tabs inside the panel.
import { DeepI18n, fill, useI18n } from "@/lib/i18n";
import { Suspense } from "react";
import { LATEST_10K, statementOf, type DeskState } from "@/lib/desk";
import { fmtDate } from "@/lib/format";
import { filingDocUrl, formGroup, type FilingsPayload } from "@/lib/filingsShared";
import { useMedia } from "@/lib/useMedia";
import { useSearchParams } from "next/navigation";
import { useFilings, useFormLabel } from "../filingsHooks";
import { ChevronRightIcon, CloseIcon, ExternalIcon } from "../icons";
import { Report, sectionOf } from "../reader/ReportReader";
import { Sheet, SheetContent, SheetTitle } from "../ui/sheet";
import { IssueNote, Skeleton } from "../ui";
import { useDesk } from "./DeskContext";
import FigureCard from "./FigureCard";
import type { DeskActions } from "./useDeskState";

/** Wide enough for the panel to sit beside the page. */
export const PANEL_BESIDE = "(min-width: 1280px)";

type Props = { symbol: string; state: DeskState; go: DeskActions };

export default function FilingPanel({ symbol, state, go, listOpen, onList }: Props & { /** The list of filings asked for where the panel is a sheet. */ listOpen: boolean; onList: (open: boolean) => void }) {
  const { t } = useI18n();
  const D = t.desk.panel;
  const { panel, setPanel } = useDesk();
  const beside = useMedia(PANEL_BESIDE);
  const phone = useMedia("(max-width: 639px)");
  const something = state.line !== null || state.doc !== null;
  const shown = panel || something;
  const body = <PanelBody symbol={symbol} state={state} go={go} />;

  if (beside === false)
    return (
      <Sheet
        open={something || listOpen}
        onOpenChange={(open) => {
          if (open) return;
          if (something) go.close();
          onList(false);
        }}
      >
        <SheetContent
          side={phone ? "bottom" : "right"}
          aria-describedby={undefined}
          data-testid="filing-panel"
          className={phone ? "max-h-[85dvh] gap-0 rounded-t-xl pb-[env(safe-area-inset-bottom)]" : "w-[26rem] max-w-[90vw] gap-0 sm:max-w-none"}
        >
          <SheetTitle className="sr-only">{D.title}</SheetTitle>
          {body}
        </SheetContent>
      </Sheet>
    );
  // On the server and the first client render nobody knows the width: CSS keeps the column's
  // place on wide screens and hides it below, and its content waits a moment.
  return (
    <aside
      aria-label={D.title}
      data-testid="filing-panel"
      hidden={!shown}
      className="sticky top-[calc(var(--app-header,57px)+3.25rem)] h-[calc(100dvh-var(--app-header,57px)-3.25rem)] w-[21rem] shrink-0 border-l border-border max-xl:hidden 2xl:w-[25rem] [&:not([hidden])]:xl:flex [&:not([hidden])]:xl:flex-col"
    >
      {beside === null ? (
        <div className="space-y-3 p-5" aria-hidden="true">
          <Skeleton className="h-5 w-32" />
          <Skeleton className="h-40 w-full" />
        </div>
      ) : (
        shown && <PanelBody symbol={symbol} state={state} go={go} onHide={() => { if (something) go.close(); setPanel(false); }} />
      )}
    </aside>
  );
}

function PanelBody({ symbol, state, go, onHide }: Props & { onHide?: () => void }) {
  const { t } = useI18n();
  const D = t.desk.panel;
  const s = useSearchParams().get("s");
  const mode = state.doc ? "doc" : state.line ? "figure" : "list";
  const close = onHide ?? go.close;
  return (
    <>
      <div className="flex h-12 shrink-0 items-center justify-between gap-2 pl-5 pr-2">
        {mode === "list" ? (
          <h2 className="section-title">{D.title}</h2>
        ) : (
          <button type="button" onClick={go.up} className="link -ml-1 inline-flex min-h-11 items-center gap-1 px-1 text-ui sm:min-h-9">
            <ChevronRightIcon size={14} className="rotate-180" />
            {mode === "doc" && state.line ? D.toFigure : D.toList}
          </button>
        )}
        {(onHide || mode !== "list") && (
          <button type="button" onClick={close} aria-label={D.hide} title={D.hide} className="grid h-11 w-11 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground sm:h-9 sm:w-9">
            <CloseIcon size={16} />
          </button>
        )}
      </div>
      <div key={`${mode}-${symbol}-${state.doc ?? ""}`} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-8">
        <Suspense fallback={<Skeleton className="h-64 w-full" />}>
          {mode === "doc" ? (
            <DeepI18n>
              <Report compact symbol={symbol} section={sectionOf(s)} accn={state.doc === LATEST_10K ? null : state.doc} onSection={go.section} onReport={(a) => go.doc(a)} />
            </DeepI18n>
          ) : mode === "figure" ? (
            <DeepI18n>
              <FigureCard symbol={symbol} line={state.line!} back={state.back} per={state.per} statement={statementOf(state.line!)} go={go} />
            </DeepI18n>
          ) : (
            <RecentFilings symbol={symbol} go={go} />
          )}
        </Suspense>
      </div>
    </>
  );
}

/** Reports, news and the yearly proxy; other parties' letters to shareholders are in the full list. */
const listed = (form: string) => ["annual", "quarterly", "current"].includes(formGroup(form)) || form === "DEF 14A";
const MAX_LISTED = 14;

/** What the company has filed lately: 10-Ks open here, the rest at the SEC. */
function RecentFilings({ symbol, go }: { symbol: string; go: DeskActions }) {
  const { t, lang } = useI18n();
  const D = t.desk.panel;
  const label = useFormLabel();
  const { state, retry } = useFilings(symbol);
  if (state.status === "loading")
    return (
      <div aria-busy="true">
        <p role="status" className="sr-only">
          {t.filings.loading}
        </p>
        {Array.from({ length: 7 }, (_, i) => (
          <Skeleton key={i} className="mb-4 h-9 w-full" />
        ))}
      </div>
    );
  if (state.status === "error") return <IssueNote issue={state.issue} onRetry={retry} />;
  const d: FilingsPayload = state.data;
  const list = d.filings.filter((f) => listed(f.form)).slice(0, MAX_LISTED);
  if (list.length === 0) return <p className="text-sm text-muted-foreground">{t.filings.none}</p>;
  const row = "-mx-2 flex w-[calc(100%+1rem)] items-baseline justify-between gap-3 rounded-lg px-2 py-2 text-left hover:bg-muted";
  return (
    <div>
      <ul>
        {list.map((f) => {
          const items = f.items.map((i) => t.filings.items[i]).filter(Boolean);
          const text = (
            <>
              <span className="min-w-0">
                <span className="block text-ui font-medium">
                  {f.form}
                  <span className="font-normal text-muted-foreground"> · {fmtDate(f.filed, lang)}</span>
                </span>
                <span className="block truncate text-xs text-muted-foreground">{items.length ? items.join(" · ") : label(f)}</span>
              </span>
              {f.form === "10-K" ? <ChevronRightIcon size={14} className="shrink-0 self-center text-muted-foreground" /> : <ExternalIcon size={13} className="shrink-0 self-center text-muted-foreground" />}
            </>
          );
          return (
            <li key={f.accn} className="border-t border-border first:border-t-0">
              {f.form === "10-K" ? (
                <button type="button" onClick={() => go.doc(f.accn)} className={row} title={t.filings.readTitle}>
                  {text}
                </button>
              ) : (
                <a href={filingDocUrl(d.cik, f)} target="_blank" rel="noopener noreferrer" className={row}>
                  {text}
                </a>
              )}
            </li>
          );
        })}
      </ul>
      <button type="button" onClick={() => go.tab("filings", "filings")} className="link mt-3 inline-flex min-h-11 items-center text-ui sm:min-h-8">
        {fill(D.all, { n: d.filings.length })}
      </button>
      <p className="mt-2 text-xs text-muted-foreground">{t.filings.source}</p>
    </div>
  );
}
