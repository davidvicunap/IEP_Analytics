"use client";

/** One line in every period it has, newest first: a bar's length is the figure, and a row picks that period. */
export interface PeriodRow {
  key: string;
  label: string;
  value: number;
  text: string;
  on: boolean;
  onPick: () => void;
  /** Said under the row: the line is measured another way from here on. */
  note?: string;
}

export default function Periods({ title, unit, name, rows }: { title: string; unit?: string; /** Names the section for a screen reader. */ name: string; rows: PeriodRow[] }) {
  if (rows.length < 2) return null;
  const max = Math.max(...rows.map((r) => Math.abs(r.value))) || 1;
  return (
    <section className="mt-7" aria-label={name}>
      <h3 className="flex items-baseline justify-between gap-3 text-ui font-semibold">
        {title}
        {unit && <span className="text-xs font-normal text-muted-foreground">{unit}</span>}
      </h3>
      <ul className="mt-1.5">
        {rows.map((r) => (
          <li key={r.key} className={r.note ? "mb-1 border-b border-dashed border-foreground/40 pb-1" : undefined}>
            <button
              type="button"
              aria-pressed={r.on}
              onClick={r.onPick}
              className={`-mx-2 grid min-h-11 w-[calc(100%+1rem)] grid-cols-[4.75rem_1fr_4.5rem] items-center gap-2 rounded-md px-2 text-left text-ui tabular-nums sm:min-h-8 ${r.on ? "bg-info-bg font-semibold" : "hover:bg-muted"}`}
            >
              <span className={r.on ? "" : "text-muted-foreground"}>{r.label}</span>
              <span aria-hidden="true" className="h-2">
                <span className="block h-full rounded-[2px]" style={{ width: `${Math.max(1, (Math.abs(r.value) / max) * 100)}%`, background: r.value < 0 ? "var(--chart-negative)" : "var(--chart-1)", opacity: r.on ? 1 : 0.45 }} />
              </span>
              <span className="text-right">{r.text}</span>
            </button>
            {r.note && <p className="text-2xs text-muted-foreground">{r.note}</p>}
          </li>
        ))}
      </ul>
    </section>
  );
}
