"use client";

// The chart above a table: the line you picked, over the same periods and read the same way as the
// table, with up to four more beside it. It is in the address (`m=`, `vs=`), so a link, Back and
// the next company keep it.
//
// Primary action: put another company beside this one, one press on its ticker. Hierarchy: the
// line's name; the figures and their shape; what to compare with. Left out: a chart type, colours
// to choose, drawing on it.
import { useId, useMemo, useState } from "react";
import { type Reading } from "@/lib/desk";
import { fill, useI18n } from "@/lib/i18n";
import { addVs, isMetric, linesOfChart, MAX_LINES, TICKER, type ChartAsk, type LineId } from "@/lib/metricSeries";
import { newestEnds, savedFrom } from "@/lib/savedChart";
import SaveChart from "../boards/SaveChart";
import { useDesk } from "../desk/DeskContext";
import type { DeskActions } from "../desk/useDeskState";
import { CloseIcon } from "../icons";
import { buttonClass } from "../ui";
import { NativeSelect } from "../ui/native-select";
import LineChart from "./LineChart";
import { shortName, useLines } from "./useLines";

/** How many of your companies are one press away. */
const OFFERED = 6;

export interface LineGroup {
  label: string;
  lines: { id: LineId; label: string }[];
}

export default function ChartAbove({ symbol, ask, reading, options, go }: { symbol: string; ask: ChartAsk; reading: Reading; /** The company's other lines that share this one's unit. */ options: LineGroup[]; go: DeskActions }) {
  const { t } = useI18n();
  const C = t.metrics.chart;
  const refs = useMemo(() => linesOfChart(symbol, ask), [symbol, ask]);
  const lines = useLines(refs, reading.per, reading.mode);
  const first = lines[0];
  const how = C.reading[first?.status === "ok" && first.series.unit === "pct" && isMetric(ask.line) ? reading.mode : "values"];
  const title = `${shortName(first?.name ?? "")}${how ? `, ${how}` : ""}`;
  const saved = useMemo(() => savedFrom(symbol, ask, reading, first && first.status !== "loading" ? first.name : "", newestEnds(lines)), [symbol, ask, reading, first, lines]);
  const taken = new Set(refs.filter((r) => r.symbol === symbol).map((r) => r.line));
  const others = options.map((g) => ({ ...g, lines: g.lines.filter((l) => !taken.has(l.id)) })).filter((g) => g.lines.length > 0);
  const full = refs.length >= MAX_LINES;

  return (
    <section aria-labelledby="chart-above" className="mt-2 border-b border-border pb-5" data-testid="chart-above">
      <div className="flex min-h-11 items-center gap-x-2">
        <h3 id="chart-above" className="min-w-0 flex-1 truncate text-sm font-semibold">
          {title}
        </h3>
        <SaveChart chart={first?.status === "ok" ? saved : null} />
        <button type="button" onClick={() => go.chart(null)} aria-label={C.close} title={C.close} className="grid size-11 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground sm:size-9">
          <CloseIcon size={16} />
        </button>
      </div>
      <div className="mt-1 flex flex-wrap items-end gap-x-5 gap-y-3">
        {isMetric(ask.line) && <Companies symbol={symbol} ask={ask} full={full} go={go} />}
        {others.length > 0 && (
          <label className="block">
            <span className="control-label mb-1.5 block">{fill(C.line, { s: symbol })}</span>
            <NativeSelect
              value=""
              disabled={full}
              data-testid="chart-add-line"
              onChange={(e) => {
                const vs = addVs(symbol, ask, { symbol: null, line: e.target.value as LineId });
                if (vs) go.vs(vs);
              }}
              className="max-w-60 [&>select]:h-11 sm:[&>select]:h-9"
            >
              <option value="">{C.pickLine}</option>
              {others.map((g) => (
                <optgroup key={g.label} label={g.label}>
                  {g.lines.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </NativeSelect>
          </label>
        )}
      </div>
      {full && <p className="mt-2 text-xs text-muted-foreground">{C.full}</p>}
      <div className="mt-3">
        <LineChart
          lines={lines}
          {...reading}
          symbol={symbol}
          label={title}
          onFigure={go.figure}
          onRemove={(slot) => go.vs(ask.vs.map((v, i) => (i === slot - 1 ? null : v)))}
          onChange={() => go.read({ mode: "growth" })}
        />
      </div>
    </section>
  );
}

/** Your companies, each one press on or off the chart, and a field for any other ticker. */
function Companies({ symbol, ask, full, go }: { symbol: string; ask: ChartAsk; full: boolean; go: DeskActions }) {
  const { t } = useI18n();
  const C = t.metrics.chart;
  const { order } = useDesk();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const id = useId();
  const has = (s: string) => ask.vs.findIndex((v) => v?.symbol === s && (v.line === null || v.line === ask.line));
  const beside = ask.vs.flatMap((v) => (v?.symbol && has(v.symbol) >= 0 ? [v.symbol] : []));
  const offered = [...new Set([...order.filter((s) => s !== symbol).slice(0, OFFERED), ...beside])];
  const add = (s: string): boolean => {
    const vs = addVs(symbol, ask, { symbol: s, line: null });
    if (!vs) setError(full ? C.full : C.already);
    else go.vs(vs);
    return vs !== null;
  };
  return (
    <form
      noValidate
      className="min-w-0"
      onSubmit={(e) => {
        e.preventDefault();
        const s = text.trim().toUpperCase();
        if (!TICKER.test(s)) return setError(C.invalid);
        setError(null);
        if (add(s)) setText("");
      }}
    >
      <label htmlFor={id} className="control-label mb-1.5 block">
        {C.with}
      </label>
      <div className="flex flex-wrap gap-1.5">
        {offered.length > 0 && (
          <div role="group" aria-label={C.yours} className="flex flex-wrap gap-1.5" data-testid="chart-companies">
            {offered.map((s) => {
              const at = has(s);
              return (
                <button
                  key={s}
                  type="button"
                  aria-pressed={at >= 0}
                  disabled={at < 0 && full}
                  onClick={() => {
                    setError(null);
                    if (at >= 0) go.vs(ask.vs.map((v, i) => (i === at ? null : v)));
                    else add(s);
                  }}
                  className="h-11 rounded-md border border-border px-2.5 text-ui font-medium hover:bg-muted disabled:opacity-50 aria-pressed:border-foreground aria-pressed:bg-muted sm:h-9"
                >
                  {s}
                </button>
              );
            })}
          </div>
        )}
        <span className="flex gap-1.5">
          <input
            id={id}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={C.ticker}
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
            disabled={full}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-err` : undefined}
            className="h-11 w-32 rounded-lg border border-input bg-card px-3 text-sm uppercase placeholder:normal-case placeholder:text-muted-foreground disabled:opacity-50 aria-invalid:border-down sm:h-9"
          />
          <button type="submit" disabled={full} className={buttonClass("secondary", true)}>
            {C.add}
          </button>
        </span>
      </div>
      {error && (
        <p id={`${id}-err`} role="alert" className="mt-1.5 text-xs text-down">
          {error}
        </p>
      )}
    </form>
  );
}

