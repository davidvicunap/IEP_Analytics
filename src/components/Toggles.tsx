"use client";

import { useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { applyTheme, currentTheme, syncThemeColor, type Theme } from "@/lib/theme";
import { MoonIcon, SunIcon } from "./icons";

const btn = "grid place-items-center h-11 min-w-11 px-2 rounded-lg text-muted-foreground hover:text-fg hover:bg-panel-2 text-[13px] font-medium";

export function LangToggle() {
  const { lang, setLang, t } = useI18n();
  const next = lang === "es" ? "en" : "es";
  return (
    // The accessible name starts with the visible text (WCAG 2.5.3 "label in name").
    <button type="button" className={btn} onClick={() => setLang(next)} aria-label={`${lang.toUpperCase()}, ${t.app.switchLang}`}>
      {lang.toUpperCase()}
    </button>
  );
}

/** Sets and remembers the theme (kept here for the command palette's import). */
export { applyTheme };

export function ThemeToggle() {
  const { t } = useI18n();
  const [theme, setTheme] = useState<Theme | null>(null);

  useEffect(() => {
    setTheme(currentTheme());
    syncThemeColor(); // the server sends dark's top-bar colour; a saved light theme corrects it
    const sync = () => setTheme(currentTheme());
    window.addEventListener("iep-theme", sync);
    return () => window.removeEventListener("iep-theme", sync);
  }, []);

  const toggle = () => applyTheme(theme === "dark" ? "light" : "dark");

  const label = `${t.app.theme}: ${theme === "dark" ? t.app.themeLight : t.app.themeDark}`;
  return (
    <button type="button" className={btn} onClick={toggle} aria-label={label} title={label}>
      {theme === "light" ? <MoonIcon /> : <SunIcon />}
    </button>
  );
}
