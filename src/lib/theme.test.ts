import { describe, expect, it } from "vitest";
import { DEFAULT_THEME, THEME_KEY, THEME_SCRIPT, resolveTheme } from "./theme";

describe("theme", () => {
  it("is dark unless light was chosen", () => {
    expect(DEFAULT_THEME).toBe("dark");
    expect(resolveTheme("light")).toBe("light");
    for (const v of ["dark", null, undefined, "", "LIGHT", "system"]) expect(resolveTheme(v)).toBe("dark");
  });

  it("the head script applies the saved choice, or dark, and survives blocked storage", () => {
    const run = (storage: { getItem(k: string): string | null }) => {
      const root = { dataset: {} as Record<string, string> };
      new Function("document", "localStorage", THEME_SCRIPT)({ documentElement: root }, storage);
      return root.dataset.theme;
    };
    expect(run({ getItem: (k) => (k === THEME_KEY ? "light" : null) })).toBe("light");
    expect(run({ getItem: () => null })).toBe("dark");
    expect(run({ getItem: () => "dark" })).toBe("dark");
    expect(
      run({
        getItem: () => {
          throw new Error("blocked");
        },
      }),
    ).toBe("dark");
  });
});
