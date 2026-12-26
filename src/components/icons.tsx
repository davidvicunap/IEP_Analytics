import {
  Activity,
  Calendar,
  ChartLine,
  Check,
  ChevronDown,
  ChevronUp,
  ChevronRight,
  Clock,
  Copy,
  Ellipsis,
  ExternalLink,
  FileText,
  History,
  Info,
  Keyboard,
  LayoutDashboard,
  LayoutGrid,
  Maximize2,
  Minimize2,
  Minus,
  Moon,
  NotebookPen,
  PanelRight,
  Plus,
  Scan,
  ScanSearch,
  Search,
  SlidersHorizontal,
  Star,
  Sun,
  TableOfContents,
  Trash2,
  TriangleAlert,
  X,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";

// One icon family: Lucide (the shadcn set), drawn a touch finer than its default (1.75) to sit with
// the hairline borders. Icons use currentColor, so they take the colour and size of their context.
type IconProps = { className?: string; size?: number; title?: string };

function icon(Glyph: LucideIcon) {
  function Icon({ className, size = 20, title }: IconProps) {
    return (
      <Glyph
        size={size}
        strokeWidth={1.75}
        className={cn("shrink-0", className)}
        aria-hidden={title ? undefined : true}
        role={title ? "img" : undefined}
      >
        {title && <title>{title}</title>}
      </Glyph>
    );
  }
  return Icon;
}

export const SearchIcon = icon(Search);
export const ChartIcon = icon(ChartLine);
export const BoardIcon = icon(LayoutDashboard);
export const SunIcon = icon(Sun);
export const MoonIcon = icon(Moon);
export const CloseIcon = icon(X);
export const ChevronRightIcon = icon(ChevronRight);
export const ChevronDownIcon = icon(ChevronDown);
export const ChevronUpIcon = icon(ChevronUp);
export const ContentsIcon = icon(TableOfContents);
export const InfoIcon = icon(Info);
export const AlertIcon = icon(TriangleAlert);
export const CheckIcon = icon(Check);
export const ClockIcon = icon(Clock);
export const ExternalIcon = icon(ExternalLink);
export const SlidersIcon = icon(SlidersHorizontal);
export const PlusIcon = icon(Plus);
export const NotebookIcon = icon(NotebookPen);
export const TrashIcon = icon(Trash2);
export const ExpandIcon = icon(Scan);
export const FileTextIcon = icon(FileText);
export const CalendarIcon = icon(Calendar);
export const GridIcon = icon(LayoutGrid);
export const KeyboardIcon = icon(Keyboard);
export const PanelIcon = icon(PanelRight);
export const RiskIcon = icon(Activity);
export const BacktestIcon = icon(History);
export const MoreIcon = icon(Ellipsis);
export const MinusIcon = icon(Minus);
export const MaximizeIcon = icon(Maximize2);
export const RestoreIcon = icon(Minimize2);
export const CopyIcon = icon(Copy);
export const FitIcon = icon(ScanSearch);

export function StarIcon({ filled, className, size = 20, title }: IconProps & { filled?: boolean }) {
  return (
    <Star
      size={size}
      strokeWidth={1.75}
      fill={filled ? "currentColor" : "none"}
      className={cn("shrink-0", className)}
      aria-hidden={title ? undefined : true}
      role={title ? "img" : undefined}
    >
      {title && <title>{title}</title>}
    </Star>
  );
}

/** Up/down triangle for price changes; the sign in the text carries the meaning too. */
export function DirectionGlyph({ up, className = "" }: { up: boolean; className?: string }) {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" className={`inline-block shrink-0 ${className}`}>
      <path d={up ? "M5 1.5 9 8H1Z" : "M5 8.5 1 2h8Z"} fill="currentColor" />
    </svg>
  );
}

/**
 * The app mark, shared by the header and the beta gate: a rising line on an ink tile, ending in a
 * Sky data point. The tile takes the primary ink (Graphite-900 on paper, Graphite-100 in dark).
 * The installable icons (public/icon*.png, icon.svg) are the light version, fixed.
 */
export function LogoMark({ size = 26 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" className="shrink-0">
      <rect width="64" height="64" rx="14" fill="var(--primary)" />
      <path d="M15 42 L26 31 L35 38 L49 23" stroke="var(--primary-foreground)" strokeWidth="5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="49" cy="23" r="5" fill="var(--brand-dot)" stroke="var(--primary)" strokeWidth="2" />
    </svg>
  );
}
