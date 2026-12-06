"use client";

// A list's rows asked for in one request (split past `size`), each moving through
// loading → ok | error on its own: the hub's SEC summaries and its 3-month lines. A row already
// answered or on its way isn't asked for again when the list grows; a retry asks only for the
// rows that failed. Two views of the same list share each request (sharedLoader).
import { useCallback, useEffect, useRef, useState } from "react";
import { sharedLoader, type ViewIssue, type ViewResult } from "./resource";
import { chunk } from "./snapshotShared";

/** `I`: the reasons a single row can fail with, besides the request's own. */
export type RowState<T, I = never> = { status: "loading" } | { status: "ok"; data: T; fetchedAt: string } | { status: "error"; issue: ViewIssue | I };
export type RowBatch<T, I> = { items: Record<string, { ok: true; data: T; fetchedAt: string } | { ok: false; error: I }> };

/** Each asked-for row's state after a batch answered (a failed request fails every row it carried). */
export function settleRows<T, I>(prev: Record<string, RowState<T, I>>, asked: string[], r: ViewResult<RowBatch<T, I>>): Record<string, RowState<T, I>> {
  const next = { ...prev };
  for (const s of asked) {
    if (prev[s]?.status === "ok") continue;
    if (!r.ok) {
      next[s] = { status: "error", issue: r.error };
      continue;
    }
    const item = r.data.items[s];
    next[s] = !item ? { status: "error", issue: "upstream" } : item.ok ? { status: "ok", data: item.data, fetchedAt: item.fetchedAt } : { status: "error", issue: item.error };
  }
  return next;
}

export function useBatchRows<T, I>(symbols: string[], enabled: boolean, url: (part: string[]) => string, size: number): { state: Record<string, RowState<T, I>>; retry: () => void } {
  const [state, setState] = useState<Record<string, RowState<T, I>>>({});
  const [round, setRound] = useState(0);
  // Rows answered or on their way; kept outside state so a growing list doesn't ask twice.
  const answered = useRef(new Set<string>());
  const asking = useRef(new Set<string>());
  const urlRef = useRef(url);
  useEffect(() => {
    urlRef.current = url;
  });
  const key = symbols.join(",");
  useEffect(() => {
    if (!enabled || !key) return;
    const list = key.split(",");
    const want = list.filter((s) => !answered.current.has(s) && !asking.current.has(s));
    if (want.length === 0) return;
    setState((prev) => ({ ...prev, ...Object.fromEntries(want.map((s) => [s, { status: "loading" } as RowState<T, I>])) }));
    for (const part of chunk(want, size)) {
      for (const s of part) asking.current.add(s);
      const url = urlRef.current(part);
      void sharedLoader.load<RowBatch<T, I>>(url).then((r) => {
        for (const s of part) {
          asking.current.delete(s);
          if (r.ok && r.data.items[s]?.ok) answered.current.add(s);
        }
        // A batch with a failed row isn't kept: asking again (a retry) goes back to the server.
        if (r.ok && part.some((s) => !r.data.items[s]?.ok)) sharedLoader.forget(url);
        setState((prev) => settleRows(prev, part, r));
      });
    }
  }, [key, enabled, round, size]);
  const retry = useCallback(() => setRound((n) => n + 1), []);
  return { state, retry };
}
