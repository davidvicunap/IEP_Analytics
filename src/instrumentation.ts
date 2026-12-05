import type { Instrumentation } from "next";

/**
 * Errors in the server's renders, route handlers and actions: one scrubbed log line each (kept
 * and searchable in Vercel's runtime logs) and today's count on /stats. Only the route's pattern,
 * the error's name, its message without tickers or amounts, and our own code's top frame.
 */
export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { errorName, routePattern, scrubMessage, topFrame } = await import("./lib/errorReports");
  const { recordError } = await import("./lib/errorStore");
  await recordError({
    side: "server",
    kind: "request",
    route: routePattern(context.routePath || request.path),
    name: errorName(error),
    message: scrubMessage(error) || "(no message)",
    frame: topFrame(error instanceof Error ? error.stack : null),
  });
};
