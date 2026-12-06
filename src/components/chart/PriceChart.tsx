"use client";

// Our daily price chart, drawn from the price store: candles or a line with volume, 1M to 5Y,
// moving averages and RSI (saved to your account), your notebook's levels as labelled lines and
// your trades as markers. Readable without the picture: a day readout that follows the pointer
// or the arrow keys, a sentence that says what the chart shows, and the figures as a table.
//
// Fast to use: the chart is made once (again only for another theme or language) with every
// stored day; a period is the range in view, and other changes update its series in place.
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import {
  CandlestickSeries,
  ColorType,
  HistogramSeries,
  LineSeries,
  LineStyle,
  createChart,
  createSeriesMarkers,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type SeriesType,
  type Time,
} from "lightweight-charts";
import { FALLBACK, readChartTheme, withAlpha } from "@/lib/chartTheme";
import { fill as fillIn, useI18n } from "@/lib/i18n";
import { fmtBig, fmtDate, fmtNum, fmtPrice, fmtSignedPct } from "@/lib/format";
import {
  DEFAULT_TIMEFRAME,
  RSI_BANDS,
  RSI_SERIES_VAR,
  TIMEFRAMES,
  levelsOf,
  maKind,
  maSeriesVar,
  rangeStart,
  stepCursor,
  studyLines,
  summarize,
  tradeMarks,
  type ChartStyle,
  type Level,
  type LevelKind,
  type Line,
  type MovingAverage,
  type PriceStudy,
  type Timeframe,
  type TradeMark,
} from "@/lib/priceChart";
import { priceChartStore, usePriceChartPrefs } from "@/lib/priceChartClient";
import { useNote } from "@/lib/researchClient";
import { useSymbolInfo } from "@/lib/symbolsClient";
import { useTrades } from "@/lib/tradesClient";
import { useResource } from "@/lib/useResource";
import type { Candle, PriceHistory } from "@/lib/types";
import { ChartFrame, type LegendItem } from "../ui/chart";
import { DataTable, Td, Th, RowHeader } from "../ui/table";
import { IssueNote, Segmented, Skeleton } from "../ui";
import PriceStudiesMenu from "./PriceStudiesMenu";

const HEIGHT = "h-[min(60vh,540px)] min-h-[340px]";
/** Each level keeps its own dash, so the lines tell apart without colour (their labels name them). */
const LEVEL_STYLE: Record<LevelKind, LineStyle> = { entry: LineStyle.Solid, stop: LineStyle.Dashed, target: LineStyle.Dashed, fairValue: LineStyle.Dotted };

export default function PriceChart({
  symbol,
  fill = false,
  actions,
  notice,
}: {
  symbol: string;
  /** Fill the parent's height (a canvas window). */
  fill?: boolean;
  /** Extra controls at the end of the toolbar (the switch to TradingView). */
  actions?: React.ReactNode;
  /** A message above the chart (TradingView failed to load). */
  notice?: React.ReactNode;
}) {
  const { t, lang } = useI18n();
  const P = t.priceChart;
  const prefs = usePriceChartPrefs();
  const [tf, setTf] = useState<Timeframe>(DEFAULT_TIMEFRAME);
  // The crosshair's day (an index into every stored day) belongs to one company and period:
  // another one starts at its last day.
  const view = `${symbol}:${tf}`;
  const [pointed, setPointed] = useState<{ view: string; i: number | null }>({ view, i: null });
  const cursor = pointed.view === view ? pointed.i : null;
  const setCursor = (i: number | null) => setPointed({ view, i });
  const [spoken, setSpoken] = useState("");
  const { state, retry } = useResource<PriceHistory>(`/api/history/${encodeURIComponent(symbol)}`, { shared: true });
  const note = useNote(symbol).state;
  const trades = useTrades().state;
  const mine = useMemo(() => (trades.status === "ok" ? trades.data.filter((x) => x.symbol === symbol) : []), [trades, symbol]);
  const info = useSymbolInfo(mine.length ? [symbol] : []);

  const all = useMemo<Candle[]>(() => (state.status === "ok" ? state.data.days : []), [state]);
  // The lines drawn follow the indicator menu a moment later: the tick shows at once, and a pane
  // added or removed (RSI) redraws the chart in the next frame.
  const studies = useDeferredValue(prefs.studies);
  const lines = useMemo(() => studyLines(all, studies), [all, studies]);
  const start = useMemo(() => rangeStart(all, tf), [all, tf]);
  const days = useMemo(() => all.slice(start), [all, start]);
  const noteData = note.status === "ok" ? note.data : note.status === "loading" ? note.previous?.data : undefined;
  const levels = useMemo(() => levelsOf(noteData), [noteData]);
  // Every stored day's trades are drawn (you can scroll back); the legend and summary keep to the period.
  const marks = useMemo(() => tradeMarks(mine, info.splits, symbol, all), [mine, info.splits, symbol, all]);
  const summary = useMemo(() => summarize(days, levels), [days, levels]);

  const box = fill ? "flex h-full min-h-0 flex-col" : "";
  const toolbar = (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <Segmented
        label={P.period}
        value={tf}
        onChange={setTf}
        options={TIMEFRAMES.map((x) => ({
          value: x,
          label: (
            <>
              <span aria-hidden="true">{x}</span>
              <span className="sr-only">{P.periods[x]}</span>
            </>
          ),
          title: P.periods[x],
        }))}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Segmented
          label={P.style}
          value={prefs.style}
          onChange={(style: ChartStyle) => priceChartStore.write({ ...prefs, style })}
          options={(["candles", "line"] as const).map((x) => ({ value: x, label: P.styles[x] }))}
        />
        <PriceStudiesMenu />
        {actions}
      </div>
    </div>
  );

  if (state.status === "loading")
    return (
      <div className={box} aria-busy="true" aria-label={P.loading}>
        {toolbar}
        <Skeleton className={`mt-3 w-full ${fill ? "min-h-0 flex-1" : HEIGHT}`} />
      </div>
    );
  if (state.status === "error")
    return (
      <div className={box}>
        {toolbar}
        <IssueNote issue={state.issue} onRetry={retry} className="mt-3" />
      </div>
    );
  if (!days.length || !summary)
    return (
      <div className={box}>
        {toolbar}
        <p className="mt-3 text-sm text-muted-foreground">{fillIn(P.empty, { s: symbol })}</p>
      </div>
    );

  const price = (v: number) => fmtPrice(v, lang);
  const tradeText = (m: TradeMark) => fillIn(P.trade, { side: m.side === "buy" ? P.buy : P.sell, n: fmtNum(m.shares, lang, 3), p: price(m.price) });
  const at = (k: number) => {
    const d = all[k];
    const prev = k > 0 ? all[k - 1].close : null;
    return {
      d,
      change: prev ? fmtSignedPct(d.close / prev - 1, lang, 2) : "",
      studies: lines.flatMap((l) => (l.values[k] === null ? [] : [{ study: l.study, v: fmtNum(l.values[k]!, lang, 2) }])),
      trades: marks.filter((m) => m.time === d.time).map(tradeText),
    };
  };
  /** The day read out loud when the keyboard moves the crosshair. */
  const spokenFor = (k: number) => {
    const x = at(k);
    return [
      fmtDate(x.d.time, lang),
      `${P.readout.c} ${price(x.d.close)} ${x.change}`.trim(),
      `${P.readout.o} ${price(x.d.open)} ${P.readout.h} ${price(x.d.high)} ${P.readout.l} ${price(x.d.low)}`,
      `${P.readout.v} ${fmtBig(x.d.volume)}`,
      ...x.studies.map((s) => `${P.studies[s.study]} ${s.v}`),
      ...x.trades,
    ].join(" · ");
  };
  const now = at(cursor ?? all.length - 1);
  const day = now.d;
  const inPeriod = marks.filter((m) => m.time >= days[0].time);

  const legend: LegendItem[] = [
    ...(prefs.style === "candles"
      ? [
          { label: P.dayUp, mark: "bar" as const, color: "var(--up)" },
          { label: P.dayDown, mark: "bar" as const, color: "var(--down)" },
        ]
      : [{ label: P.price, mark: "line" as const, color: "var(--chart-1)" }]),
    { label: P.volume, mark: "bar", color: "color-mix(in srgb, var(--chart-band) 45%, transparent)" },
    ...studies.map((s): LegendItem => (s === "rsi" ? { label: P.studies.rsi, mark: "line", color: `var(${RSI_SERIES_VAR})` } : { label: P.studies[s], mark: maKind(s) === "sma" ? "line" : "dash", color: `var(${maSeriesVar(s)})` })),
    ...(levels.length ? [{ label: P.yourLevels, mark: "dash" as const, color: "var(--chart-reference)" }] : []),
    ...(inPeriod.some((m) => m.side === "buy") ? [{ label: P.buy, mark: "glyph" as const, glyph: "▲", color: "var(--chart-reference)" }] : []),
    ...(inPeriod.some((m) => m.side === "sell") ? [{ label: P.sell, mark: "glyph" as const, glyph: "▼", color: "var(--chart-reference)" }] : []),
  ];

  const sentence = [
    fillIn(P.summary, {
      tf: P.periods[tf],
      a: price(summary.from.close),
      da: fmtDate(summary.from.time, lang),
      b: price(summary.to.close),
      db: fmtDate(summary.to.time, lang),
      ch: fmtSignedPct(summary.change, lang, 1),
      lo: price(summary.low.price),
      dlo: fmtDate(summary.low.time, lang),
      hi: price(summary.high.price),
      dhi: fmtDate(summary.high.time, lang),
    }),
    ...summary.levels.map((l) =>
      Math.abs(l.distance) < 0.0005
        ? fillIn(P.atLevel, { level: P.levels[l.kind], p: price(l.price) })
        : fillIn(P.summaryLevel, { level: P.levels[l.kind], p: price(l.price), d: fmtSignedPct(Math.abs(l.distance), lang, 1).replace("+", ""), dir: l.distance > 0 ? P.above : P.below }),
    ),
  ].join(" ");

  // Built when the table is opened: five years are 1,260 rows.
  const table = () => (
    <DataTable label={fillIn(P.tableCaption, { s: symbol, tf: P.periods[tf] })} density="compact" maxHeight="22rem" minWidth="30rem">
      <thead>
        <tr>
          <Th pin>{P.cols.day}</Th>
          <Th num>{P.cols.open}</Th>
          <Th num>{P.cols.high}</Th>
          <Th num>{P.cols.low}</Th>
          <Th num>{P.cols.close}</Th>
          <Th num>{P.cols.volume}</Th>
        </tr>
      </thead>
      <tbody>
        {days
          .slice()
          .reverse()
          .map((d) => (
            <tr key={d.time}>
              <RowHeader pin>
                <time dateTime={d.time}>{fmtDate(d.time, lang)}</time>
              </RowHeader>
              <Td num>{fmtNum(d.open, lang, 2)}</Td>
              <Td num>{fmtNum(d.high, lang, 2)}</Td>
              <Td num>{fmtNum(d.low, lang, 2)}</Td>
              <Td num>{fmtNum(d.close, lang, 2)}</Td>
              <Td num>{fmtBig(d.volume)}</Td>
            </tr>
          ))}
      </tbody>
    </DataTable>
  );

  return (
    <div className={box}>
      {toolbar}
      {notice}
      {/* The day under the pointer or the keyboard crosshair; the last day otherwise. */}
      <p className="num mt-2 min-h-5 text-xs text-muted-foreground" data-testid="chart-readout">
        <time dateTime={day.time} className="text-foreground">
          {fmtDate(day.time, lang)}
        </time>
        {" · "}
        {P.readout.c} <span className="text-foreground">{price(day.close)}</span>
        {now.change && ` ${now.change}`}
        <span className="max-sm:hidden">
          {" · "}
          {P.readout.o} {price(day.open)} {P.readout.h} {price(day.high)} {P.readout.l} {price(day.low)}
        </span>
        {" · "}
        {P.readout.v} {fmtBig(day.volume)}
        {now.studies.map((s) => (
          <span key={s.study}>
            {" · "}
            {P.studies[s.study]} {s.v}
          </span>
        ))}
        {now.trades.map((text, k) => (
          <span key={k} className="text-foreground">
            {" · "}
            {text}
          </span>
        ))}
      </p>
      <p className="sr-only" aria-live="polite">
        {spoken}
      </p>
      <ChartFrame
        className={fill ? "mt-2 flex min-h-0 flex-1 flex-col [&>div:first-child]:flex [&>div:first-child]:min-h-0 [&>div:first-child]:flex-1 [&>div:first-child]:flex-col" : "mt-2"}
        legend={legend}
        table={table}
        tableLabel={P.tableLabel}
        source={{ name: state.data.source === "DEMO" ? P.sourceDemo : P.source, at: state.fetchedAt }}
      >
        <ChartCanvas
          days={all}
          start={start}
          lines={lines}
          levels={levels}
          marks={marks}
          style={prefs.style}
          cursor={cursor}
          heightClass={fill ? "min-h-[200px] flex-1" : HEIGHT}
          label={fillIn(P.region, { s: symbol, tf: P.periods[tf] })}
          levelNames={P.levels}
          onCursor={(next, byKeyboard) => {
            setCursor(next);
            if (byKeyboard && next !== null) setSpoken(spokenFor(next));
          }}
        />
        <p className="mt-2 max-w-[68ch] text-xs leading-relaxed text-muted-foreground" data-testid="chart-summary">
          {sentence}
        </p>
      </ChartFrame>
    </div>
  );
}

/** The theme's version: bumps when the theme toggle changes it, so the canvas is redrawn. */
function useThemeVersion(): number {
  const [v, setV] = useState(0);
  useEffect(() => {
    const bump = () => setV((x) => x + 1);
    window.addEventListener("iep-theme", bump);
    return () => window.removeEventListener("iep-theme", bump);
  }, []);
  return v;
}

/** What's on the chart now, so a change updates it in place instead of drawing it again. */
interface Drawn {
  chart: IChartApi;
  volume: ISeriesApi<"Histogram">;
  /** Both styles are drawn; the one not chosen is hidden (with its level lines and markers). */
  main: { candles: ISeriesApi<"Candlestick">; line: ISeriesApi<"Line"> };
  markers: ISeriesMarkersPluginApi<Time>[];
  levels: [ISeriesApi<SeriesType>, IPriceLine][];
  studies: Map<PriceStudy, ISeriesApi<"Line">>;
  /** The days each indicator line was last set for: a line already drawn for these days is left alone. */
  studyDays: Map<PriceStudy, Candle[]>;
  /** Day → index into the days drawn. */
  index: Map<string, number>;
  token: (name: string) => string;
  theme: ReturnType<typeof readChartTheme>;
}

function ChartCanvas({
  days,
  start,
  lines,
  levels,
  marks,
  style,
  cursor,
  heightClass,
  label,
  levelNames,
  onCursor,
}: {
  /** Every stored day; the period is the range in view, from `start`. */
  days: Candle[];
  start: number;
  lines: Line[];
  levels: Level[];
  marks: TradeMark[];
  style: ChartStyle;
  cursor: number | null;
  heightClass: string;
  label: string;
  levelNames: Record<LevelKind, string>;
  onCursor: (i: number | null, byKeyboard: boolean) => void;
}) {
  const { lang } = useI18n();
  const el = useRef<HTMLDivElement>(null);
  const api = useRef<Drawn | null>(null);
  const keyboard = useRef(false);
  const onCursorRef = useRef(onCursor);
  useEffect(() => {
    onCursorRef.current = onCursor;
  });
  const themeV = useThemeVersion();

  // The chart: made once, and again only for another theme or language (colours and number
  // format are part of it).
  useEffect(() => {
    const node = el.current;
    if (!node) return;
    const c = readChartTheme();
    const css = getComputedStyle(document.documentElement);
    const token = (name: string) => css.getPropertyValue(name).trim() || FALLBACK;
    const cents = new Intl.NumberFormat(lang === "es" ? "es-US" : "en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const chart = createChart(node, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: c.surface }, textColor: c.text, fontSize: c.fontSize, attributionLogo: true, panes: { separatorColor: withAlpha(c.grid, 0.6) } },
      grid: { vertLines: { color: withAlpha(c.grid, 0.33) }, horzLines: { color: withAlpha(c.grid, 0.33) } },
      rightPriceScale: { borderColor: c.axis },
      timeScale: { borderColor: c.axis, fixLeftEdge: true, fixRightEdge: true },
      localization: { priceFormatter: (p: number) => cents.format(p), locale: lang === "es" ? "es-US" : "en-US" },
      handleScroll: { vertTouchDrag: false },
    });
    const volume = chart.addSeries(HistogramSeries, { priceScaleId: "volume", priceFormat: { type: "volume" }, color: withAlpha(c.band, 0.45), lastValueVisible: false, priceLineVisible: false });
    volume.priceScale().applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
    const up = token("--up");
    const down = token("--down");
    const candles = chart.addSeries(CandlestickSeries, { upColor: up, downColor: down, borderUpColor: up, borderDownColor: down, wickUpColor: up, wickDownColor: down, priceLineVisible: false, visible: false });
    const line = chart.addSeries(LineSeries, { color: c.line, lineWidth: 2, priceLineVisible: false, visible: false });
    const drawn: Drawn = {
      chart,
      volume,
      main: { candles, line },
      markers: [createSeriesMarkers(candles, []), createSeriesMarkers(line, [])],
      levels: [],
      studies: new Map(),
      studyDays: new Map(),
      index: new Map(),
      token,
      theme: c,
    };
    chart.subscribeCrosshairMove((param) => {
      if (keyboard.current) return; // the keyboard placed it: don't echo
      const k = typeof param.time === "string" ? drawn.index.get(param.time) : undefined;
      onCursorRef.current(k ?? null, false);
    });
    api.current = drawn;
    return () => {
      api.current = null;
      chart.remove();
    };
  }, [themeV, lang]);

  // Each kind of figure has its own effect, so picking an indicator doesn't set five years of
  // prices again (and a change of days sets everything).
  useEffect(() => {
    const d = api.current;
    if (!d || !days.length) return;
    d.main.candles.setData(days.map(({ time, open, high, low, close }) => ({ time, open, high, low, close })));
    d.main.line.setData(days.map((x) => ({ time: x.time, value: x.close })));
    d.volume.setData(days.map((x) => ({ time: x.time, value: x.volume })));
    d.index = new Map(days.map((x, k) => [x.time, k]));
  }, [days, themeV, lang]);

  useEffect(() => {
    const d = api.current;
    if (!d || !days.length) return;
    const { chart, token, theme: c } = d;
    for (const [study, s] of d.studies)
      if (!lines.some((l) => l.study === study)) {
        chart.removeSeries(s);
        d.studies.delete(study);
        d.studyDays.delete(study);
      }
    for (const l of lines) {
      let s = d.studies.get(l.study);
      if (!s) {
        if (l.study === "rsi") {
          s = chart.addSeries(LineSeries, { color: token(RSI_SERIES_VAR), lineWidth: 2, priceLineVisible: false, crosshairMarkerVisible: false }, 1);
          for (const b of RSI_BANDS) s.createPriceLine({ price: b, color: c.band, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: "" });
          chart.panes()[1]?.setHeight(Math.max(80, Math.round((el.current?.clientHeight ?? 400) * 0.24)));
        } else {
          const ma = l.study as MovingAverage;
          s = chart.addSeries(LineSeries, { color: token(maSeriesVar(ma)), lineWidth: 2, lineStyle: maKind(ma) === "sma" ? LineStyle.Solid : LineStyle.Dashed, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
        }
        d.studies.set(l.study, s);
      }
      if (d.studyDays.get(l.study) === days) continue; // a line depends only on its days
      s.setData(l.values.flatMap((v, k) => (v === null ? [] : [{ time: days[k].time, value: v }])));
      d.studyDays.set(l.study, days);
    }
  }, [lines, days, themeV, lang]);

  useEffect(() => {
    const d = api.current;
    if (!d) return;
    for (const [series, pl] of d.levels) series.removePriceLine(pl);
    d.levels = [d.main.candles, d.main.line].flatMap((series: ISeriesApi<SeriesType>) =>
      levels.map((lv): [ISeriesApi<SeriesType>, IPriceLine] => [series, series.createPriceLine({ price: lv.price, color: d.theme.reference, lineWidth: 1, lineStyle: LEVEL_STYLE[lv.kind], axisLabelVisible: true, title: levelNames[lv.kind] })]),
    );
  }, [levels, levelNames, themeV, lang]);

  useEffect(() => {
    const d = api.current;
    if (!d) return;
    const shapes = marks.map((m) => ({ time: m.time, position: m.side === "buy" ? ("belowBar" as const) : ("aboveBar" as const), shape: m.side === "buy" ? ("arrowUp" as const) : ("arrowDown" as const), color: d.theme.reference }));
    for (const plugin of d.markers) plugin.setMarkers(shapes);
  }, [marks, themeV, lang]);

  // The style: which of the two is shown.
  useEffect(() => {
    const d = api.current;
    if (!d) return;
    d.main.candles.applyOptions({ visible: style === "candles" });
    d.main.line.applyOptions({ visible: style === "line" });
  }, [style, themeV, lang]);

  // The period: the days in view (scroll or pinch to see more).
  useEffect(() => {
    const d = api.current;
    if (!d || !days.length) return;
    d.chart.timeScale().setVisibleLogicalRange({ from: start - 0.5, to: days.length - 0.5 });
  }, [start, days, themeV, lang]);

  // The keyboard moves within the period.
  const onKeyDown = (e: React.KeyboardEvent) => {
    const rel = stepCursor(cursor === null ? null : Math.max(0, cursor - start), e.key, days.length - start, e.shiftKey);
    const d = api.current;
    if (rel === null || !d) return;
    e.preventDefault();
    const next = start + rel;
    keyboard.current = true;
    d.chart.setCrosshairPosition(days[next].close, days[next].time, style === "candles" ? d.main.candles : d.main.line);
    keyboard.current = false;
    onCursor(next, true);
  };

  return (
    <div
      ref={el}
      role="group"
      aria-roledescription="chart"
      aria-label={label}
      tabIndex={0}
      onKeyDown={onKeyDown}
      onBlur={() => {
        api.current?.chart.clearCrosshairPosition();
        onCursor(null, false);
      }}
      className={`w-full rounded-md ${heightClass}`}
    />
  );
}
