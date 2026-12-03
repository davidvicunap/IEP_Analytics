"use client";
// Your fair value, typed on the hub row: one number, saved to the company's notebook. With it the
// row shows how far the price is from your value, and the thesis checks tell you when the price
// crosses it. The rest of the thesis is on the stock page.
import { useId, useRef, useState } from "react";
import { fill, useI18n } from "@/lib/i18n";
import { fmtPrice } from "@/lib/format";
import { LIMITS, type ResearchNote } from "@/lib/research";
import { saveNote } from "@/lib/researchClient";
import { track } from "@/lib/track";
import { parseNumber } from "../valuation/fields";
import { buttonClass, toast } from "../ui";

type State = { kind: "view" } | { kind: "editing"; error: "invalid" | "failed" | null } | { kind: "saving" };

export default function FairValueEdit({
  symbol,
  note,
  price,
  layout,
  after,
}: {
  symbol: string;
  note: ResearchNote | undefined;
  /** Today's price, recorded with the value: it tells the checks which side the price started on. */
  price: number | null;
  /** "cell": the desktop column (right-aligned, compact); "line": under the name on phones. */
  layout: "cell" | "line";
  /** Shown after the saved value (not while editing): on phones, how far the price is from it. */
  after?: React.ReactNode;
}) {
  const { t, lang } = useI18n();
  const F = t.hub.fair;
  const id = useId();
  const current = note?.fairValue ?? null;
  const [state, setState] = useState<State>({ kind: "view" });
  const [draft, setDraft] = useState("");
  const opener = useRef<HTMLButtonElement>(null);

  const open = () => {
    setDraft(current === null ? "" : String(current));
    setState({ kind: "editing", error: null });
  };
  const close = () => {
    setState({ kind: "view" });
    requestAnimationFrame(() => opener.current?.focus());
  };
  const save = async () => {
    const value = draft.trim() === "" ? null : parseNumber(draft);
    if (value === null && current === null) return close(); // nothing typed, nothing to undo
    if (value !== null && !(value > 0 && value <= LIMITS.value)) return setState({ kind: "editing", error: "invalid" });
    if (value === current) return close();
    setState({ kind: "saving" });
    const r = await saveNote(symbol, { fairValue: value, fairValueSource: "manual", price, baseUpdatedAt: note?.updatedAt ?? null });
    if (!r.ok) return setState({ kind: "editing", error: r.error === "invalid" ? "invalid" : "failed" });
    if (value === null) toast({ message: fill(F.removed, { s: symbol }) });
    else {
      track("fair_value_set", { first: current === null });
      toast({
        message: fill(F.saved, { s: symbol, v: fmtPrice(value, lang) }),
        link: r.note.thesis.trim() ? undefined : { label: F.writeThesis, href: `/stock/${encodeURIComponent(symbol)}?tab=research` },
      });
    }
    close();
  };

  if (state.kind === "view") {
    const cell = layout === "cell";
    const button = current === null ? (
      <button
        ref={opener}
        type="button"
        onClick={open}
        aria-label={fill(F.label, { s: symbol })}
        className={`relative z-10 inline-flex items-center rounded-md text-[13px] text-muted-foreground underline decoration-line-strong decoration-dotted underline-offset-4 hover:text-fg ${cell ? "min-h-9 px-1" : "min-h-11 sm:min-h-8"}`}
      >
        {cell ? F.add : F.addLong}
      </button>
    ) : (
      <button
        ref={opener}
        type="button"
        onClick={open}
        aria-label={fill(F.change, { s: symbol, v: fmtPrice(current, lang) })}
        className={`num relative z-10 inline-flex items-center rounded-md hover:bg-panel hover:underline hover:decoration-dotted hover:underline-offset-4 ${cell ? "min-h-9 px-1" : "min-h-11 sm:min-h-8"}`}
      >
        {fmtPrice(current, lang)}
      </button>
    );
    return after && current !== null ? (
      <>
        {button}
        {after}
      </>
    ) : (
      button
    );
  }

  const busy = state.kind === "saving";
  const error = state.kind === "editing" ? state.error : null;
  return (
    <form
      className={`relative z-10 ${layout === "cell" ? "flex flex-col items-end gap-1.5" : "mt-1 flex flex-wrap items-center gap-2"}`}
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          close();
        }
      }}
    >
      <label htmlFor={id} className="sr-only">
        {fill(F.label, { s: symbol })}
      </label>
      <span className="relative inline-flex items-center">
        <span className="pointer-events-none absolute left-2.5 text-sm text-muted-foreground" aria-hidden="true">
          $
        </span>
        <input
          id={id}
          autoFocus
          inputMode="decimal"
          autoComplete="off"
          value={draft}
          disabled={busy}
          onChange={(e) => setDraft(e.target.value)}
          aria-invalid={error === "invalid" || undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          className={`num h-11 w-28 rounded-lg border bg-panel pl-6 pr-2 text-right text-sm sm:h-9 ${error === "invalid" ? "border-warn" : "border-line-strong"}`}
        />
      </span>
      <span className="flex gap-1">
        <button type="submit" disabled={busy} className={buttonClass("secondary", true, "!px-2.5")}>
          {busy ? F.saving : F.save}
        </button>
        <button type="button" disabled={busy} onClick={close} className={buttonClass("ghost", true, "!px-2.5")}>
          {F.cancel}
        </button>
      </span>
      {error && (
        <span id={`${id}-error`} role="alert" className={`text-xs text-warn ${layout === "cell" ? "max-w-48 text-right" : "basis-full"}`}>
          {error === "invalid" ? F.invalid : F.failed}
        </span>
      )}
    </form>
  );
}
