// Capital allocation for the management report card: where operating cash flow went over the
// years, the return on money reinvested, the change in diluted shares after buybacks, and stock
// pay against free cash flow. Pure; every formula is checked against
// scripts/reference/quant_reference.py ("capital"). Figures come from a company's 10-Ks (XBRL).
import { fail, ok, type Q } from "./result";

export interface CapitalYear {
  label: string;
  end: string;
  operatingCashFlow: number | null;
  capex: number | null;
  acquisitions: number | null;
  dividends: number | null;
  buybacks: number | null;
  debtIssued: number | null;
  debtRepaid: number | null;
  stockComp: number | null;
  dilutedShares: number | null;
  operatingIncome: number | null;
  pretaxIncome: number | null;
  incomeTax: number | null;
  depreciation: number | null;
}

export const USES = ["capex", "acquisitions", "dividends", "buybacks"] as const;
export type Use = (typeof USES)[number];

/** Used when a year's effective tax rate can't be read (a loss before tax, or no tax tagged): the US federal rate. */
export const DEFAULT_TAX = 0.21;
export const MAX_TAX = 0.5;
/** At least this many years with operating cash flow to sum them up. */
export const MIN_YEARS = 3;

const z = (v: number | null) => v ?? 0;
const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);

export interface CashUses {
  years: number;
  from: string;
  to: string;
  /** Operating cash flow over the years. */
  ocf: number;
  totals: Record<Use, number>;
  /** Each use ÷ operating cash flow. */
  shares: Record<Use, number>;
  /** Long-term debt issued − repaid (negative: paid down). */
  netDebt: number;
  /** What's left: ocf + netDebt − the uses (kept as cash, other investments, other financing). */
  kept: number;
}

/**
 * Where the operating cash flow of these years went. A use a company doesn't tag counts as zero
 * (one that pays no dividend tags none). Every year needs its operating cash flow.
 */
export function cashUses(years: readonly CapitalYear[]): Q<CashUses> {
  if (!years.length) return fail("empty");
  if (years.length < MIN_YEARS) return fail("too_short");
  if (years.some((y) => y.operatingCashFlow === null || !Number.isFinite(y.operatingCashFlow))) return fail("invalid_input");
  const ocf = sum(years.map((y) => y.operatingCashFlow!));
  if (!(ocf > 0)) return fail("invalid_input");
  const totals = Object.fromEntries(USES.map((u) => [u, sum(years.map((y) => z(y[u])))])) as Record<Use, number>;
  const shares = Object.fromEntries(USES.map((u) => [u, totals[u] / ocf])) as Record<Use, number>;
  const netDebt = sum(years.map((y) => z(y.debtIssued) - z(y.debtRepaid)));
  return ok({ years: years.length, from: years[0].label, to: years.at(-1)!.label, ocf, totals, shares, netDebt, kept: ocf + netDebt - sum(USES.map((u) => totals[u])) });
}

/** The year's effective tax rate (income tax ÷ pretax income) within 0–50%, or 21% when it can't be read. */
export function taxRate(y: Pick<CapitalYear, "pretaxIncome" | "incomeTax">): number {
  if (y.pretaxIncome === null || y.incomeTax === null || !(y.pretaxIncome > 0)) return DEFAULT_TAX;
  return Math.min(MAX_TAX, Math.max(0, y.incomeTax / y.pretaxIncome));
}

/** Net operating profit after tax: operating income × (1 − the year's tax rate). */
export function nopat(y: Pick<CapitalYear, "operatingIncome" | "pretaxIncome" | "incomeTax">): number | null {
  return y.operatingIncome === null ? null : y.operatingIncome * (1 - taxRate(y));
}

export interface Roiic {
  value: number;
  nopatFrom: number;
  nopatTo: number;
  /** Capex + acquisitions − depreciation over the years after the first. */
  reinvested: number;
  from: string;
  to: string;
}

/**
 * Return on incremental invested capital over the last `span` years: the growth in NOPAT from
 * the first to the last year, over the money reinvested in between (capex and acquisitions,
 * less depreciation, in each year after the first). No meaning when nothing net was reinvested.
 */
export function roiic(years: readonly CapitalYear[], span: number): Q<Roiic> {
  if (!years.length) return fail("empty");
  if (span < 1 || years.length < span + 1) return fail("too_short");
  const first = years.length - 1 - span;
  const last = years.length - 1;
  const a = nopat(years[first]);
  const b = nopat(years[last]);
  if (a === null || b === null) return fail("invalid_input");
  const slice = years.slice(first + 1, last + 1);
  if (slice.some((y) => y.capex === null || y.depreciation === null)) return fail("invalid_input");
  const reinvested = sum(slice.map((y) => y.capex! + z(y.acquisitions) - y.depreciation!));
  if (!(reinvested > 0)) return fail("invalid_input");
  return ok({ value: (b - a) / reinvested, nopatFrom: a, nopatTo: b, reinvested, from: years[first].label, to: years[last].label });
}

export interface ShareChange {
  /** Compound change a year: negative when buybacks outran the shares issued. */
  value: number;
  from: number;
  to: number;
  years: number;
}

/** Diluted shares' compound change a year from the first year to the last: dilution net of buybacks. */
export function shareChange(years: readonly CapitalYear[]): Q<ShareChange> {
  const withShares = years.filter((y) => y.dilutedShares !== null && y.dilutedShares > 0);
  if (!withShares.length) return fail("empty");
  if (withShares.length < 2) return fail("too_short");
  const a = withShares[0];
  const b = withShares.at(-1)!;
  const n = years.indexOf(b) - years.indexOf(a);
  return ok({ value: (b.dilutedShares! / a.dilutedShares!) ** (1 / n) - 1, from: a.dilutedShares!, to: b.dilutedShares!, years: n });
}

export interface StockPay {
  value: number;
  stockComp: number;
  fcf: number;
}

/** Stock-based pay over free cash flow (operating cash flow − capex), both summed over the years. */
export function stockPayToFcf(years: readonly CapitalYear[]): Q<StockPay> {
  if (!years.length) return fail("empty");
  if (years.some((y) => y.operatingCashFlow === null || y.capex === null || y.stockComp === null)) return fail("invalid_input");
  const fcf = sum(years.map((y) => y.operatingCashFlow! - y.capex!));
  if (!(fcf > 0)) return fail("invalid_input");
  const stockComp = sum(years.map((y) => y.stockComp!));
  return ok({ value: stockComp / fcf, stockComp, fcf });
}
