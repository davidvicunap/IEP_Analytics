"use client";

import { useState } from "react";
import { useI18n } from "@/lib/i18n";
import { MA_LENGTHS, maSeriesVar, toggleStudy, type PriceStudy } from "@/lib/priceChart";
import { priceChartStore, usePriceChartPrefs } from "@/lib/priceChartClient";
import { ChevronDownIcon } from "../icons";
import { buttonClass } from "../ui";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";

/** Our chart's indicators, saved to your account: averages by kind and length, and RSI in its own pane. */
export default function PriceStudiesMenu() {
  const { t } = useI18n();
  const P = t.priceChart;
  const prefs = usePriceChartPrefs();
  const [open, setOpen] = useState(false);
  const groups: { key: "sma" | "ema" | "rsi"; studies: PriceStudy[] }[] = [
    { key: "sma", studies: MA_LENGTHS.map((n) => `sma${n}` as PriceStudy) },
    { key: "ema", studies: MA_LENGTHS.map((n) => `ema${n}` as PriceStudy) },
    { key: "rsi", studies: ["rsi"] },
  ];
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger className={buttonClass("secondary", true, open ? "bg-muted" : "")} data-testid="price-studies">
        {P.indicators}
        {prefs.studies.length > 0 && <span className="num rounded-full bg-muted px-1.5 text-xs text-muted-foreground">{prefs.studies.length}</span>}
        <ChevronDownIcon size={14} className={open ? "rotate-180 transition-transform" : "transition-transform"} />
      </PopoverTrigger>
      <PopoverContent aria-label={P.indicatorsTitle} align="end" sideOffset={8} className="w-[min(20rem,calc(100vw-2rem))] gap-3 rounded-xl p-3">
        {groups.map((g) => (
          <fieldset key={g.key}>
            <legend className="text-xs font-medium text-muted-foreground">{P.groups[g.key]}</legend>
            <ul className="mt-1 flex flex-wrap gap-x-1">
              {g.studies.map((s) => (
                <li key={s}>
                  <label className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md px-1.5 text-sm hover:bg-muted sm:min-h-9">
                    <input type="checkbox" checked={prefs.studies.includes(s)} onChange={() => priceChartStore.write(toggleStudy(prefs, s))} className="h-4 w-4 accent-[var(--foreground)]" />
                    {s !== "rsi" && (
                      <span
                        aria-hidden="true"
                        className={g.key === "sma" ? "h-0.5 w-4 rounded" : "w-4 border-t-2 border-dashed"}
                        style={g.key === "sma" ? { background: `var(${maSeriesVar(s)})` } : { borderColor: `var(${maSeriesVar(s)})` }}
                      />
                    )}
                    {P.studies[s]}
                  </label>
                </li>
              ))}
            </ul>
          </fieldset>
        ))}
        <p className="text-xs leading-relaxed text-muted-foreground">{P.indicatorsNote}</p>
      </PopoverContent>
    </Popover>
  );
}
