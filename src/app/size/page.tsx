import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Suspense } from "react";
import SizePage from "@/components/SizePage";
import { Skeleton } from "@/components/ui";
import { DeepI18n } from "@/lib/i18n";

export async function generateMetadata(): Promise<Metadata> {
  const en = (await cookies()).get("lang")?.value === "en";
  return { title: en ? "Position size" : "Tamaño de la posición" };
}

/** The position-size calculator on its own (from the palette): `?s=MSFT` starts from that company. */
export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-[600px] w-full rounded-lg" />}>
      <DeepI18n>
        <SizePage />
      </DeepI18n>
    </Suspense>
  );
}
