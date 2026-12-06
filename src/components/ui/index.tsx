"use client";

import Link from "next/link";
import { createContext, useContext, useEffect, useState, useSyncExternalStore } from "react";
import { fill, useI18n } from "@/lib/i18n";
import { changeDirection, fmtAsOf, fmtPct, fmtPrice } from "@/lib/format";
import type { Level } from "@/lib/scoring";
import { isRetryable, type ViewIssue } from "@/lib/resource";
import type { DataSource } from "@/lib/types";
import { track } from "@/lib/track";
import { useWatchlist, WATCHLIST_LIMIT } from "@/lib/watchlist";
import { cn } from "@/lib/utils";
import { AlertIcon, ClockIcon, CloseIcon, DirectionGlyph, InfoIcon, StarIcon } from "../icons";
import { buttonVariants } from "./button";
import { Skeleton as SkeletonBlock } from "./skeleton";

// ---- Layout -----------------------------------------------------------------------------

/**
 * Inside a Trading Canvas window the window is the frame: panels drop their box, their title
 * (the window's title bar says it) and their ids (a canvas can show the same panel twice).
 */
export const InWindow = createContext(false);

export function Panel({
  title,
  description,
  children,
  className = "",
  action,
  id,
  bare = false,
}: {
  title?: string;
  description?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  action?: React.ReactNode;
  id?: string;
  /** No box: for sections that whitespace and alignment already separate. */
  bare?: boolean;
}) {
  const inWindow = useContext(InWindow);
  if (inWindow) {
    return (
      <section className={className}>
        {(action || description) && (
          <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
            {description ? <p className="max-w-[68ch] text-ui leading-relaxed text-muted-foreground">{description}</p> : <span />}
            {action}
          </div>
        )}
        {children}
      </section>
    );
  }
  return (
    <section id={id} className={cn(!bare && "rounded-xl border border-border bg-card p-5 sm:p-6", className)} aria-labelledby={title && id ? `${id}-title` : undefined}>
      {title && (
        <div className={bare ? "mb-3" : "mb-5"}>
          <div className="flex items-center justify-between gap-3 min-h-6">
            <h2 id={id ? `${id}-title` : undefined} className="section-title">
              {title}
            </h2>
            {action}
          </div>
          {description && <p className="mt-0.5 max-w-[68ch] text-ui leading-relaxed text-muted-foreground">{description}</p>}
        </div>
      )}
      {children}
    </section>
  );
}

// ---- Controls ---------------------------------------------------------------------------

type Variant = "primary" | "secondary" | "ghost";
// The app's three button roles on shadcn's variants: primary is the stone-900 ink fill (one per
// screen), secondary a hairline outline on the card surface, ghost text only.
const VARIANT = {
  primary: { variant: "default", extra: "hover:bg-primary-hover" },
  secondary: { variant: "outline", extra: "border-border-strong bg-card hover:bg-muted dark:border-border-strong dark:bg-card dark:hover:bg-muted" },
  ghost: { variant: "ghost", extra: "" },
} as const;

/**
 * 44 px tall by default (comfortable touch target); `compact` is for dense desktop toolbars only.
 * `extra` classes win over the defaults (tailwind-merge), so callers can resize or restyle.
 */
export function buttonClass(variant: Variant = "secondary", compact = false, extra = "") {
  const v = VARIANT[variant];
  return cn(
    buttonVariants({ variant: v.variant }),
    // Buttons may wrap and shrink in tight rows (320 px phones) and explain themselves when disabled.
    "shrink gap-2 whitespace-normal disabled:pointer-events-auto disabled:cursor-not-allowed",
    compact ? "h-11 px-3 sm:h-9" : "h-11 px-4",
    v.extra,
    extra,
  );
}

/**
 * A set of mutually exclusive options (range, chart style…). Each option is a toggle button
 * with aria-pressed inside a labelled group: simple, and fully usable with keyboard or touch.
 * `fill`: on phones the options share the full width and long labels wrap, for sets too wide for
 * a 320 px screen; from `sm` up it is the usual inline group.
 */
export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
  className = "",
  fill = false,
}: {
  label: string;
  options: { value: T; label: React.ReactNode; title?: string }[];
  value: T;
  onChange: (v: T) => void;
  className?: string;
  fill?: boolean;
}) {
  return (
    <div role="group" aria-label={label} className={cn(fill ? "grid w-full auto-cols-fr grid-flow-col sm:inline-flex sm:w-auto" : "inline-flex", "rounded-lg bg-muted p-0.5", className)}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          title={o.title}
          onClick={() => onChange(o.value)}
          className={cn(
            "h-11 min-w-11 rounded-md px-3 text-ui font-medium transition-colors sm:h-8 sm:min-w-9",
            fill && "min-w-0 px-1 leading-tight sm:px-3",
            value === o.value ? "bg-card text-foreground ring-1 ring-border-strong" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

// ---- Status -----------------------------------------------------------------------------

type Tone = "neutral" | "info" | "good" | "warn" | "bad";
const TONE: Record<Tone, string> = {
  neutral: "bg-muted text-muted-foreground",
  info: "bg-info-bg text-info",
  good: "bg-up-bg text-up",
  warn: "bg-warn-bg text-warn",
  bad: "bg-down-bg text-down",
};

export function Badge({ tone = "neutral", children, className = "" }: { tone?: Tone; children: React.ReactNode; className?: string }) {
  return (
    <span className={cn("inline-flex h-5 w-fit shrink-0 items-center gap-1 rounded-full px-2 text-2xs font-medium whitespace-nowrap [&>svg]:size-3", TONE[tone], className)}>
      {children}
    </span>
  );
}

export function Skeleton({ className = "" }: { className?: string }) {
  return <SkeletonBlock className={cn("motion-reduce:animate-none", className)} aria-hidden="true" />;
}

/** A message about the state of a section. Polite live region so changes are announced. */
export function StatusMessage({
  tone = "info",
  children,
  action,
  className = "",
}: {
  tone?: "info" | "warn" | "error";
  children: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  const Icon = tone === "info" ? InfoIcon : AlertIcon;
  const color = tone === "error" ? "text-down" : tone === "warn" ? "text-warn" : "text-info";
  return (
    <div role="status" className={`flex items-start gap-2 text-sm ${className}`}>
      <Icon size={18} className={`mt-0.5 ${color}`} />
      <div className="min-w-0 flex-1">
        <p className="text-muted-foreground">{children}</p>
        {action && <div className="mt-2">{action}</div>}
      </div>
    </div>
  );
}

export function EmptyState({ title, children, action }: { title: string; children?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-border-strong px-4 py-8 text-center">
      <p className="font-medium">{title}</p>
      {children && <div className="mt-1 text-sm text-muted-foreground">{children}</div>}
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  );
}

/** Explains why a section has no data. */
export function IssueNote({ issue, onRetry, className = "" }: { issue: ViewIssue; onRetry?: () => void; className?: string }) {
  const { t } = useI18n();
  if (issue === "beta_expired") {
    // Only reached after a client request, so `location` is available; return to this view.
    const next = typeof window === "undefined" ? "/" : window.location.pathname + window.location.search;
    return (
      <StatusMessage
        tone="warn"
        className={className}
        action={<a href={`/beta?next=${encodeURIComponent(next)}`} className="link text-sm font-medium">{t.ux.signInAgain}</a>}
      >
        {t.data.betaExpired}
      </StatusMessage>
    );
  }
  return (
    <StatusMessage
      tone={isRetryable(issue) ? "warn" : "info"}
      className={className}
      action={onRetry && isRetryable(issue) ? <button type="button" onClick={onRetry} className={buttonClass("secondary", true)}>{t.errors.retry}</button> : undefined}
    >
      {t.data.issues[issue]}
    </StatusMessage>
  );
}

// ---- Prices -----------------------------------------------------------------------------

/**
 * Price change with sign, arrow and color: the meaning never depends on color alone. A change
 * that rounds to zero (0.00% and $0.00) is flat: no arrow, no sign, muted ink, so it never reads
 * as a gain or a loss.
 */
export function Change({ value, pct, className = "", pill = false }: { value?: number; pct: number; className?: string; pill?: boolean }) {
  const { lang } = useI18n();
  const dir = changeDirection(pct, value);
  // Sign from the cents shown, so a tiny move never reads "−0.00".
  const cents = value === undefined ? 0 : Math.round(value * 100);
  const abs = value !== undefined ? `${cents > 0 ? "+" : cents < 0 ? "−" : ""}${fmtPrice(Math.abs(value), lang).replace(/^\$/, "")} ` : "";
  const tone = `${dir === "up" ? "text-up" : dir === "down" ? "text-down" : "text-muted-foreground"}${pill ? " justify-end" : ""}`;
  return (
    <span className={`num inline-flex items-center gap-1 whitespace-nowrap font-medium ${tone} ${className}`}>
      {dir !== "flat" && <DirectionGlyph up={dir === "up"} />}
      {abs}
      {value !== undefined ? `(${fmtPct(pct, lang, { sign: true }).replace("-", "−")})` : fmtPct(pct, lang, { sign: true }).replace("-", "−")}
    </span>
  );
}

/** "Source: FMP · Updated 6 Nov, 16:00 ET", with a stale marker when a refresh failed. */
export function Provenance({
  source,
  asOf,
  stale = false,
  className = "",
}: {
  source: DataSource;
  asOf?: string;
  stale?: boolean;
  className?: string;
}) {
  const { t, lang } = useI18n();
  return (
    <p className={`flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground ${className}`}>
      <span>
        {t.data.source}: {source === "DEMO" ? t.data.demoSource : "Financial Modeling Prep"}
      </span>
      {asOf && (
        <>
          <span aria-hidden="true">·</span>
          <span>
            {t.data.updated} <time dateTime={asOf}>{fmtAsOf(asOf, lang)}</time>
          </span>
        </>
      )}
      {stale && (
        <Badge tone="warn">
          <ClockIcon size={12} />
          {t.ux.stale}
        </Badge>
      )}
    </p>
  );
}

// ---- Scores -----------------------------------------------------------------------------

// Calm by default: only a level that needs attention gets full-strength text.
const LEVEL_TEXT: Record<Level, string> = {
  good: "text-muted-foreground",
  ok: "text-muted-foreground",
  bad: "text-fg",
  neutral: "text-muted-foreground",
};
const LEVEL_DOT: Record<Level, string> = { good: "bg-up", ok: "bg-warn", bad: "bg-down", neutral: "bg-info" };

export function LevelBadge({ level }: { level: Level }) {
  const { t } = useI18n();
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${LEVEL_TEXT[level]}`}>
      <LevelMark level={level} />
      {t.stock.scoreLegend[level]}
    </span>
  );
}

/** Colour plus shape: good ▲-ish circle, ok square, bad diamond, neutral ring. */
export function LevelMark({ level, className = "" }: { level: Level; className?: string }) {
  const shape = level === "ok" ? "rounded-[2px]" : level === "bad" ? "rotate-45 rounded-[1px]" : "rounded-full";
  return <span className={`inline-block h-2 w-2 shrink-0 ${shape} ${LEVEL_DOT[level]} ${className}`} aria-hidden="true" />;
}

/**
 * The foot of a data section: where its figures come from and when (always shown), and how
 * they're calculated, folded until asked for, so the small print doesn't crowd the data.
 */
export function SourceNote({ source, asOf, how, className = "" }: { source: React.ReactNode; asOf?: string; how?: React.ReactNode; className?: string }) {
  const { t, lang } = useI18n();
  return (
    <div className={`text-xs leading-relaxed text-muted-foreground ${className}`}>
      <p className="max-w-[80ch]">
        {source}
        {asOf && (
          <>
            {" · "}
            {t.data.updated} <time dateTime={asOf}>{fmtAsOf(asOf, lang)}</time>
          </>
        )}
      </p>
      {how && (
        <details className="mt-1">
          <summary className="inline-flex min-h-11 cursor-pointer select-none items-center rounded underline decoration-line-strong decoration-dotted underline-offset-4 hover:text-fg sm:min-h-7">
            {t.ux.howCalculated}
          </summary>
          <div className="mt-1 max-w-[72ch] space-y-1.5">{how}</div>
        </details>
      )}
    </div>
  );
}

/** Expandable "What is this?" explanation; works with touch and keyboard. */
export function Explain({ children, label, className = "mt-2" }: { children: React.ReactNode; label?: string; className?: string }) {
  const { t } = useI18n();
  return (
    <details className={`group text-sm ${className}`}>
      <summary className="cursor-pointer select-none text-muted-foreground hover:text-fg text-xs inline-flex items-center gap-1 min-h-7 rounded underline decoration-dotted decoration-line-strong underline-offset-4">
        {label ?? t.chart.whatIs}
      </summary>
      <div className="mt-1.5 text-ui text-muted-foreground leading-relaxed">{children}</div>
    </details>
  );
}

// ---- Watchlist action -------------------------------------------------------------------

/** Follow or unfollow a stock. In the stock header (`inHeader`) it matches the row: compact on desktop, an icon on phones. */
export function WatchButton({ symbol, className = "", inHeader = false }: { symbol: string; className?: string; inHeader?: boolean }) {
  const { t } = useI18n();
  const { has, add, remove, list } = useWatchlist();
  const on = has(symbol);
  const full = !on && list.length >= WATCHLIST_LIMIT;
  const click = () => {
    if (on) {
      const index = list.indexOf(symbol);
      remove(symbol);
      toast({ message: fill(t.ux.removed, { s: symbol }), action: { label: t.ux.undo, run: () => add(symbol, index) } });
    } else if (full) {
      toast({ message: fill(t.ux.listFull, { n: WATCHLIST_LIMIT }) });
    } else {
      add(symbol);
      track("company_followed");
      toast({ message: fill(t.ux.added, { s: symbol }), link: { label: t.ux.viewList, href: "/" } });
    }
  };
  return (
    <button
      type="button"
      onClick={click}
      aria-pressed={on}
      className={buttonClass("secondary", inHeader, cn(on && "bg-muted", className))}
    >
      <StarIcon filled={on} size={18} className={on ? "text-fg" : "text-muted-foreground"} />
      <span className={inHeader ? "max-sm:sr-only" : ""}>{on ? t.stock.removeWatch : t.stock.addWatch}</span>
    </button>
  );
}

// ---- Toasts -----------------------------------------------------------------------------
// Short confirmations (saved, removed + undo). One global queue; rendered once by AppChrome.

export interface ToastInput {
  message: string;
  action?: { label: string; run: () => void };
  link?: { label: string; href: string };
}
interface ToastItem extends ToastInput {
  id: number;
}

let toasts: ToastItem[] = [];
let nextId = 1;
const toastListeners = new Set<() => void>();
const emit = () => toastListeners.forEach((l) => l());

export function toast(input: ToastInput) {
  toasts = [...toasts.slice(-2), { ...input, id: nextId++ }];
  emit();
}
function dismiss(id: number) {
  toasts = toasts.filter((t) => t.id !== id);
  emit();
}
const EMPTY_TOASTS: ToastItem[] = [];

export function Toaster() {
  const { t } = useI18n();
  const items = useSyncExternalStore(
    (cb) => {
      toastListeners.add(cb);
      return () => toastListeners.delete(cb);
    },
    () => toasts,
    () => EMPTY_TOASTS,
  );
  return (
    <div aria-live="polite" className="fixed inset-x-0 z-50 flex flex-col items-center gap-2 px-4 pointer-events-none bottom-[calc(4.5rem+env(safe-area-inset-bottom))] md:bottom-6">
      {items.map((item) => (
        <ToastView key={item.id} item={item} closeLabel={t.ux.dismiss} />
      ))}
    </div>
  );
}

function ToastView({ item, closeLabel }: { item: ToastItem; closeLabel: string }) {
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (paused) return;
    const id = setTimeout(() => dismiss(item.id), item.action ? 8000 : 5000);
    return () => clearTimeout(id);
  }, [item, paused]);
  return (
    <div
      className="pointer-events-auto flex w-full max-w-md items-center gap-3 rounded-xl border border-border bg-popover px-4 py-2 text-popover-foreground shadow-pop"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <p className="flex-1 text-sm">{item.message}</p>
      {item.action && (
        <button
          type="button"
          className="h-11 px-2 text-sm font-semibold underline decoration-border-strong underline-offset-4 hover:decoration-foreground"
          onClick={() => {
            item.action!.run();
            dismiss(item.id);
          }}
        >
          {item.action.label}
        </button>
      )}
      {item.link && (
        <Link href={item.link.href} className="inline-flex h-11 items-center px-2 text-sm font-semibold underline decoration-border-strong underline-offset-4 hover:decoration-foreground" onClick={() => dismiss(item.id)}>
          {item.link.label}
        </Link>
      )}
      <button type="button" aria-label={closeLabel} className="grid h-11 w-11 -mr-2 place-items-center text-muted-foreground hover:text-fg" onClick={() => dismiss(item.id)}>
        <CloseIcon size={18} />
      </button>
    </div>
  );
}
