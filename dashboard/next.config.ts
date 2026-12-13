import type { NextConfig } from 'next';

// Built to static files that the engine serves at the root.
// `next dev` proxies /api to a running engine so the app can be worked on live.
const config: NextConfig = {
  output: 'export',
  trailingSlash: false,
  images: { unoptimized: true },
  ...(process.env.NODE_ENV === 'development'
    ? { rewrites: async () => [{ source: '/api/:path*', destination: `${process.env.FACTORY_URL ?? 'http://localhost:4600'}/api/:path*` }] }
    : {}),
};

export default config;
