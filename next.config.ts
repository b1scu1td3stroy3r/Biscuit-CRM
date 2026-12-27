import type { NextConfig } from 'next';

// Security headers for pages and the API are set in proxy.ts. Static files skip it, so theirs is here.
const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [{ source: '/_next/static/:path*', headers: [{ key: 'X-Content-Type-Options', value: 'nosniff' }] }];
  },
};

export default nextConfig;
