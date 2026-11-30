import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Suspense } from "react";
import CanvasApp from "@/components/canvas/CanvasApp";
import { DeepI18n } from "@/lib/i18n";

export async function generateMetadata(): Promise<Metadata> {
  const en = (await cookies()).get("lang")?.value === "en";
  return { title: en ? "Trading Canvas" : "Lienzo" };
}

export default function CanvasPage() {
  return (
    <Suspense fallback={null}>
      <DeepI18n>
        <CanvasApp />
      </DeepI18n>
    </Suspense>
  );
}
