"use client";

// Browser side of the hub's SEC summaries: the whole companies list in one request (split past
// MAX_SNAPSHOT_BATCH). Each row still moves through loading → ok | error on its own. A row
// already answered or on its way isn't asked for again when the list grows; a retry asks only
// for the rows that failed.
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchViewResult, type ViewIssue, type ViewResult } from "./resource";
import { chunk, snapshotsUrl, type SnapshotBatch, type SnapshotPayload } from "./snapshotShared";

export type SnapState = { status: "loading" } | { status: "ok"; data: SnapshotPayload; fetchedAt: string } | { status: "error"; issue: ViewIssue };

/** Each asked-for row's state after a batch answered (a failed request fails every row it carried). */
export function settleRows(prev: Record<string, SnapState>, asked: string[], r: ViewResult<SnapshotBatch>): Record<string, SnapState> {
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

export function useSnapshots(symbols: string[], enabled = true): { state: Record<string, SnapState>; retry: () => void } {
  const [state, setState] = useState<Record<string, SnapState>>({});
  const [round, setRound] = useState(0);
  // Rows answered or on their way; kept outside state so a growing list doesn't ask twice.
  const answered = useRef(new Set<string>());
  const asking = useRef(new Set<string>());
  const key = symbols.join(",");
  useEffect(() => {
    if (!enabled || !key) return;
    const list = key.split(",");
    const want = list.filter((s) => !answered.current.has(s) && !asking.current.has(s));
    if (want.length === 0) return;
    setState((prev) => ({ ...prev, ...Object.fromEntries(want.map((s) => [s, { status: "loading" } as SnapState])) }));
    for (const part of chunk(want)) {
      for (const s of part) asking.current.add(s);
      void fetchViewResult<SnapshotBatch>(snapshotsUrl(part)).then((r) => {
        for (const s of part) {
          asking.current.delete(s);
          if (r.ok && r.data.items[s]?.ok) answered.current.add(s);
        }
        setState((prev) => settleRows(prev, part, r));
      });
    }
  }, [key, enabled, round]);
  const retry = useCallback(() => setRound((n) => n + 1), []);
  return { state, retry };
}
