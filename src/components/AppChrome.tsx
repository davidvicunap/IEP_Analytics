"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { installErrorReporting } from "@/lib/errorClient";
import { startSync } from "@/lib/prefsSync";
import { trackArrival } from "@/lib/track";
import { useI18n } from "@/lib/i18n";
import Header from "./Header";
import Footer from "./Footer";
import BottomNav from "./BottomNav";
import { Toaster } from "./ui";

/** Header, footer and navigation for the app; the beta gate renders without them. */
export default function AppChrome({ demo, sampleAt = null, children }: { demo: boolean; sampleAt?: string | null; children: React.ReactNode }) {
  const pathname = usePathname();
  const { t } = useI18n();
  const gate = pathname === "/beta" || pathname.startsWith("/beta/");
  // Lists and settings follow the account once signed in (not on the sign-in page itself).
  useEffect(() => {
    if (!gate) {
      startSync();
      trackArrival();
    }
  }, [gate]);
  // Uncaught errors are counted (scrubbed) for /stats, on every page.
  useEffect(() => installErrorReporting(), []);
  if (pathname === "/beta" || pathname.startsWith("/beta/")) return <>{children}</>;
  return (
    <>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[60] focus:rounded-lg focus:bg-primary focus:px-4 focus:py-3 focus:text-primary-foreground focus:font-semibold"
      >
        {t.ux.skip}
      </a>
      <Header demo={demo} sampleAt={sampleAt} />
      <main id="main" tabIndex={-1} className="mx-auto min-h-[calc(100dvh-3.5rem)] w-full max-w-7xl flex-1 px-4 pb-24 pt-4 outline-none has-[[data-desk]]:max-w-none has-[[data-desk]]:p-0 sm:px-6 md:pb-10">
        {children}
      </main>
      <Footer />
      <BottomNav />
      <Toaster />
    </>
  );
}
