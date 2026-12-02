"use client";

import { useState } from "react";
import { fill, useI18n } from "@/lib/i18n";
import { CHART_STUDIES, MAX_STUDIES, toggleStudy } from "@/lib/chartStudies";
import { studiesStore, useChartStudies } from "@/lib/chartStudiesClient";
import { ChevronDownIcon } from "./icons";
import { buttonClass } from "./ui";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";

/**
 * The indicators every TradingView chart opens with (on the stock page and in your canvases),
 * saved to your account: one small button that opens the list, instead of a wall of chips.
 */
export default function ChartStudiesMenu({ align = "right" }: { align?: "left" | "right" }) {
  const { t } = useI18n();
  const C = t.chart.studies;
  const list = useChartStudies();
  const full = list.length >= MAX_STUDIES;
  const [open, setOpen] = useState(false);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger className={buttonClass("secondary", true, open ? "bg-muted" : "")} data-testid="studies-menu">
        {C.menu}
        {list.length > 0 && <span className="num rounded-full bg-muted px-1.5 text-xs text-muted-foreground">{list.length}</span>}
        <ChevronDownIcon size={14} className={open ? "rotate-180 transition-transform" : "transition-transform"} />
      </PopoverTrigger>
      <PopoverContent aria-label={C.title} align={align === "right" ? "end" : "start"} sideOffset={8} className="w-[min(20rem,calc(100vw-2rem))] gap-0 rounded-xl p-3">
        <fieldset>
          <legend className="text-[13px] font-medium">{C.title}</legend>
          <ul className="mt-1.5 grid grid-cols-1 sm:grid-cols-2">
            {CHART_STUDIES.map((s) => {
              const on = list.includes(s);
              return (
                <li key={s}>
                  <label className={`flex min-h-11 items-center gap-2.5 rounded-md px-1.5 text-sm sm:min-h-9 ${!on && full ? "text-muted-foreground" : "cursor-pointer hover:bg-muted"}`}>
                    <input
                      type="checkbox"
                      checked={on}
                      disabled={!on && full}
                      onChange={() => studiesStore.write(toggleStudy(list, s))}
                      className="h-4 w-4 accent-[var(--foreground)]"
                    />
                    {C.names[s]}
                  </label>
                </li>
              );
            })}
          </ul>
        </fieldset>
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground" role="status">
          {full ? fill(C.full, { n: MAX_STUDIES }) : C.note}
        </p>
      </PopoverContent>
    </Popover>
  );
}
