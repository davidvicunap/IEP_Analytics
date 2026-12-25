"use client";

// The desk: your companies on the left, the company on screen in the middle (the page), its
// filings on the right (FilingPanel, part of the page). This frame stays while the company
// changes, so the list never reloads and the view you were on carries over (lib/desk.ts).
//
// Primary action: move to the next company without losing your place. Hierarchy: the company on
// screen; the list (the current row, then the latest filing of each); nothing else. Left out:
// prices in the list (each would cost a provider call), sorting, drag handles, windows.
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { createStepper, recentRows, swipeStep, switchHref, symbolOf } from "@/lib/desk";
import { PANEL_COOKIE } from "@/lib/deskCookies";
import { formGroup } from "@/lib/filingsShared";
import { fmtDay } from "@/lib/format";
import { rememberOnPage } from "@/lib/hubCookies";
import { fill, useI18n } from "@/lib/i18n";
import { STEP_EVENT } from "@/lib/shortcuts";
import { useSnapshots, type SnapState } from "@/lib/snapshotClient";
import { track } from "@/lib/track";
import { useMedia } from "@/lib/useMedia";
import { useHydrated, useRecent } from "@/lib/watchlist";
import { useCompanies } from "../home/useHubCompanies";
import { Skeleton, toast } from "../ui";
import { DeskContext, type DeskFrame, type SwitchedBy } from "./DeskContext";

/** How long the last company's height is kept once the next one is in, so the page doesn't jump while it fills. */
const HOLD_MS = 1500;
/** Touches starting this close to the screen's edge belong to the browser (its own back swipe). */
const EDGE_PX = 24;

export default function Desk({ initialFollowed, initialPanel, children }: { initialFollowed: string[] | null; initialPanel: boolean; children: React.ReactNode }) {
  const { t } = useI18n();
  const D = t.desk;
  const router = useRouter();
  const path = usePathname();
  const current = symbolOf(path);
  const { symbols: yours, ready } = useCompanies(initialFollowed);
  const viewed = useRecent().list;
  const hydrated = useHydrated();

  // Recently viewed companies keep their places while you move through them.
  const [kept, setKept] = useState<string[]>([]);
  const recent = useMemo(() => recentRows(kept, hydrated ? viewed : [], yours, current), [kept, hydrated, viewed, yours, current]);
  const recentKey = recent.join(",");
  useEffect(() => setKept((prev) => (prev.join(",") === recentKey || !hydrated ? prev : recentKey.split(",").filter(Boolean))), [recentKey, hydrated]);
  const order = useMemo(() => [...yours, ...recent], [yours, recent]);
  // The latest filings belong to the list, which only wide screens show: phones ask for none.
  const listed = useMedia("(min-width: 1024px)") === true;
  const snaps = useSnapshots(order, ready && hydrated && listed);

  const [switching, startSwitch] = useTransition();
  // The row a run of key presses is on, and the company on its way.
  const [pending, setPending] = useState<string | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  useEffect(() => {
    if (!switching) setTarget(null);
  }, [switching]);
  useEffect(() => {
    setPending(null);
    setTarget(null);
  }, [current]);
  const highlighted = pending ?? target ?? current;

  const middle = useRef<HTMLDivElement>(null);
  const release = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    // The next company is on screen: let the page find its own height once it has filled.
    clearTimeout(release.current);
    release.current = setTimeout(() => middle.current && (middle.current.style.minHeight = ""), HOLD_MS);
    return () => clearTimeout(release.current);
  }, [current]);

  const openRef = useRef<DeskFrame["open"]>(() => undefined);
  const stepper = useRef<ReturnType<typeof createStepper> | null>(null);
  useEffect(() => {
    const s = createStepper((symbol) => openRef.current(symbol, "keys"));
    stepper.current = s;
    return () => s.cancel();
  }, []);

  const open = useCallback(
    (symbol: string, by: SwitchedBy) => {
      stepper.current?.cancel();
      setPending(null);
      if (symbol === symbolOf(window.location.pathname)) return;
      const go = () => {
        if (middle.current) middle.current.style.minHeight = `${middle.current.offsetHeight}px`;
        track("company_switched", { by });
        setTarget(symbol);
        startSwitch(() => router.push(switchHref(symbol, window.location.pathname, window.location.search), { scroll: window.location.pathname.endsWith("/report") }));
      };
      // An unsaved plan would be lost with the page: say so and let the person decide.
      if (document.querySelector("[data-unsaved]")) toast({ message: fill(D.unsaved, { s: symbolOf(window.location.pathname) ?? "" }), action: { label: fill(D.leave, { s: symbol }), run: go } });
      else go();
    },
    [router, D],
  );
  useEffect(() => {
    openRef.current = open;
  }, [open]);

  const step = useCallback(
    (by: 1 | -1): string | null => {
      const next = stepper.current?.step(order, target ?? current, by) ?? null;
      if (next) setPending(next);
      return next;
    },
    [order, target, current],
  );

  // ← and → from anywhere on the page (Shortcuts decides whether the key was meant for us).
  useEffect(() => {
    const onStep = (e: Event) => {
      e.preventDefault();
      step((e as CustomEvent<1 | -1>).detail);
    };
    window.addEventListener(STEP_EVENT, onStep);
    return () => window.removeEventListener(STEP_EVENT, onStep);
  }, [step]);

  // Phones: a sideways swipe on the page moves to the next company. A table that can still
  // scroll that way keeps the gesture, and so does the chart. Native listeners: a sheet opened
  // from the page lives elsewhere in the document, and its touches must not count.
  useEffect(() => {
    const el = middle.current;
    if (!el) return;
    let from: { x: number; y: number; at: number; left: boolean; right: boolean } | null = null;
    const start = (e: TouchEvent) => {
      from = null;
      const p = e.touches[0];
      const on = e.target as HTMLElement;
      if (e.touches.length !== 1 || p.clientX < EDGE_PX || p.clientX > window.innerWidth - EDGE_PX || on.closest("canvas,input,select,textarea,[data-own-keys],[data-no-swipe]")) return;
      let left = true;
      let right = true;
      for (let n: HTMLElement | null = on; n && n !== el; n = n.parentElement) {
        if (n.scrollWidth <= n.clientWidth + 1 || !/auto|scroll/.test(getComputedStyle(n).overflowX)) continue;
        if (n.scrollLeft > 1) left = false;
        if (n.scrollLeft + n.clientWidth < n.scrollWidth - 1) right = false;
      }
      from = { x: p.clientX, y: p.clientY, at: e.timeStamp, left, right };
    };
    const end = (e: TouchEvent) => {
      const f = from;
      from = null;
      const p = e.changedTouches[0];
      if (!f || !p) return;
      const by = swipeStep(p.clientX - f.x, p.clientY - f.y, e.timeStamp - f.at);
      if (!by || (by === 1 ? !f.right : !f.left)) return;
      const i = current ? order.indexOf(current) : -1;
      const next = order[i + by];
      if (i >= 0 && next) open(next, "swipe");
    };
    const cancel = () => {
      from = null;
    };
    el.addEventListener("touchstart", start, { passive: true });
    el.addEventListener("touchend", end, { passive: true });
    el.addEventListener("touchcancel", cancel, { passive: true });
    return () => {
      el.removeEventListener("touchstart", start);
      el.removeEventListener("touchend", end);
      el.removeEventListener("touchcancel", cancel);
    };
  }, [order, current, open]);

  const [panel, setPanelState] = useState(initialPanel);
  const setPanel = useCallback((on: boolean) => {
    setPanelState(on);
    rememberOnPage(PANEL_COOKIE, on ? null : "0");
  }, []);
  const views = useRef<Partial<Record<"numbers" | "filings", string>>>({});
  const lastView = useCallback<DeskFrame["lastView"]>((tab) => views.current[tab], []);
  const rememberView = useCallback<DeskFrame["rememberView"]>((tab, view) => {
    views.current[tab] = view;
  }, []);
  const frame = useMemo<DeskFrame>(() => ({ order, yours, open, switching, panel, setPanel, lastView, rememberView }), [order, yours, open, switching, panel, setPanel, lastView, rememberView]);

  return (
    <DeskContext.Provider value={frame}>
      <div data-desk className="flex min-w-0 flex-1 items-start">
        <CompanyList yours={yours} recent={recent} current={current} highlighted={highlighted} snaps={snaps.state} known={ready} onOpen={open} onStep={step} />
        <div ref={middle} className="min-w-0 flex-1" aria-busy={switching}>
          <CompanyStrip order={order} current={current} highlighted={highlighted} onOpen={open} />
          <div className={`transition-opacity duration-150 ${switching ? "opacity-60" : ""}`}>{children}</div>
        </div>
      </div>
    </DeskContext.Provider>
  );
}

type RowsProps = {
  current: string | null;
  highlighted: string | null;
  onOpen: (symbol: string, by: SwitchedBy) => void;
};

/** A plain click opens in place; with a modifier (new tab, new window) the browser does what it always does. */
const plain = (e: React.MouseEvent) => e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;

const hrefOf = (symbol: string) => `/stock/${encodeURIComponent(symbol)}`;

function CompanyList({ yours, recent, current, highlighted, snaps, known, onOpen, onStep }: RowsProps & { yours: string[]; recent: string[]; snaps: Record<string, SnapState>; known: boolean; onStep: (by: 1 | -1) => string | null }) {
  const { t } = useI18n();
  const D = t.desk;
  const box = useRef<HTMLElement>(null);
  const rowId = (s: string) => `desk-row-${s}`;
  useEffect(() => {
    // Keep the highlighted row in view inside the list (never the page).
    const nav = box.current;
    const el = highlighted ? document.getElementById(rowId(highlighted)) : null;
    if (!nav || !el || !nav.clientHeight) return;
    const top = el.offsetTop - nav.offsetTop;
    if (top < nav.scrollTop) nav.scrollTop = top - 8;
    else if (top + el.offsetHeight > nav.scrollTop + nav.clientHeight) nav.scrollTop = top + el.offsetHeight - nav.clientHeight + 8;
  }, [highlighted]);
  const onKeyDown = (e: React.KeyboardEvent) => {
    if ((e.key !== "ArrowDown" && e.key !== "ArrowUp") || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    const next = onStep(e.key === "ArrowDown" ? 1 : -1);
    if (next) document.getElementById(rowId(next))?.focus({ preventScroll: true });
  };
  const rows = (list: string[]) =>
    list.map((s) => (
      <li key={s}>
        <Link
          id={rowId(s)}
          href={hrefOf(s)}
          prefetch={false}
          aria-current={s === current ? "page" : undefined}
          data-on={s === highlighted || undefined}
          onClick={(e) => {
            if (!plain(e)) return;
            e.preventDefault();
            onOpen(s, "list");
          }}
          className="block border-l-2 border-transparent py-1.5 pl-3.5 pr-3 -outline-offset-2 hover:bg-muted data-on:border-foreground data-on:bg-muted"
        >
          <span className="block text-ui font-semibold leading-5">{s}</span>
          <LatestFiling snap={snaps[s]} />
        </Link>
      </li>
    ));
  return (
    <nav
      ref={box}
      aria-label={D.companies}
      data-testid="company-list"
      onKeyDown={onKeyDown}
      className="sticky top-[var(--app-header,57px)] hidden h-[calc(100dvh-var(--app-header,57px))] w-44 shrink-0 overflow-y-auto border-r border-border pb-6 pt-3 lg:block xl:w-48"
    >
      {yours.length > 0 ? (
        <>
          <h2 className="control-label px-4 pb-1.5">{D.yours}</h2>
          <ul>{rows(yours)}</ul>
        </>
      ) : (
        known && <p className="px-4 pb-3 text-xs leading-relaxed text-muted-foreground">{D.none}</p>
      )}
      {recent.length > 0 && (
        <>
          <h2 className={`control-label px-4 pb-1.5 ${yours.length > 0 ? "pt-5" : ""}`}>{D.recent}</h2>
          <ul>{rows(recent)}</ul>
        </>
      )}
    </nav>
  );
}

/** "10-Q, Oct 28": this week's 8-K if there is one, otherwise the newest report (a bank files prospectuses daily). */
function LatestFiling({ snap }: { snap: SnapState | undefined }) {
  const { lang } = useI18n();
  if (!snap || snap.status === "loading") return <Skeleton className="mt-1 h-3 w-20" />;
  const f = snap.status === "ok" && snap.data.filings.ok ? (snap.data.filings.data.recent.find((x) => ["annual", "quarterly", "current"].includes(formGroup(x.form))) ?? snap.data.filings.data.report) : null;
  return <span className="block text-2xs leading-4 text-muted-foreground tabular-nums">{f ? `${f.form}, ${fmtDay(f.filed, lang)}` : "—"}</span>;
}

/** The same companies as a line of tickers, where the list doesn't fit. */
function CompanyStrip({ order, current, highlighted, onOpen }: RowsProps & { order: string[] }) {
  const { t } = useI18n();
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    const nav = box.current;
    const el = nav?.querySelector<HTMLElement>("[data-on]");
    if (nav && el) nav.scrollLeft = el.offsetLeft - nav.offsetLeft - (nav.clientWidth - el.offsetWidth) / 2;
  }, [highlighted]);
  return (
    <nav ref={box} aria-label={t.desk.companies} data-testid="company-strip" className="scrollbar-none overflow-x-auto border-b border-border px-1.5 lg:hidden">
      <ul className="flex w-max">
        {order.map((s) => (
          <li key={s}>
            <Link
              href={hrefOf(s)}
              prefetch={false}
              aria-current={s === current ? "page" : undefined}
              data-on={s === highlighted || undefined}
              onClick={(e) => {
                if (!plain(e)) return;
                e.preventDefault();
                onOpen(s, "list");
              }}
              className="flex h-11 min-w-11 items-center justify-center px-2.5 text-ui font-medium text-muted-foreground -outline-offset-2 hover:text-foreground data-on:font-semibold data-on:text-foreground"
            >
              {s}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
