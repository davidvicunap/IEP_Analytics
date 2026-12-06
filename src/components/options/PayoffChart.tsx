"use client";

// The options lab's payoff chart: profit or loss by the stock's price at expiry (the measure,
// --chart-1) and on the day picked (--series-2), zero and today's price as reference lines, the
// gain and loss under the expiry line tinted. Pointer and arrow keys move a readout along the
// prices; the figures are in the table behind the frame.
import { useId, useMemo, useState } from "react";
import { fmtNum } from "@/lib/format";
import { fill, useI18n } from "@/lib/i18n";
import { fmtMoney } from "@/lib/money";
import type { CurvePoint } from "@/lib/optionsLab";
import { ChartFrame } from "../ui/chart";
import { DataTable, RowHeader, Td, Th } from "../ui/table";

type Lang = "es" | "en";

/** A profit or loss: "+US$ 230.00", "−US$ 41.50", "US$ 0.00". */
export function fmtPnl(v: number, lang: Lang): string {
  const zero = Math.round(v * 100) === 0;
  return `${zero ? "" : v > 0 ? "+" : "−"}${fmtMoney(zero ? 0 : Math.abs(v), "USD", lang)}`;
}

/** Round steps (1, 2, 2.5 or 5 × a power of ten) giving at most `max` intervals. */
function niceTicks(lo: number, hi: number, max = 5): number[] {
  const span = hi - lo || 1;
  const raw = span / max;
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw) ?? 10 * p;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(Math.round(v / step) * step);
  return out;
}

const axisMoney = (v: number, lang: Lang) => `${v < 0 ? "−" : ""}US$ ${fmtNum(Math.abs(v), lang, 0)}`;

export default function PayoffChart({
  curve,
  spot,
  strikes,
  when,
  source,
}: {
  curve: CurvePoint[];
  spot: number;
  /** The table lists these prices too (the curve has a point on each). */
  strikes: readonly number[];
  /** How the second line is named: "Today" or "On Jan 5, 2027". */
  when: { label: string; phrase: string };
  source: { name: string; at?: string };
}) {
  const { t, lang } = useI18n();
  const C = t.options.chart;
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const lo = curve[0].price;
  const hi = curve[curve.length - 1].price;
  const values = curve.flatMap((c) => (c.before === null ? [c.expiry] : [c.expiry, c.before]));
  const vMin = Math.min(0, ...values);
  const vMax = Math.max(0, ...values);
  const pad = (vMax - vMin || 1) * 0.08;
  const bottom = vMin - pad;
  const top = vMax + pad;
  const x = (p: number) => ((p - lo) / (hi - lo)) * 100;
  const y = (v: number) => ((top - v) / (top - bottom)) * 100;
  const y0 = y(0);
  const path = (k: "expiry" | "before") =>
    curve
      .filter((c) => c[k] !== null)
      .map((c, i) => `${i ? "L" : "M"}${x(c.price).toFixed(3)},${y(c[k]!).toFixed(3)}`)
      .join(" ");
  const expiryPath = path("expiry");
  const area = `${expiryPath} L100,${y0} L0,${y0} Z`;
  const hasBefore = curve[0].before !== null;

  const nearestSpot = useMemo(() => curve.reduce((best, c, i) => (Math.abs(c.price - spot) < Math.abs(curve[best].price - spot) ? i : best), 0), [curve, spot]);
  const [picked, setPicked] = useState<number | null>(null);
  const sel = picked !== null && picked < curve.length ? picked : nearestSpot;
  const p = curve[sel];
  const pick = (clientX: number, el: HTMLElement) => {
    const box = el.getBoundingClientRect();
    const price = lo + Math.min(1, Math.max(0, (clientX - box.left) / box.width)) * (hi - lo);
    setPicked(curve.reduce((best, c, i) => (Math.abs(c.price - price) < Math.abs(curve[best].price - price) ? i : best), 0));
  };

  const yTicks = niceTicks(bottom, top);
  const xTicks = niceTicks(lo, hi, 6).filter((v) => v >= lo && v <= hi);
  const rows = useMemo(() => {
    const every = Math.max(1, Math.ceil(curve.length / 12));
    return curve.filter((c, i) => i % every === 0 || i === curve.length - 1 || strikes.includes(c.price));
  }, [curve, strikes]);

  const legend = [
    { label: C.expiry, mark: "line" as const, color: "var(--chart-1)" },
    ...(hasBefore ? [{ label: when.label, mark: "line" as const, color: "var(--series-2)" }] : []),
    { label: C.spot, mark: "dash" as const, color: "var(--chart-reference)" },
  ];

  return (
    <ChartFrame
      title={C.title}
      level={2}
      description={C.description}
      legend={legend}
      tableLabel={C.tableLabel}
      table={() => (
        <DataTable label={C.tableLabel} bleed="none" density="compact" className="max-w-xl">
          <thead>
            <tr>
              <Th>{C.price}</Th>
              <Th num>{C.expiry}</Th>
              {hasBefore && <Th num>{when.label}</Th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.price}>
                <RowHeader num>{fmtMoney(c.price, "USD", lang)}</RowHeader>
                <Td num>{fmtPnl(c.expiry, lang)}</Td>
                {hasBefore && <Td num>{fmtPnl(c.before!, lang)}</Td>}
              </tr>
            ))}
          </tbody>
        </DataTable>
      )}
      source={source}
    >
      <p aria-live="polite" className="num min-h-10 max-w-[68ch] text-ui" data-testid="payoff-readout">
        {fill(C.readout, { p: fmtMoney(p.price, "USD", lang), e: fmtPnl(p.expiry, lang), b: p.before === null ? "" : fmtPnl(p.before, lang), when: when.phrase })}
      </p>
      <div className="mt-2 grid grid-cols-[auto_1fr] gap-x-2">
        <div className="relative h-60 w-16 sm:h-72" aria-hidden="true">
          {yTicks.map((v) => (
            <span key={v} className="num absolute right-0 -translate-y-1/2 whitespace-nowrap text-2xs text-muted-foreground" style={{ top: `${y(v)}%` }}>
              {axisMoney(v, lang)}
            </span>
          ))}
        </div>
        <div
          className="relative h-60 cursor-crosshair touch-pan-y rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-72"
          tabIndex={0}
          role="group"
          aria-label={`${C.title}. ${C.keys}`}
          data-own-keys=""
          data-testid="payoff-chart"
          onPointerMove={(e) => pick(e.clientX, e.currentTarget)}
          onPointerDown={(e) => pick(e.clientX, e.currentTarget)}
          onKeyDown={(e) => {
            const step = e.shiftKey ? 10 : 1;
            if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
              e.preventDefault();
              setPicked(Math.min(curve.length - 1, Math.max(0, sel + (e.key === "ArrowRight" ? step : -step))));
            } else if (e.key === "Home" || e.key === "End") {
              e.preventDefault();
              setPicked(e.key === "Home" ? 0 : curve.length - 1);
            }
          }}
        >
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible" aria-hidden="true">
            <defs>
              <clipPath id={`${uid}-gain`}>
                <rect x={0} y={0} width={100} height={Math.max(0, y0)} />
              </clipPath>
              <clipPath id={`${uid}-loss`}>
                <rect x={0} y={y0} width={100} height={Math.max(0, 100 - y0)} />
              </clipPath>
            </defs>
            {yTicks.map((v) => (
              <line key={v} x1={0} x2={100} y1={y(v)} y2={y(v)} stroke="var(--border)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
            ))}
            <path d={area} fill="color-mix(in oklab, var(--chart-1) 14%, transparent)" clipPath={`url(#${uid}-gain)`} />
            <path d={area} fill="color-mix(in oklab, var(--chart-negative) 9%, transparent)" clipPath={`url(#${uid}-loss)`} />
            <line x1={0} x2={100} y1={y0} y2={y0} stroke="var(--chart-reference)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
            <line x1={x(spot)} x2={x(spot)} y1={0} y2={100} stroke="var(--chart-reference)" strokeWidth={1} strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />
            {hasBefore && <path d={path("before")} fill="none" stroke="var(--series-2)" strokeWidth={2} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />}
            <path d={expiryPath} fill="none" stroke="var(--chart-1)" strokeWidth={2} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
            <line x1={x(p.price)} x2={x(p.price)} y1={0} y2={100} stroke="var(--fg)" strokeOpacity={0.35} strokeWidth={1} vectorEffect="non-scaling-stroke" />
          </svg>
          {/* Round markers drawn in HTML so the stretched SVG doesn't squash them. */}
          {[
            { v: p.expiry, color: "var(--chart-1)" },
            ...(p.before === null ? [] : [{ v: p.before, color: "var(--series-2)" }]),
          ].map((m, i) => (
            <span key={i} className="absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-background" style={{ left: `${x(p.price)}%`, top: `${y(m.v)}%`, background: m.color }} aria-hidden="true" />
          ))}
        </div>
        <div />
        <div className="relative mt-1 h-5 text-2xs text-muted-foreground" aria-hidden="true">
          {xTicks.map((v, i) => (
            <span key={v} className={`num absolute whitespace-nowrap ${x(v) > 90 ? "-translate-x-full" : x(v) < 10 ? "" : "-translate-x-1/2"} ${i % 2 === 1 ? "max-sm:hidden" : ""}`} style={{ left: `${x(v)}%` }}>
              {fmtMoney(v, "USD", lang).replace(/\.00$/, "")}
            </span>
          ))}
        </div>
      </div>
    </ChartFrame>
  );
}
