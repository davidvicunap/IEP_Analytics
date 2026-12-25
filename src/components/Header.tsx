"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { fmtDate } from "@/lib/format";
import { fill, useI18n } from "@/lib/i18n";
import { isTypingTarget, PALETTE_EVENT } from "@/lib/shortcuts";
import CommandPalette from "./CommandPalette";
import { ExploreMenu } from "./ExploreMenu";
import Shortcuts from "./Shortcuts";
import TickerSearch from "./TickerSearch";
import { CloseIcon, LogoMark, SearchIcon } from "./icons";
import { LangToggle, ThemeToggle } from "./Toggles";
import { Kbd, KbdGroup } from "./ui/kbd";


const iconBtn = "grid h-11 w-11 place-items-center rounded-lg text-muted-foreground hover:text-fg hover:bg-panel-2";

/** `sampleAt`: when the demo's SEC sample was recorded (demo mode serves it instead of the SEC). */
export default function Header({ demo, sampleAt = null }: { demo: boolean; sampleAt?: string | null }) {
  const { t, lang } = useI18n();
  const path = usePathname();
  const onHome = path === "/";
  const [open, setOpen] = useState(false); // narrow-screen search panel
  const [palette, setPalette] = useState<string | null>(null); // what it opens with, or null when closed
  const [mac, setMac] = useState(false);
  useEffect(() => setMac(/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)), []);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const headerRef = useRef<HTMLElement>(null);

  // The header's height (it grows with the demo note or the phone search panel), for anything
  // that sticks under it: --app-header.
  useEffect(() => {
    const el = headerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => document.documentElement.style.setProperty("--app-header", `${el.offsetHeight}px`));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Close the panel on navigation.
  useEffect(() => setOpen(false), [path]);

  // "/" goes to the search that's on screen: the page's main search, the header field on wide
  // screens, or the search panel on narrow ones. Ctrl/Cmd+K opens the command palette.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      const isSlash = e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey;
      const isK = k === "k" && (e.metaKey || e.ctrlKey) && !e.altKey;
      if (!isSlash && !isK) return;
      if (isSlash && isTypingTarget(e)) return;
      if (isK && e.isComposing) return;
      e.preventDefault();
      if (isK) {
        setPalette((v) => (v === null ? "" : null));
        return;
      }
      const visible = [...document.querySelectorAll<HTMLInputElement>("[data-search-input]")].find((el) => el.offsetParent !== null);
      if (visible) {
        visible.focus();
        visible.select();
      } else setOpen(true);
    };
    window.addEventListener("keydown", onKey);
    // From a menu, or from a letter typed on the page. Open before the next key arrives, so a
    // ticker typed quickly reaches the field whole.
    const fromPage = (e: Event) => flushSync(() => setPalette((v) => v ?? (e as CustomEvent<string | null>).detail ?? ""));
    window.addEventListener(PALETTE_EVENT, fromPage);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(PALETTE_EVENT, fromPage);
    };
  }, []);

  const close = () => {
    setOpen(false);
    triggerRef.current?.focus();
  };

  return (
    <header ref={headerRef} className="sticky top-0 z-30 bg-bg border-b border-line pt-[env(safe-area-inset-top)]">
      <div className="mx-auto h-14 max-w-7xl px-3 group-has-[[data-desk]]/body:max-w-none sm:px-6 flex items-center gap-2 sm:gap-3 pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))]">
        <Link href="/" className="flex items-center gap-2 shrink-0 min-h-11 text-body font-semibold tracking-[-0.01em]" aria-label="Investment Edge Platform (IEP)">
          <LogoMark size={26} />
          {/* The short name always; the full one where there's room. */}
          <span className="hidden sm:inline">
            IEP<span className="hidden xl:inline font-medium text-muted-foreground"> Investment Edge Platform</span>
          </span>
        </Link>
        <div className="flex-1 min-w-0">
          {/* A page with its own main search (the first visit's home) hides this one. */}
          <div className="hidden max-w-xl md:block md:group-has-[[data-main-search]]/body:hidden">
            <TickerSearch />
          </div>
        </div>
        <nav aria-label={t.ux.mainNav} className="hidden md:flex items-center gap-1 text-sm">
          <NavLink href="/" active={onHome || path.startsWith("/research")}>
            {t.nav.home}
          </NavLink>
          <NavLink href="/screener" active={path.startsWith("/screener")}>
            {t.nav.screener}
          </NavLink>
          <ExploreMenu />
        </nav>
        <button
          ref={triggerRef}
          type="button"
          className={`${iconBtn} md:hidden group-has-[[data-main-search]]/body:hidden`}
          aria-label={t.nav.search}
          aria-expanded={open}
          aria-controls="mobile-search"
          onClick={() => (open ? close() : setOpen(true))}
        >
          {open ? <CloseIcon /> : <SearchIcon />}
        </button>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => setPalette("")}
            className="mr-1 hidden h-9 items-center gap-2 rounded-lg border border-border px-2.5 text-ui text-muted-foreground transition-colors hover:bg-muted hover:text-foreground lg:inline-flex"
            aria-keyshortcuts="Control+K Meta+K"
          >
            {t.palette.open}
            <KbdGroup aria-hidden="true">
              <Kbd>{mac ? "⌘" : "Ctrl"}</Kbd>
              <Kbd>K</Kbd>
            </KbdGroup>
          </button>
          <LangToggle />
          <ThemeToggle />
        </div>
      </div>
      {open && (
        <div id="mobile-search" className="md:hidden border-t border-line px-3 py-2 bg-bg">
          <TickerSearch autoFocus onDone={() => setOpen(false)} onEscape={close} />
        </div>
      )}
      <CommandPalette open={palette !== null} initial={palette ?? ""} onClose={() => setPalette(null)} />
      <Shortcuts mac={mac} />
      {demo && (
        <p role="note" className="flex items-center justify-center gap-2 border-t border-line bg-warn-bg px-4 py-1.5 text-xs text-fg">
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-warn" aria-hidden="true" />
          <span className="sm:hidden">{sampleAt ? t.app.demoSampleShort : t.app.demoShort}</span>
          <span className="hidden sm:inline">{sampleAt ? fill(t.app.demoSample, { d: fmtDate(sampleAt.slice(0, 10), lang) }) : t.app.demo}</span>
        </p>
      )}
    </header>
  );
}

function NavLink({ href, active, children }: { href: string; active: boolean; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={`inline-flex items-center h-9 px-3 rounded-md text-sm transition-colors ${
        active ? "bg-panel-2 text-fg font-medium" : "text-muted-foreground hover:text-fg"
      }`}
    >
      {children}
    </Link>
  );
}
