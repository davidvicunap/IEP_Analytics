import { redirect } from "next/navigation";
import { normalizeSymbol } from "@/lib/data";

/**
 * The calculator that had a page of its own is now the plan's "How much to risk" (My research).
 * Old links keep working: `/size?s=MSFT` opens MSFT's, `/size` the research hub.
 */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const raw = (await searchParams).s;
  const symbol = typeof raw === "string" ? normalizeSymbol(raw) : null;
  redirect(symbol ? `/stock/${encodeURIComponent(symbol)}?tab=research#size` : "/");
}
