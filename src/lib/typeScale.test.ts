import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Every font size is a step of the type scale in globals.css (text-2xs … text-hero); a one-off
// size such as text-[13px] makes two labels that should match drift apart.
const SRC = path.resolve(__dirname, "..");
const ONE_OFF = /\btext-\[(?:length:)?[\d.]+(?:px|rem|em)\]/g;

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === "__fixtures__" ? [] : files(p);
    return /\.(tsx?|css)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [p] : [];
  });
}

describe("type scale", () => {
  it("no component uses a one-off font size", () => {
    const found = files(SRC).flatMap((f) => (readFileSync(f, "utf8").match(ONE_OFF) ?? []).map((m) => `${path.relative(SRC, f)}: ${m}`));
    expect(found).toEqual([]);
  });

  it("the pattern catches the sizes it is meant to", () => {
    for (const s of ["text-[13px]", "text-[0.8rem]", "text-[length:12px]"]) expect(s.match(ONE_OFF)).not.toBeNull();
    for (const s of ["text-ui", "text-[var(--x)]", "text-[color:var(--x)]"]) expect(s.match(ONE_OFF)).toBeNull();
  });
});
