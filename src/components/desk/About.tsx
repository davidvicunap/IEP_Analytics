"use client";

import { profileUrl } from "@/lib/apiUrls";
import { fmtNum } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import type { Profile } from "@/lib/types";
import { useResource } from "@/lib/useResource";
import { ExternalIcon } from "../icons";
import { IssueNote, Panel, Skeleton } from "../ui";

/** What the company does, from the provider's profile: asked for only when Highlights is open (one call a day per company). */
export default function About({ symbol }: { symbol: string }) {
  const { t, lang } = useI18n();
  const { state, retry } = useResource<Profile>(profileUrl(symbol), { shared: true });
  if (state.status === "loading")
    return (
      <Panel bare title={t.stock.about}>
        <p role="status" className="sr-only">
          {t.ux.loading}
        </p>
        <Skeleton className="h-28 w-full max-w-[72ch]" />
      </Panel>
    );
  if (state.status === "error")
    return (
      <Panel bare title={t.stock.about}>
        <IssueNote issue={state.issue} onRetry={retry} />
      </Panel>
    );
  const d = state.data;
  const facts: [string, React.ReactNode][] = [];
  if (d.sector) facts.push([t.stock.sector, d.sector]);
  if (d.industry) facts.push([t.stock.industry, d.industry]);
  if (d.ceo) facts.push([t.stock.ceo, d.ceo]);
  if (d.employees !== undefined) facts.push([t.stock.employees, <span key="n" className="num">{fmtNum(d.employees, lang, 0)}</span>]);
  if (d.website)
    facts.push([
      t.stock.website,
      <a key="w" className="link inline-flex items-center gap-1 break-all" href={d.website} target="_blank" rel="noopener noreferrer">
        {d.website.replace(/^https?:\/\//, "")}
        <ExternalIcon size={14} />
      </a>,
    ]);
  return (
    <Panel bare title={t.stock.about}>
      {d.description && <p className="line-clamp-4 max-w-[72ch] text-body leading-7">{d.description}</p>}
      <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-sm">
        {facts.map(([k, v]) => (
          <div key={k} className="flex min-w-0 gap-1.5">
            <dt className="text-muted-foreground">{k}</dt>
            <dd className="min-w-0">{v}</dd>
          </div>
        ))}
      </dl>
      {d.description && d.description.length > 400 && (
        <details className="mt-2 text-sm">
          <summary className="link inline-flex min-h-11 cursor-pointer items-center text-xs sm:min-h-8">{t.ux.readDescription}</summary>
          <p className="mt-2 max-w-[72ch] leading-relaxed text-muted-foreground">{d.description}</p>
        </details>
      )}
    </Panel>
  );
}
