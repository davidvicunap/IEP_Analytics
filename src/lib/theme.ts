// The app's theme: dark unless the person chose light (D3). The choice lives in this browser
// (localStorage), is applied before the first paint by the head script and is followed by the
// toggle, the browser's top bar colour and the TradingView embeds ("iep-theme" event).
export type Theme = "dark" | "light";

export const THEME_KEY = "iep.theme";
export const DEFAULT_THEME: Theme = "dark";
/** The browser's top bar on phones: the page background of each theme. */
export const THEME_COLOR: Record<Theme, string> = { dark: "#1f1e1c", light: "#fbf6ed" };

/** A saved or applied value as a theme: only an explicit "light" is light. */
export function resolveTheme(value: string | null | undefined): Theme {
  return value === "light" ? "light" : DEFAULT_THEME;
}

/** Runs in <head> before anything paints: the saved choice, or dark. */
export const THEME_SCRIPT = `try{document.documentElement.dataset.theme=localStorage.getItem(${JSON.stringify(THEME_KEY)})==="light"?"light":"dark"}catch(e){document.documentElement.dataset.theme="dark"}`;

/** The theme on screen now (browser only). */
export function currentTheme(): Theme {
  return resolveTheme(document.documentElement.dataset.theme);
}

/** Keeps the phone's top bar the colour of the page. */
export function syncThemeColor(theme: Theme = currentTheme()) {
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute("content", THEME_COLOR[theme]));
}

/** Sets and remembers the theme; the toggle and the charts follow (the "iep-theme" event). */
export function applyTheme(next: Theme) {
  document.documentElement.dataset.theme = next;
  try {
    localStorage.setItem(THEME_KEY, next);
  } catch {}
  syncThemeColor(next);
  window.dispatchEvent(new Event("iep-theme"));
}
