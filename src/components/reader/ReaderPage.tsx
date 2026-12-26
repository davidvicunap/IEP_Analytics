"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useCallback } from "react";
import { readDocName, readPlace } from "@/lib/filingDoc";
import { fill, useI18n } from "@/lib/i18n";
import { ChevronRightIcon } from "../icons";
import DocReader from "./DocReader";

/** The reader on a page of its own, its contents at the side. The report, the section and the place live in the address. */
export default function ReaderPage({ symbol }: { symbol: string }) {
  const { t } = useI18n();
  const params = useSearchParams();
  const path = usePathname();
  // `accn=` is from when this page only opened 10-Ks.
  const name = readDocName(params.get("doc") ?? params.get("accn")) ?? { kind: "10-K" as const, accn: null };
  const at = params.get("at");

  const write = useCallback(
    (change: (p: URLSearchParams) => void, push: boolean) => {
      const p = new URLSearchParams(window.location.search);
      p.delete("accn");
      p.delete("at");
      change(p);
      window.history[push ? "pushState" : "replaceState"](null, "", `${path}?${p.toString()}`);
    },
    [path],
  );
  const onSection = useCallback((s: string) => write((p) => p.set("s", s), false), [write]);
  const onOpen = useCallback(
    (doc: string) =>
      write((p) => {
        p.set("doc", doc);
        p.delete("s");
      }, true),
    [write],
  );
  return (
    <div className="mx-auto max-w-6xl space-y-3 px-4 pb-10 md:px-6">
      <Link href={`/stock/${encodeURIComponent(symbol)}?tab=filings&view=filings`} className="link inline-flex min-h-11 items-center gap-1 text-sm">
        <ChevronRightIcon size={16} className="rotate-180" />
        {fill(t.reader.back, { s: symbol })}
      </Link>
      <DocReader symbol={symbol} name={name} section={params.get("s")} at={readPlace(at)} onSection={onSection} onOpen={onOpen} />
    </div>
  );
}
