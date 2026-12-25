import { redirect } from "next/navigation";
import { normalizeSymbol } from "@/lib/data";

/** Two companies side by side now lives in Numbers; links to the old page (`?a=MSFT&b=KO`) open it there. */
export default async function Page({ searchParams }: { searchParams: Promise<{ a?: string | string[]; b?: string | string[] }> }) {
  const q = await searchParams;
  const [a, b] = [q.a, q.b].map((x) => (typeof x === "string" ? normalizeSymbol(x) : null));
  const one = a ?? b;
  if (!one) redirect("/");
  redirect(`/stock/${encodeURIComponent(one)}?tab=numbers&view=compare${a && b && a !== b ? `&with=${encodeURIComponent(b)}` : ""}`);
}
