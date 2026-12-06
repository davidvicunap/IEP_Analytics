// Whether this server runs on demo data: no FMP key, and demo data allowed here. A leaf module,
// so low-level code (the error store) can ask without importing the data layer.

/**
 * Simulated prices must never reach real users: demo data is only allowed outside
 * production, or when DEMO_MODE=1 is set explicitly (e.g. a local production build).
 */
export function demoAllowed(env: Record<string, string | undefined> = process.env): boolean {
  return env.NODE_ENV !== "production" || env.DEMO_MODE === "1";
}

export const isDemo = (): boolean => !process.env.FMP_API_KEY && demoAllowed();
