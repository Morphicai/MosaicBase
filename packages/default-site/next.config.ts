import type { NextConfig } from "next";
import { resolve } from "node:path";

import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const providerPath = resolve(process.cwd(), '.morphix-login-provider.mjs');
const enabled = process.env.MORPHIX_MOSAIC_LOGIN_ENABLED === '1';
const nextConfig: NextConfig = {
  reactStrictMode: true,
  ...(enabled ? {
    webpack(config) {
      if (createHash('sha256').update(readFileSync(providerPath)).digest('hex') !==
          '1ec56223ba2cea581d67bff441a7d6b5179b790fcb36265a7e8b13d2d1ee59ba') {
        throw new Error('Unexpected Morphix login provider build');
      }
      config.resolve.alias['./morphix-login-provider$'] = providerPath;
      return config;
    },
  } : {}),
  ...(process.env.MOSAIC_NEXT_STANDALONE === "1"
    ? { output: "standalone", outputFileTracingRoot: resolve(process.cwd(), "../..") }
    : {}),
  async headers() {
    // 浏览器侧 MF 远程模块是跨源加载的:manifest 拉取需要 CORS(资产本身经 script 标签加载)。
    // 开发态 /api 的凭据头并入此处(原先的 dev-only headers 块会与本键相撞)。
    return [
      { source: '/auth/login-embed/morphix', headers: [
        { key: 'Content-Security-Policy', value: "frame-ancestors 'self'; frame-src https://chat.dev.morphix.app" },
        { key: 'Referrer-Policy', value: 'no-referrer' },
      ] },
      { source: "/mf/:path*", headers: [{ key: "Access-Control-Allow-Origin", value: "*" }] },
      ...(process.env.NODE_ENV === "development"
        ? [{ source: "/api/:path*", headers: [{ key: "Access-Control-Allow-Credentials", value: "true" }] }]
        : []),
    ];
  },
  // Authentication redirects must retain the request's original origin (including loopback hosts).
  skipProxyUrlNormalize: true,
  distDir: process.env.MOSAIC_SITE_OUTPUT_DIR || '.next',

  serverExternalPackages: ['@mosaic-base/shell'],
  // 本应用的 URL/语言规则在 src/proxy.ts；Zone 目录、API 代理和 Cookie 交接由 Portal 承担。

};

export default nextConfig;
