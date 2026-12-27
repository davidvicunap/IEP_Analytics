import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Suspense } from "react";
import Boards from "@/components/boards/Boards";
import { Skeleton } from "@/components/ui";
import { DeepI18n } from "@/lib/i18n";

export async function generateMetadata(): Promise<Metadata> {
  const en = (await cookies()).get("lang")?.value === "en";
  return { title: en ? "Boards" : "Tableros" };
}

/** Your saved charts: `?b=` names the board. */
export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-[600px] w-full rounded-lg" />}>
      <DeepI18n>
        <Boards />
      </DeepI18n>
    </Suspense>
  );
}
