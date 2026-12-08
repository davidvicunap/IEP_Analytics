"use client";

// The overview's one summary of the company: "At a glance", five plain lines (quality, growth,
// profitability, debt, valuation), each with the figure behind it and the yardstick it's measured
// against (lib/verdict.ts). Every line opens the tab with the detail. It replaces the overview's
// highlights card; Financials › Highlights keeps the findings from the 10-Ks in full.
import Link from "next/link";
import { fill, useI18n } from "@/lib/i18n";
import { fmtAsOf, fmtDate } from "@/lib/format";
import type { VerdictKey, VerdictPoint } from "@/lib/verdict";
import type { VerdictPayload } from "@/lib/verdictData";
import { useResource } from "@/lib/useResource";
import { ChevronRightIcon } from "./icons";
import { Mark, verdictEvidence } from "./research/VerdictText";
import { IssueNote, Panel, Skeleton } from "./ui";

type Tab = "business" | "valuation";
// Quality, growth, profitability and debt open the financials' highlights (findings, tests and
// ratios); valuation its own history.
const DETAIL: Record<VerdictKey, { tab: Tab; view: string }> = {
  quality: { tab: "business", view: "highlights" },
  growth: { tab: "business", view: "highlights" },
  profitability: { tab: "business", view: "highlights" },
  debt: { tab: "business", view: "highlights" },
  valuation: { tab: "valuation", view: "history" },
};
const BUSINESS: VerdictKey[] = ["quality", "growth", "profitability", "debt"];

export default function AtAGlance({ symbol, onOpen }: { symbol: string; onOpen: (tab: Tab, view?: string) => void }) {
  const { t, lang } = useI18n();
  const G = t.glance;
  const { state, retry } = useResource<VerdictPayload>(`/api/verdict/${encodeURIComponent(symbol)}`, { shared: true });

  if (state.status === "loading") return <AtAGlanceSkeleton />;
  if (state.status === "error")
    return (
      <Panel bare className="lg:pt-6" title={G.title} id="glance">
        <IssueNote issue={state.issue} onRetry={retry} />
      </Panel>
    );

  const v = state.data;
  // A part that couldn't be read says why; the rest is only missing for want of data.
  const why = (k: VerdictKey) => (k === "valuation" ? v.issues.valuation : v.issues.business);
  const unexplained = v.missing.filter((k) => !why(k));
  const explained = (["business", "valuation"] as const).flatMap((part) => {
    const issue = v.issues[part];
    const keys = v.missing.filter((k) => (part === "valuation" ? k === "valuation" : BUSINESS.includes(k)));
    return issue && keys.length ? [{ part, issue, keys }] : [];
  });
  return (
    <Panel bare className="lg:pt-6" title={G.title} id="glance">
      {v.points.length > 0 && (
        <ul className="-mx-2 space-y-0.5">
          {v.points.map((p: VerdictPoint) => (
            <li key={p.key}>
              <button
                type="button"
                onClick={() => onOpen(DETAIL[p.key].tab, DETAIL[p.key].view)}
                data-level={p.level}
                className="group flex w-full min-h-11 items-start gap-3 rounded-lg px-2 py-2 text-left transition-colors hover:bg-muted"
              >
                <Mark level={p.level} />
                <span className="min-w-0 flex-1">
                  <span className="block text-body leading-snug">{p.note === "negativeEquity" ? G.lines.debt.negativeEquity : G.lines[p.key][p.level]}</span>
                  <span className="num mt-0.5 block text-xs text-muted-foreground">{verdictEvidence(p, G, lang)}</span>
                </span>
                <ChevronRightIcon size={16} className="mt-1 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {explained.map((e) => (
        <p key={e.part} className="mt-3 text-xs text-muted-foreground" data-testid={`glance-missing-${e.part}`}>
          {fill(G.missingWhy, { list: e.keys.map((k) => G.names[k]).join(", "), why: t.data.issues[e.issue] })}
        </p>
      ))}
      {unexplained.length > 0 && <p className="mt-3 text-xs text-muted-foreground">{fill(G.missing, { list: unexplained.map((k) => G.names[k]).join(", ") })}</p>}
      <p className="mt-3 border-t border-line pt-3 text-xs leading-relaxed text-muted-foreground">
        {v.fiscal && fill(G.sourceBusiness, { fy: v.fiscal, ind: v.industry ? v.industry.toLowerCase() : G.sameIndustry })}
        {v.priceAt && v.historyFrom && ` ${fill(G.sourceValuation, { d: fmtAsOf(v.priceAt, lang), from: fmtDate(v.historyFrom, lang) })}`}{" "}
        <Link href="/methodology#glance" className="link">
          {G.how}
        </Link>
      </p>
    </Panel>
  );
}

/** Shaped like the loaded card (five lines of a sentence and its figure, then the source) so nothing below moves. */
export function AtAGlanceSkeleton() {
  const { t } = useI18n();
  return (
    <Panel bare className="lg:pt-6" title={t.glance.title} id="glance">
      <div aria-busy="true">
        <p role="status" className="sr-only">
          {t.glance.loading}
        </p>
        <ul className="space-y-0.5" aria-hidden="true">
          {["w-11/12", "w-10/12", "w-9/12", "w-10/12", "w-8/12"].map((w, i) => (
            <li key={i} className="flex min-h-11 flex-col justify-center gap-1.5 py-2">
              <Skeleton className={`h-4 ${w}`} />
              <Skeleton className="h-3 w-2/3" />
            </li>
          ))}
        </ul>
        <div className="mt-3 border-t border-line pt-3" aria-hidden="true">
          <Skeleton className="h-3 w-48" />
        </div>
      </div>
    </Panel>
  );
}
