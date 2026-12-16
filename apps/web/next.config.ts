import type { NextConfig } from 'next';
import { PHASE_DEVELOPMENT_SERVER } from 'next/constants.js';

/**
 * A static site: `next build` writes plain files to `out/`, which Caddy serves (ADR-011). In
 * development, Next stands in for Caddy: it serves the one page at /join/<code> and passes /api on
 * to the local API, so the browser sees a single origin, as in production.
 */
export default function config(phase: string): NextConfig {
  const common: NextConfig = {
    reactStrictMode: true,
    poweredByHeader: false,
    devIndicators: false,
  };
  if (phase !== PHASE_DEVELOPMENT_SERVER) return { ...common, output: 'export' };
  const api = process.env['API_ORIGIN'] ?? 'http://localhost:3000';
  return {
    ...common,
    rewrites: () =>
      Promise.resolve([
        { source: '/join/:code', destination: '/' },
        { source: '/api/:path*', destination: `${api}/api/:path*` },
      ]),
  };
}
