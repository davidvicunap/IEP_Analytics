"use client";

import { fill, useI18n } from "@/lib/i18n";
import { fmtAsOf } from "@/lib/format";
import type { ValuationPayload } from "@/lib/valuationData";
import { useResource } from "@/lib/useResource";
import { IssueNote, Panel } from "./ui";
import CompsView from "./valuation/CompsView";
import DcfView from "./valuation/DcfView";
import HistoryView from "./valuation/HistoryView";
import PriceImplies from "./valuation/PriceImplies";

export type View = "comps" | "history" | "dcf";

/** Valuation, one view at a time (Numbers picks it): what the price implies, then comps, the company against its own history, or your DCF. */
export default function ValuationPanel({ symbol, view }: { symbol: string; view: View }) {
  const { t, lang } = useI18n();
  const { state, retry } = useResource<ValuationPayload>(`/api/valuation/${encodeURIComponent(symbol)}`);

  return (
    <div className="space-y-6">
      {state.status === "ok" && <PriceImplies v={state.data} />}

      {view === "comps" && <CompsView symbol={symbol} />}

      {(view === "history" || view === "dcf") &&
        (state.status === "loading" ? (
          <Panel>
            <p role="status" className="text-sm text-muted-foreground">{t.valuation.loading}</p>
            <div className="mt-3 h-64 rounded-lg bg-panel-2 animate-pulse" aria-hidden="true" />
          </Panel>
        ) : state.status === "error" ? (
          <Panel>
            <IssueNote issue={state.issue} onRetry={retry} />
          </Panel>
        ) : view === "dcf" ? (
          <DcfView v={state.data} fetchedAt={state.fetchedAt} symbol={symbol} />
        ) : (
          <HistoryView v={state.data} />
        ))}

      {state.status === "ok" && view === "history" && (
        <p className="text-xs text-muted-foreground">{fill(t.valuation.sources, { time: fmtAsOf(state.data.quoteAt, lang) })}</p>
      )}
    </div>
  );
}
