import type { Metadata } from "next";
import { Suspense } from "react";
import Backtester from "@/components/backtest/Backtester";
import { Skeleton } from "@/components/ui";
import { DeepI18n } from "@/lib/i18n";

export const metadata: Metadata = { title: "Backtester" };

/** The backtester: a rule on your companies, a saved screen or funds; the settings live in the address. */
export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-[600px] w-full rounded-lg" />}>
      <DeepI18n>
        <Backtester />
      </DeepI18n>
    </Suspense>
  );
}
