import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // The demo's SEC sample is read only by a local demo server (lib/secSample.ts): never ship it in functions.
  outputFileTracingExcludes: { "*": ["demo/**"] },
  // /portfolio is portfolio risk now (its old list lives on the hub).
  async redirects() {
    return [
      // The followed list joined theses and holdings in "Your companies" on the hub.
      { source: "/watchlist", destination: "/", permanent: false },
    ];
  },
};

export default nextConfig;
