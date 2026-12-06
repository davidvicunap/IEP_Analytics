"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { BacktestIcon, ChevronDownIcon, CloseIcon, FileTextIcon, KeyboardIcon, OptionsIcon, RiskIcon, SearchIcon } from "./icons";
import { openShortcuts } from "./Shortcuts";
import { Kbd } from "./ui/kbd";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { Sheet, SheetContent, SheetTitle } from "./ui/sheet";

/**
 * "More": what sits beside the research: your portfolio's risk, the options lab, the backtester
 * and how numbers are calculated.
 * The research itself, the canvas, the list and the screener are in the main navigation.
 */
export const EXPLORE = [
  { key: "portfolio", href: "/portfolio", Icon: RiskIcon },
  { key: "options", href: "/options", Icon: OptionsIcon },
  { key: "backtest", href: "/backtest", Icon: BacktestIcon },
  { key: "methodology", href: "/methodology", Icon: FileTextIcon },
] as const;

export const isExplorePath = (path: string) => EXPLORE.some((e) => path === e.href || path.startsWith(`${e.href}/`));

/** Opens the command palette (it lives in the header). */
export const openPalette = () => window.dispatchEvent(new Event("iep-palette"));

function Items({ onPick }: { onPick: () => void }) {
  const { t } = useI18n();
  const path = usePathname();
  return (
    <ul className="grid gap-1 sm:grid-cols-2">
      {EXPLORE.map(({ key, href, Icon }) => {
        const item = t.explore.items[key];
        const active = path === href;
        return (
          <li key={key}>
            <Link href={href} onClick={onPick} aria-current={active ? "page" : undefined} className={cn("flex min-h-12 items-start gap-3 rounded-lg px-3 py-2.5 transition-colors hover:bg-muted", active && "bg-muted")}>
              <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center text-muted-foreground" aria-hidden="true">
                <Icon size={16} />
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-medium">{item.name}</span>
                <span className="block text-xs text-muted-foreground">{item.desc}</span>
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/** Desktop: a menu button in the header nav; the panel is a Radix popover (focus, Escape, outside click). */
export function ExploreMenu() {
  const { t } = useI18n();
  const path = usePathname();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [path]);
  const active = isExplorePath(path);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        className={cn(
          "inline-flex h-9 items-center gap-1 rounded-md px-3 text-sm transition-colors",
          active || open ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
        )}
      >
        {t.nav.explore}
        <ChevronDownIcon size={14} className={cn("transition-transform", open && "rotate-180")} />
      </PopoverTrigger>
      <PopoverContent aria-label={t.nav.explore} align="end" sideOffset={8} className="w-[34rem] max-w-[calc(100vw-2rem)] gap-0 rounded-xl p-2">
        <Items onPick={() => setOpen(false)} />
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            openShortcuts();
          }}
          aria-keyshortcuts="?"
          className="mt-1 flex min-h-11 w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors hover:bg-muted"
        >
          <span className="grid h-8 w-8 shrink-0 place-items-center text-muted-foreground" aria-hidden="true">
            <KeyboardIcon size={16} />
          </span>
          <span className="flex-1 text-sm font-medium">{t.shortcuts.title}</span>
          <Kbd aria-hidden="true">?</Kbd>
        </button>
      </PopoverContent>
    </Popover>
  );
}

/** Phone: a bottom sheet (Radix dialog) with the tools and the command palette. */
export function ExploreSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useI18n();
  const path = usePathname();
  useEffect(() => onClose(), [path]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Sheet open={open} onOpenChange={(v) => !v && onClose()}>
      <SheetContent
        side="bottom"
        aria-describedby={undefined}
        className="max-h-[80vh] gap-0 overflow-auto rounded-t-2xl p-3 pb-[calc(1rem+env(safe-area-inset-bottom))] md:hidden"
      >
        <div className="mb-1 flex items-center justify-between px-2">
          <SheetTitle className="text-base font-semibold">{t.explore.title}</SheetTitle>
          <button type="button" onClick={onClose} className="grid h-11 w-11 place-items-center rounded-lg text-muted-foreground hover:bg-muted" aria-label={t.explore.close}>
            <CloseIcon size={18} />
          </button>
        </div>
        <Items onPick={onClose} />
        <button
          type="button"
          onClick={() => {
            onClose();
            openPalette();
          }}
          className="mt-1 flex min-h-12 w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left hover:bg-muted"
        >
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-md border border-border text-muted-foreground" aria-hidden="true">
            <SearchIcon size={16} />
          </span>
          <span className="text-sm font-medium">{t.explore.commands}</span>
        </button>
      </SheetContent>
    </Sheet>
  );
}
