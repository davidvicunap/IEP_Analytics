// Demo mode without a database keeps notebooks, trades, devices and settings in this process's
// memory. A production build bundles pages and API routes separately, each with its own copy of a
// module, so a module-level store would be one per bundle: what an API call saved, the home page's
// server render wouldn't see. The one copy lives on globalThis instead.
export function processSingleton<T>(name: string, make: () => T): T {
  const g = globalThis as unknown as Record<symbol, T | undefined>;
  const key = Symbol.for(`iep.demo.${name}`);
  return (g[key] ??= make());
}
