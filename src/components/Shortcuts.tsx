"use client";

import { useRouter } from "next/navigation";
import { Fragment, useEffect, useState } from "react";
import { fill, useI18n } from "@/lib/i18n";
import { createShortcuts, GO_HREF, isTypingTarget, nextIndex, SEQUENCE_MS, TAB_EVENT, TAB_KEYS } from "@/lib/shortcuts";
import { CloseIcon } from "./icons";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "./ui/dialog";
import { Kbd, KbdGroup } from "./ui/kbd";

/** Opens the list of shortcuts (from a menu or the palette). */
export const openShortcuts = () => window.dispatchEvent(new Event("iep-shortcuts"));

// Lists j/k move through: links marked with data-nav-item, in page order.
const NAV_ITEMS = "[data-nav-item]";
// Places with their own keys, where letters must reach them.
const OWN_KEYS = '[role="dialog"],[role="menu"],[role="listbox"],[role="application"],[data-own-keys]';

function move(by: 1 | -1): boolean {
  const items = [...document.querySelectorAll<HTMLElement>(NAV_ITEMS)].filter((el) => el.getClientRects().length > 0);
  const active = document.activeElement;
  const i = nextIndex(
    items.findIndex((el) => el === active || el.contains(active)),
    items.length,
    by,
  );
  if (i === null) return false;
  items[i].focus({ preventScroll: true });
  items[i].scrollIntoView({ block: "nearest" });
  return true;
}

/**
 * Keys that work on every page: ? lists them, g then h/s/c goes to a page, 1–5 pick a stock's tab,
 * j/k move through a list (Enter opens, as links do). Never while typing, with Ctrl, ⌘ or Alt, in
 * a dialog or menu, or where a widget has its own keys. Each one moves the focus or the page, so
 * screen readers announce the result; the half-typed g is announced too.
 */
export default function Shortcuts({ mac }: { mac: boolean }) {
  const { t } = useI18n();
  const S = t.shortcuts;
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [waiting, setWaiting] = useState(false);

  useEffect(() => {
    const keys = createShortcuts();
    let timer = 0;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (e.repeat && e.key !== "j" && e.key !== "k") return;
      const target = e.target as HTMLElement | null;
      const elsewhere = isTypingTarget(e) || !!target?.closest?.(OWN_KEYS) || !!document.querySelector('[aria-modal="true"]');
      const r = keys.press({ key: e.key, ctrl: e.ctrlKey, meta: e.metaKey, alt: e.altKey, typing: elsewhere }, performance.now());
      window.clearTimeout(timer);
      setWaiting(r === "wait");
      if (r === "wait") {
        e.preventDefault();
        timer = window.setTimeout(() => setWaiting(false), SEQUENCE_MS);
        return;
      }
      if (!r) return;
      if (r.type === "help") {
        e.preventDefault();
        setOpen(true);
      } else if (r.type === "go") {
        e.preventDefault();
        router.push(GO_HREF[r.page]);
      } else if (r.type === "tab") {
        if (!window.dispatchEvent(new CustomEvent(TAB_EVENT, { detail: r.index, cancelable: true }))) e.preventDefault();
      } else if (move(r.by)) e.preventDefault();
    };
    const fromMenu = () => setOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("iep-shortcuts", fromMenu);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("iep-shortcuts", fromMenu);
    };
  }, [router]);

  const groups: { title: string; rows: { label: string; keys: string[]; seq?: boolean }[] }[] = [
    {
      title: S.everywhere,
      rows: [
        { label: S.search, keys: ["/"] },
        { label: S.palette, keys: [mac ? "⌘" : "Ctrl", "K"] },
        { label: S.help, keys: ["?"] },
        { label: S.home, keys: ["g", "h"], seq: true },
        { label: S.screener, keys: ["g", "s"], seq: true },
        { label: S.canvas, keys: ["g", "c"], seq: true },
      ],
    },
    { title: S.stock, rows: TAB_KEYS.map((k, i) => ({ label: fill(S.tab, { tab: t.stock.tabs[k] }), keys: [String(i + 1)] })) },
    {
      title: S.lists,
      rows: [
        { label: S.next, keys: ["j"] },
        { label: S.prev, keys: ["k"] },
        { label: S.open, keys: ["Enter"] },
      ],
    },
  ];

  return (
    <>
      <span role="status" className="sr-only">
        {waiting ? S.waiting : ""}
      </span>
      {waiting && (
        <p aria-hidden="true" className="fixed bottom-4 left-1/2 z-50 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-2 rounded-lg border border-line bg-panel px-3 py-2 text-xs text-muted-foreground shadow-pop">
          <Kbd>g</Kbd>
          {S.waiting}
        </p>
      )}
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
                    <div key={row.label} className="flex min-h-9 items-center justify-between gap-4 border-b border-line py-1.5 last:border-0">
                      <dt className="text-sm">{row.label}</dt>
                      <dd className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
                        {row.seq ? (
                          row.keys.map((k, i) => (
                            <Fragment key={k}>
                              {i > 0 && <span>{S.then}</span>}
                              <Kbd>{k}</Kbd>
                            </Fragment>
                          ))
                        ) : (
                          <KbdGroup>
                            {row.keys.map((k) => (
                              <Kbd key={k}>{k}</Kbd>
                            ))}
                          </KbdGroup>
                        )}
                      </dd>
                    </div>
                  ))}
                </dl>
              </section>
            ))}
            <p className="text-xs text-muted-foreground">{S.typing}</p>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
