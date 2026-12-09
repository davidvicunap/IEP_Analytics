"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Fragment, useEffect, useId, useMemo, useRef, useState } from "react";
import { fill, useI18n } from "@/lib/i18n";
import { fmtAsOf, fmtBig, fmtNum, titleCase } from "@/lib/format";
import { shown } from "@/lib/resource";
import { composite, FACTORS, MEASURES, WEIGHT_STEPS, type Factor, type Measure, type Weights } from "@/lib/factors";
import {
  DIVISIONS,
  EMPTY_SCREEN,
  MAX_FILTERS,
  PRESETS,
  SCREEN_RATIOS,
  SIZES,
  defaultDir,
  isPercent,
  parseScreen,
  writeScreen,
  type Division,
  type Screen,
  type ScreenHit,
  type ScreenRatio,
  type ScreenerPayload,
  type Size,
  type SortKey,
} from "@/lib/screener";
import { useResource } from "@/lib/useResource";
import { useSavedScreens } from "@/lib/screens";
import { useHydrated, useWatchlist } from "@/lib/watchlist";
import { MAX_YOURS, type YourMissing, type YourRow, type YoursPayload } from "@/lib/yourCompanies";
import SyncNote from "../SyncNote";
import { ChevronDownIcon, CloseIcon } from "../icons";
import { IssueNote, Panel, Segmented, Skeleton, buttonClass } from "../ui";
import { DataTable, SortTh, Td, Th, Tr } from "../ui/table";
import { NumberField } from "../valuation/fields";

type Lang = "es" | "en";
const PRESET_KEYS = Object.keys(PRESETS) as (keyof typeof PRESETS)[];

function fmtRatio(k: ScreenRatio, v: number | null, lang: Lang) {
  if (v === null) return "—";
  return isPercent(k) ? `${v < 0 ? "−" : ""}${fmtNum(Math.abs(v) * 100, lang, 1)}%` : `${fmtNum(v, lang, 2)}x`;
}
/** SEC names come in capitals for many companies ("COCA COLA CO"); those read better in title case. */
const companyName = (s: string) => (/[a-z]/.test(s) ? s : titleCase(s));
/** A percentile score: whole numbers, as they're read. */
const fmtScore = (v: number | null, lang: Lang) => (v === null ? "—" : fmtNum(v, lang, 0));
const validPct = (v: number | null) => v === null || (v >= 0 && v <= 100);
/** The figure behind a measure, as it reads on the stock page. */
function fmtMeasure(m: Measure, v: number | null, lang: Lang, piotroski: string) {
  if (v === null) return null;
  if (m === "piotroski") return piotroski.replace("{v}", String(v));
  if (m === "altmanZ") return fmtNum(v, lang, 2);
  if (m === "debtToEquity") return `${fmtNum(v, lang, 2)}x`;
  return `${v < 0 ? "−" : ""}${fmtNum(Math.abs(v) * 100, lang, 1)}%`;
}

/** The screener page: filters in the URL, results from /api/sec/screener. */
export default function ScreenerView() {
  const { t, lang } = useI18n();
  const S = t.screener;
  const params = useSearchParams();
  const pathname = usePathname();

  // The screen lives in state (instant) and in the URL (shareable); the request follows the
  // URL after a short pause, so typing a threshold doesn't fire a request per keystroke.
  const [screen, setScreen] = useState<Screen>(() => parseScreen(new URLSearchParams(params.toString())));
  const [moreFilters, setMoreFilters] = useState(false);
  const activeFilters =
    Object.values(screen.bounds).filter((v) => v !== null && v !== undefined).length +
    Object.keys(screen.factorMin).length +
    (screen.compositeMin !== null ? 1 : 0) +
    (screen.conditionMin !== null ? 1 : 0) +
    (screen.division ? 1 : 0) +
    (screen.industry ? 1 : 0);
  const [query, setQuery] = useState(() => writeScreen(screen));
  useEffect(() => {
    const qs = writeScreen(screen);
    const id = setTimeout(() => {
      setQuery(qs);
      window.history.replaceState(null, "", qs ? `${pathname}?${qs}` : pathname);
    }, 300);
    return () => clearTimeout(id);
  }, [screen, pathname]);

  const { state, retry } = useResource<ScreenerPayload>(`/api/sec/screener${query ? `?${query}` : ""}`, { keepPrevious: true });
  const data = shown(state)?.data ?? null;
  const updating = state.status === "loading" && data !== null;

  const setBound = (k: ScreenRatio, v: number | null) =>
    setScreen((s) => {
      const bounds = { ...s.bounds };
      if (v === null) delete bounds[k];
      else bounds[k] = v;
      return { ...s, bounds };
    });
  const sortBy = (k: SortKey) => setScreen((s) => ({ ...s, sort: k, dir: s.sort === k ? (s.dir === "asc" ? "desc" : "asc") : defaultDir(k) }));
  // A quick screen keeps what you chose around it: size, sector, industry and your weights.
  const withPreset = (s: Screen, p: (typeof PRESET_KEYS)[number]): Screen => ({ ...EMPTY_SCREEN, ...PRESETS[p], size: s.size, division: s.division, industry: s.industry, weights: s.weights });
  const activePreset = PRESET_KEYS.find((p) => writeScreen(withPreset(screen, p)) === writeScreen(screen));

  return (
    <div className="space-y-5">
      <div>
        <h1 className="page-title">{S.title}</h1>
        <p className="mt-1 text-body text-muted-foreground max-w-2xl">
          {data ? fill(S.intro, { n: fmtNum(data.total, lang, 0), year: data.year }) : S.disclaimer}
        </p>
      </div>

      <section aria-label={S.filters} className="rounded-xl border border-line bg-panel p-4 sm:p-5 space-y-5">
        <div>
          <p className="control-label mb-1.5">{S.presets}</p>
          <div className="flex flex-wrap gap-2">
            {PRESET_KEYS.map((p) => (
              <button
                key={p}
                type="button"
                aria-pressed={activePreset === p}
                onClick={() => setScreen((s) => withPreset(s, p))}
                className={`h-11 sm:h-8 px-3.5 rounded-full text-ui font-medium border transition-colors ${activePreset === p ? "bg-fg text-bg border-fg" : "border-line text-muted-foreground hover:text-fg hover:border-line-strong"}`}
              >
                {S.presetNames[p]}
              </button>
            ))}
          </div>
        </div>

        {/* Phones: quick screens first, the detailed filters behind one button, so results come sooner. */}
        <button
          type="button"
          aria-expanded={moreFilters}
          aria-controls="screener-more"
          onClick={() => setMoreFilters((v) => !v)}
          className={buttonClass("secondary", true, "w-full justify-between sm:hidden")}
        >
          <span>{activeFilters > 0 ? fill(S.moreFiltersOn, { n: activeFilters }) : S.moreFilters}</span>
          <ChevronDownIcon size={16} className={moreFilters ? "rotate-180" : ""} />
        </button>
        <div id="screener-more" className={`space-y-5 ${moreFilters ? "" : "hidden"} sm:block`}>
        <FactorControls screen={screen} setScreen={setScreen} />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_auto]">
          <SelectField label={S.sector} value={screen.division ?? ""} onChange={(v) => setScreen((s) => ({ ...s, division: (v || null) as Division | null }))}>
            <option value="">{S.allSectors}</option>
            {DIVISIONS.map((d) => (
              <option key={d} value={d}>
                {S.divisions[d]}
              </option>
            ))}
          </SelectField>
          <TextField label={S.industry} placeholder={S.industryPlaceholder} value={screen.industry} onChange={(v) => setScreen((s) => ({ ...s, industry: v.slice(0, 60) }))} />
          <div>
            <p className="control-label mb-1.5" id="size-label">
              {S.size}
            </p>
            <Segmented fill label={S.size} value={screen.size} onChange={(v) => setScreen((s) => ({ ...s, size: v as Size }))} options={SIZES.map((z) => ({ value: z, label: S.sizes[z] }))} />
          </div>
        </div>

        <fieldset>
          <legend className="control-label mb-1.5">{S.filters}</legend>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {SCREEN_RATIOS.map((k) => (
              <NumberField
                key={k}
                label={`${S.ratios[k]} (${MAX_FILTERS.has(k) ? S.max : S.min})`}
                value={screen.bounds[k] ?? null}
                onChange={(v) => setBound(k, v)}
                scale={isPercent(k) ? 100 : 1}
                digits={isPercent(k) ? 1 : 2}
                suffix={isPercent(k) ? "%" : "x"}
              />
            ))}
          </div>
        </fieldset>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => setScreen((s) => ({ ...EMPTY_SCREEN, size: s.size, weights: s.weights }))} className={buttonClass("ghost", true, "text-muted-foreground")}>
            <CloseIcon size={14} />
            {S.clear}
          </button>
          <SavedScreens query={writeScreen(screen)} onOpen={(q) => setScreen(parseScreen(new URLSearchParams(q)))} />
        </div>
      </section>

      <Panel
        title={data ? fill(S.results, { m: fmtNum(data.matched, lang, 0), t: fmtNum(data.total, lang, 0) }) : S.resultsTitle}
        description={data && data.matched > data.rows.length ? S.showing : undefined}
        id="screener-results"
      >
        {state.status === "error" ? (
          <IssueNote issue={state.issue} onRetry={retry} />
        ) : !data ? (
          <>
            <p role="status" className="sr-only">{t.ux.loading}</p>
            <Skeleton className="h-80 w-full rounded-lg" />
          </>
        ) : data.rows.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted-foreground">{S.noMatch}</p>
        ) : (
          <div className={`transition-opacity ${updating ? "opacity-60" : ""}`} aria-busy={updating}>
            <Results rows={data.rows} screen={screen} sortBy={sortBy} lang={lang} />
          </div>
        )}
        {data && (
          <div className="mt-4 max-w-[68ch] space-y-1 text-xs text-muted-foreground leading-relaxed">
            <p>{fill(S.factorMethod, { prev: data.year - 1 })}</p>
            <p>{fill(S.method, { year: data.year })}</p>
            <p>
              {fill(S.source, { d: fmtAsOf(data.updatedAt, lang) })} · {S.disclaimer}
            </p>
          </div>
        )}
      </Panel>

      <YourCompanies weights={screen.weights} lang={lang} />
    </div>
  );
}

const fmtYield = (v: number, lang: Lang) => `${v < 0 ? "−" : ""}${fmtNum(Math.abs(v) * 100, lang, 1)}%`;

/** Value and momentum for the companies you follow, hold or research: the ones with stored prices. */
function YourCompanies({ weights, lang }: { weights: Weights; lang: Lang }) {
  const { t } = useI18n();
  const Y = t.screener.yours;
  const hydrated = useHydrated();
  const watch = useWatchlist();
  const followed = useMemo(() => [...watch.list].slice(0, MAX_YOURS), [watch.list]);
  const url = `/api/screener/yours${followed.length ? `?s=${followed.map(encodeURIComponent).join(",")}` : ""}`;
  return (
    <Panel title={Y.title} description={Y.intro} id="your-value-momentum">
      {hydrated ? <YoursTable url={url} weights={weights} lang={lang} /> : <Skeleton className="h-40 w-full rounded-lg" />}
    </Panel>
  );
}

function YoursTable({ url, weights, lang }: { url: string; weights: Weights; lang: Lang }) {
  const { t } = useI18n();
  const Y = t.screener.yours;
  const { state, retry } = useResource<YoursPayload>(url, { keepPrevious: true });
  const data = shown(state)?.data ?? null;
  if (state.status === "error") return <IssueNote issue={state.issue} onRetry={retry} />;
  if (!data)
    return (
      <>
        <p role="status" className="sr-only">
          {t.ux.loading}
        </p>
        <Skeleton className="h-40 w-full rounded-lg" />
      </>
    );
  if (data.rows.length === 0) return <p className="py-6 text-ui text-muted-foreground">{Y.empty}</p>;
  const cell = (r: YourRow, k: "earningsYield" | "fcfYield" | "momentum") => {
    const v = r[k];
    if (v !== null) return fmtYield(v, lang);
    const why = r.why[k] as YourMissing | undefined;
    return <span className="text-2xs text-muted-foreground">{why ? Y.why[why] : "—"}</span>;
  };
  const src = Y.priceSources[data.priceSource as "FMP"] ?? data.priceSource;
  return (
    <div className="space-y-3">
      <DataTable label={Y.tableLabel} density="compact" minWidth="640px">
        <thead>
          <tr>
            <Th pin>{Y.cols.company}</Th>
            <Th num>{Y.cols.earningsYield}</Th>
            <Th num>{Y.cols.fcfYield}</Th>
            <Th num>{Y.cols.momentum}</Th>
            <Th num>{Y.cols.composite}</Th>
            <Th num>{Y.cols.marketCap}</Th>
          </tr>
        </thead>
        <tbody>
          {data.rows.map((r) => (
            <Tr key={r.symbol} hover>
              <Td pin className="max-w-[13rem] py-0 lg:max-w-[18rem]">
                <Link href={`/stock/${encodeURIComponent(r.symbol)}`} prefetch={false} data-nav-item className="group flex min-h-11 min-w-0 items-center sm:min-h-8">
                  <span className="flex min-w-0 items-baseline gap-2">
                    <span className="shrink-0 font-semibold group-hover:underline">{r.symbol}</span>
                    {r.name && <span className="truncate text-muted-foreground">{companyName(r.name)}</span>}
                  </span>
                </Link>
              </Td>
              <Td num>{cell(r, "earningsYield")}</Td>
              <Td num>{cell(r, "fcfYield")}</Td>
              <Td num>{cell(r, "momentum")}</Td>
              <Td num>{fmtScore(r.factors ? composite(r.factors, weights) : null, lang)}</Td>
              <Td num className="text-muted-foreground">
                {r.marketCap ? `$${fmtBig(r.marketCap.value)}` : "—"}
              </Td>
            </Tr>
          ))}
        </tbody>
      </DataTable>
      <div className="max-w-[68ch] space-y-1 text-xs leading-relaxed text-muted-foreground">
        <p>{fill(Y.how, { year: data.year })}</p>
        <p>{fill(Y.source, { src, d: data.pricesAt ? fmtAsOf(data.pricesAt, lang) : "—", s: fmtAsOf(data.secUpdatedAt, lang) })}</p>
      </div>
    </div>
  );
}

function Results({ rows, screen, sortBy, lang }: { rows: ScreenHit[]; screen: Screen; sortBy: (k: SortKey) => void; lang: Lang }) {
  const { t } = useI18n();
  const S = t.screener;
  const [open, setOpen] = useState<string | null>(null);
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  // Ratio columns after the scores: the ones being filtered or sorted on first, then the usual ones, at most 4.
  const cols = useMemo(() => {
    const picked = new Set<ScreenRatio>(SCREEN_RATIOS.filter((k) => screen.bounds[k] !== undefined));
    if ((SCREEN_RATIOS as readonly string[]).includes(screen.sort)) picked.add(screen.sort as ScreenRatio);
    for (const k of ["roic", "revenueGrowth", "fcfMargin", "debtToEquity"] as ScreenRatio[]) picked.add(k);
    return [...picked].slice(0, 4);
  }, [screen.bounds, screen.sort]);
  const span = 5 + FACTORS.length + cols.length + 1;
  const header = (k: SortKey, label: string, num = true) => (
    <SortTh label={label} sortLabel={fill(S.sortBy, { c: label })} active={screen.sort === k} dir={screen.dir} onSort={() => sortBy(k)} num={num} pin={!num} />
  );
  return (
    <DataTable label={S.title} density="compact" minWidth="760px">
      <thead>
        <tr>
          {header("symbol", S.cols.company, false)}
          <Th className="hidden lg:table-cell">{S.cols.industry}</Th>
          {header("condition", S.cols.condition)}
          {header("composite", S.cols.composite)}
          {FACTORS.map((f) => (
            <Fragment key={f}>{header(f, S.cols[f])}</Fragment>
          ))}
          {header("revenue", S.cols.revenue)}
          {cols.map((k) => (
            <Fragment key={k}>{header(k, S.short[k])}</Fragment>
          ))}
          {header("rank", S.cols.rank)}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => {
          const expanded = open === r.symbol;
          const detailId = `${uid}-${r.cik}`;
          return (
            <Fragment key={r.symbol}>
              <Tr hover>
                {/* One line per company: ticker, then its name (and, from lg, its industry in its own column). */}
                <Td pin className="max-w-[13rem] py-0 lg:max-w-[18rem]">
                  <Link href={`/stock/${encodeURIComponent(r.symbol)}`} prefetch={false} data-nav-item className="group flex min-h-11 min-w-0 items-center sm:min-h-8">
                    <span className="flex min-w-0 items-baseline gap-2">
                      <span className="shrink-0 font-semibold group-hover:underline">{r.symbol}</span>
                      <span className="truncate text-muted-foreground">{companyName(r.name)}</span>
                    </span>
                  </Link>
                </Td>
                <Td className="hidden max-w-[16rem] truncate text-muted-foreground lg:table-cell">{titleCase(r.industry) || "—"}</Td>
                <Td num className={screen.conditionMin !== null ? "font-medium" : ""} data-testid="screener-condition">
                  {r.condition === null ? <span className="text-muted-foreground">—</span> : r.condition}
                </Td>
                <Td num className="py-0">
                  <button
                    type="button"
                    aria-expanded={expanded}
                    aria-controls={detailId}
                    aria-label={`${fmtScore(r.composite, lang)}. ${fill(S.detail.show, { s: r.symbol })}`}
                    onClick={() => setOpen(expanded ? null : r.symbol)}
                    className="-mr-1 inline-flex min-h-11 items-center justify-end gap-1 rounded-sm pl-2 pr-1 font-medium tabular-nums hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-8"
                  >
                    {fmtScore(r.composite, lang)}
                    <ChevronDownIcon size={14} className={`text-muted-foreground transition-transform ${expanded ? "rotate-180" : ""}`} />
                  </button>
                </Td>
                {FACTORS.map((f) => (
                  <Td key={f} num className={screen.factorMin[f] !== undefined ? "font-medium" : "text-muted-foreground"}>
                    {fmtScore(r.factors[f], lang)}
                  </Td>
                ))}
                <Td num>{r.revenue === null ? "—" : `$${fmtBig(r.revenue)}`}</Td>
                {cols.map((k) => (
                  <Td key={k} num className={screen.bounds[k] !== undefined ? "font-medium" : ""}>
                    {fmtRatio(k, r.ratios[k], lang)}
                  </Td>
                ))}
                <Td num className="text-muted-foreground">
                  {r.rank === null ? "—" : r.rank + 1}
                </Td>
              </Tr>
              <tr id={detailId} hidden={!expanded} data-testid="score-detail">
                {expanded && (
                  <td colSpan={span} className="bg-muted/50 px-3 py-4 sm:px-4">
                    <ScoreDetail row={r} lang={lang} />
                  </td>
                )}
              </tr>
            </Fragment>
          );
        })}
      </tbody>
    </DataTable>
  );
}

/** The measures behind a company's three scores, with the companies they compare against. */
function ScoreDetail({ row, lang }: { row: ScreenHit; lang: Lang }) {
  const { t } = useI18n();
  const S = t.screener;
  const D = S.detail;
  const g = row.detail.group;
  const groupText = !g
    ? D.none
    : g.level === 4
      ? fill(D.group4, { n: g.size, industry: titleCase(row.industry) || `SIC ${g.code}`, code: g.code })
      : fill(g.level === 3 ? D.group3 : D.group2, { n: g.size, code: g.code });
  return (
    <div className="max-w-4xl space-y-3 whitespace-normal">
      <p className="text-ui text-muted-foreground">{groupText}</p>
      <div className="grid grid-cols-1 gap-x-8 gap-y-4 sm:grid-cols-3">
        {FACTORS.map((f) => (
          <table key={f} className="w-full self-start text-ui">
            <caption className="mb-1 text-left font-medium">
              {S.factors.names[f]} <span className="tabular-nums">{row.factors[f] === null ? `· ${D.noScore}` : fmtScore(row.factors[f], lang)}</span>
            </caption>
            <thead>
              <tr className="text-2xs text-muted-foreground">
                <th scope="col" className="pb-0.5 text-left font-normal">
                  <span className="sr-only">{D.measure}</span>
                </th>
                <th scope="col" className="pb-0.5 pr-3 text-right font-normal">
                  {D.figure}
                </th>
                <th scope="col" className="pb-0.5 text-right font-normal">
                  {D.percentile}
                </th>
              </tr>
            </thead>
            <tbody>
              {MEASURES[f].map((m) => {
                const v = fmtMeasure(m, row.detail.values[m], lang, D.piotroski);
                const p = row.detail.pct[m];
                return (
                  <tr key={m}>
                    <th scope="row" className="py-0.5 pr-3 text-left font-normal text-muted-foreground">
                      {D.measures[m]}
                    </th>
                    <td className="whitespace-nowrap py-0.5 pr-3 text-right tabular-nums">{v ?? D.noFigure}</td>
                    <td className="whitespace-nowrap py-0.5 text-right tabular-nums">{v === null ? "" : p === null ? D.fewPeers : fmtScore(p, lang)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ))}
      </div>
    </div>
  );
}

/** Weights and minimums for the three factors, and the composite's minimum. */
function FactorControls({ screen, setScreen }: { screen: Screen; setScreen: (f: (s: Screen) => Screen) => void }) {
  const { t } = useI18n();
  const F = t.screener.factors;
  const invalidId = useId();
  // Out-of-range minimums stay in the field, marked, and aren't applied (the URL drops them).
  const [typed, setTyped] = useState<Partial<Record<Factor | "composite", number | null>>>({});
  const shownMin = (k: Factor | "composite") => (k in typed ? typed[k]! : k === "composite" ? screen.compositeMin : (screen.factorMin[k] ?? null));
  const setMin = (k: Factor | "composite", v: number | null) => {
    setTyped((x) => ({ ...x, [k]: v }));
    if (!validPct(v)) return;
    setScreen((s) => {
      if (k === "composite") return { ...s, compositeMin: v };
      const factorMin = { ...s.factorMin };
      if (v === null) delete factorMin[k];
      else factorMin[k] = v;
      return { ...s, factorMin };
    });
  };
  // A screen opened from elsewhere (a preset, a saved screen, Clear) replaces what was typed.
  const applied = `${FACTORS.map((f) => screen.factorMin[f] ?? "").join()}|${screen.compositeMin ?? ""}`;
  const [seen, setSeen] = useState(applied);
  if (seen !== applied) {
    setSeen(applied);
    setTyped((x) => Object.fromEntries(Object.entries(x).filter(([, v]) => !validPct(v ?? null))));
  }
  const anyInvalid = (Object.keys(typed) as (Factor | "composite")[]).some((k) => !validPct(typed[k] ?? null));
  const allOff = FACTORS.every((f) => screen.weights[f] === 0);
  return (
    <fieldset>
      <legend className="control-label mb-1">{F.title}</legend>
      <p className="mb-3 max-w-[68ch] text-xs leading-relaxed text-muted-foreground">{F.intro}</p>
      <div className="grid grid-cols-1 gap-x-6 gap-y-5 sm:grid-cols-3">
        {FACTORS.map((f) => (
          <fieldset key={f} className="space-y-2.5" data-testid={`factor-${f}`}>
            <legend className="text-ui font-medium">{F.names[f]}</legend>
            <p className="-mt-1.5 text-xs text-muted-foreground">{F.measures[f]}</p>
            <div>
              <p className="control-label mb-1.5" aria-hidden="true">
                {F.weight}
              </p>
              <Segmented
                label={`${F.names[f]}: ${F.weight}`}
                value={String(screen.weights[f])}
                onChange={(v) => setScreen((s) => ({ ...s, weights: { ...s.weights, [f]: Number(v) } }))}
                options={WEIGHT_STEPS.map((w) => ({ value: String(w), label: F.weights[String(w) as "0"] }))}
              />
            </div>
            <NumberField label={F.min} value={shownMin(f)} onChange={(v) => setMin(f, v)} digits={0} invalid={!validPct(shownMin(f))} describedBy={!validPct(shownMin(f)) ? invalidId : undefined} className="max-w-40" />
          </fieldset>
        ))}
      </div>
      <div className="mt-4 flex flex-wrap items-end gap-x-6 gap-y-2">
        <NumberField
          label={F.compositeMin}
          value={shownMin("composite")}
          onChange={(v) => setMin("composite", v)}
          digits={0}
          invalid={!validPct(shownMin("composite"))}
          describedBy={!validPct(shownMin("composite")) ? invalidId : undefined}
          className="max-w-40"
        />
        <ConditionMin screen={screen} setScreen={setScreen} />
        {allOff && <p className="pb-2.5 text-xs text-muted-foreground">{F.allOff}</p>}
      </div>
      <p id={invalidId} role={anyInvalid ? "alert" : undefined} className={anyInvalid ? "mt-2 text-xs text-down" : "sr-only"}>
        {anyInvalid ? F.invalid : ""}
      </p>
    </fieldset>
  );
}

/** The condition score's minimum, a whole number from 1 to 10 (an invalid one stays in the field, marked, and isn't applied). */
function ConditionMin({ screen, setScreen }: { screen: Screen; setScreen: (f: (s: Screen) => Screen) => void }) {
  const { t } = useI18n();
  const F = t.screener.factors;
  const errId = useId();
  const [typed, setTyped] = useState<number | null | undefined>(undefined);
  const valid = (v: number | null) => v === null || (Number.isInteger(v) && v >= 1 && v <= 10);
  const [seen, setSeen] = useState(screen.conditionMin);
  if (seen !== screen.conditionMin) {
    setSeen(screen.conditionMin);
    if (typed !== undefined && valid(typed)) setTyped(undefined);
  }
  const shown = typed !== undefined ? typed : screen.conditionMin;
  const bad = !valid(shown);
  return (
    <div>
      <NumberField
        label={F.conditionMin}
        value={shown}
        onChange={(v) => {
          setTyped(v);
          if (valid(v)) setScreen((s) => ({ ...s, conditionMin: v }));
        }}
        digits={0}
        invalid={bad}
        describedBy={bad ? errId : undefined}
        className="max-w-40"
      />
      <p id={errId} role={bad ? "alert" : undefined} className={bad ? "mt-1 text-xs text-down" : "sr-only"}>
        {bad ? F.conditionInvalid : ""}
      </p>
    </div>
  );
}

function SelectField({ label, value, onChange, children }: { label: string; value: string; onChange: (v: string) => void; children: React.ReactNode }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="control-label mb-1.5 block">
        {label}
      </label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className="h-11 sm:h-9 w-full rounded-lg border border-input bg-card px-3 text-sm">
        {children}
      </select>
    </div>
  );
}

function TextField({ label, value, onChange, placeholder }: { label: string; value: string; onChange: (v: string) => void; placeholder: string }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="control-label mb-1.5 block">
        {label}
      </label>
      <input
        id={id}
        type="search"
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className="h-11 sm:h-9 w-full rounded-lg border border-input bg-card px-3 text-sm placeholder:text-muted-foreground"
      />
    </div>
  );
}

/** Named screens kept in this browser. */
function SavedScreens({ query, onOpen }: { query: string; onOpen: (q: string) => void }) {
  const { t } = useI18n();
  const S = t.screener;
  const { list, save, remove } = useSavedScreens();
  const [name, setName] = useState("");
  const [naming, setNaming] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const id = useId();
  useEffect(() => {
    if (naming) inputRef.current?.focus();
  }, [naming]);
  return (
    <div className="flex flex-wrap items-center gap-2">
      {naming ? (
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const n = name.trim().slice(0, 40);
            if (n) save({ name: n, query });
            setName("");
            setNaming(false);
          }}
        >
          <label htmlFor={id} className="sr-only">
            {S.saveName}
          </label>
          <input ref={inputRef} id={id} value={name} onChange={(e) => setName(e.target.value)} placeholder={S.saveName} maxLength={40} className="h-11 sm:h-9 w-48 rounded-lg border border-input bg-card px-3 text-sm placeholder:text-muted-foreground" />
          <button type="submit" className={buttonClass("secondary", true)}>
            {S.save}
          </button>
        </form>
      ) : (
        <button type="button" disabled={!query} onClick={() => setNaming(true)} className={buttonClass("ghost", true, "text-muted-foreground")}>
          {S.save}
        </button>
      )}
      {list.length > 0 && (
        <ul className="flex flex-wrap items-center gap-1.5" aria-label={S.saved}>
          {list.map((s) => (
            <li key={s.name} className="inline-flex items-center rounded-lg bg-panel-2 text-ui">
              <button type="button" onClick={() => onOpen(s.query)} className="h-11 sm:h-9 pl-3 pr-1 font-medium">
                {s.name}
              </button>
              <button type="button" onClick={() => remove(s.name)} className="grid h-11 w-10 sm:h-9 sm:w-8 place-items-center text-muted-foreground hover:text-fg" aria-label={fill(S.deleteSaved, { n: s.name })}>
                <CloseIcon size={12} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {list.length > 0 && <SyncNote className="text-xs" />}
    </div>
  );
}
