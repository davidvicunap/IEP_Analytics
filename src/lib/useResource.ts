"use client";

import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { INITIAL, fetchViewResult, reduce, sharedLoader, type Resource, type ResourceEvent } from "./resource";
import { useSeed } from "./seed";

export interface ResourceOptions<T> {
  /** Keep the last data on screen while a new URL loads (state is `loading` with `previous`). */
  keepPrevious?: boolean;
  /** Share one request per URL across views; failures are not kept. */
  shared?: boolean;
  /** Fetch again in the background while this holds (e.g. more filings to read), up to `maxPasses` reads. */
  again?: (data: T) => boolean;
  maxPasses?: number;
  againMs?: number;
}

/**
 * Reads one of our JSON APIs as a `Resource<T>` (see resource.ts for the state machine).
 * - A new URL or `retry()` starts over; an older response never overwrites a newer one.
 * - Requests are aborted (or ignored, when shared) on URL change and unmount.
 * - A background pass that fails keeps the data already shown and stops polling.
 * - A null URL asks for nothing (and stays `loading`) until there is one.
 * - When the server already read this URL for the page (a seed, see seed.tsx), it starts from
 *   that answer and doesn't ask again until `retry()` or a new URL.
 */
export function useResource<T>(url: string | null, opts: ResourceOptions<T> = {}): { state: Resource<T>; retry: () => void } {
  const { keepPrevious = false, shared = false, again, maxPasses = 1, againMs = 1000 } = opts;
  const seed = useSeed<T>(url ?? "");
  const [state, dispatch] = useReducer(reduce as (s: Resource<T>, e: ResourceEvent<T>) => Resource<T>, seed, (s): Resource<T> => (s?.ok ? { status: "ok", data: s.data, fetchedAt: s.fetchedAt } : (INITIAL as Resource<T>)));
  // The URL whose seed is on screen, until something asks again.
  const seededUrl = useRef(seed?.ok ? url : null);
  const seedRef = useRef(seed);
  const [attempt, setAttempt] = useState(0);
  // `again` is usually an inline arrow: read the latest one without restarting the request.
  const againRef = useRef(again);
  useEffect(() => {
    againRef.current = again;
  });

  useEffect(() => {
    if (url === null) return;
    if (seededUrl.current !== null) {
      const fromServer = seededUrl.current === url && attempt === 0;
      seededUrl.current = null;
      if (fromServer) {
        if (shared && seedRef.current) sharedLoader.prime(url, seedRef.current);
        return;
      }
    }
    const ctrl = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let passes = 0;
    dispatch({ type: "start", keepPrevious });

    const read = (background: boolean) => {
      passes++;
      const p = !shared ? fetchViewResult<T>(url, ctrl.signal) : background ? sharedLoader.refresh<T>(url) : sharedLoader.load<T>(url);
      p.then((result) => {
        if (ctrl.signal.aborted) return;
        if (background && !result.ok) return; // keep what's on screen
        dispatch({ type: "settle", result });
        if (result.ok && passes < maxPasses && againRef.current?.(result.data)) timer = setTimeout(() => read(true), againMs);
      }).catch(() => {}); // aborted: a newer request owns the state
    };
    read(false);

    return () => {
      ctrl.abort();
      clearTimeout(timer);
    };
  }, [url, attempt, keepPrevious, shared, maxPasses, againMs]);

  const retry = useCallback(() => {
    if (shared && url) sharedLoader.forget(url);
    setAttempt((n) => n + 1);
  }, [shared, url]);

  return { state, retry };
}
