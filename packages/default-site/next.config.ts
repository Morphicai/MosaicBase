import type { NextConfig } from "next";
import { resolve } from "node:path";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  ...(process.env.MOSAIC_NEXT_STANDALONE === "1"
    ? { output: "standalone", outputFileTracingRoot: resolve(process.cwd(), "../..") }
    : {}),
  async headers() {
    // 浏览器侧 MF 远程模块是跨源加载的:manifest 拉取需要 CORS(资产本身经 script 标签加载)。
    // 开发态 /api 的凭据头并入此处(原先的 dev-only headers 块会与本键相撞)。
    return [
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
