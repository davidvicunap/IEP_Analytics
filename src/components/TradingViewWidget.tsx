"use client";

import { coinOf } from "@/lib/crypto";
import { useEffect, useRef, useState } from "react";
import { currentTheme, DEFAULT_THEME, type Theme } from "@/lib/theme";
import { ExpandIcon } from "./icons";

/** The app's theme, kept in sync with the theme toggle. */
export function useResolvedTheme(): Theme {
  const [theme, setTheme] = useState<Theme>(DEFAULT_THEME);
  useEffect(() => {
    const update = () => setTheme(currentTheme());
    update();
    window.addEventListener("iep-theme", update);
    return () => window.removeEventListener("iep-theme", update);
  }, []);
  return theme;
}

/**
 * TradingView symbol for a US listing: exchange prefix where it's unambiguous, share classes
 * with a dot (BRK-B → BRK.B). Without a known exchange TradingView resolves the bare ticker. A coin
 * is its exchange pair (lib/crypto.ts).
 */
export function tvSymbol(symbol: string, exchange?: string): string {
  const coin = coinOf(symbol.toUpperCase());
  if (coin) return coin.tv;
  const s = symbol.toUpperCase().replace(/-/g, ".");
  const ex = (exchange ?? "").toUpperCase();
  if (ex.includes("NASDAQ")) return `NASDAQ:${s}`;
  if (ex === "AMEX" || ex.includes("ARCA") || ex.includes("AMERICAN")) return `AMEX:${s}`;
  if (ex.includes("NYSE")) return `NYSE:${s}`;
  return s;
}

const LOAD_TIMEOUT_MS = 15_000;

/**
 * Embeds one of TradingView's free widgets (their script reads the JSON config placed inside
 * it). The attribution link below the widget is required by TradingView's terms.
 *
 * Sizing: with `autosize` the script rewrites the container's inline style to `height: 100%`,
 * so the height lives on a wrapper the script never touches (`heightClass`). Without it the
 * chart collapses to the iframe's default 150 px.
 */
export default function TradingViewWidget({
  widget,
  config,
  heightClass,
  title,
  attribution,
  attributionHref = "https://www.tradingview.com/",
  fullscreen,
  fill = false,
  onError,
  extra,
}: {
  widget: "advanced-chart" | "timeline" | "technical-analysis";
  config: Record<string, unknown>;
  heightClass: string;
  title: string;
  attribution: string;
  attributionHref?: string;
  /** Labels for a full-screen button; no button when omitted. */
  fullscreen?: { enter: string; exit: string };
  /** Fill the parent's height (a canvas window) instead of using `heightClass`. */
  fill?: boolean;
  /** TradingView's script failed, or no chart appeared within LOAD_TIMEOUT_MS (blocked or offline). */
  onError?: () => void;
  /** A control beside the attribution (switching back to our chart). */
  extra?: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const [isFull, setIsFull] = useState(false);
  const [canFull, setCanFull] = useState(false);
  useEffect(() => {
    setCanFull(!!fullscreen && typeof document !== "undefined" && document.fullscreenEnabled);
    const onChange = () => setIsFull(document.fullscreenElement === frame.current && frame.current !== null);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, [fullscreen]);
  const toggleFull = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void frame.current?.requestFullscreen().catch(() => {});
  };
  const key = JSON.stringify(config);
  const onErrorRef = useRef(onError);
  useEffect(() => {
    onErrorRef.current = onError;
  });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.replaceChildren();
    const inner = document.createElement("div");
    inner.className = "tradingview-widget-container__widget";
    inner.style.height = "100%";
    inner.style.width = "100%";
    const script = document.createElement("script");
    script.src = `https://s3.tradingview.com/external-embedding/embed-widget-${widget}.js`;
    script.type = "text/javascript";
    script.async = true;
    script.text = key;
    script.onerror = () => onErrorRef.current?.();
    // The settings often change right after mounting (the resolved theme): wait a moment so only
    // the final one is embedded. A script removed before it runs makes TradingView's code throw.
    const start = setTimeout(() => el.append(inner, script), 60);
    // A blocked script can also fail silently: no chart after a while counts as a failure.
    const watchdog = setTimeout(() => {
      if (!el.querySelector("iframe")) onErrorRef.current?.();
    }, LOAD_TIMEOUT_MS);
    // TradingView creates its iframe asynchronously: give it a title for screen readers.
    const observer = new MutationObserver(() => {
      el.querySelectorAll("iframe:not([title])").forEach((f) => f.setAttribute("title", title));
    });
    observer.observe(el, { childList: true, subtree: true });
    return () => {
      clearTimeout(start);
      clearTimeout(watchdog);
      observer.disconnect();
      el.replaceChildren();
    };
  }, [widget, key, title]);

  return (
    <div className={fill ? "flex h-full flex-col" : undefined}>
      <div ref={frame} className={`w-full bg-panel ${isFull || fill ? "h-full" : heightClass} ${fill ? "min-h-0 flex-1" : ""}`}>
        <div ref={ref} className="tradingview-widget-container h-full w-full overflow-hidden rounded-lg" style={{ height: "100%" }} aria-label={title} role="region" />
      </div>
      <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
        <p className="text-2xs text-muted-foreground">
          <a href={attributionHref} rel="noopener nofollow" target="_blank" className="underline">
            {attribution}
          </a>
        </p>
        {extra}
        {fullscreen && canFull && (
          <button type="button" onClick={toggleFull} className="link inline-flex min-h-11 items-center gap-1.5 text-xs">
            <ExpandIcon size={14} />
            {isFull ? fullscreen.exit : fullscreen.enter}
          </button>
        )}
      </div>
    </div>
  );
}
