"use client";

// Piotroski F, Altman Z and Beneish M on Financials › Highlights: the latest value of each and
// what it means, the last five years, and on demand every part by year with the 10-K it comes
// from. A year that can't be computed says which figure is missing.
import { scoresUrl } from "@/lib/apiUrls";
import { filingIndexUrl } from "@/lib/filingsShared";
import { ALTMAN_Z, ALTMAN_Z2, BENEISH, beneishDriver, type InputKey, type Part, type ScoreSet, type YearEndValue, type YearScore } from "@/lib/forensic";
import { fmtAsOf, fmtBig, fmtDate, fmtNum } from "@/lib/format";
import { fill, useI18n } from "@/lib/i18n";
import type { PriceIssue, ScoresPayload } from "@/lib/scoresData";
import { useResource } from "@/lib/useResource";
import { ChevronDownIcon } from "./icons";
import { Badge, IssueNote, Skeleton, SourceNote, StatusMessage } from "./ui";
import { Stat, StatList } from "./ui/stat";
import { DataTable, RowHeader, Td, Th, Tr } from "./ui/table";

type Lang = "es" | "en";
type Kind = "piotroski" | "altman" | "beneish";
type Sc = ReturnType<typeof useI18n>["t"]["fin"]["scores"];
type Tone = "good" | "neutral" | "warn" | "bad";

/** Fixed decimals with a real minus sign: "3.12", "−2.41". */
const fixed = (v: number, lang: Lang, d = 2) =>
  `${v < 0 ? "−" : ""}${new Intl.NumberFormat(lang === "es" ? "es-ES" : "en-US", { minimumFractionDigits: d, maximumFractionDigits: d }).format(Math.abs(v))}`;
const signed = (v: number, lang: Lang, d = 2) => (Math.abs(v) < 0.5 * 10 ** -d ? fixed(0, lang, d) : `${v > 0 ? "+" : ""}${fixed(v, lang, d)}`);
const pct = (v: number, lang: Lang) => `${fixed(v * 100, lang, 1)}%`;

function fmtScore(kind: Kind, v: number, sc: Sc, lang: Lang): string {
  return kind === "piotroski" ? fill(sc.outOf, { v: String(v) }) : fixed(v, lang);
}

/** Where the latest value falls, in words, and the badge tone for it. */
function zone(kind: Kind, y: YearScore, model: "z" | "z2", sc: Sc, lang: Lang): { text: string; tone: Tone } | null {
  if (y.value === null) return null;
  if (kind === "piotroski") {
    if (y.value >= 8) return { text: sc.zones.high, tone: "good" };
    if (y.value <= 1) return { text: sc.zones.low, tone: "warn" };
    return { text: sc.zones.middle, tone: "neutral" };
  }
  if (kind === "altman") {
    const c = model === "z" ? ALTMAN_Z : ALTMAN_Z2;
    const vars = { a: fixed(c.safe, lang), b: fixed(c.distress, lang) };
    if (y.zone === "safe") return { text: fill(sc.zones.safe, vars), tone: "good" };
    if (y.zone === "distress") return { text: fill(sc.zones.distress, vars), tone: "bad" };
    return { text: fill(sc.zones.grey, vars), tone: "neutral" };
  }
  const vars = { c: fixed(BENEISH.cutoff, lang) };
  return y.zone === "flag" ? { text: fill(sc.zones.flag, vars), tone: "warn" } : { text: fill(sc.zones.clear, vars), tone: "neutral" };
}

export default function ForensicScores({ symbol }: { symbol: string }) {
  const { t } = useI18n();
  const sc = t.fin.scores;
  const { state, retry } = useResource<ScoresPayload>(scoresUrl(symbol), { shared: true });
  return (
    <section aria-labelledby="hl-scores">
      <h2 id="hl-scores" className="section-title">
        {sc.title}
      </h2>
      <p className="mt-1 max-w-[68ch] text-ui text-muted-foreground">{sc.intro}</p>
      {state.status === "loading" ? (
        <div className="mt-4 grid gap-x-10 gap-y-6 sm:grid-cols-3" aria-busy="true">
          <p role="status" className="sr-only">
            {sc.loading}
          </p>
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-40" />
          ))}
        </div>
      ) : state.status === "error" ? (
        <IssueNote issue={state.issue} onRetry={retry} className="mt-4" />
      ) : (
        <Scores data={state.data} fetchedAt={state.fetchedAt} />
      )}
    </section>
  );
}

function Scores({ data, fetchedAt }: { data: ScoresPayload; fetchedAt: string }) {
  const { t, lang } = useI18n();
  const sc = t.fin.scores;
  const { scores, prices } = data;
  if (!scores.piotroski.applies && scores.piotroski.reason === "financial") {
    return <StatusMessage className="mt-4 max-w-[68ch]">{sc.notApplicable}</StatusMessage>;
  }
  const model = scores.altman.applies ? scores.altman.model : "z2";
  const values = prices && "values" in prices ? prices.values : [];
  const priceNote = prices && "issue" in prices ? priceIssueText(prices.issue, sc, t.data.issues) : null;
  const sets: { kind: Kind; set: ScoreSet }[] = [
    { kind: "piotroski", set: scores.piotroski },
    { kind: "altman", set: scores.altman },
    { kind: "beneish", set: scores.beneish },
  ];
  const nameOf = (kind: Kind) => (kind === "altman" ? sc.names[model] : sc.names[kind]);
  return (
    <>
      <StatList className="mt-4 grid-cols-1 gap-x-10 gap-y-8 sm:grid-cols-3">
        {sets.map(({ kind, set }) => (
          <ScoreStat key={kind} kind={kind} name={nameOf(kind)} what={kind === "altman" ? sc.what[model] : sc.what[kind]} set={set} model={model} priceNote={kind === "altman" ? priceNote : null} />
        ))}
      </StatList>
      <div className="mt-6 border-b border-line">
        {sets.map(({ kind, set }) =>
          set.applies ? <Parts key={kind} kind={kind} name={nameOf(kind)} years={set.years} cik={data.cik} model={model} values={kind === "altman" ? values : []} priceNote={kind === "altman" ? priceNote : null} /> : null,
        )}
      </div>
      <SourceNote
        className="mt-4"
        source={
          <>
            {sc.source}
            {prices && "values" in prices && fill(sc.sourcePrices, { t: fmtAsOf(prices.fetchedAt, lang) })}
          </>
        }
        asOf={fetchedAt}
        how={sc.method.map((m) => <p key={m.slice(0, 24)}>{m}</p>)}
      />
    </>
  );
}

function priceIssueText(issue: PriceIssue, sc: Sc, issues: Record<string, string>): string {
  if (issue === "noShares" || issue === "sharesMismatch" || issue === "demo_prices") return sc.priceIssues[issue];
  return fill(sc.priceIssue, { why: issues[issue] ?? issue });
}

const inputName = (k: InputKey, sc: Sc, lines: Record<string, string>) => (k === "marketValue" ? sc.marketValue : (lines[k] ?? k).toLowerCase());

/** Why a year has no value, in one sentence (null when it has one); `now` leaves out the year, shown beside it. */
function whyMissing(y: YearScore, partName: (key: string) => string, sc: Sc, lines: Record<string, string>, priceNote: string | null, now = false): string | null {
  if (y.value !== null) return null;
  const missing = priceNote ? y.missing.filter((k) => k !== "marketValue") : y.missing;
  if (missing.length) return fill(now ? sc.cantComputeNow : sc.cantCompute, { p: y.label, list: missing.map((k) => inputName(k, sc, lines)).join(", ") });
  const zero = y.parts.find((p) => p.undefinedBase);
  if (zero) return fill(now ? sc.undefinedBaseNow : sc.undefinedBase, { p: y.label, part: partName(zero.key) });
  return null;
}

function ScoreStat({ kind, name, what, set, model, priceNote }: { kind: Kind; name: string; what: string; set: ScoreSet; model: "z" | "z2"; priceNote: string | null }) {
  const { t, lang } = useI18n();
  const sc = t.fin.scores;
  if (!set.applies) {
    return (
      <Stat className="border-t border-line pt-4" label={name} value={null}>
        <p className="mt-2 text-xs text-muted-foreground">{sc.noYears}</p>
      </Stat>
    );
  }
  const latest = set.years.at(-1)!;
  const z = zone(kind, latest, model, sc, lang);
  const why = whyMissing(latest, (k) => partLabel(kind, k, model, sc), sc, t.fin.lines as Record<string, string>, priceNote, true);
  const anyValue = set.years.some((y) => y.value !== null);
  const driver = kind === "beneish" && latest.zone === "flag" ? beneishDriver(latest) : null;
  return (
    <Stat className="border-t border-line pt-4" label={name} value={latest.value === null ? null : fmtScore(kind, latest.value, sc, lang)} meta={latest.label}>
      {z && (
        <Badge tone={z.tone} className="mt-2 h-auto min-h-5 whitespace-normal py-0.5">
          {z.text}
        </Badge>
      )}
      {latest.value === null && (priceNote && latest.missing.includes("marketValue") ? <p className="mt-2 text-xs text-muted-foreground">{priceNote}</p> : why && <p className="mt-2 text-xs text-muted-foreground">{why}</p>)}
      {driver && <p className="mt-2 text-xs text-muted-foreground">{fill(sc.driver, { part: partLabel(kind, driver, model, sc) })}</p>}
      <p className="mt-2 max-w-[44ch] text-xs leading-relaxed text-muted-foreground">{what}</p>
      {anyValue && <ol aria-label={fill(sc.historyLabel, { name })} className="num mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {set.years.map((y) => (
          <li key={y.end} className="whitespace-nowrap">
            <span className="text-muted-foreground">{y.label}</span> <span className="font-medium">{y.value === null ? "—" : kind === "piotroski" ? String(y.value) : fixed(y.value, lang)}</span>
          </li>
        ))}
      </ol>}
    </Stat>
  );
}

function partLabel(kind: Kind, key: string, model: "z" | "z2", sc: Sc): string {
  if (kind === "piotroski") return sc.piotroskiParts[key as keyof Sc["piotroskiParts"]];
  if (kind === "altman") return sc.altmanParts[(key === "x4" && model === "z2" ? "x4z2" : key) as keyof Sc["altmanParts"]];
  return sc.beneishParts[key as keyof Sc["beneishParts"]];
}

/** A Piotroski signal's measure: a ratio, a change in points, or a change in a multiple. */
function measure(p: Part, lang: Lang, pp: string): string {
  const v = p.value!;
  switch (p.key) {
    case "deltaRoa":
    case "deltaMargin":
    case "deltaLeverage":
      return fill(pp, { v: signed(v * 100, lang, 1) });
    case "deltaLiquidity":
    case "deltaTurnover":
      return signed(v, lang);
    case "noDilution":
    case "accrual":
      return `${signed(v * 100, lang, 1)}%`;
    default:
      return pct(v, lang);
  }
}

function Parts({
  kind,
  name,
  years,
  cik,
  model,
  values,
  priceNote,
}: {
  kind: Kind;
  name: string;
  years: YearScore[];
  cik: number;
  model: "z" | "z2";
  values: YearEndValue[];
  priceNote: string | null;
}) {
  const { t, lang } = useI18n();
  const sc = t.fin.scores;
  const keys = years[0].parts.map((p) => p.key);
  const byEnd = new Map(values.map((v) => [v.end, v]));
  const lines = t.fin.lines as Record<string, string>;
  const label = (k: string) => partLabel(kind, k, model, sc);
  const notes = [
    ...(priceNote ? [priceNote] : []),
    ...years.map((y) => whyMissing(y, label, sc, lines, priceNote)).filter((s): s is string => !!s),
    ...years.filter((y) => y.parts.some((p) => p.derived?.length)).map((y) => fill(sc.derived, { p: y.label })),
  ];
  return (
    <details className="group border-t border-line">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-ui font-medium hover:text-fg sm:min-h-10 [&::-webkit-details-marker]:hidden">
        <ChevronDownIcon size={16} aria-hidden="true" className="shrink-0 text-muted-foreground transition-transform duration-150 group-open:rotate-180 motion-reduce:transition-none" />
        {name} · {sc.partsShow}
      </summary>
      <div className="pb-4">
        <DataTable label={fill(sc.partsLabel, { name })} bleed="none" minWidth="40rem">
          <thead>
            <tr>
              <Th pin>{sc.part}</Th>
              {years.map((y) => (
                <Th num key={y.end}>
                  {y.filing ? (
                    <a href={filingIndexUrl(cik, y.filing.accn)} target="_blank" rel="noopener noreferrer" className="link" title={fill(sc.filingTitle, { p: y.label })} aria-label={fill(sc.filingTitle, { p: y.label })}>
                      {y.label}
                    </a>
                  ) : (
                    y.label
                  )}
                </Th>
              ))}
            </tr>
          </thead>
          <tbody>
            {keys.map((k) => {
              const weight = years[0].parts.find((p) => p.key === k)?.weight;
              return (
                <Tr key={k}>
                  <RowHeader pin>
                    {label(k)}
                    {weight !== undefined && <span className="num block text-2xs text-muted-foreground">{fill(sc.weight, { w: `${weight < 0 ? "−" : ""}${fmtNum(Math.abs(weight), lang, 3)}` })}</span>}
                  </RowHeader>
                  {years.map((y) => {
                    const p = y.parts.find((x) => x.key === k);
                    if (!p || p.value === null) return <Td num key={y.end}>—</Td>;
                    if (kind === "piotroski") {
                      return (
                        <Td num key={y.end}>
                          <span className="font-medium">{fill(sc.point, { v: String(p.point ?? 0) })}</span>
                          <span className="block text-2xs text-muted-foreground">{measure(p, lang, sc.pp)}</span>
                        </Td>
                      );
                    }
                    return (
                      <Td num key={y.end}>
                        {fixed(p.value, lang, 3)}
                      </Td>
                    );
                  })}
                </Tr>
              );
            })}
            {kind === "altman" && model === "z" && values.length > 0 && (
              <Tr>
                <RowHeader pin>{sc.marketValueRow}</RowHeader>
                {years.map((y) => {
                  const v = byEnd.get(y.end);
                  return (
                    <Td num key={y.end} title={v ? fill(sc.marketValueTitle, { d: fmtDate(v.date, lang), c: fmtNum(v.close, lang, 2), s: fmtBig(v.shares) }) : undefined}>
                      {v ? `$${fmtBig(v.value)}` : "—"}
                    </Td>
                  );
                })}
              </Tr>
            )}
            <Tr rule="strong">
              <RowHeader pin>{sc.score}</RowHeader>
              {years.map((y) => (
                <Td num key={y.end} className="font-medium">
                  {y.value === null ? "—" : kind === "piotroski" ? String(y.value) : fixed(y.value, lang)}
                </Td>
              ))}
            </Tr>
          </tbody>
        </DataTable>
        {notes.length > 0 && (
          <ul className="mt-3 max-w-[72ch] space-y-1 text-xs text-muted-foreground">
            {notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        )}
      </div>
    </details>
  );
}
