"use client";

// A figure inside its filing: the rows of the table it is printed in, the way to that exact place
// in the reader, and what management said about it. The period's own filing goes first, because
// its discussion is about that period; the filing our figure comes from (a later one, when the
// company restated it) is the fallback.
import { nameOf, type Place } from "@/lib/filingDoc";
import type { DocPayload } from "@/lib/filingDocShared";
import { excerpt, findFigure, saidAbout, statementsPlace, type Asked, type FigurePlace } from "@/lib/figurePlace";
import { fill, useI18n } from "@/lib/i18n";
import type { LineKey } from "@/lib/secFinancials";
import { docLabel } from "../filings/labels";
import { Grid } from "../reader/DocText";
import { useDoc } from "../reader/useDoc";
import { IssueNote, Skeleton, buttonClass } from "../ui";
import type { DeskActions } from "./useDeskState";

interface Props {
  symbol: string;
  /** Filings to look in, best first. */
  accns: readonly string[];
  /** What to find: two when we work the figure out from two lines. */
  asked: readonly Asked[];
  line: LineKey;
  money: (v: number) => string;
  go: DeskActions;
}

const found = (data: DocPayload, asked: readonly Asked[]): FigurePlace[] => asked.flatMap((a) => findFigure(data.doc, a));
/** Whether the filing prints our figure: the same number, or the longer stretch we work it out from. */
const agrees = (places: readonly FigurePlace[], asked: readonly Asked[]): boolean => {
  if (!places.length) return false;
  if (asked.length > 1 || places.some((p) => p.how !== "exact")) return true;
  const { value, splitAdjusted } = asked[0].cell;
  const sum = places.reduce((n, p) => n + p.value, 0);
  return value === null || !!splitAdjusted || Math.abs(sum - value) <= Math.abs(value) * 1e-6;
};

export default function InFiling({ accns, ...props }: Props) {
  const [accn, ...rest] = accns;
  return accn ? <From key={accn} accn={accn} rest={rest} {...props} /> : null;
}

function From({ accn, rest, symbol, asked, line, money, go }: Omit<Props, "accns"> & { accn: string; rest: readonly string[] }) {
  const { t } = useI18n();
  const F = t.fin.figure;
  const { state, retry } = useDoc(symbol, { kind: null, accn });
  if (state.status === "loading")
    return (
      <div aria-busy="true" className="mt-2">
        <p role="status" className="text-ui text-muted-foreground">
          {F.looking}
        </p>
        <Skeleton className="mt-3 h-28 w-full" />
      </div>
    );
  const next = rest.length > 0 && <InFiling accns={rest} symbol={symbol} asked={asked} line={line} money={money} go={go} />;
  if (state.status === "error") return next || <IssueNote issue={state.issue} onRetry={retry} className="mt-2" />;
  const data = state.data;
  const places = found(data, asked);
  if (!agrees(places, asked) && next) return next;

  const label = docLabel(t, data.filing);
  const name = nameOf(data.filing);
  const open = (at: Place | null) => go.doc(name, at ? { at } : undefined);
  if (!places.length) {
    const statements = statementsPlace(data.doc);
    return (
      <div className="mt-1.5 space-y-3">
        <p className="text-ui leading-relaxed text-muted-foreground">{fill(F.notPrinted, { f: label })}</p>
        <button type="button" onClick={() => open(statements)} className={buttonClass("secondary", true)}>
          {fill(F.openStatements, { f: label })}
        </button>
      </div>
    );
  }

  const first = places[0];
  const said = saidAbout(data.doc, line, asked.length > 1 ? null : { now: first.value, before: first.before });
  return (
    <>
      <div className="mt-2" data-testid="figure-excerpt">
        <Excerpt data={data} places={places} />
      </div>
      {first.how === "span" && first.days !== null && <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{fill(F.span[String(Math.min(12, Math.max(3, Math.round(first.days / 91) * 3))) as keyof typeof F.span], { v: money(first.value) })}</p>}
      {first.how === "printed" && <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{F.printed}</p>}
      <button type="button" onClick={() => open(first)} className={buttonClass("primary", true, "mt-3")}>
        {fill(F.open, { f: label })}
      </button>
      {said.length > 0 && (
        <section className="mt-7" aria-label={F.said} data-testid="figure-said">
          <h3 className="text-ui font-semibold">{F.said}</h3>
          <ul className="mt-2 space-y-3">
            {said.map((s) => (
              <li key={s.block + s.t.slice(0, 20)}>
                <button type="button" title={F.saidOpen} onClick={() => open({ block: s.block, row: null, cell: null })} className="group block w-full border-l-2 border-border-strong pl-3 text-left text-ui leading-relaxed hover:border-foreground" lang="en">
                  {s.t}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function Excerpt({ data, places }: { data: DocPayload; places: readonly FigurePlace[] }) {
  // Two lines we add up are usually in one table; when they aren't, each shows its own.
  const blocks = [...new Set(places.map((p) => p.block))];
  return (
    <div className="space-y-2">
      {blocks.map((i) => {
        const block = data.doc.blocks[i];
        const here = places.filter((p) => p.block === i);
        if (block.k === "p")
          return (
            <p key={i} lang="en" className="border-l-2 border-border-strong pl-3 text-ui leading-relaxed">
              {around(block.t, here[0])}
            </p>
          );
        const on = here.flatMap((p) => (p.row === null ? [] : [{ row: p.row, cell: p.cell }]));
        return (
          <div key={i} className="rounded-lg border border-border px-1" lang="en">
            <Grid dense block={block} rows={excerpt(block, on.map((o) => o.row))} on={on} />
          </div>
        );
      })}
    </div>
  );
}

const MAX_TEXT = 320;
/** The words around a figure printed inside a paragraph. */
function around(t: string, p: FigurePlace): string {
  if (t.length <= MAX_TEXT) return t;
  const at = Math.max(0, t.indexOf(String(Math.abs(p.value)).slice(0, 3)) - MAX_TEXT / 2);
  const from = at ? t.indexOf(" ", at) + 1 : 0;
  return `${from ? "…" : ""}${t.slice(from, from + MAX_TEXT).trimEnd()}…`;
}

