// The browser's side of error tracking: uncaught errors, unhandled rejections and error screens,
// scrubbed here before they leave (and again on the server), at most 5 different ones per page
// load. Never the page's address, only its pattern; never a ticker, an amount or quoted text.
import { errorName, isNoise, routePattern, scrubMessage, topFrame, type ErrorKind } from "./errorReports";

export const MAX_REPORTS = 5;
const sent = new Set<string>();

export function reportError(err: unknown, kind: Exclude<ErrorKind, "request">, source?: string | null): void {
  if (typeof window === "undefined" || sent.size >= MAX_REPORTS) return;
  const raw = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  if (!raw || isNoise(raw, source)) return;
  const report = { kind, route: routePattern(window.location.pathname), name: errorName(err), message: scrubMessage(raw), frame: topFrame(err instanceof Error ? err.stack : null) };
  const key = JSON.stringify(report);
  if (sent.has(key)) return;
  sent.add(key);
  fetch("/api/errors", { method: "POST", headers: { "content-type": "application/json" }, body: key, keepalive: true }).catch(() => undefined);
}

/** Listens for uncaught errors and rejections; returns the way to stop. */
export function installErrorReporting(): () => void {
  const onError = (e: ErrorEvent) => reportError(e.error ?? e.message, "error", e.filename);
  const onRejection = (e: PromiseRejectionEvent) => reportError(e.reason, "rejection");
  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);
  return () => {
    window.removeEventListener("error", onError);
    window.removeEventListener("unhandledrejection", onRejection);
  };
}
