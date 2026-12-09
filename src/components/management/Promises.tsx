"use client";

// Promises against results (lib/promises.ts): what one 10-K said the company expected, against
// what the next 10-K reports, matched by Claude on request.
//   Primary action: check the outlook against the results (it costs money, so it waits to be asked).
//   Hierarchy: each claim's outcome and what was expected, then what happened, then what it rests
//   on: the sentence quoted as filed and the figures checked, with their sources.
//   Left out: a tally or score of how often management delivers (it would grade people on an AI's
//   reading), and any sentence the AI can't tie to a quote.
import Link from "next/link";
import { useState } from "react";
import { fill, useI18n } from "@/lib/i18n";
import { fmtAsOf, fmtDate } from "@/lib/format";
import type { Fact } from "@/lib/explain";
import type { Outcome, PromiseClaim, Statement } from "@/lib/promises";
import type { PromisesPayload } from "@/lib/promisesData";
import { sharedLoader, toViewResult, type ViewIssue } from "@/lib/resource";
import { useResource } from "@/lib/useResource";
import { ExternalIcon } from "../icons";
import { Badge, IssueNote, Skeleton, SourceNote, StatusMessage, buttonClass } from "../ui";

const TONE: Record<Outcome, "good" | "bad" | "warn" | "neutral"> = { met: "good", missed: "bad", partly: "warn", unclear: "neutral" };

export default function Promises({ symbol }: { symbol: string }) {
  const { t, lang } = useI18n();
  const M = t.management;
  const url = `/api/promises/${encodeURIComponent(symbol)}?lang=${lang}`;
  const { state, retry } = useResource<PromisesPayload>(url, { shared: true });
  const [writing, setWriting] = useState<{ kind: "idle" } | { kind: "busy" } | { kind: "error"; issue: ViewIssue | "rate_limited" }>({ kind: "idle" });
  const [written, setWritten] = useState<PromisesPayload | null>(null);

  const head = (
    <h2 id="mgmt-promises" className="section-title">
      {M.promTitle}
    </h2>
  );
  if (state.status === "loading") {
    return (
      <section aria-labelledby="mgmt-promises" aria-busy="true">
        {head}
        <p role="status" className="sr-only">
          {M.promLoading}
        </p>
        <Skeleton className="mt-2 h-10 max-w-[68ch]" />
        <Skeleton className="mt-4 h-11 w-64" />
      </section>
    );
  }
  if (state.status === "error") {
    return (
      <section aria-labelledby="mgmt-promises" data-testid="promises">
        {head}
        <IssueNote className="mt-4" issue={state.issue} onRetry={retry} />
      </section>
    );
  }
  // A comparison just written stands in until the next read, for this stock and language only.
  const d = written && written.lang === lang && written.symbol === state.data.symbol ? written : state.data;
  const years = { a: d.outlook?.fiscal ?? d.outlook?.filed.slice(0, 4) ?? "", b: d.results?.fiscal ?? d.results?.filed.slice(0, 4) ?? "" };

  const write = async () => {
    setWriting({ kind: "busy" });
    let res: Response;
    try {
      res = await fetch(url, { method: "POST" });
    } catch {
      return setWriting({ kind: "error", issue: "upstream" });
    }
    const r = toViewResult<PromisesPayload>(res.status, await res.json().catch(() => null));
    if (!r.ok) return setWriting({ kind: "error", issue: r.error });
    sharedLoader.forget(url);
    setWritten(r.data);
    setWriting({ kind: "idle" });
  };

  return (
    <section aria-labelledby="mgmt-promises" data-testid="promises">
      {head}
      {d.missing ? (
        <p className="mt-2 max-w-[68ch] text-body text-muted-foreground">{fill(M.promMissing[d.missing], years)}</p>
      ) : (
        <>
          <p className="mt-1 max-w-[68ch] text-ui text-muted-foreground">{fill(M.promIntro, years)}</p>
          {d.claims ? (
            <Claims claims={d.claims} statements={d.statements} facts={d.facts} year={years.a} href={d.outlook?.href} />
          ) : (
            <div className="mt-4 max-w-[68ch] space-y-3">
              <p className="text-body">{fill(M.promReady, { n: d.statements.length, m: d.facts.length })}</p>
              {d.canGenerate ? (
                <>
                  <button type="button" onClick={write} disabled={writing.kind === "busy"} className={buttonClass("primary", true)}>
                    {writing.kind === "busy" ? M.promGenerating : M.promGenerate}
                  </button>
                  {writing.kind === "busy" && (
                    <p role="status" className="sr-only">
                      {M.promGenerating}
                    </p>
                  )}
                  {writing.kind === "error" && (
                    <StatusMessage tone="warn">{writing.issue === "rate_limited" ? t.explain.rateLimited : writing.issue === "beta_expired" ? t.data.betaExpired : t.explain.failed}</StatusMessage>
                  )}
                </>
              ) : (
                <p className="text-ui text-muted-foreground">{d.why === "daily_cap" ? t.explain.dailyCap : M.promOff}</p>
              )}
            </div>
          )}
          <Everything d={d} years={years} />
          <p className="mt-4 max-w-[80ch] text-xs leading-relaxed text-muted-foreground">
            {d.claims && d.generatedAt && d.model && <>{fill(M.promWritten, { m: d.model, d: fmtAsOf(d.generatedAt, lang) })} </>}
            {t.explain.disclaimer}
          </p>
        </>
      )}
      {d.outlook && d.results && (
        <SourceNote
          className="mt-2"
          source={
            <>
              {fill(M.promSource, { a: fmtDate(d.outlook.filed, lang), b: fmtDate(d.results.filed, lang) })}.{" "}
              <Link href="/methodology#promises" className="link">
                {M.promHow}
              </Link>
            </>
          }
          asOf={state.fetchedAt}
        />
      )}
    </section>
  );
}

function Claims({ claims, statements, facts, year, href }: { claims: PromiseClaim[]; statements: Statement[]; facts: Fact[]; year: string; href?: string }) {
  const { t } = useI18n();
  const M = t.management;
  const S = new Map(statements.map((s) => [s.id, s]));
  const R = new Map(facts.map((f) => [f.id, f]));
  return (
    <ol className="mt-5 divide-y divide-line border-y border-line" aria-label={M.promClaims} data-testid="promises-claims">
      {claims.map((c, i) => (
        <li key={i} className="grid gap-x-6 gap-y-3 py-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div className="min-w-0">
            <Badge tone={TONE[c.outcome]}>{M.promOutcome[c.outcome]}</Badge>
            <p className="mt-2 text-body font-medium">{c.expected}</p>
            <p className="mt-1 text-body leading-relaxed">{c.happened}</p>
            {c.results.length > 0 && (
              <div className="mt-3">
                <p className="control-label text-muted-foreground">{M.promChecked}</p>
                <ul className="mt-1 space-y-1 text-ui">
                  {c.results.map((id) => {
                    const f = R.get(id);
                    return f ? (
                      <li key={id}>
                        {f.label}: <span className="font-medium num">{f.value}</span> <span className="text-xs text-muted-foreground">· {f.source}</span>
                      </li>
                    ) : null;
                  })}
                </ul>
              </div>
            )}
          </div>
          <figure className="min-w-0">
            <figcaption className="control-label text-muted-foreground">{fill(M.promSaid, { a: year })}</figcaption>
            {c.sentences.map((id) => (
              <blockquote key={id} lang="en" className="mt-1.5 border-l-2 border-line-strong pl-3 text-ui leading-relaxed text-muted-foreground">
                “{S.get(id)?.text}”
              </blockquote>
            ))}
            {href && (
              <a href={href} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex min-h-11 items-center gap-1 text-xs text-muted-foreground hover:text-fg hover:underline sm:min-h-7">
                {fill(M.promOpen, { a: year })}
                <ExternalIcon size={11} />
              </a>
            )}
          </figure>
        </li>
      ))}
    </ol>
  );
}

/** What was read, whole: every sentence and figure the comparison could use. */
function Everything({ d, years }: { d: PromisesPayload; years: { a: string; b: string } }) {
  const { t } = useI18n();
  const M = t.management;
  return (
    <details className="mt-4" data-testid="promises-all">
      <summary className="inline-flex min-h-11 cursor-pointer select-none items-center text-ui underline decoration-line-strong decoration-dotted underline-offset-4 hover:text-fg sm:min-h-8">
        {fill(M.promAll, { n: d.statements.length, m: d.facts.length })}
      </summary>
      <div className="mt-3 grid gap-6 md:grid-cols-2">
        <section>
          <h3 className="text-ui font-semibold">{fill(M.promSentences, years)}</h3>
          <ol className="mt-2 space-y-2 text-ui leading-relaxed text-muted-foreground" lang="en">
            {d.statements.map((s) => (
              <li key={s.id}>“{s.text}”</li>
            ))}
          </ol>
        </section>
        <section>
          <h3 className="text-ui font-semibold">{fill(M.promResults, years)}</h3>
          <ul className="mt-2 divide-y divide-line border-y border-line text-ui">
            {d.facts.map((f) => (
              <li key={f.id} className="py-1.5">
                {f.label}: <span className="font-medium num">{f.value}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </details>
  );
}
