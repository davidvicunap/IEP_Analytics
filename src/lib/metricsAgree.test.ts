// One metric, one period, one value: every screen that shows a metric from the catalogue
// (lib/metrics.ts) is asked for it here, on the recorded SEC filings of five companies, and the
// answers must be the same number. The chart's series is what the others are held against, because
// any line on any table can be charted. A screen may have no value (the SEC's yearly frames lack a
// line now and then); it may never have a different one.
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({ unstable_cache: () => () => Promise.reject(new Error("the sample must not use the data cache")) }));
vi.mock("@/db/client", () => ({ getDb: () => null }));

import type { ConditionMeasure } from "./condition";
import { getCondition, type ConditionPayload } from "./conditionData";
import { compsRow } from "./comps";
import { getFinancials, type FinancialsPayload } from "./financials";
import { findings, KEY_METRICS, metricSeries, shownValue, STATEMENT_ROWS } from "./financialsView";
import { KPI_DIGITS, KPI_UNIT, kpiSnapshot } from "./kpis";
import { DERIVED_KEYS, isDerived, unitOf, type DerivedKey, type MetricKey } from "./metrics";
import { metricLine, usable, type Per } from "./metricSeries";
import { companyNewestYear, latestMetricsYear } from "./peers";
import { fcfMarginOf, grossMarginOf, netMarginOf, operatingMarginOf, roaOf, roeOf, roicOf, yearRows, type YearRow } from "./quality";
import { quarterReview, type QuarterMetric } from "./quarterReview";
import { getRatios, type RatiosPayload } from "./ratiosData";
import type { RatioInputs } from "./ratios";
import { SCREEN_RATIOS, type ScreenRow } from "./screener";
import { loadUniverse } from "./screenerData";
import { sampleManifest, secDb } from "./secSample";
import { lineHistory, marginOf, statementColumns } from "./statementColumns";
import { ttmSeries } from "./valuation";

interface Company {
  fin: FinancialsPayload;
  ratios: RatiosPayload;
  condition: ConditionPayload;
  screen: ScreenRow | undefined;
  inputs: RatioInputs;
}
const companies = new Map<string, Company>();
const SYMBOLS = sampleManifest()!.symbols;

beforeAll(async () => {
  const db = (await secDb())!;
  const [ref, universe] = await Promise.all([latestMetricsYear(db), loadUniverse(db)]);
  for (const s of SYMBOLS) {
    const [fin, ratios, condition] = [await getFinancials(s), await getRatios(s), await getCondition(s)];
    if (!fin.ok || !ratios.ok || !condition.ok) throw new Error(`no data for ${s}`);
    const year = (await companyNewestYear(db, fin.data.cik, ref!.year))!;
    companies.set(s, { fin: fin.data, ratios: ratios.data, condition: condition.data, screen: universe!.rows.find((r) => r.symbol === s), inputs: year.inputs });
  }
}, 90_000);

const same = (a: number, b: number) => Math.abs(a - b) <= Math.max(1e-9, Math.abs(b) * 1e-6);

/** Collects what a screen says against what the chart says, by metric and period. */
function against(fin: FinancialsPayload) {
  const differ: string[] = [];
  let compared = 0;
  const charts = new Map<string, Map<string, number | null>>();
  const chart = (k: MetricKey, per: Per) => {
    const id = `${k}|${per}`;
    if (!charts.has(id)) charts.set(id, new Map(metricLine(fin, k, per, "values").points.map((p) => [p.end, p.value])));
    return charts.get(id)!;
  };
  return {
    say(where: string, k: MetricKey, per: Per, end: string, value: number | null | undefined, tolerance?: number) {
      const mine = chart(k, per).get(end);
      if (value === null || value === undefined) return;
      if (mine === undefined) return void differ.push(`${where} ${k} ${end}: ${value}, a period the chart doesn't have`);
      compared++;
      if (mine === null || !(tolerance ? Math.abs(mine - value) <= tolerance : same(value, mine))) differ.push(`${where} ${k} ${end}: ${value}, on the chart ${mine}`);
    },
    done(atLeast: number) {
      expect(differ).toEqual([]);
      // The check says nothing if the screens had nothing to say.
      expect(compared).toBeGreaterThanOrEqual(atLeast);
    },
  };
}

describe.each(SYMBOLS)("%s: one metric has one value", (symbol) => {
  const c = () => companies.get(symbol)!;
  const newest = () => c().fin.annual.periods.at(-1)!.end;

  it("on the statements, by year, quarter and last 12 months", () => {
    const { fin } = c();
    const a = against(fin);
    for (const per of ["annual", "quarterly", "ttm"] as const) {
      const cols = statementColumns(fin, per);
      for (const [statement, rows] of Object.entries(STATEMENT_ROWS))
        for (const row of rows) {
          for (const col of cols.actual) {
            // The cash flow statement prints money going out in parentheses, as the 10-K does: the amount is the same.
            const v = shownValue(row, col.cells, col.prev, "values", statement as keyof typeof STATEMENT_ROWS);
            a.say(`${statement} table`, row.key, per, col.period.end, row.outflow && v !== null ? -v : v);
          }
          for (const f of lineHistory(cols, row.key, statement as keyof typeof STATEMENT_ROWS, 40)) a.say("figure card", row.key, per, f.column.period.end, f.cell.value);
        }
      for (const col of cols.actual) for (const [m, k] of [["gross", "grossMargin"], ["operating", "operatingMargin"], ["net", "netMargin"]] as const) if (usable(k, fin.type, per)) a.say("margin row", k, per, col.period.end, marginOf(col.cells, m));
    }
    a.done(500);
  });

  it("on Ratios, its history and the industry comparison", () => {
    const { fin, ratios } = c();
    const a = against(fin);
    const end = new Map(fin.annual.periods.map((p) => [p.label, p.end]));
    for (const r of ratios.ratios) for (const h of r.history) a.say("ratios", r.key as DerivedKey, "annual", end.get(h.label)!, h.value);
    expect(ratios.period!.end).toBe(newest());
    a.done(30);
  });

  it("in the condition score and side by side", () => {
    const { fin, condition } = c();
    const a = against(fin);
    // The score's own name for one of them; the rest of its measures are its own (scoreAgrees.test.ts).
    const NAME: Partial<Record<ConditionMeasure, DerivedKey>> = { dilution: "shareChange" };
    const DERIVED = new Set<string>(DERIVED_KEYS);
    for (const p of condition.parts)
      for (const m of p.measures) {
        const k = NAME[m.key] ?? (DERIVED.has(m.key) ? (m.key as DerivedKey) : null);
        if (k) a.say("score", k, "annual", newest(), m.value);
      }
    a.done(5);
  });

  it("in the screener", () => {
    const { fin, screen } = c();
    const a = against(fin);
    if (!screen) throw new Error("not in the screener");
    for (const k of SCREEN_RATIOS) a.say("screener", k as DerivedKey, "annual", newest(), screen.ratios[k]);
    a.say("screener", "revenue", "annual", newest(), screen.revenue);
    a.say("screener factors", "fcfGrowth", "annual", newest(), screen.detail.values.fcfGrowth);
    a.done(2);
  });

  it("in comps", () => {
    const { fin, inputs } = c();
    const a = against(fin);
    const row = compsRow({ symbol, name: symbol, marketCap: 1e12, inputs } as unknown as Parameters<typeof compsRow>[0]);
    // Comps shows amounts and margins for every kind of company; the chart only where they say something.
    for (const [k, v] of [["ebitda", row.ebitda], ["freeCashFlow", row.fcf], ["netDebt", inputs.longTermDebt === undefined ? null : row.netDebt], ["revenueGrowth", row.growth], ["operatingMargin", row.operatingMargin], ["netMargin", row.netMargin]] as const) if (usable(k, fin.type, "annual")) a.say("comps", k, "annual", newest(), v);
    a.done(fin.type === "general" ? 5 : 0);
  });

  it("in Highlights: the key figures, the findings and the quality checks", () => {
    const { fin } = c();
    const a = against(fin);
    for (const k of KEY_METRICS) if (usable(k, fin.type, "annual")) metricSeries(fin.annual, k).forEach((v, i) => a.say("key figures", k, "annual", fin.annual.periods[i].end, v));
    for (const f of findings(fin.annual, 5, fin.type)) {
      if (f.kind === "netCash") a.say("findings", "netDebt", "annual", newest(), -f.amount);
      if (f.kind === "netDebt") a.say("findings", "netDebt", "annual", newest(), f.amount);
      if (f.kind === "stockComp" && usable("stockPay", fin.type, "annual")) a.say("findings", "stockPay", "annual", newest(), f.ofRevenue);
      if (f.kind === "margin" && usable("operatingMargin", fin.type, "annual")) a.say("findings", "operatingMargin", "annual", newest(), f.to);
    }
    const CHECKS: [DerivedKey, (r: YearRow) => number | null][] = [["roic", roicOf], ["roe", roeOf], ["roa", roaOf], ["grossMargin", grossMarginOf], ["operatingMargin", operatingMarginOf], ["netMargin", netMarginOf], ["fcfMargin", fcfMarginOf]];
    for (const r of yearRows(fin.annual, fin.shares.splits)) for (const [k, of] of CHECKS) if (usable(k, fin.type, "annual")) a.say("quality checks", k, "annual", r.end, of(r));
    a.done(30);
  });

  it("in a thesis's checks", () => {
    const { fin } = c();
    const a = against(fin);
    const k = kpiSnapshot(fin)!;
    for (const [key, r] of Object.entries(k.values) as [keyof typeof k.values, (typeof k.values)[keyof typeof k.values]][]) {
      // A quarter's average share count has no 12-month sum: the check compares it with a year before.
      if (r.value === null || !usable(key, fin.type, "annual") || (key === "shareChange" && k.basis === "ttm")) continue;
      const by = KPI_UNIT[key] === "pct" ? 100 : 1;
      a.say("thesis", key, k.basis === "ttm" ? "ttm" : "annual", k.end, r.value / by, 0.51 / 10 ** KPI_DIGITS[KPI_UNIT[key]] / by);
    }
    a.done(fin.type === "general" ? 5 : 0);
  });

  it("in the latest quarter and in what a price is measured against", () => {
    const { fin } = c();
    const a = against(fin);
    const q = quarterReview(fin.quarterly)!;
    const K: Record<QuarterMetric, MetricKey> = { revenue: "revenue", grossMargin: "grossMargin", operatingMargin: "operatingMargin", netIncome: "netIncome", eps: "epsDiluted", freeCashFlow: "freeCashFlow" };
    for (const r of q.rows) if (usable(K[r.key], fin.type, "quarterly")) a.say("quarter", K[r.key], "quarterly", q.end, r.now);
    for (const t of ttmSeries(fin.quarterly)) for (const [k, v] of [["revenue", t.revenue], ["netIncome", t.netIncome], ["freeCashFlow", t.fcf], ["equity", t.equity]] as const) a.say("valuation", k, "ttm", t.end, v);
    a.done(20);
  });
});

it("gives every metric a unit, and every ratio the companies it says something about", () => {
  for (const k of DERIVED_KEYS) {
    expect(isDerived(k)).toBe(true);
    expect(["usd", "pct", "x", "perShare", "shares"]).toContain(unitOf(k));
    expect(usable(k, "general", "annual") || usable(k, "bank", "annual")).toBe(true);
  }
});
