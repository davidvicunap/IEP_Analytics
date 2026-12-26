"use client";

// The filing beside the page: the figure you picked (where it is printed, how it is worked out or the
// sentence that gives it, and every other period of it), a report to read, or, with nothing picked, the latest reports. Beside the page from 1280 px,
// a sheet from the right below that, and from the bottom on phones. What it shows is in the
// address (`line=`, `back=`, `doc=`, `s=`, `at=`), so a link opens it and the next company keeps it.
//
// Primary action: check a figure in its filing. Hierarchy: the figure; its other years; the
// filing it came from. Left out: a second copy of the statement, tabs inside the panel.
import { DeepI18n, fill, useI18n } from "@/lib/i18n";
import { Suspense, useEffect, useMemo } from "react";
import { listsFilings, statementOf, type DeskState } from "@/lib/desk";
import type { DocName } from "@/lib/filingDoc";
import { filingEvents } from "@/lib/filingEvents";
import { isStatementLine } from "@/lib/metricSeries";
import { useMedia } from "@/lib/useMedia";
import dynamic from "next/dynamic";
import EventRow from "../filings/EventRow";
import { useFilings } from "../filingsHooks";
import { ChevronRightIcon, CloseIcon } from "../icons";
import { useDoc } from "../reader/useDoc";
import { Sheet, SheetContent, SheetTitle } from "../ui/sheet";
import { IssueNote, Skeleton } from "../ui";
import { useDesk } from "./DeskContext";
import type { DeskActions } from "./useDeskState";

const wait = () => <Skeleton className="h-64 w-full" />;
const DocReader = dynamic(() => import("../reader/DocReader"), { loading: wait });
const FigureCard = dynamic(() => import("./FigureCard"), { loading: wait });
const LineCard = dynamic(() => import("./LineCard"), { loading: wait });

/** Wide enough for the panel to sit beside the page. */
export const PANEL_BESIDE = "(min-width: 1280px)";

type Props = { symbol: string; state: DeskState; go: DeskActions };

export default function FilingPanel({ symbol, state, go, listOpen, onList }: Props & { /** The list of filings asked for where the panel is a sheet. */ listOpen: boolean; onList: (open: boolean) => void }) {
  const { t } = useI18n();
  const D = t.desk.panel;
  const { panel, setPanel } = useDesk();
  const beside = useMedia(PANEL_BESIDE);
  const phone = useMedia("(max-width: 639px)");
  // The reader and the figure card come once the page has settled, so the first click doesn't wait for them.
  useEffect(() => {
    const id = setTimeout(() => {
      void import("../reader/DocReader");
      void import("./FigureCard");
    }, 1500);
    return () => clearTimeout(id);
  }, []);
  const something = state.line !== null || state.doc !== null;
  const shown = something || (panel && !listsFilings(state));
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
          // The keys scroll the text from the start; Tab goes to the buttons.
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            (e.currentTarget as HTMLElement).querySelector<HTMLElement>("[data-scroller]")?.focus();
          }}
          style={{ "--reader-bar": "var(--popover)" } as React.CSSProperties}
          className={phone ? `gap-0 rounded-t-xl pb-[env(safe-area-inset-bottom)] ${state.doc ? "data-[side=bottom]:h-[92dvh]" : "max-h-[85dvh]"}` : `gap-0 data-[side=right]:max-w-[92vw] data-[side=right]:sm:max-w-[92vw] ${state.doc ? "data-[side=right]:w-[36rem]" : "data-[side=right]:w-[26rem]"}`}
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
      className={`sticky top-[calc(var(--app-header,57px)+3.25rem)] h-[calc(100dvh-var(--app-header,57px)-3.25rem)] shrink-0 border-l border-border max-xl:hidden [&:not([hidden])]:xl:flex [&:not([hidden])]:xl:flex-col ${state.doc ? "w-[29rem] 2xl:w-[36rem]" : "w-[21rem] 2xl:w-[25rem]"}`}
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
  const mode = state.doc ? "doc" : state.line ? "figure" : "list";
  const close = onHide ?? go.close;
  return (
    <>
      <div className="flex h-12 shrink-0 items-center justify-between gap-2 pl-5 pr-2">
        {mode === "list" ? (
          <h2 className="section-title">{D.title}</h2>
        ) : (
          <div className="flex min-w-0 items-center gap-3">
            <button type="button" onClick={go.up} className="link -ml-1 inline-flex min-h-11 shrink-0 items-center gap-1 px-1 text-ui sm:min-h-9">
              <ChevronRightIcon size={14} className="rotate-180" />
              {mode === "doc" && state.line ? D.toFigure : D.toList}
            </button>
            {mode === "doc" && <DocTitle symbol={symbol} name={state.doc!} />}
          </div>
        )}
        {(onHide || mode !== "list") && (
          <button type="button" onClick={close} aria-label={D.hide} title={D.hide} className="grid h-11 w-11 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground sm:h-9 sm:w-9">
            <CloseIcon size={16} />
          </button>
        )}
      </div>
      <div key={`${mode}-${symbol}`} data-scroller tabIndex={-1} className="min-h-0 outline-none flex-1 overflow-y-auto overscroll-contain px-5 pb-8">
        <Suspense fallback={<Skeleton className="h-64 w-full" />}>
          {mode === "doc" ? (
            <DeepI18n>
              <DocReader compact symbol={symbol} name={state.doc!} section={state.section} at={state.at} onSection={go.section} onOpen={go.doc} />
            </DeepI18n>
          ) : mode === "figure" ? (
            <DeepI18n>
              {isStatementLine(state.line!) ? (
                <FigureCard symbol={symbol} line={state.line} back={state.back} per={state.per} statement={statementOf(state.line)} go={go} />
              ) : (
                <LineCard symbol={symbol} line={state.line!} back={state.back} per={state.per} go={go} />
              )}
            </DeepI18n>
          ) : (
            <RecentFilings symbol={symbol} go={go} />
          )}
        </Suspense>
      </div>
    </>
  );
}

/** Which report is open: it stays in sight while you read on. */
function DocTitle({ symbol, name }: { symbol: string; name: DocName }) {
  const { t } = useI18n();
  const { state } = useDoc(symbol, name);
  const kind = state.status === "ok" ? state.data.kind : name.kind;
  const form = state.status === "ok" ? state.data.filing.form : null;
  return <h2 className="section-title min-w-0 truncate">{kind ? t.filings.kindsLong[kind] : form ? (t.filings.forms[form] ?? form) : ""}</h2>;
}

/** What to list beside the page: results, news and the yearly meeting; insider forms and note offerings are in the full list. */
const LISTED = new Set(["results", "news", "meeting", "late"]);
const MAX_LISTED = 12;

/** What the company has filed lately, each report a click from the text. */
function RecentFilings({ symbol, go }: { symbol: string; go: DeskActions }) {
  const { t } = useI18n();
  const { state, retry } = useFilings(symbol);
  const filings = state.status === "ok" ? state.data.filings : null;
  const events = useMemo(() => (filings ? filingEvents(filings).filter((e) => LISTED.has(e.kind)).slice(0, MAX_LISTED) : []), [filings]);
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
  if (events.length === 0) return <p className="text-ui text-muted-foreground">{t.filings.none}</p>;
  return (
    <div>
      <ol>
        {events.map((e) => (
          <EventRow key={e.id} compact event={e} cik={state.data.cik} onRead={go.doc} />
        ))}
      </ol>
      <button type="button" onClick={() => go.tab("filings", "filings")} className="link mt-2 inline-flex min-h-11 items-center text-ui sm:min-h-8">
        {fill(t.desk.panel.all, { n: state.data.filings.length })}
      </button>
      <p className="mt-2 text-xs text-muted-foreground">{t.filings.source}</p>
    </div>
  );
}
