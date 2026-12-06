import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CHART_FONT_SIZE, CHART_VARS, FALLBACK, SERIES_VARS, chartTheme, withAlpha } from "./chartTheme";

// The two theme blocks of globals.css, resolved the way the browser does: dark starts from the
// light :root and overrides what it redefines.
const CSS = readFileSync(path.resolve(__dirname, "../app/globals.css"), "utf8");

function block(selector: string): Record<string, string> {
  const at = CSS.indexOf(`${selector} {`);
  if (at < 0) throw new Error(`no ${selector} block`);
  const body = CSS.slice(at, CSS.indexOf("\n}", at));
  return Object.fromEntries([...body.matchAll(/^\s*(--[\w-]+):\s*([^;]+);/gm)].map((m) => [m[1], m[2].trim()]));
}

const light = block(":root");
const dark = { ...light, ...block(':root:not([data-theme="light"])') };

function resolve(vars: Record<string, string>, name: string, depth = 0): string | undefined {
  const v = vars[name];
  if (v === undefined || depth > 8) return undefined;
  const ref = /^var\((--[\w-]+)\)$/.exec(v);
  return ref ? resolve(vars, ref[1], depth + 1) : v;
}

// WCAG 2.x relative luminance and contrast ratio.
function luminance(hex: string): number {
  const h = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe("contrast helper", () => {
  it("matches WCAG reference values", () => {
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrast("#ffffff", "#ffffff")).toBeCloseTo(1, 5);
    // #767676 on white is the classic 4.54:1 grey.
    expect(contrast("#767676", "#ffffff")).toBeCloseTo(4.54, 2);
  });
});

describe("chart tokens", () => {
  for (const [theme, vars] of [
    ["light", light],
    ["dark", dark],
  ] as const) {
    it(`every chart variable resolves to a colour (${theme})`, () => {
      for (const name of [...Object.values(CHART_VARS), ...SERIES_VARS]) expect(resolve(vars, name), name).toMatch(/^#[0-9a-f]{6}$/i);
    });

    it(`lines that aren't data stand out from the card at 3:1 (${theme})`, () => {
      const card = resolve(vars, "--card")!;
      for (const name of ["--chart-reference", "--chart-band", "--chart-1"]) {
        expect(contrast(resolve(vars, name)!, card), name).toBeGreaterThanOrEqual(3);
      }
    });

    it(`reference and band are neutral, never a status colour (${theme})`, () => {
      const status = ["--warn", "--info", "--up"].map((n) => resolve(vars, n));
      for (const name of ["--chart-reference", "--chart-band"]) expect(status).not.toContain(resolve(vars, name));
    });
  }
});

describe("chartTheme", () => {
  it("reads every variable, trimmed, with a visible fallback for a missing one", () => {
    const vars: Record<string, string> = { "--card": " #272624 ", "--chart-1": "#3b82c4", "--series-1": "#3b82c4" };
    const t = chartTheme((n) => vars[n]);
    expect(t.surface).toBe("#272624");
    expect(t.line).toBe("#3b82c4");
    expect(t.reference).toBe(FALLBACK);
    expect(t.series).toHaveLength(SERIES_VARS.length);
    expect(t.series[0]).toBe("#3b82c4");
    expect(t.series[1]).toBe(FALLBACK);
    expect(t.fontSize).toBe(CHART_FONT_SIZE);
  });

  it("an empty value counts as missing", () => {
    expect(chartTheme(() => "  ").grid).toBe(FALLBACK);
  });
});

describe("withAlpha", () => {
  it("adds an alpha byte to hex colours", () => {
    expect(withAlpha("#31302d", 0.33)).toBe("#31302d54");
    expect(withAlpha("#ABC", 1)).toBe("#aabbccff");
    expect(withAlpha("#000000", 0)).toBe("#00000000");
  });
  it("clamps alpha and leaves other colour forms alone", () => {
    expect(withAlpha("#ffffff", 2)).toBe("#ffffffff");
    expect(withAlpha("rgb(0 0 0)", 0.5)).toBe("rgb(0 0 0)");
    expect(withAlpha("var(--grid)", 0.5)).toBe("var(--grid)");
  });
});
