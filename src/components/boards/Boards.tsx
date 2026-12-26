"use client";

// Your boards: charts you kept from a company's Numbers. Each one is asked again when you open the
// board, so a figure from a new filing is there by itself, and says so until you've seen it.
//
// Primary action: read what's new in your charts. Hierarchy: each chart's newest figures; their
// shape; the filing they came from. Left out: resizable tiles, a box around each chart, chart
// types, sharing.
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { askOf, chartKey, insertChart, linesOfSaved, markSeen, MAX_CHARTS, moveChart, newSince, removeChart, renameBoard, type Board, type SavedChart } from "@/lib/boards";
import { boardsStore, useBoards } from "@/lib/boardsClient";
import { numbersHref } from "@/lib/desk";
import { fmtDate } from "@/lib/format";
import { fill, useI18n } from "@/lib/i18n";
import { newestEnds, newestPoint } from "@/lib/savedChart";
import { useNearScreen } from "@/lib/useNearScreen";
import { useHydrated, useWatchlist } from "@/lib/watchlist";
import { ViewPicker } from "../desk/ViewPicker";
import { MoreIcon } from "../icons";
import LineChart, { labelsOf } from "../metrics/LineChart";
import { useLines } from "../metrics/useLines";
import { Badge, Skeleton, buttonClass } from "../ui";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../ui/dropdown-menu";

export default function Boards() {
  const { t } = useI18n();
  const B = t.metrics.boards;
  const boards = useBoards();
  const ready = useHydrated();
  const router = useRouter();
  const path = usePathname();
  const asked = useSearchParams().get("b");
  const board = boards.find((b) => b.name === asked) ?? boards[0];
  const open = (name: string | null) => router.replace(name ? `${path}?b=${encodeURIComponent(name)}` : path, { scroll: false });

  return (
    <div className="mx-auto max-w-6xl pb-12">
      <h1 className="page-title">{B.title}</h1>
      <p className="mt-2 max-w-[60ch] text-sm leading-relaxed text-muted-foreground">{B.intro}</p>
      {!ready ? (
        <Skeleton className="mt-8 h-96 w-full" />
      ) : !board ? (
        <Empty />
      ) : (
        <OneBoard key={board.name} board={board} boards={boards} onOpen={open} />
      )}
      <p className="mt-12 text-xs text-muted-foreground">
        {t.metrics.chart.source}. {B.disclaimer}
      </p>
    </div>
  );
}

function Empty() {
  const { t } = useI18n();
  const B = t.metrics.boards;
  const { list } = useWatchlist();
  const symbol = list[0];
  return (
    <div className="mt-8 border-t border-border pt-6" data-testid="boards-empty">
      <p className="max-w-[60ch] text-sm leading-relaxed">{B.empty}</p>
      {symbol && (
        <Link href={numbersHref(symbol, { chart: { line: "revenue", vs: [] } })} className={buttonClass("primary", false, "mt-4")}>
          {fill(B.go, { s: symbol })}
        </Link>
      )}
    </div>
  );
}

type Asking = "rename" | "delete" | null;

function OneBoard({ board, boards, onOpen }: { board: Board; boards: Board[]; onOpen: (name: string | null) => void }) {
  const { t } = useI18n();
  const B = t.metrics.boards;
  const [asking, setAsking] = useState<Asking>(null);
  const [removed, setRemoved] = useState<{ chart: SavedChart; at: number } | null>(null);
  const [name, setName] = useState(board.name);
  const id = useId();
  const taken = asking === "rename" && name.trim() !== board.name && boards.some((b) => b.name === name.trim());

  return (
    <section aria-label={board.name} className="mt-6">
      <div className="flex min-h-11 flex-wrap items-center gap-x-4 gap-y-2 border-b border-border pb-2">
        {asking === "rename" ? (
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const next = renameBoard(boards, board.name, name);
              if (!next) return;
              boardsStore.write(next);
              setAsking(null);
              onOpen(name.replace(/\s+/g, " ").trim());
            }}
          >
            <label htmlFor={id} className="sr-only">
              {B.name}
            </label>
            <input id={id} autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={40} aria-invalid={taken || undefined} className="h-11 w-56 rounded-lg border border-input bg-card px-3 text-sm aria-invalid:border-down sm:h-9" />
            <button type="submit" disabled={!name.trim() || taken} className={buttonClass("primary", true)}>
              {B.done}
            </button>
            <button type="button" onClick={() => setAsking(null)} className={buttonClass("ghost", true)}>
              {t.metrics.boards.cancelRename}
            </button>
            {taken && (
              <span role="alert" className="text-xs text-down">
                {B.taken}
              </span>
            )}
          </form>
        ) : (
          <>
            {boards.length > 1 ? <ViewPicker label={B.board} value={board.name} onChange={onOpen} groups={[{ views: boards.map((b) => ({ value: b.name, label: b.name })) }]} /> : <h2 className="text-lg font-semibold tracking-[-0.015em]">{board.name}</h2>}
            <span className="text-xs text-muted-foreground tabular-nums">{fill(B.count, { n: board.charts.length, max: MAX_CHARTS })}</span>
            <span className="ml-auto flex gap-4">
              <button
                type="button"
                onClick={() => {
                  setName(board.name);
                  setAsking("rename");
                }}
                className="link inline-flex min-h-11 items-center text-ui sm:min-h-9"
              >
                {B.rename}
              </button>
              <button type="button" onClick={() => setAsking("delete")} className="link inline-flex min-h-11 items-center text-ui sm:min-h-9">
                {B.deleteBoard}
              </button>
            </span>
          </>
        )}
      </div>
      {asking === "delete" && (
        <div role="alertdialog" aria-label={B.deleteBoard} className="flex flex-wrap items-center gap-3 border-b border-border py-3 text-sm">
          <p>{fill(board.charts.length === 1 ? B.confirmDeleteOne : B.confirmDelete, { b: board.name, n: board.charts.length })}</p>
          <button
            type="button"
            autoFocus
            onClick={() => {
              boardsStore.write(boards.filter((b) => b.name !== board.name));
              onOpen(null);
            }}
            className={buttonClass("primary", true)}
          >
            {B.confirm}
          </button>
          <button type="button" onClick={() => setAsking(null)} className={buttonClass("secondary", true)}>
            {B.cancel}
          </button>
        </div>
      )}
      <p role="status" className={removed ? "flex items-center gap-3 border-b border-border py-2 text-ui" : "sr-only"}>
        {removed && (
          <>
            {B.removed}
            <button
              type="button"
              onClick={() => {
                boardsStore.write(insertChart(boardsStore.read(), board.name, removed.chart, removed.at));
                setRemoved(null);
              }}
              className="link inline-flex min-h-11 items-center sm:min-h-8"
            >
              {B.undo}
            </button>
          </>
        )}
      </p>
      {board.charts.length === 0 ? (
        <p className="mt-6 max-w-[60ch] text-sm text-muted-foreground">
          {B.emptyBoard} {B.how}
        </p>
      ) : (
        <ul className="grid gap-x-12 lg:grid-cols-2" data-testid="board-charts">
          {board.charts.map((c, i) => (
            <li key={chartKey(c)} className="min-w-0 border-b border-border py-6">
              <Saved
                chart={c}
                board={board.name}
                first={i === 0}
                last={i === board.charts.length - 1}
                onRemove={() => {
                  boardsStore.write(removeChart(boards, board.name, chartKey(c)));
                  setRemoved({ chart: c, at: i });
                }}
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Saved({ chart, board, first, last, onRemove }: { chart: SavedChart; board: string; first: boolean; last: boolean; onRemove: () => void }) {
  const { t, lang } = useI18n();
  const B = t.metrics.boards;
  const ref = useRef<HTMLDivElement>(null);
  // Boards hold up to twelve charts: each asks for its figures when you scroll near it.
  const near = useNearScreen(ref);
  const key = chartKey(chart);
  const refs = useMemo(() => linesOfSaved(chart), [chart]);
  const lines = useLines(near ? refs : [], chart.per, chart.mode);
  // What you had seen when the board opened: "new" stays for this visit.
  const [was] = useState(chart.seen);
  const ends = newestEnds(lines);
  const settled = lines.length > 0 && lines.every((l) => l.status !== "loading");
  const seen = settled ? ends.join(",") : null;
  useEffect(() => {
    if (seen === null) return;
    const next = markSeen(boardsStore.read(), board, key, seen.split(",").map((e) => e || null));
    if (next) boardsStore.write(next);
  }, [seen, board, key]);
  const fresh = newSince(was, ends);

  const lead = lines[0];
  const newest = lead?.status === "ok" ? newestPoint(lead.series) : null;
  const report = lead?.status === "ok" && newest?.accn ? lead.reports[newest.accn] : null;
  const labels = labelsOf(lines);
  const companies = [...new Set(refs.map((r) => r.symbol))].join(", ");
  const how = t.metrics.chart.reading[chart.mode];
  const title = `${lead?.name ?? chart.label}${how ? `, ${how}` : ""}`;
  const href = numbersHref(chart.symbol, { chart: askOf(chart), per: chart.per, years: chart.years, mode: chart.mode });
  const move = (by: 1 | -1) => boardsStore.write(moveChart(boardsStore.read(), board, key, by));

  return (
    <div ref={ref} data-testid="saved-chart" data-symbol={chart.symbol} data-line={chart.line}>
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold">
            <Link href={href} className="hover:underline underline-offset-4">
              {companies} · {title}
            </Link>
          </h3>
          <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
            {newest ? (report ? fill(B.newest, { p: newest.label, f: report.form, d: fmtDate(report.filed, lang) }) : fill(B.newestShort, { p: newest.label })) : " "}
          </p>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger aria-label={fill(B.menu, { l: `${companies} · ${title}` })} className="-mt-1.5 grid size-11 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground sm:size-9">
            <MoreIcon size={16} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52 p-1.5">
            <DropdownMenuItem asChild className="min-h-11 px-2 text-ui sm:min-h-8">
              <Link href={href}>{B.openChart}</Link>
            </DropdownMenuItem>
            {!first && (
              <DropdownMenuItem onSelect={() => move(-1)} className="min-h-11 px-2 text-ui sm:min-h-8">
                {B.up}
              </DropdownMenuItem>
            )}
            {!last && (
              <DropdownMenuItem onSelect={() => move(1)} className="min-h-11 px-2 text-ui sm:min-h-8">
                {B.down}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={onRemove} className="min-h-11 px-2 text-ui sm:min-h-8">
              {B.remove}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {fresh.length > 0 && (
        <p className="mt-2 flex flex-wrap items-center gap-2 text-xs" data-testid="chart-new">
          <Badge tone="info">{B.isNew}</Badge>
          {lines.length > 1 && <span className="text-muted-foreground">{fresh.map((i) => labels[i]).join(", ")}</span>}
        </p>
      )}
      <div className="mt-2 min-h-64">{lines.length > 0 ? <LineChart compact lines={lines} per={chart.per} years={chart.years} mode={chart.mode} label={`${companies} · ${title}`} /> : <Skeleton className="h-64 w-full" />}</div>
    </div>
  );
}
