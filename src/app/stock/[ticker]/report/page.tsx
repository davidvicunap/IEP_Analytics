import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import ReaderPage from "@/components/reader/ReaderPage";
import { Skeleton } from "@/components/ui";
import { normalizeSymbol } from "@/lib/data";
import { readDocName } from "@/lib/filingDoc";
import { DeepI18n } from "@/lib/i18n";

type Props = { params: Promise<{ ticker: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

const FORM = { "10-K": "10-K", "10-Q": "10-Q", release: "8-K", "8-K": "8-K", proxy: "DEF 14A" } as const;

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const symbol = normalizeSymbol((await params).ticker);
  const { doc } = await searchParams;
  const kind = typeof doc === "string" ? readDocName(doc)?.kind : null;
  const form = FORM[kind ?? "10-K"];
  return { title: symbol ? `${symbol} ${form}` : form };
}

/** The filing reader on a page of its own: any report, with its contents at the side. */
export default async function ReportPage({ params }: Props) {
  const symbol = normalizeSymbol((await params).ticker);
  if (!symbol) notFound();
  return (
    <Suspense fallback={<div className="px-4 pt-4 md:px-6"><Skeleton className="h-[600px] w-full" /></div>}>
      <DeepI18n>
        <ReaderPage symbol={symbol} />
      </DeepI18n>
    </Suspense>
  );
}
