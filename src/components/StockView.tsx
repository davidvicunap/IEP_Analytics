"use client";

// A company on the desk: one line (name, price, four views), the view, and its filings beside it.
// The address holds everything (lib/desk.ts), so a link, Back and the next company all reopen
// the same place. The frame around it (your companies, keys, swipes) is desk/Desk.tsx.
//
// Primary action: read a figure and check it. Hierarchy: the view's content; the company's name
// and price; its filings. Left out: the logo and sector line, a second row of tabs, a box
// around each section.
import dynamic from "next/dynamic";
import { Component, Suspense, useEffect, useState } from "react";
import type { StockIdentity } from "@/lib/data";
import { FILING_VIEWS, NUMBER_GROUPS, type FilingView, type NumberView, type Tab } from "@/lib/desk";
import { DeepI18n, useI18n } from "@/lib/i18n";
import type { DataIssue, DataSource, Quote } from "@/lib/types";
import { useRecent } from "@/lib/watchlist";
import ChartView from "./desk/ChartView";
import DeskBar from "./desk/DeskBar";
import FilingPanel from "./desk/FilingPanel";
import { useDeskState } from "./desk/useDeskState";
import { ViewPicker } from "./desk/ViewPicker";
import { Skeleton, StatusMessage } from "./ui";

// Views other than the chart load their code on first visit (then stay mounted).
const loading = () => <Skeleton className="h-96" />;
const About = dynamic(() => import("./desk/About"), { loading });
const RatiosView = dynamic(() => import("./metrics/RatiosView"), { loading });
const SegmentsView = dynamic(() => import("./metrics/SegmentsView"), { loading });
const ValuationPanel = dynamic(() => import("./ValuationPanel"), { loading });
const FinancialStatements = dynamic(() => import("./FinancialStatements"), { loading });
const FinancialHighlights = dynamic(() => import("./FinancialHighlights"), { loading });
const ManagementCard = dynamic(() => import("./management/ManagementCard"), { loading });
const CompareView = dynamic(() => import("./compare/CompareView"), { loading });
const FilingsPanel = dynamic(() => import("./FilingsPanel"), { loading });
const InsidersPanel = dynamic(() => import("./InsidersPanel"), { loading });
const InstitutionsPanel = dynamic(() => import("./InstitutionsPanel"), { loading });
const FilingWatch = dynamic(() => import("./watch/FilingWatch"), { loading });
const ResearchPanel = dynamic(() => import("./research/ResearchPanel"), { loading });

/** A failed section shows a message; the rest of the page keeps working. */
class SectionBoundary extends Component<{ fallback: React.ReactNode; children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    console.error(JSON.stringify({ event: "section_error", message: error instanceof Error ? error.message : String(error) }));
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

/** A view whose text lives in the deep dictionary: waits for it like for its code. */
function Deep({ children }: { children: React.ReactNode }) {
  const { t } = useI18n();
  return (
    <SectionBoundary fallback={<StatusMessage tone="error">{t.errors.section}</StatusMessage>}>
      <Suspense fallback={<Skeleton className="h-96" />}>
        <DeepI18n>{children}</DeepI18n>
      </Suspense>
    </SectionBoundary>
  );
}

/** The ratios used to close this page; they have their own view now. */
function RatiosLink({ onOpen }: { onOpen: () => void }) {
  const { t } = useI18n();
  return (
    <button type="button" onClick={onOpen} className="link mt-6 inline-flex min-h-11 items-center text-ui">
      {t.ratios.open}
    </button>
  );
}

export default function StockView({
  identity,
  quote,
  quoteFetchedAt,
  priceIssue,
  source,
}: {
  identity: StockIdentity;
  quote: Quote | null; // null: no price from any source (see getStockPage)
  quoteFetchedAt: string | null;
  priceIssue: DataIssue | null; // why the live quote failed, when it did
  source: DataSource;
}) {
  const { t } = useI18n();
  const D = t.desk;
  const { state, go } = useDeskState();
  const { tab } = state;
  const symbol = identity.symbol;
  const [listOpen, setListOpen] = useState(false);
  const { record } = useRecent();
  useEffect(() => record(symbol), [symbol, record]);

  // A tab stays mounted once opened, so an unsaved plan or a table's scroll survives a look elsewhere.
  const [visited, setVisited] = useState<Set<Tab>>(() => new Set([tab]));
  useEffect(() => setVisited((v) => (v.has(tab) ? v : new Set(v).add(tab))), [tab]);
  const view = (k: Tab, node: React.ReactNode) =>
    visited.has(k) || tab === k ? (
      <div key={k} data-view={k} hidden={tab !== k}>
        {node}
      </div>
    ) : null;

  const picker = (
    <ViewPicker<NumberView>
      label={D.pickView}
      value={state.numbers}
      onChange={go.view}
      groups={NUMBER_GROUPS.map((g) => ({ label: D.groups[g.key], views: g.views.map((v) => ({ value: v, label: D.numbers[v] })) }))}
    />
  );
  const n = state.numbers;

  return (
    <article aria-labelledby="stock-title">
      <DeskBar identity={identity} quote={quote} quoteFetchedAt={quoteFetchedAt} source={source} state={state} go={go} onList={() => setListOpen(true)} />
      <div className="flex items-start">
        <div className="@container min-w-0 flex-1 px-4 pb-10 pt-0.5 sm:pt-2 md:px-6">
          {view(
            "chart",
            <div className="pt-2">
              <ChartView identity={identity} quote={quote} quoteFetchedAt={quoteFetchedAt} priceIssue={priceIssue} source={source} onResearch={() => go.tab("research")} onRead={go.doc} />
            </div>,
          )}
          {view(
            "numbers",
            n === "income" || n === "balance" || n === "cashflow" ? (
              <Deep>
                <FinancialStatements symbol={symbol} statement={n} title={picker} state={state} go={go} />
              </Deep>
            ) : n === "ratios" ? (
              <Deep>
                <RatiosView symbol={symbol} title={picker} state={state} go={go} />
              </Deep>
            ) : n === "segments" ? (
              <Deep>
                <SegmentsView symbol={symbol} title={picker} state={state} go={go} />
              </Deep>
            ) : (
              <>
                {picker}
                <div className="mt-3">
                  {n === "highlights" ? (
                    <div className="space-y-12">
                      <Deep>
                        <About symbol={symbol} />
                      </Deep>
                      <Deep>
                        <FinancialHighlights symbol={symbol} />
                        <RatiosLink onOpen={() => go.view("ratios")} />
                      </Deep>
                    </div>
                  ) : n === "management" ? (
                    <Deep>
                      <ManagementCard symbol={symbol} onSegments={() => go.view("segments")} />
                    </Deep>
                  ) : n === "compare" ? (
                    <Deep>
                      <CompareView symbol={symbol} other={state.other} onOther={go.other} />
                    </Deep>
                  ) : (
                    <Deep>
                      <ValuationPanel symbol={symbol} view={n} />
                    </Deep>
                  )}
                </div>
              </>
            ),
          )}
          {view(
            "filings",
            <>
              <ViewPicker<FilingView> label={D.pickView} value={state.filings} onChange={go.view} groups={[{ views: FILING_VIEWS.map((v) => ({ value: v, label: D.filings[v] })) }]} />
              <div className="mt-3">
                {state.filings === "watch" ? (
                  <Deep>
                    <FilingWatch symbol={symbol} onRead={go.doc} />
                  </Deep>
                ) : state.filings === "filings" ? (
                  <FilingsPanel symbol={symbol} onRead={go.doc} onTrades={() => go.view("insiders")} />
                ) : state.filings === "insiders" ? (
                  <Deep>
                    <InsidersPanel symbol={symbol} />
                  </Deep>
                ) : (
                  <Deep>
                    <InstitutionsPanel symbol={symbol} />
                  </Deep>
                )}
              </div>
            </>,
          )}
          {view(
            "research",
            <div className="pt-3">
              <ResearchPanel symbol={symbol} price={quote?.price ?? null} />
            </div>,
          )}
        </div>
        <FilingPanel symbol={symbol} state={state} go={go} listOpen={listOpen} onList={setListOpen} />
      </div>
    </article>
  );
}
