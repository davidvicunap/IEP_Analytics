"use client";

import { useI18n } from "@/lib/i18n";
import { fmtAsOf } from "@/lib/format";
import { findings } from "@/lib/financialsView";
import { findingText } from "./FinancialHighlights";
import { useFinancials } from "./financialsHooks";
import { ChevronRightIcon } from "./icons";
import { IssueNote, Panel, Skeleton } from "./ui";

const SHOWN = 3;

/**
 * The financials' first three findings in plain words (growth, margin, cash), from the 10-Ks,
 * with the way into the full "Lo esencial". Shown on the overview and in canvas windows.
 */
export default function HighlightsCard({ symbol, onOpen }: { symbol: string; onOpen?: () => void }) {
  const { t, lang } = useI18n();
  const hl = t.fin.hl;
  const { state, retry } = useFinancials(symbol);
  const title = t.stock.views.highlights;

  if (state.status === "loading") return <HighlightsCardSkeleton />;
  if (state.status === "error")
    return (
      <Panel bare className="lg:pt-6" title={title} id="highlights-card">
        <IssueNote issue={state.issue} onRetry={retry} />
      </Panel>
    );

  const found = findings(state.data.annual).slice(0, SHOWN);
  return (
    <Panel bare className="lg:pt-6" title={title} id="highlights-card">
      {found.length === 0 ? (
        <p className="text-sm text-muted-foreground">{hl.noHistory}</p>
      ) : (
        <ul className="space-y-2.5">
          {found.map((f) => (
            <li key={f.kind} className="text-sm leading-relaxed">
              {findingText(f, hl, lang)}
            </li>
          ))}
        </ul>
      )}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <p className="text-2xs text-muted-foreground">
          {hl.source} · <time dateTime={state.fetchedAt}>{fmtAsOf(state.fetchedAt, lang)}</time>
        </p>
        {onOpen && (
          <button type="button" onClick={onOpen} className="link inline-flex min-h-11 items-center gap-0.5 text-ui sm:min-h-0">
            {hl.cardMore}
            <ChevronRightIcon size={14} />
          </button>
        )}
      </div>
    </Panel>
  );
}

/**
 * The card while its figures load, shaped like the loaded card (three findings of two lines and
 * the footer row) so nothing below it moves when they arrive. Also the overview's fallback
 * while the stock tabs' text loads, so it uses only the base dictionary.
 */
export function HighlightsCardSkeleton() {
  const { t } = useI18n();
  return (
    <Panel bare className="lg:pt-6" title={t.stock.views.highlights} id="highlights-card">
      <div aria-busy="true">
        <p role="status" className="sr-only">{t.ux.loading}</p>
        <ul className="space-y-2.5" aria-hidden="true">
          {["w-11/12", "w-10/12", "w-9/12"].map((w) => (
            // Two lines of text-sm leading-relaxed are 46 px: 15 px bars, 4 px above, 8 between, 4 below.
            <li key={w} className="flex flex-col gap-2 py-1">
              <Skeleton className="h-[0.9375rem] w-full" />
              <Skeleton className={`h-[0.9375rem] ${w}`} />
            </li>
          ))}
        </ul>
        <div className="mt-3 flex h-11 items-center sm:h-5" aria-hidden="true">
          <Skeleton className="h-3 w-40" />
        </div>
      </div>
    </Panel>
  );
}
