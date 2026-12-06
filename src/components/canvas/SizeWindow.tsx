"use client";

// A canvas window with the position-size calculator for its company, starting from the
// notebook's levels and the latest quote (the same cached quote the plan window reads).
import { useNote } from "@/lib/researchClient";
import { useQuotes } from "@/lib/useQuotes";
import SizeCalculator from "../SizeCalculator";
import { IssueNote, Skeleton } from "../ui";

export default function SizeWindow({ symbol }: { symbol: string }) {
  const { state, retry } = useNote(symbol);
  const q = useQuotes([symbol]);
  const price = q.items[0]?.quote?.price ?? null;
  if (state.status === "error") return <IssueNote issue={state.issue} onRetry={retry} />;
  const note = state.status === "ok" ? state.data : state.previous?.data;
  if (!note || (q.loading && price === null)) return <Skeleton className="h-96 w-full" />;
  return <SizeCalculator key={symbol} symbol={symbol} price={price} initial={{ entry: note.entry, stop: note.stop, direction: note.direction }} />;
}
