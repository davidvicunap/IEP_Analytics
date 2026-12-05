import { afterEach, describe, expect, it, vi } from "vitest";

const recordError = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("./lib/errorStore", () => ({ recordError }));

import { onRequestError } from "./instrumentation";

const request = { path: "/stock/NVDA?tab=valuation", method: "GET", headers: {} };
const context = { routerKind: "App Router", routePath: "/stock/[symbol]", routeType: "render", renderSource: "react-server-components", revalidateReason: undefined, renderType: "dynamic" } as const;

afterEach(() => {
  vi.unstubAllEnvs();
  recordError.mockClear();
});

describe("server errors", () => {
  it("are recorded by route pattern, with the message scrubbed and our top frame", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    const err = new RangeError("No price for NVDA at 135.5");
    err.stack = "RangeError: No price\n    at x (/var/task/.next/server/chunks/ssr/abc._.js:12:34)";
    await onRequestError(err, request, context);
    expect(recordError).toHaveBeenCalledWith({ side: "server", kind: "request", route: "/stock/[symbol]", name: "RangeError", message: "No price for <symbol> at <n>", frame: ".next/server/chunks/ssr/abc._.js:12:34" });
  });

  it("fall back to the request's path as a pattern, and do nothing on the edge runtime", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    await onRequestError(new Error(""), request, { ...context, routePath: "" });
    expect(recordError).toHaveBeenCalledWith(expect.objectContaining({ route: "/stock/[symbol]", message: "(no message)" }));
    recordError.mockClear();
    vi.stubEnv("NEXT_RUNTIME", "edge");
    await onRequestError(new Error("x"), request, context);
    expect(recordError).not.toHaveBeenCalled();
  });
});
