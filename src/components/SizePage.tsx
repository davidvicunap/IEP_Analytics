"use client";

// /size: the position-size calculator outside a stock page. With `?s=` it starts from that
// company's price and can use its ATR; without, the entry and stop are typed.
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { fill, useI18n } from "@/lib/i18n";
import { TICKER } from "@/lib/search";
import { useQuotes } from "@/lib/useQuotes";
import SizeCalculator from "./SizeCalculator";
import { Skeleton } from "./ui";

export default function SizePage() {
  const { t } = useI18n();
  const S = t.size;
  const raw = (useSearchParams().get("s") ?? "").trim().toUpperCase();
  const symbol = raw && TICKER.test(raw) ? raw : null;
  return (
    <div className="space-y-6">
      <header>
        <h1 className="page-title">{symbol ? `${S.pageTitle} · ${symbol}` : S.pageTitle}</h1>
        <p className="mt-2 max-w-[68ch] text-ui leading-relaxed text-muted-foreground">{S.intro}</p>
        {symbol ? (
          <p className="mt-2 text-ui">
            <Link href={`/stock/${encodeURIComponent(symbol)}?tab=research#size`} className="link">
              {fill(S.onPage, { s: symbol })}
            </Link>
          </p>
        ) : (
          <p className="mt-2 max-w-[68ch] text-ui text-muted-foreground">{S.noCompany}</p>
        )}
      </header>
      {symbol ? <WithPrice symbol={symbol} /> : <SizeCalculator symbol={null} price={null} bare />}
    </div>
  );
}

function WithPrice({ symbol }: { symbol: string }) {
  const q = useQuotes([symbol]);
  const price = q.items[0]?.quote?.price ?? null;
  if (q.loading && price === null) return <Skeleton className="h-96 w-full rounded-lg" />;
  return <SizeCalculator key={symbol} symbol={symbol} price={price} bare />;
}
