"use client";

import type { Per, Years } from "@/lib/desk";
import type { Mode } from "@/lib/financialsView";
import { useI18n } from "@/lib/i18n";
import type { DeskActions } from "../desk/useDeskState";
import { ChevronDownIcon } from "../icons";
import { Segmented, buttonClass } from "../ui";
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "../ui/dropdown-menu";

const PERS: Per[] = ["annual", "quarterly", "ttm"];
const YEARS: Years[] = ["5", "10", "all"];
const MODES: Mode[] = ["values", "common", "growth"];

/**
 * By year, by quarter or over the last 12 months; how many years; and, where the figures are
 * amounts, how to read them. One set for the table and the chart above it: three groups in a row,
 * or one menu where they don't fit.
 */
export default function Controls({ per, years, mode, base = "revenue", modes: withModes = true, go }: { per: Per; years: Years; mode: Mode; base?: "revenue" | "totalAssets"; modes?: boolean; go: DeskActions }) {
  const { t } = useI18n();
  const pers = PERS.map((p) => ({ value: p, label: p === "ttm" ? t.fin.ttmPer : t.fin[p] }));
  const ranges = YEARS.map((r) => ({ value: r, label: t.fin.ranges[r] }));
  const modes = MODES.map((m) => ({ value: m, label: m === "common" ? t.fin.modes.common[base] : t.fin.modes[m] }));
  const menu = <T extends string>(label: string, value: T, options: { value: T; label: string }[], set: (v: T) => void) => (
    <DropdownMenuRadioGroup value={value} onValueChange={(v) => set(v as T)} aria-label={label} className="border-t border-border pt-1.5 not-first:mt-1.5 first:border-0 first:pt-0">
      <DropdownMenuLabel className="px-2">{label}</DropdownMenuLabel>
      {options.map((o) => (
        <DropdownMenuRadioItem key={o.value} value={o.value} className="min-h-11 px-2 text-ui sm:min-h-8">
          {o.label}
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuRadioGroup>
  );
  const now = [pers.find((x) => x.value === per)!.label, !withModes || mode === "values" ? ranges.find((x) => x.value === years)!.label : modes.find((x) => x.value === mode)!.label];
  return (
    <>
      <div className="hidden shrink-0 items-center gap-2 @min-[62rem]:flex" data-testid="statement-controls">
        <Segmented label={t.fin.periodLabel} value={per} onChange={(v) => go.read({ per: v })} options={pers} />
        <Segmented label={t.fin.rangeLabel} value={years} onChange={(v) => go.read({ years: v })} options={ranges} />
        {withModes && <Segmented label={t.fin.modeLabel} value={mode} onChange={(v) => go.read({ mode: v })} options={modes} />}
      </div>
      <div className="shrink-0 @min-[62rem]:hidden">
        <DropdownMenu>
          <DropdownMenuTrigger className={buttonClass("secondary", true)} data-testid="statement-menu">
            {now.join(", ")}
            <ChevronDownIcon size={14} className="text-muted-foreground" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52 p-1.5">
            {menu(t.fin.periodLabel, per, pers, (v) => go.read({ per: v }))}
            {menu(t.fin.rangeLabel, years, ranges, (v) => go.read({ years: v }))}
            {withModes && menu(t.fin.modeLabel, mode, modes, (v) => go.read({ mode: v }))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </>
  );
}
