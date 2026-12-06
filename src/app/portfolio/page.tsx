import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Suspense } from "react";
import PortfolioRisk from "@/components/portfolio/PortfolioRisk";
import { Skeleton } from "@/components/ui";
import { DeepI18n } from "@/lib/i18n";

export async function generateMetadata(): Promise<Metadata> {
  const en = (await cookies()).get("lang")?.value === "en";
  return { title: en ? "Portfolio risk" : "Riesgo de la cartera" };
}

/** Portfolio risk: `?years=1|3|5` and `?basis=followed` (the followed list at equal weights). */
export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-[600px] w-full rounded-lg" />}>
      <DeepI18n>
        <PortfolioRisk />
      </DeepI18n>
    </Suspense>
  );
}
