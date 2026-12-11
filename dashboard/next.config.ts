import type { NextConfig } from 'next';

// Built to static files that the engine serves under /app (plan 3 moves it to /).
// `next dev` proxies /api to a running engine so the app can be worked on live.
const config: NextConfig = {
  output: 'export',
  basePath: '/app',
  trailingSlash: false,
  images: { unoptimized: true },
  ...(process.env.NODE_ENV === 'development'
    ? { rewrites: async () => [{ source: '/api/:path*', destination: `${process.env.FACTORY_URL ?? 'http://localhost:4600'}/api/:path*`, basePath: false as const }] }
    : {}),
};

export default config;
