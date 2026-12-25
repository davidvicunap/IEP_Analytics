"use client";

import { ChevronDownIcon } from "../icons";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";

export interface PickerGroup<T extends string> {
  label?: string;
  views: { value: T; label: string }[];
}

/** The view's title, and the way to the tab's other views: one line instead of a second row of tabs. */
export function ViewPicker<T extends string>({ label, groups, value, onChange }: { label: string; groups: PickerGroup<T>[]; value: T; onChange: (v: T) => void }) {
  const current = groups.flatMap((g) => g.views).find((v) => v.value === value)?.label ?? "";
  return (
    <DropdownMenu>
      <h2 className="-ml-2 min-w-0">
        <DropdownMenuTrigger
          data-testid="view-picker"
          className="inline-flex h-11 max-w-full items-center gap-1.5 whitespace-nowrap rounded-lg px-2 text-base font-semibold tracking-[-0.015em] hover:bg-muted data-[state=open]:bg-muted sm:h-9 sm:text-lg"
        >
          <span className="truncate">{current}</span>
          <ChevronDownIcon size={16} className="text-muted-foreground" />
          <span className="sr-only">{label}</span>
        </DropdownMenuTrigger>
      </h2>
      <DropdownMenuContent className="w-60 p-1.5">
        <DropdownMenuRadioGroup value={value} onValueChange={(v) => onChange(v as T)}>
          {groups.map((g, i) => (
            <div key={g.label ?? i} role="group" aria-label={g.label} className={i > 0 ? "mt-1.5 border-t border-border pt-1.5" : ""}>
              {g.label && (
                <DropdownMenuLabel aria-hidden="true" className="px-2">
                  {g.label}
                </DropdownMenuLabel>
              )}
              {g.views.map((v) => (
                <DropdownMenuRadioItem key={v.value} value={v.value} className="min-h-11 px-2 text-ui sm:min-h-8">
                  {v.label}
                </DropdownMenuRadioItem>
              ))}
            </div>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
