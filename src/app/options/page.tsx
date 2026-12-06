import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Suspense } from "react";
import OptionsLab from "@/components/options/OptionsLab";
import { Skeleton } from "@/components/ui";
import { DeepI18n } from "@/lib/i18n";

export async function generateMetadata(): Promise<Metadata> {
  const en = (await cookies()).get("lang")?.value === "en";
  return { title: en ? "Options lab" : "Laboratorio de opciones" };
}

/** The options lab: `?s=MSFT` starts from that company's price, `?t=iron-condor` from a template. */
export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-[600px] w-full rounded-lg" />}>
      <DeepI18n>
        <OptionsLab />
      </DeepI18n>
    </Suspense>
  );
}
