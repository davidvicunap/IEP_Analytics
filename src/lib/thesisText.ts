// Live-thesis alerts in words, for the page and for phone notifications (server side): plain
// functions over the core dictionary, no React.
import { fmtDate, fmtNum, fmtPrice, type Lang } from "./format";
import type { CoreDict } from "./i18n/es";
import { fill } from "./i18n/fill";
import { KPI_DIGITS, KPI_UNIT, type KpiKey } from "./kpis";
import type { SignalData, SignalKind } from "./thesis";

type T = CoreDict["thesis"];

/** "10-for-1" / "1-for-10" from a split ratio. */
export function splitRatioText(ratio: number, T: T): string {
  return ratio >= 1 ? fill(T.splitRatio.forward, { k: Math.round(ratio) }) : fill(T.splitRatio.reverse, { k: Math.round(1 / ratio) });
}

export const pctText = (v: number, lang: Lang) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${fmtNum(Math.abs(v), lang, 1)}%`;

/** Growth and change carry their sign; margins, returns and multiples don't (only a minus). */
const SIGNED = new Set<KpiKey>(["revenueGrowth", "shareChange"]);

/** A business figure (or a line set on it) in its unit: "+12.3%", "30.6%", "2.45×". */
export function kpiValueText(metric: KpiKey, v: number, lang: Lang): string {
  const unit = KPI_UNIT[metric];
  const sign = v < 0 ? "−" : v > 0 && SIGNED.has(metric) ? "+" : "";
  return `${sign}${fmtNum(Math.abs(v), lang, KPI_DIGITS[unit])}${unit === "pct" ? "%" : "×"}`;
}

/** "the 12 months to Q1 FY2027" or "FY2026". */
export const kpiPeriodText = (basis: "ttm" | "fy", label: string, T: T) => fill(T.kpi.periods[basis], { q: label });

/** The alert in one sentence, with the figures that raised it. */
export function alertText(a: { kind: SignalKind; data: SignalData }, T: T, lang: Lang): string {
  const d = a.data;
  const v = d.level !== undefined ? fmtPrice(d.level, lang) : "—";
  const p = d.price !== undefined ? fmtPrice(d.price, lang) : "—";
  switch (a.kind) {
    case "stop":
    case "target":
      return fill(T.alerts[a.kind], { v, p });
    case "fairValue":
      return fill(T.alerts.fairValue[d.op ?? "above"], { v, p });
    case "reviewBy":
      return fill(T.alerts.reviewBy, { d: d.date ? fmtDate(d.date, lang) : "—" });
    case "price":
      return fill(T.alerts.price[d.op ?? "below"], { v, p });
    case "move":
      return fill(T.alerts.move, { c: d.changePct !== undefined ? pctText(d.changePct, lang) : "—", x: fmtNum(d.pct ?? 0, lang, 2) });
    case "verdict":
      return fill(T.alerts.verdict, { a: d.area ? T.areas[d.area] : "—", n: d.now ? T.levels[d.now] : "—", m: d.min ? T.minsShort[d.min] : "—" });
    case "report":
      return fill(T.alerts.report, { f: d.form ?? "", d: d.filed ? fmtDate(d.filed, lang) : "—" });
    case "results":
      return fill(T.alerts.results, { d: d.date ? fmtDate(d.date, lang) : "—" });
    case "split":
      return fill(d.adjusted ? T.alerts.split.adjusted : T.alerts.split.check, { r: splitRatioText(d.ratio ?? 1, T), d: d.date ? fmtDate(d.date, lang) : "—" });
    case "listing":
      return d.to ? fill(T.alerts.renamed, { to: d.to }) : T.alerts.delisted;
    case "kpi": {
      if (!d.metric || d.reading === undefined || d.level === undefined) return T.types.kpi;
      const text = fill(T.alerts.kpi[d.keep ?? "above"], {
        m: T.kpi.names[d.metric],
        r: kpiValueText(d.metric, d.reading, lang),
        p: kpiPeriodText(d.basis ?? "fy", d.period ?? "—", T),
        l: kpiValueText(d.metric, d.level, lang),
      });
      return d.form && d.filed ? `${text} · ${fill(T.alerts.kpiFiled, { f: d.form, d: fmtDate(d.filed, lang) })}` : text;
    }
  }
}

