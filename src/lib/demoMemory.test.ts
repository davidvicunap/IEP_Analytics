import { describe, expect, it } from "vitest";
import { processSingleton } from "./demoMemory";

describe("demo stores", () => {
  it("one per process and name, whichever bundle asks first", () => {
    let made = 0;
    const make = () => ({ n: ++made });
    const a = processSingleton("test-a", make);
    expect(processSingleton("test-a", make)).toBe(a);
    expect(processSingleton("test-b", make)).not.toBe(a);
    expect(made).toBe(2);
  });
});
