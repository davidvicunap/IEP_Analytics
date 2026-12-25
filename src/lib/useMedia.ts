"use client";

import { useCallback, useSyncExternalStore } from "react";

/** Whether a media query holds; null on the server and while hydrating, when nobody knows yet. */
export function useMedia(query: string): boolean | null {
  const subscribe = useCallback(
    (cb: () => void) => {
      const m = window.matchMedia(query);
      m.addEventListener("change", cb);
      return () => m.removeEventListener("change", cb);
    },
    [query],
  );
  return useSyncExternalStore<boolean | null>(
    subscribe,
    () => window.matchMedia(query).matches,
    () => null,
  );
}
