import type { NextConfig } from 'next';

// Built to static files that the engine serves at the root.
// `next dev` proxies /api to a running engine so the app can be worked on live.
const config: NextConfig = {
  output: 'export',
  trailingSlash: false,
  images: { unoptimized: true },
  // The website shows this app below a path of its own (site/demo/build.ts). The engine never sets these.
  basePath: process.env.NEXT_PUBLIC_BASE_PATH || undefined,
  distDir: process.env.MASNA_DIST_DIR || undefined,
  ...(process.env.NODE_ENV === 'development'
    ? { rewrites: async () => [{ source: '/api/:path*', destination: `${process.env.MASNA_URL ?? 'http://localhost:4600'}/api/:path*` }] }
    : {}),
};

export default config;
