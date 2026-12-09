import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Suspense } from "react";
import CompareView from "@/components/compare/CompareView";
import { Skeleton } from "@/components/ui";
import { DeepI18n } from "@/lib/i18n";

export async function generateMetadata(): Promise<Metadata> {
  const en = (await cookies()).get("lang")?.value === "en";
  return { title: en ? "Compare two companies" : "Comparar dos empresas" };
}

/** Two companies' condition scores side by side: `?a=MSFT&b=KO`. */
export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-[600px] w-full rounded-lg" />}>
      <DeepI18n>
        <CompareView />
      </DeepI18n>
    </Suspense>
  );
}
