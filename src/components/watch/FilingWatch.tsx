"use client";

// Filing watch: a timeline of the company's reports over two years, each card with the red flags
// it raised and how its figures compare with a year before.
// Primary action: see whether anything in the filings needs a closer look, and open that filing.
// Hierarchy: 1) how many red flags (one sentence), 2) each flag on its card (amber icon + title, the
// filing's own words or figures), 3) the comparisons (figures table; outlook and lawsuits folded).
// Left out: no per-card boxes (hairlines separate them), no severity scores or colours beyond the
// one warning colour, no charts, no summary in our words of what a filing "means".
import Link from "next/link";
import { useState } from "react";
import type { FigureChange, WatchCard, WatchFlag } from "@/lib/filingWatch";
import type { SourceState, WatchPayload } from "@/lib/filingWatchData";
import { fmtBig, fmtDate, fmtFixed, fmtSignedPct, type Lang } from "@/lib/format";
import { fill, useI18n } from "@/lib/i18n";
import { useResource } from "@/lib/useResource";
import { AlertIcon, ChevronRightIcon, ExternalIcon, FileTextIcon } from "../icons";
import { IssueNote, Skeleton, SourceNote } from "../ui";
import { DataTable, RowHeader, Td, Th } from "../ui/table";

type Read = (doc: string, where?: { section: string }) => void;

/** `onRead` opens a report beside the timeline. */
export default function FilingWatch({ symbol, onRead }: { symbol: string; onRead: Read }) {
  const { t, lang } = useI18n();
  const W = t.filingWatch;
  const { state, retry } = useResource<WatchPayload>(`/api/sec/watch/${encodeURIComponent(symbol)}`);
  const [onlyFlags, setOnlyFlags] = useState(false);

  let body: React.ReactNode;
  if (state.status === "loading") body = <Loading label={W.loading} />;
  else if (state.status === "error") body = <IssueNote issue={state.issue} onRetry={retry} />;
  else {
    const d = state.data;
    const flags = d.cards.reduce((n, c) => n + c.flags.length, 0);
    const shown = onlyFlags ? d.cards.filter((c) => c.flags.length > 0) : d.cards;
    body = (
      <>
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
          <p className="text-base font-medium" data-testid="watch-summary">
            {flags === 0 ? W.summaryNone : flags === 1 ? W.summaryOne : fill(W.summary, { n: flags })}
          </p>
          {flags > 0 && (
            <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-ui sm:min-h-0">
              <input type="checkbox" className="size-4 accent-[var(--primary)]" checked={onlyFlags} onChange={(e) => setOnlyFlags(e.target.checked)} />
              {W.onlyFlags}
            </label>
          )}
        </div>
        {d.coveredFrom && (
          <p className="max-w-[68ch] text-xs leading-relaxed text-muted-foreground" data-testid="watch-covered">
            {fill(W.covered, { d: fmtDate(d.coveredFrom, lang) })}
          </p>
        )}
        {shown.length === 0 ? (
          <p className="text-ui text-muted-foreground">{W.empty}</p>
        ) : (
          <ol className="divide-y divide-line border-y border-line" aria-label={W.title}>
            {shown.map((c) => (
              <Card key={c.id} card={c} onRead={onRead} />
            ))}
          </ol>
        )}
        <Checked d={d} />
        <SourceNote
          source={
            <>
              {fill(W.source, { d: fmtDate(state.fetchedAt, lang) })}{" "}
              <Link href="/methodology#filing-watch" className="link">
                {W.how}
              </Link>
            </>
          }
        />
      </>
    );
  }

  return (
    <section aria-labelledby="watch-title" className="space-y-5" data-testid="watch">
      <div className="space-y-2">
        <h2 id="watch-title" className="section-title">
          {W.title}
        </h2>
        <p className="max-w-[68ch] text-ui leading-relaxed text-muted-foreground">{W.intro}</p>
      </div>
      {body}
    </section>
  );
}

function Loading({ label }: { label: string }) {
  return (
    <div aria-busy="true" className="space-y-4">
      <p role="status" className="sr-only">
        {label}
      </p>
      <Skeleton className="h-5 w-64" />
      {[0, 1, 2].map((i) => (
        <div key={i} className="space-y-2 border-t border-line pt-4">
          <Skeleton className="h-4 w-48" />
          <Skeleton className="h-16 w-full" />
        </div>
      ))}
    </div>
  );
}

function Card({ card, onRead }: { card: WatchCard; onRead: Read }) {
  const { t, lang } = useI18n();
  const W = t.filingWatch;
  const what = card.form && card.kind !== "insiders" && card.kind !== "institutions" ? `${W.kinds[card.kind]} · ${card.form}` : W.kinds[card.kind];
  const date = fmtDate(card.date, lang);
  const periodic = card.kind === "annual" || card.kind === "quarterly";
  return (
    <li className="space-y-3 py-4" data-testid={`watch-card-${card.id}`} data-flags={card.flags.length}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 className="text-ui font-semibold">{what}</h3>
        <p className="text-xs tabular-nums text-muted-foreground">
          {card.kind === "insiders" || card.kind === "institutions" ? fill(W.dated, { d: date }) : fill(W.filed, { d: date })}
          {card.reportDate && periodic && ` · ${fill(W.period, { d: fmtDate(card.reportDate, lang) })}`}
        </p>
        {card.doc ? (
          <button type="button" onClick={() => onRead(card.doc!)} className="link ml-auto inline-flex min-h-11 items-center gap-1 text-xs sm:min-h-0" aria-label={fill(W.readLabel, { what: card.form ?? "", d: date })}>
            <FileTextIcon size={12} />
            {W.read}
          </button>
        ) : (
          <a
            href={card.url}
            target="_blank"
            rel="noopener noreferrer"
            className="link ml-auto inline-flex min-h-11 items-center gap-1 text-xs sm:min-h-0"
            aria-label={fill(W.openLabel, { what: card.form ?? W.kinds[card.kind], d: date })}
          >
            {W.open}
            <ExternalIcon size={12} />
          </a>
        )}
      </div>
      {card.flags.length > 0 && (
        <ul className="space-y-3">
          {card.flags.map((f) => (
            <Flag key={f.kind} flag={f} card={card} />
          ))}
        </ul>
      )}
      {periodic && <Figures card={card} />}
      {periodic && <TextChecks card={card} onRead={onRead} />}
    </li>
  );
}

function Flag({ flag, card }: { flag: WatchFlag; card: WatchCard }) {
  const { t, lang } = useI18n();
  const F = t.filingWatch.flags;
  let title: string = F[flag.kind].title;
  let text: React.ReactNode = F[flag.kind].text;
  let extra: React.ReactNode = null;
  switch (flag.kind) {
    case "restatement":
    case "auditorChange":
      text = fill(F[flag.kind].text, { items: flag.items.join(", ") });
      break;
    case "lateFiling":
      text = fill(F.lateFiling.text, { form: flag.form });
      break;
    case "goingConcern":
    case "materialWeakness":
      extra = <blockquote className="max-w-[68ch] border-l-2 border-line-strong pl-3 text-ui leading-relaxed">“{flag.quote}”</blockquote>;
      break;
    case "dilution":
      title = fill(F.dilution.title, { p: pct(flag.change, lang).replace(/^\+/, "") });
      text = fill(F.dilution.text, { now: fmtBig(flag.now), before: fmtBig(flag.before) });
      break;
    case "beneish":
      text = fill(F.beneish.text, { v: fmtFixed(flag.value, lang, 2), y: flag.year, c: fmtFixed(flag.cutoff, lang, 2) });
      break;
    case "altman": {
      const model = flag.model === "z" ? "Z" : "Z″";
      title = fill(F.altman.title, { model });
      text = fill(F.altman.text, { model, v: fmtFixed(flag.value, lang, 2), y: flag.year, c: fmtFixed(flag.distress, lang, 2) });
      break;
    }
    case "insiderSelling":
      text = fill(F.insiderSelling.text, { n: flag.sellers.length, from: fmtDate(flag.from, lang), to: fmtDate(flag.to, lang) });
      extra = <Sellers flag={flag} />;
      break;
    case "holderExits":
      text = fill(F.holderExits.text, { n: flag.holders.length, prev: fmtDate(flag.previous, lang), now: fmtDate(flag.period, lang) });
      extra = <Exits flag={flag} />;
      break;
  }
  return (
    <li className="flex gap-2.5" data-flag={flag.kind}>
      <AlertIcon size={16} className="mt-0.5 shrink-0 text-warn" aria-hidden="true" />
      <div className="min-w-0 flex-1 space-y-2">
        <p className="text-ui leading-relaxed">
          <span className="font-semibold">{title}.</span> {text}
        </p>
        {extra}
      </div>
    </li>
  );
}

function Sellers({ flag }: { flag: Extract<WatchFlag, { kind: "insiderSelling" }> }) {
  const { t, lang } = useI18n();
  const S = t.filingWatch.sellers;
  return (
    <DataTable label={fill(S.caption, { from: fmtDate(flag.from, lang), to: fmtDate(flag.to, lang) })} bleed="none" density="compact">
      <thead>
        <tr>
          <Th>{S.name}</Th>
          <Th>{S.role}</Th>
          <Th num>{S.shares}</Th>
          <Th num>{S.value}</Th>
          <Th num>{S.last}</Th>
        </tr>
      </thead>
      <tbody>
        {flag.sellers.map((s) => (
          <tr key={s.name + s.accn}>
            <RowHeader>{s.name}</RowHeader>
            <Td>{s.title ?? (s.director ? S.director : S.owner)}</Td>
            <Td num>{fmtBig(s.shares)}</Td>
            <Td num>{s.value === null ? "—" : `$${fmtBig(s.value)}`}</Td>
            <Td num>{fmtDate(s.last, lang)}</Td>
          </tr>
        ))}
      </tbody>
    </DataTable>
  );
}

function Exits({ flag }: { flag: Extract<WatchFlag, { kind: "holderExits" }> }) {
  const { t, lang } = useI18n();
  const E = t.filingWatch.exits;
  const prev = fmtDate(flag.previous, lang);
  const now = fmtDate(flag.period, lang);
  return (
    <DataTable label={fill(E.caption, { prev, now })} bleed="none" density="compact">
      <thead>
        <tr>
          <Th>{E.name}</Th>
          <Th num>{fill(E.before, { prev })}</Th>
          <Th num>{fill(E.after, { now })}</Th>
          <Th num>{fill(E.part, { prev })}</Th>
        </tr>
      </thead>
      <tbody>
        {flag.holders.map((h) => (
          <tr key={h.cik}>
            <RowHeader>
              <a className="link" href={`https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${h.cik}&type=13F-HR`} target="_blank" rel="noopener noreferrer" aria-label={`${h.name || fill(E.unnamed, { cik: h.cik })}: ${E.filings}`}>
                {h.name || fill(E.unnamed, { cik: h.cik })}
              </a>
            </RowHeader>
            <Td num>{fmtBig(h.before)}</Td>
            <Td num>{fmtBig(h.after)}</Td>
            <Td num>{fmtSignedPct(h.part, lang).replace(/^\+/, "")}</Td>
          </tr>
        ))}
      </tbody>
    </DataTable>
  );
}

function money(f: FigureChange, v: number) {
  if (f.key === "dilutedShares") return fmtBig(v);
  return `${v < 0 ? "−" : ""}$${fmtBig(Math.abs(v))}`;
}

const pct = (v: number, lang: Lang) => `${fmtFixed(v * 100, lang, 1, true)}%`;

/** One line against a year before (revenue, net income, diluted shares); the full table folded under it. */
function Figures({ card }: { card: WatchCard }) {
  const { t, lang } = useI18n();
  const F = t.filingWatch.figures;
  if (!card.figures.length) return null;
  if (!card.figures.some((f) => f.before !== null)) return <p className="text-xs text-muted-foreground">{F.noBefore}</p>;
  const change = (f: FigureChange) => (f.change !== null ? pct(f.change, lang) : f.before !== null ? F.flip : "—");
  const brief = (["revenue", "netIncome", "dilutedShares"] as const)
    .map((k) => card.figures.find((f) => f.key === k))
    .filter((f): f is FigureChange => !!f)
    .map((f) => `${F.keys[f.key]} ${change(f)}`)
    .join(" · ");
  return (
    <Fold title={fill(F.brief, { s: brief })} testId="watch-figures">
      <div className="max-w-2xl">
        <DataTable label={fill(F.caption, { form: card.form ?? "", d: fmtDate(card.date, lang) })} bleed="none" density="compact">
          <thead>
            <tr>
              <Th>{F.measure}</Th>
              <Th num>{F.now}</Th>
              <Th num>{F.before}</Th>
              <Th num>{F.change}</Th>
            </tr>
          </thead>
          <tbody>
            {card.figures.map((f) => (
              <tr key={f.key}>
                <RowHeader>{F.keys[f.key]}</RowHeader>
                <Td num>{money(f, f.now)}</Td>
                <Td num>{f.before === null ? "—" : money(f, f.before)}</Td>
                <Td num>{f.change === null && f.before !== null ? <span className="text-muted-foreground">{F.flip}</span> : change(f)}</Td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      </div>
    </Fold>
  );
}

function TextChecks({ card, onRead }: { card: WatchCard; onRead: Read }) {
  const { t, lang } = useI18n();
  const T = t.filingWatch.text;
  const { status, result } = card.text;
  // The demo's missing text is said once, under "What was checked".
  if (status === "not_applicable" || status === "not_in_sample") return null;
  if (status !== "checked" || !result)
    return (
      <p className="max-w-[68ch] text-xs leading-relaxed text-muted-foreground" data-testid="watch-text">
        {T[status === "checked" ? "failed" : status]}
      </p>
    );
  const form = card.form ?? "";
  const prior = result.prior;
  const at = prior ? fmtDate(prior.filed, lang) : "";
  const clean = !result.goingConcern && !result.materialWeakness;
  return (
    <div className="space-y-2 text-ui" data-testid="watch-text">
      {clean && <p className="text-xs text-muted-foreground">{T.clean}</p>}
      {!prior ? (
        <p className="text-xs text-muted-foreground">{fill(T.noPrior, { form })}</p>
      ) : (
        <>
          {result.noMdna ? (
            <p className="text-xs text-muted-foreground">{T.noMdna}</p>
          ) : result.outlook && result.outlook.added.length + result.outlook.changed.length + result.outlook.dropped.length > 0 ? (
            <Fold title={`${fill(T.outlook, { form, d: at })} · ${fill(T.outlookCounts, { a: result.outlook.added.length, c: result.outlook.changed.length, r: result.outlook.dropped.length })}`}>
              <Sentences title={T.added} items={result.outlook.added} />
              {result.outlook.changed.length > 0 && (
                <div className="space-y-1.5">
                  <p className="control-label">{T.changed}</p>
                  <ul className="space-y-2">
                    {result.outlook.changed.map((c) => (
                      <li key={c.now} className="max-w-[68ch] leading-relaxed">
                        “{c.now}”
                        <span className="mt-1 block text-xs text-muted-foreground">
                          {T.was} “{c.before}”
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <Sentences title={T.dropped} items={result.outlook.dropped} muted />
            </Fold>
          ) : (
            <p className="text-xs text-muted-foreground">{fill(T.outlookSame, { form, d: at })}</p>
          )}
          {result.lawsuits && result.lawsuits.length > 0 ? (
            <Fold title={fill(T.lawsuits, { form, d: at, n: result.lawsuits.length })}>
              <Sentences items={result.lawsuits} />
            </Fold>
          ) : (
            <p className="text-xs text-muted-foreground">{fill(T.lawsuitsNone, { form, d: at })}</p>
          )}
          {result.risks && card.doc && (
            <p className="flex flex-wrap items-baseline gap-x-2 text-ui">
              {fill(T.risks, { d: at, a: result.risks.added, c: result.risks.changed, r: result.risks.removed })}
              <button type="button" className="link inline-flex min-h-11 items-center sm:min-h-0" onClick={() => onRead(card.doc!, { section: "risks" })}>
                {T.readRisks}
              </button>
            </p>
          )}
        </>
      )}
    </div>
  );
}

function Fold({ title, children, testId }: { title: string; children: React.ReactNode; testId?: string }) {
  return (
    <details className="group" data-testid={testId}>
      <summary className="flex min-h-11 cursor-pointer list-none items-start gap-1.5 py-2.5 text-ui leading-snug sm:min-h-0 sm:py-1 [&::-webkit-details-marker]:hidden">
        <ChevronRightIcon size={14} className="mt-[3px] shrink-0 text-muted-foreground transition-transform duration-150 group-open:rotate-90" aria-hidden="true" />
        <span>{title}</span>
      </summary>
      <div className="space-y-3 pt-1 pb-2">{children}</div>
    </details>
  );
}

function Sentences({ title, items, muted }: { title?: string; items: string[]; muted?: boolean }) {
  if (!items.length) return null;
  return (
    <div className="space-y-1.5">
      {title && <p className="control-label">{title}</p>}
      <ul className="space-y-2">
        {items.map((s) => (
          <li key={s} className={`max-w-[68ch] leading-relaxed ${muted ? "text-muted-foreground" : ""}`}>
            “{s}”
          </li>
        ))}
      </ul>
    </div>
  );
}

function Checked({ d }: { d: WatchPayload }) {
  const { t, lang } = useI18n();
  const C = t.filingWatch.checked;
  const line = (s: SourceState) => (s.ok ? (s.at ? fill(C.at, { d: fmtDate(s.at, lang) }) : C.ok) : C.missing[s.issue]);
  const keys = ["figures", "scores", "text", "insiders", "institutions"] as const;
  return (
    <div className="space-y-2 text-xs leading-relaxed text-muted-foreground" data-testid="watch-checked">
      <p className="control-label">{C.title}</p>
      <ul className="flex flex-wrap gap-x-5 gap-y-1">
        {keys.map((k) => (
          <li key={k}>
            <span className="text-foreground">{C[k]}</span>: {line(d.sources[k])}
          </li>
        ))}
      </ul>
      <p className="max-w-[80ch]">{d.checkedAt ? fill(t.filingWatch.job, { d: fmtDate(d.checkedAt, lang as Lang) }) : t.filingWatch.jobNever}</p>
    </div>
  );
}
