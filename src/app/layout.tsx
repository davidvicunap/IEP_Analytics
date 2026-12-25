import type { Metadata, Viewport } from "next";
import { cookies, headers } from "next/headers";
import "./globals.css";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import { I18nProvider } from "@/lib/i18n";
import es from "@/lib/i18n/es";
import en from "@/lib/i18n/en";
import type { Lang } from "@/lib/format";
import AppChrome from "@/components/AppChrome";
import { isDemo } from "@/lib/data";
import { sampleManifest, usingSample } from "@/lib/secSample";
import { THEME_COLOR, THEME_SCRIPT } from "@/lib/theme";

export const metadata: Metadata = {
  title: { default: "Investment Edge Platform (IEP)", template: "%s · IEP" },
  description: "Análisis de acciones de EE.UU. explicado simple · US stock analysis made simple",
  applicationName: "Investment Edge Platform",
  icons: { icon: "/icon.svg", apple: "/apple-touch-icon.png" },
  // Installable on phones (Add to Home Screen), which iPhone needs for notifications.
  appleWebApp: { capable: true, title: "IEP", statusBarStyle: "default" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  // Dark by default (D3); the theme toggle switches it for a saved light theme.
  themeColor: THEME_COLOR.dark,
};


async function detectLang(): Promise<Lang> {
  const c = (await cookies()).get("lang")?.value;
  if (c === "es" || c === "en") return c;
  const al = (await headers()).get("accept-language") ?? "";
  return al.toLowerCase().startsWith("en") ? "en" : "es";
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const lang = await detectLang();
  return (
    <html lang={lang} suppressHydrationWarning className={`${GeistSans.variable} ${GeistMono.variable}`}>
      <head>
        {/* The saved theme, or dark, before anything paints (no flash). */}
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="group/body min-h-dvh flex flex-col">
        <I18nProvider initialLang={lang} dict={lang === "en" ? en : es}>
          <AppChrome demo={isDemo()} sampleAt={usingSample() ? sampleManifest()!.recordedAt : null}>
            {children}
          </AppChrome>
        </I18nProvider>
      </body>
    </html>
  );
}
