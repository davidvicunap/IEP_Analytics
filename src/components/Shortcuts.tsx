"use client";

import { useEffect, useState } from "react";
import { keysOn, useKeysOn } from "@/lib/deskPrefs";
import { TABS } from "@/lib/desk";
import { useI18n } from "@/lib/i18n";
import { isTypingTarget, PALETTE_EVENT, readKey, STEP_EVENT, TAB_EVENT } from "@/lib/shortcuts";
import { CloseIcon } from "./icons";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "./ui/dialog";
import { Kbd, KbdGroup } from "./ui/kbd";

/** Opens the list of shortcuts (from a menu or the palette). */
export const openShortcuts = () => window.dispatchEvent(new Event("iep-shortcuts"));

// Places with their own keys, where letters and arrows must reach them.
const OWN_KEYS = '[role="dialog"],[role="menu"],[role="listbox"],[role="application"],[role="slider"],[role="radiogroup"],[data-own-keys]';

/** The focused element is itself a box that scrolls sideways (a wide table reached with Tab): the arrows are its own. */
const scrollsSideways = (el: HTMLElement | null) => !!el && el !== document.body && el.scrollWidth > el.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(el).overflowX);

/**
 * Keys that work on every page: a letter starts a search, ? lists the shortcuts and, on a
 * company, ← → move to the next one and 1–4 pick its view. Never while typing, with Ctrl, ⌘ or
 * Alt, in a dialog or menu, or where a widget has its own keys; and they can be switched off
 * from the list itself (WCAG 2.1.4), which leaves "/" and Ctrl/⌘+K.
 */
export default function Shortcuts({ mac }: { mac: boolean }) {
  const { t } = useI18n();
  const S = t.shortcuts;
  const [open, setOpen] = useState(false);
  const [on, setOn] = useKeysOn();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      const typing = isTypingTarget(e) || !!target?.closest?.(OWN_KEYS) || !!document.querySelector('[aria-modal="true"]');
      const r = readKey({ key: e.key, ctrl: e.ctrlKey, meta: e.metaKey, alt: e.altKey, typing, scrolls: scrollsSideways(target) });
      if (!r || !keysOn() || (e.repeat && r.type !== "step")) return;
      if (r.type === "help") {
        e.preventDefault();
        setOpen(true);
      } else if (r.type === "find") {
        e.preventDefault(); // the palette starts with the letter: it must not be typed twice
        window.dispatchEvent(new CustomEvent(PALETTE_EVENT, { detail: r.letter }));
      } else {
        const ask = new CustomEvent(r.type === "tab" ? TAB_EVENT : STEP_EVENT, { detail: r.type === "tab" ? r.index : r.by, cancelable: true });
        if (!window.dispatchEvent(ask)) e.preventDefault();
      }
    };
    const fromMenu = () => setOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("iep-shortcuts", fromMenu);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("iep-shortcuts", fromMenu);
    };
  }, []);

  const groups: { title: string; single?: boolean; rows: { label: string; keys: string[]; single?: boolean }[] }[] = [
    {
      title: S.stock,
      rows: [
        { label: S.step, keys: ["←", "→"], single: true },
        ...TABS.map((k, i) => ({ label: t.desk.tabs[k], keys: [String(i + 1)], single: true })),
      ],
    },
    {
      title: S.everywhere,
      rows: [
        { label: S.type, keys: ["A–Z"], single: true },
        { label: S.search, keys: ["/"] },
        { label: S.palette, keys: [mac ? "⌘" : "Ctrl", "K"] },
        { label: S.help, keys: ["?"], single: true },
      ],
    },
  ];

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent aria-describedby={undefined} className="max-h-[85vh] gap-0 overflow-auto p-0 sm:max-w-md" data-testid="shortcuts">
        <div className="flex items-center justify-between border-b border-line py-1 pl-5 pr-2">
          <DialogTitle className="text-base font-semibold">{S.title}</DialogTitle>
          <DialogClose className="grid h-11 w-11 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-fg" aria-label={S.close}>
            <CloseIcon size={18} />
          </DialogClose>
        </div>
        <div className="space-y-5 px-5 pb-5 pt-4">
          {groups.map((g) => (
            <section key={g.title} aria-label={g.title}>
              <h3 className="control-label text-muted-foreground">{g.title}</h3>
              <dl className="mt-1">
                {g.rows.map((row) => (
                  <div key={row.label} className={`flex min-h-9 items-center justify-between gap-4 border-b border-line py-1.5 last:border-0 ${row.single && !on ? "text-muted-foreground line-through" : ""}`}>
                    <dt className="text-sm">{row.label}</dt>
                    <dd className="shrink-0">
                      <KbdGroup>
                        {row.keys.map((k) => (
                          <Kbd key={k}>{k}</Kbd>
                        ))}
                      </KbdGroup>
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
          <label className="flex min-h-11 cursor-pointer items-start gap-3 border-t border-line pt-4 text-sm">
            <input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} className="mt-0.5 size-4 accent-[var(--foreground)]" />
            <span>
              {S.single}
              <span className="mt-0.5 block text-xs text-muted-foreground">{S.singleNote}</span>
            </span>
          </label>
        </div>
      </DialogContent>
    </Dialog>
  );
}
