"use client";

// Keeps the chart on screen on one of your boards: pick a board, or name a new one. With no board
// yet, one press on "Create and save" is enough.
import Link from "next/link";
import { useId, useState } from "react";
import { addChart, boardOf, chartKey, cleanName, MAX_BOARDS, MAX_CHARTS, type SavedChart } from "@/lib/boards";
import { boardsStore, useBoards } from "@/lib/boardsClient";
import { fill, useI18n } from "@/lib/i18n";
import { track } from "@/lib/track";
import { CheckIcon } from "../icons";
import { buttonClass } from "../ui";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";

export default function SaveChart({ chart }: { chart: SavedChart | null }) {
  const { t } = useI18n();
  const B = t.metrics.boards;
  const boards = useBoards();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const id = useId();
  const key = chart && chartKey(chart);
  const on = key ? boardOf(boards, key) : null;

  const save = (board: string) => {
    if (!chart) return;
    const r = addChart(boards, board, chart);
    if ("full" in r) return setError(r.full === "board" ? fill(B.full, { n: MAX_CHARTS }) : fill(B.tooMany, { n: MAX_BOARDS }));
    track("chart_saved");
    boardsStore.write(r.boards);
    setName("");
    setError(null);
  };
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        setError(null);
      }}
    >
      <PopoverTrigger disabled={!chart} className={buttonClass("secondary", true)} data-testid="save-chart">
        {on && <CheckIcon size={14} />}
        {on ? fill(B.savedOn, { b: on }) : B.save}
      </PopoverTrigger>
      <PopoverContent align="end" aria-label={B.saveTo} className="w-72 gap-0 p-2">
        {boards.length > 0 && (
          <ul aria-label={B.saveTo} className="max-h-64 overflow-y-auto">
            {boards.map((b) => {
              const has = b.charts.some((c) => chartKey(c) === key);
              return (
                <li key={b.name}>
                  {has ? (
                    <Link href={`/boards?b=${encodeURIComponent(b.name)}`} className="flex min-h-11 items-center gap-2 rounded-md px-2 text-ui hover:bg-muted sm:min-h-9">
                      <CheckIcon size={14} className="text-muted-foreground" />
                      <span className="min-w-0 flex-1 truncate">{b.name}</span>
                      <span className="link text-xs">{B.open}</span>
                    </Link>
                  ) : (
                    <button type="button" onClick={() => save(b.name)} className="flex min-h-11 w-full items-center gap-2 rounded-md px-2 text-left text-ui hover:bg-muted sm:min-h-9">
                      <span className="w-3.5" />
                      <span className="min-w-0 flex-1 truncate">{b.name}</span>
                      <span className="text-xs text-muted-foreground tabular-nums">{b.charts.length}</span>
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            save(cleanName(name) || (boards.length ? "" : B.first));
          }}
          className={boards.length ? "mt-2 border-t border-border px-2 pb-1 pt-3" : "px-2 py-1"}
        >
          <label htmlFor={id} className="block text-xs text-muted-foreground">
            {B.newBoard}
          </label>
          <input id={id} value={name} onChange={(e) => setName(e.target.value)} placeholder={boards.length ? B.namePlaceholder : B.first} maxLength={40} autoComplete="off" className="mt-1.5 h-11 w-full rounded-lg border border-input bg-card px-3 text-sm placeholder:text-muted-foreground sm:h-9" />
          <button type="submit" disabled={boards.length > 0 && !cleanName(name)} className={`${buttonClass(boards.length ? "secondary" : "primary", true)} mt-2 w-full`}>
            {B.create}
          </button>
          {error && (
            <p role="alert" className="mt-2 text-xs text-down">
              {error}
            </p>
          )}
        </form>
      </PopoverContent>
    </Popover>
  );
}
