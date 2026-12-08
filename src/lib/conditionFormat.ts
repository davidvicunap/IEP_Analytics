// How each condition measure is written: a share, percentage points, a multiple or a plain number.
// Pure, safe to import from the browser.
import type { ConditionMeasure } from "./condition";
import { fmtFixed, fmtNum, type Lang } from "./format";

type Kind = "pct" | "signedPct" | "pp" | "times" | "number" | "count";

const KIND: Record<ConditionMeasure, Kind> = {
  roic: "pct",
  operatingMargin: "pct",
  grossMargin: "pct",
  fcfMargin: "pct",
  roe: "pct",
  roa: "pct",
  revenueGrowth: "signedPct",
  revenueCagr2: "signedPct",
  epsGrowth: "signedPct",
  fcfGrowth: "signedPct",
  bookGrowth: "signedPct",
  debtToEquity: "times",
  netDebtToEbitda: "times",
  interestCover: "times",
  currentRatio: "times",
  altmanZ: "number",
  equityToAssets: "pct",
  cashConversion: "times",
  accruals: "signedPct",
  piotroski: "count",
  dilution: "signedPct",
  stockPay: "pct",
  payoutCover: "times",
  revenueTrend: "signedPct",
  marginTrend: "pp",
  earningsTrend: "signedPct",
};

/** A measure's value as the card shows it ("18.2%", "+4.1%", "+1.3 pp", "2.40×", "7"); "—" when missing. */
export function fmtMeasure(m: ConditionMeasure, v: number | null, lang: Lang): string {
  if (v === null || !Number.isFinite(v)) return "—";
  switch (KIND[m]) {
    case "pct":
      return `${fmtFixed(v * 100, lang, 1)}%`;
    case "signedPct":
      // Fixed decimals with a sign, so "+16.0%" lines up with "+21.9%".
      return `${fmtFixed(v * 100, lang, 1, true)}%`;
    case "pp":
      return `${fmtFixed(v * 100, lang, 1, true)} pp`;
    case "times":
      return `${fmtFixed(v, lang, 2)}×`;
    case "number":
      return fmtFixed(v, lang, 2);
    case "count":
      return fmtNum(v, lang, 0);
  }
}

