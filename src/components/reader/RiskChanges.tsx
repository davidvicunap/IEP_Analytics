"use client";

import { fmtDate } from "@/lib/format";
import type { RisksPayload } from "@/lib/filingDocShared";
import { fill, useI18n } from "@/lib/i18n";
import type { Resource } from "@/lib/resource";
import { Badge, IssueNote } from "../ui";

/** This year's risk titles against the year before: how many are new, reworded or gone, and each one a way to its text. */
export default function RiskChanges({ state, retry, onPick, compact }: { state: Resource<RisksPayload>; retry: () => void; onPick: (title: string) => void; compact: boolean }) {
  const { t, lang } = useI18n();
  const C = t.reader.changes;
  const Title = compact ? "h4" : "h3";
  let body: React.ReactNode;
  if (state.status === "loading") body = <p role="status" className="mt-1 text-ui text-muted-foreground">{C.loading}</p>;
  else if (state.status === "error") body = <IssueNote issue={state.issue} onRetry={retry} />;
  else if ("note" in state.data) body = <p className="mt-1 text-ui text-muted-foreground">{C[state.data.note]}</p>;
  else {
    const { diff: d, prior } = state.data;
    body = (
      <>
        <p className="mt-1 text-ui leading-relaxed text-muted-foreground">{fill(C.intro, { d: fmtDate(prior.filed, lang) })}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Badge tone="info" className="!text-xs">{fill(C.added, { n: d.added.length })}</Badge>
          <Badge tone="warn" className="!text-xs">{fill(C.changed, { n: d.changed.length })}</Badge>
          <Badge tone="bad" className="!text-xs">{fill(C.removed, { n: d.removed.length })}</Badge>
          <Badge className="!text-xs">{fill(C.same, { n: d.same })}</Badge>
        </div>
        {!d.added.length && !d.changed.length && !d.removed.length && <p className="mt-3 text-ui">{C.none}</p>}
        <div className="mt-2">
          <Titles title={C.addedTitle} items={d.added.map((now) => ({ now }))} onPick={onPick} open />
          <Titles title={C.changedTitle} items={d.changed} onPick={onPick} />
          <Titles title={C.removedTitle} items={d.removed.map((now) => ({ now }))} />
        </div>
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{C.method}</p>
      </>
    );
  }
  return (
    <section aria-label={C.title} data-testid="risk-changes" className="mb-6 rounded-lg border border-border p-4">
      <Title className="text-ui font-semibold">{C.title}</Title>
      {body}
    </section>
  );
}

function Titles({ title, items, onPick, open = false }: { title: string; items: { now: string; before?: string }[]; onPick?: (title: string) => void; open?: boolean }) {
  const { t } = useI18n();
  if (!items.length) return null;
  return (
    <details open={open} className="border-t border-border first:border-t-0">
      <summary className="min-h-11 cursor-pointer py-3 text-ui font-medium sm:min-h-9 sm:py-2">
        {title} ({items.length})
      </summary>
      <ul className="mb-3 space-y-2 text-ui leading-relaxed">
        {items.map((x) => (
          <li key={x.now}>
            {onPick ? (
              <button type="button" onClick={() => onPick(x.now)} className="link inline-flex min-h-11 items-center text-left sm:min-h-6">
                {x.now}
              </button>
            ) : (
              x.now
            )}
            {x.before && (
              <span className="mt-0.5 block text-xs text-muted-foreground">
                {t.reader.changes.before} {x.before}
              </span>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}
