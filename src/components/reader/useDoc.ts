"use client";

import type { DocName } from "@/lib/filingDoc";
import type { DocPayload } from "@/lib/filingDocShared";
import { useResource } from "@/lib/useResource";

/** A report, whole: one shared request for the figure card and the reader. Null asks for nothing. */
export function useDoc(symbol: string, name: DocName | null) {
  const asked = name ? (name.accn ?? name.kind) : null;
  return useResource<DocPayload>(asked ? `/api/sec/doc/${encodeURIComponent(symbol)}?doc=${encodeURIComponent(asked)}` : null, { shared: true });
}
