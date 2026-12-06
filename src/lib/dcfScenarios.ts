// Bear, base and bull DCFs on the FCFF engine (dcfModel.ts), weighted by probabilities you set,
// and a WACC × terminal growth sensitivity table. Each scenario is four drivers; tax, the WACC's
// parts and D&A are shared. Pure: Valuation's DCF view runs it live in the browser, and the
// defaults' figures come from the server (valuationData.ts).
//
// From a scenario's drivers to the engine's yearly assumptions (n projected years, k = 0 … n−1):
//   revenue growth_k = growth₁ + (terminal growth − growth₁) × k / n   (fades toward terminal growth)
//   operating margin_k = margin₀ + (marginₙ − margin₀) × (k + 1) / n   (today's TTM margin → marginₙ)
//   capex_k = D&A_k + reinvestment rate × NOPAT_k, with no change in working capital, so
//   FCFF_k = NOPAT_k × (1 − reinvestment rate).
// Discounted at mid-year; Gordon growth terminal value on the last year's FCFF.
import { DEFAULT_TERMINAL_GROWTH, PROJECTION_YEARS, runDcf, waccOf, type MakerAssumptions, type MakerBase, type MakerData, type MakerIssue } from "./dcfModel";
import type { StatementSet } from "./secFinancials";

export const SCENARIOS = ["bear", "base", "bull"] as const;
export type ScenarioKey = (typeof SCENARIOS)[number];

export interface Drivers {
  /** Revenue growth in the first projected year; it fades in a straight line toward terminal growth. */
  growth1: number;
  /** Operating margin in the last projected year, reached in a straight line from today's. */
  marginN: number;
  /** Net reinvestment (capex − D&A + working capital) as a share of after-tax operating income. */
  reinvestment: number;
  terminalGrowth: number;
  /** 0–1; the three add up to 1. */
  probability: number;
}

/** What every scenario shares. */
export interface Shared {
  /** Today's operating margin (TTM): where every margin path starts. */
  margin0: number;
  /** D&A ÷ revenue (TTM), kept for every year. */
  daPct: number;
  taxRate: number;
  rf: number;
  beta: number;
  erp: number;
  /** Pre-tax. */
  costOfDebt: number;
}

export interface ScenarioSet {
  shared: Shared;
  drivers: Record<ScenarioKey, Drivers>;
}

/** A field outside what the model can mean. */
export type FieldIssue = "missing" | "range";
export type DriverKey = Exclude<keyof Drivers, "probability"> | "probability";
export type SharedKey = Exclude<keyof Shared, "margin0" | "daPct">;

/** What each input may be (as fractions; beta as is). Outside it the model refuses to run. */
export const BOUNDS: Record<DriverKey | SharedKey, [number, number]> = {
  growth1: [-0.5, 1],
  marginN: [-1, 1],
  reinvestment: [-1, 2],
  terminalGrowth: [-0.05, 0.1],
  probability: [0, 1],
  taxRate: [0, 0.6],
  rf: [-0.02, 0.2],
  beta: [-1, 5],
  erp: [0, 0.2],
  costOfDebt: [0, 0.3],
};

const inBounds = (k: DriverKey | SharedKey, v: number | null | undefined): FieldIssue | null => {
  if (v === null || v === undefined || !Number.isFinite(v)) return "missing";
  const [lo, hi] = BOUNDS[k];
  return v < lo || v > hi ? "range" : null;
};

/** The fields of one scenario that can't be used, by name. */
export function driverIssues(d: Partial<Record<DriverKey, number | null>>): Partial<Record<DriverKey, FieldIssue>> {
  const out: Partial<Record<DriverKey, FieldIssue>> = {};
  for (const k of ["growth1", "marginN", "reinvestment", "terminalGrowth", "probability"] as const) {
    const i = inBounds(k, d[k]);
    if (i) out[k] = i;
  }
  return out;
}

export function sharedIssues(s: Partial<Record<SharedKey, number | null>>): Partial<Record<SharedKey, FieldIssue>> {
  const out: Partial<Record<SharedKey, FieldIssue>> = {};
  for (const k of ["taxRate", "rf", "beta", "erp", "costOfDebt"] as const) {
    const i = inBounds(k, s[k]);
    if (i) out[k] = i;
  }
  return out;
}

/** The engine's yearly assumptions for one scenario. */
export function toAssumptions(shared: Shared, d: Drivers, n = PROJECTION_YEARS): MakerAssumptions {
  const years = Array.from({ length: n }, (_, k) => k);
  const growth = years.map((k) => d.growth1 + ((d.terminalGrowth - d.growth1) * k) / n);
  const ebitMargin = years.map((k) => shared.margin0 + ((d.marginN - shared.margin0) * (k + 1)) / n);
  return {
    growth,
    ebitMargin,
    daPct: years.map(() => shared.daPct),
    capexPct: ebitMargin.map((m) => shared.daPct + d.reinvestment * m * (1 - shared.taxRate)),
    nwcPct: years.map(() => 0),
    taxRate: shared.taxRate,
    rf: shared.rf,
    beta: shared.beta,
    erp: shared.erp,
    costOfDebt: shared.costOfDebt,
    waccOverride: null,
    terminal: "gordon",
    terminalGrowth: d.terminalGrowth,
    exitMultiple: 10, // not used: the terminal value is Gordon growth
    midYear: true,
  };
}

export type ScenarioIssue = MakerIssue | "inputs";
export type ScenarioOutcome =
  | { ok: true; perShare: number; upside: number; wacc: number; terminalShare: number }
  | { ok: false; issue: ScenarioIssue; wacc: number | null };

export function runScenario(base: MakerBase, set: ScenarioSet, key: ScenarioKey): ScenarioOutcome {
  const d = set.drivers[key];
  if (Object.keys(driverIssues(d)).length || Object.keys(sharedIssues(set.shared)).length) return { ok: false, issue: "inputs", wacc: null };
  const a = toAssumptions(set.shared, d);
  const wacc = waccOf(base, a).wacc;
  const r = runDcf(base, a);
  if (!r.ok) return { ok: false, issue: r.issue, wacc };
  return { ok: true, perShare: r.result.perShare, upside: r.result.upside, wacc, terminalShare: r.result.terminalShare };
}

/** Probabilities are compared at a tenth of a percentage point, as they're typed. */
const PROB_TOLERANCE = 0.0005;

export type Weighted =
  | { ok: true; perShare: number; upside: number }
  | { ok: false; issue: "probabilities"; sum: number }
  | { ok: false; issue: "scenario"; failed: ScenarioKey[] };

/** Σ probability × value per share, when the probabilities add up to 100 % and every scenario runs. */
export function weightedValue(base: MakerBase, set: ScenarioSet, outcomes: Record<ScenarioKey, ScenarioOutcome>): Weighted {
  const sum = SCENARIOS.reduce((s, k) => s + (Number.isFinite(set.drivers[k].probability) ? set.drivers[k].probability : NaN), 0);
  if (!(Math.abs(sum - 1) <= PROB_TOLERANCE)) return { ok: false, issue: "probabilities", sum };
  const failed = SCENARIOS.filter((k) => !outcomes[k].ok);
  if (failed.length) return { ok: false, issue: "scenario", failed };
  const perShare = SCENARIOS.reduce((s, k) => s + set.drivers[k].probability * (outcomes[k] as { perShare: number }).perShare, 0);
  return { ok: true, perShare, upside: perShare / base.price - 1 };
}

export interface Sensitivity {
  waccs: number[];
  growths: number[];
  /** rows: terminal growth; columns: WACC. Null where the model can't run (growth at or above WACC). */
  cells: (number | null)[][];
  /** The scenario's own WACC and terminal growth (the middle cell). */
  center: { wacc: number; growth: number };
}

const STEPS = [-0.01, -0.005, 0, 0.005, 0.01];

/**
 * Value per share for WACC and terminal growth each ±1 point around the scenario's, half a point
 * apart. The projected years stay as the scenario has them; only the discount rate and the
 * terminal value's growth change, as in a usual sensitivity table.
 */
export function sensitivity(base: MakerBase, set: ScenarioSet, key: ScenarioKey = "base"): Sensitivity | null {
  if (Object.keys(driverIssues(set.drivers[key])).length || Object.keys(sharedIssues(set.shared)).length) return null;
  const a = toAssumptions(set.shared, set.drivers[key]);
  const wacc = waccOf(base, a).wacc;
  const g = a.terminalGrowth;
  const waccs = STEPS.map((s) => wacc + s);
  const growths = STEPS.map((s) => g + s);
  const cells = growths.map((tg) =>
    waccs.map((w) => {
      const r = runDcf(base, { ...a, waccOverride: w, terminalGrowth: tg });
      return r.ok ? r.result.perShare : null;
    }),
  );
  return { waccs, growths, cells, center: { wacc, growth: g } };
}

// ---- The company's own range, for the bear and bull defaults --------------------------------

export interface YearFigure {
  value: number;
  label: string;
}

/** The slowest and fastest revenue growth, and the lowest and highest operating margin, of the last five fiscal years. */
export interface ScenarioHistory {
  growth: { min: YearFigure; max: YearFigure } | null;
  margin: { min: YearFigure; max: YearFigure } | null;
  /** The first and last fiscal year read. */
  from: string | null;
  to: string | null;
}

export const HISTORY_YEARS = 5;
const DAY = 86_400_000;
const yearApart = (a: string, b: string) => Math.abs((Date.parse(b) - Date.parse(a)) / DAY - 365) <= 20;

export function scenarioHistory(annual: StatementSet, years = HISTORY_YEARS): ScenarioHistory {
  const p = annual.periods;
  const rev = (i: number) => annual.lines.revenue?.[i]?.value ?? null;
  const oi = (i: number) => annual.lines.operatingIncome?.[i]?.value ?? null;
  const last = p.length - 1;
  const idx = Array.from({ length: Math.min(years, p.length) }, (_, k) => last - k).reverse();
  const growth: YearFigure[] = [];
  const margin: YearFigure[] = [];
  for (const i of idx) {
    const r = rev(i);
    if (r !== null && r > 0) {
      const o = oi(i);
      if (o !== null) margin.push({ value: o / r, label: p[i].label });
      const prev = i > 0 && yearApart(p[i - 1].end, p[i].end) ? rev(i - 1) : null;
      if (prev !== null && prev > 0) growth.push({ value: r / prev - 1, label: p[i].label });
    }
  }
  const range = (xs: YearFigure[]) =>
    xs.length < 3 ? null : { min: xs.reduce((a, b) => (b.value < a.value ? b : a)), max: xs.reduce((a, b) => (b.value > a.value ? b : a)) };
  return { growth: range(growth), margin: range(margin), from: idx.length ? p[idx[0]].label : null, to: idx.length ? p[last].label : null };
}

// ---- Defaults --------------------------------------------------------------------------------

/** Where a default comes from, for the caption under it. */
export type Source =
  | { kind: "cagr5" | "ttm" | "dcfDefault" }
  | { kind: "slowest" | "fastest" | "lowest" | "highest"; label: string; raw: number; capped: boolean }
  | { kind: "convention" };

export const SCENARIO_GROWTH_CAP: [number, number] = [-0.3, 0.6];
const BEAR_BULL_SPREAD = { growth: 0.05, margin: 0.03 };
export const DEFAULT_PROBABILITIES: Record<ScenarioKey, number> = { bear: 0.25, base: 0.5, bull: 0.25 };
/** Terminal growth: the DCF's default, half a point lower for bear and higher for bull. */
export const DEFAULT_TERMINAL: Record<ScenarioKey, number> = {
  bear: Math.round((DEFAULT_TERMINAL_GROWTH - 0.005) * 1e4) / 1e4,
  base: DEFAULT_TERMINAL_GROWTH,
  bull: Math.round((DEFAULT_TERMINAL_GROWTH + 0.005) * 1e4) / 1e4,
};

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const round4 = (x: number) => Math.round(x * 10_000) / 10_000;

/**
 * Starting scenarios, each figure traceable. Base: the DCF's own defaults (growth from the 5-year
 * revenue CAGR, today's margin) and today's reinvestment rate. Bear and bull: the company's
 * slowest and fastest year of revenue growth and its lowest and highest operating margin of the
 * last five fiscal years (never better than base for bear, nor worse for bull). Without enough
 * history, ±5 points of growth and ±3 of margin, stated as a convention.
 */
export function scenarioDefaults(
  defaults: MakerAssumptions,
  data: Pick<MakerData, "revenue" | "da" | "capex" | "revenueCagr5">,
  history: ScenarioHistory | null,
): { set: ScenarioSet; sources: Record<ScenarioKey, Record<DriverKey, Source>> } {
  const shared: Shared = {
    margin0: defaults.ebitMargin[0],
    daPct: defaults.daPct[0],
    taxRate: defaults.taxRate,
    rf: defaults.rf,
    beta: defaults.beta,
    erp: defaults.erp,
    costOfDebt: defaults.costOfDebt,
  };
  const nopatPct = shared.margin0 * (1 - shared.taxRate);
  const known = data.capex !== null && data.da !== null && data.revenue > 0 && nopatPct > 0;
  const reinvestment = known ? round4(clamp((data.capex! - data.da!) / data.revenue / nopatPct, 0, 1)) : 0;
  const reinvestSource: Source = known ? { kind: "ttm" } : { kind: "convention" };

  const g = defaults.growth[0];
  const m = shared.margin0;
  /** A year from the company's history (capped for growth), or the convention when there's too little history. */
  const pick = (x: YearFigure | undefined, fallback: number, kind: "slowest" | "fastest" | "lowest" | "highest", cap?: [number, number]): [number, Source] => {
    if (!x) return [round4(fallback), { kind: "convention" }];
    const v = cap ? clamp(x.value, cap[0], cap[1]) : x.value;
    return [round4(v), { kind, label: x.label, raw: x.value, capped: v !== x.value }];
  };
  const [bearG, bearGS] = pick(history?.growth?.min, g - BEAR_BULL_SPREAD.growth, "slowest", SCENARIO_GROWTH_CAP);
  const [bullG, bullGS] = pick(history?.growth?.max, g + BEAR_BULL_SPREAD.growth, "fastest", SCENARIO_GROWTH_CAP);
  const [bearM, bearMS] = pick(history?.margin?.min, m - BEAR_BULL_SPREAD.margin, "lowest");
  const [bullM, bullMS] = pick(history?.margin?.max, m + BEAR_BULL_SPREAD.margin, "highest");

  // Bear is never better than base, nor bull worse: then base's own figure stands.
  const order = (v: number, s: Source, side: "bear" | "bull", baseV: number, baseS: Source): [number, Source] =>
    (side === "bear" ? v > baseV : v < baseV) ? [baseV, baseS] : [v, s];
  const baseGS: Source = data.revenueCagr5 !== null ? { kind: "cagr5" } : { kind: "convention" };
  const baseMS: Source = { kind: "ttm" };
  const [bg, bgs] = order(bearG, bearGS, "bear", g, baseGS);
  const [ug, ugs] = order(bullG, bullGS, "bull", g, baseGS);
  const [bm, bms] = order(bearM, bearMS, "bear", m, baseMS);
  const [um, ums] = order(bullM, bullMS, "bull", m, baseMS);

  const conv: Source = { kind: "convention" };
  const drivers: Record<ScenarioKey, Drivers> = {
    bear: { growth1: bg, marginN: bm, reinvestment, terminalGrowth: DEFAULT_TERMINAL.bear, probability: DEFAULT_PROBABILITIES.bear },
    base: { growth1: g, marginN: m, reinvestment, terminalGrowth: DEFAULT_TERMINAL.base, probability: DEFAULT_PROBABILITIES.base },
    bull: { growth1: ug, marginN: um, reinvestment, terminalGrowth: DEFAULT_TERMINAL.bull, probability: DEFAULT_PROBABILITIES.bull },
  };
  const sources: Record<ScenarioKey, Record<DriverKey, Source>> = {
    bear: { growth1: bgs, marginN: bms, reinvestment: reinvestSource, terminalGrowth: conv, probability: conv },
    base: { growth1: baseGS, marginN: baseMS, reinvestment: reinvestSource, terminalGrowth: { kind: "dcfDefault" }, probability: conv },
    bull: { growth1: ugs, marginN: ums, reinvestment: reinvestSource, terminalGrowth: conv, probability: conv },
  };
  return { set: { shared, drivers }, sources };
}
