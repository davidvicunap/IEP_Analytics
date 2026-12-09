// Management report card, the pure part: a company's last ten fiscal years from its 10-Ks (XBRL)
// turned into what management did with the cash and how well money reinvested has paid. The
// formulas live in quant/capital.ts; this picks the years and the windows.
import { USES, cashUses, roiic, shareChange, stockPayToFcf, type CapitalYear, type CashUses, type Roiic, type ShareChange, type StockPay, type Use } from "./quant/capital";
import type { Q } from "./quant/result";
import type { Cell, LineKey, StatementSet } from "./secFinancials";

export const REPORT_YEARS = 10;
export const RETURN_SPAN = 5;

/** A reported figure, not one we projected or summed over the last four quarters. */
const reported = (c: Cell | undefined) => (c && c.value !== null && Number.isFinite(c.value) && c.derived !== "projection" && c.derived !== "ttm" ? c.value : null);

/** The last `max` fiscal years, oldest first, with the figures the report card reads. */
export function capitalYears(annual: StatementSet, max = REPORT_YEARS): CapitalYear[] {
  const at = (key: LineKey, i: number) => reported(annual.lines[key]?.[i]);
  const first = Math.max(0, annual.periods.length - max);
  return annual.periods.slice(first).map((p, k) => {
    const i = first + k;
    return {
      label: p.label,
      end: p.end,
      operatingCashFlow: at("operatingCashFlow", i),
      capex: at("capex", i),
      acquisitions: at("acquisitions", i),
      dividends: at("dividendsPaid", i),
      buybacks: at("buybacks", i),
      debtIssued: at("debtIssued", i),
      debtRepaid: at("debtRepaid", i),
      stockComp: at("stockComp", i),
      dilutedShares: at("dilutedShares", i),
      operatingIncome: at("operatingIncome", i),
      pretaxIncome: at("pretaxIncome", i),
      incomeTax: at("incomeTax", i),
      depreciation: at("depreciation", i),
    };
  });
}

export interface YearSpan {
  from: string;
  to: string;
}

export interface ManagementSummary {
  years: CapitalYear[];
  /** The years the cash sums cover: the latest run of consecutive years with operating cash flow. */
  cash: CapitalYear[];
  uses: Q<CashUses>;
  /**
   * Uses with no figure in any of those years. The sums count them as zero, but a company may
   * report them on a line of its own that the SEC's company facts don't carry (MSFT's
   * acquisitions), so the page says so instead of showing 0%.
   */
  untagged: Use[];
  /**
   * Years among those that give no capital spending while others do. Every business spends some
   * each year, so a gap means a tag we don't read (NVDA's before FY2022), not zero. A year without
   * acquisitions, dividends or buybacks usually had none, and counts as zero.
   */
  capexGaps: string[];
  /** Whether any of those years gives long-term debt issued or repaid. */
  debtTagged: boolean;
  roiic: Q<Roiic>;
  /** Why there's no return on money reinvested, in words the page can say. */
  roiicWhy: "too_short" | "missing" | "not_reinvested" | null;
  shares: Q<ShareChange>;
  sharesWindow: YearSpan | null;
  stockPay: Q<StockPay>;
  stockPayWhy: "missing" | "negative_fcf" | null;
  stockPayWindow: YearSpan | null;
  /** Buybacks ÷ stock pay over the same years: above 1, buybacks did more than offset the shares given to staff. */
  buybacksToStockPay: number | null;
}

const span = (ys: CapitalYear[]): YearSpan | null => (ys.length ? { from: ys[0].label, to: ys.at(-1)!.label } : null);

/** The run of consecutive years meeting `ok` that ends at the latest year meeting it. */
export function lastRun(years: CapitalYear[], ok: (y: CapitalYear) => boolean): CapitalYear[] {
  let end = years.length - 1;
  while (end >= 0 && !ok(years[end])) end--;
  if (end < 0) return [];
  let start = end;
  while (start > 0 && ok(years[start - 1])) start--;
  return years.slice(start, end + 1);
}

export function managementSummary(annual: StatementSet): ManagementSummary {
  const years = capitalYears(annual);
  // Sums run over consecutive years only, so "from … to …" never skips a year in between.
  const cash = lastRun(years, (y) => y.operatingCashFlow !== null);
  const pay = lastRun(years, (y) => y.operatingCashFlow !== null && y.capex !== null && y.stockComp !== null);
  const sbc = pay.reduce((s, y) => s + y.stockComp!, 0);
  const bought = pay.reduce((s, y) => s + (y.buybacks ?? 0), 0);
  const withShares = years.filter((y) => y.dilutedShares !== null && y.dilutedShares > 0);
  const r = roiic(years, RETURN_SPAN);
  const window = years.slice(-RETURN_SPAN - 1);
  const missing = window.some((y, i) => y.operatingIncome === null || (i > 0 && (y.capex === null || y.depreciation === null)));
  const pf = stockPayToFcf(pay);
  return {
    years,
    cash,
    uses: cashUses(cash),
    untagged: USES.filter((u) => cash.every((y) => y[u] === null)),
    capexGaps: cash.some((y) => y.capex !== null) ? cash.filter((y) => y.capex === null).map((y) => y.label) : [],
    debtTagged: cash.some((y) => y.debtIssued !== null || y.debtRepaid !== null),
    roiic: r,
    roiicWhy: r.ok ? null : r.reason === "too_short" ? "too_short" : missing ? "missing" : "not_reinvested",
    shares: shareChange(years),
    sharesWindow: withShares.length >= 2 ? span(withShares) : null,
    stockPay: pf,
    stockPayWhy: pf.ok ? null : pay.length ? "negative_fcf" : "missing",
    stockPayWindow: pf.ok ? span(pay) : null,
    buybacksToStockPay: pf.ok && sbc > 0 ? bought / sbc : null,
  };
}

/** Gridlines for an axis from 0 (or below, for a negative year) to `max`: 1, 2, 2.5 or 5 × a power of ten, at most `n` steps. */
export function axisTicks(min: number, max: number, n = 4): number[] {
  const lo = Math.min(0, min);
  const hi = Math.max(0, max);
  if (!(hi > lo)) return [0];
  const raw = (hi - lo) / n;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= raw)!;
  const out: number[] = [];
  for (let v = Math.floor(lo / step) * step; v < hi + step - 1e-9 * step; v += step) out.push(Math.round(v / step) * step);
  return out;
}
