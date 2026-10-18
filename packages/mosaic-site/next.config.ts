import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Authentication redirects must retain the request's original origin (including loopback hosts).
  skipProxyUrlNormalize: true,
  distDir: process.env.MOSAIC_SITE_OUTPUT_DIR || '.next',

  serverExternalPackages: ['@mosaic-base/shell', '@module-federation/enhanced', '@module-federation/node'],
  // 本应用的 URL/语言规则在 src/proxy.ts；Zone 目录、API 代理和 Cookie 交接由 Portal 承担。

  // 开发环境下的额外配置
  ...(process.env.NODE_ENV === 'development' && {
    async headers() {
      return [
        {
          source: '/api/:path*',
          headers: [
            {
              key: 'Access-Control-Allow-Credentials',
              value: 'true',
            },
          ],
        },
      ];
    },
  }),
};

export default nextConfig;
