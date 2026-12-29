import type { NextConfig } from 'next';

// Security headers for pages and the API are set in proxy.ts. Static files skip it, so theirs is here.
const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Put into the page and the server alike, so each knows which build it is (lib/build.ts).
  env: { BISCUIT_BUILD: process.env.VERCEL_GIT_COMMIT_SHA || process.env.BISCUIT_BUILD || '' },
  async headers() {
    return [{ source: '/_next/static/:path*', headers: [{ key: 'X-Content-Type-Options', value: 'nosniff' }] },
      // The receipt reader. The version is in the path, so it can be kept.
      { source: '/ocr/7/:path*', headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }] }];
  },
};

export default nextConfig;
