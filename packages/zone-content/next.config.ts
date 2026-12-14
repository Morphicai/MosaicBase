import type { NextConfig } from "next";
import { resolve } from "node:path";

/**
 * Portal 转发完整博客和预览路径，所以不设 basePath。
 * /content-static 隔离 Next 静态资源与浏览器 MF，路径与博客安装器一致。
 * - serverExternalPackages:服务端取数走 @mosaic-base/shell 的模块装配,保持外部化。
 * - `/.well-known/mosaic-manifest` 是 manifest 拉取协议的固定路径(manifest.parser 的
 *   MANIFEST_PATH);平台按 `baseUrl + 该路径` 拉取。真实文件放在 public/mosaic-manifest.json,
 *   这里做一次内部重写对齐协议路径(无 basePath 时相对 destination 即可)。
 */
const nextConfig: NextConfig = {
  reactStrictMode: true,
  ...(process.env.MOSAIC_NEXT_STANDALONE === "1"
    ? { output: "standalone", outputFileTracingRoot: resolve(process.cwd(), "../..") }
    : {}),
  distDir: process.env.MOSAIC_ZONE_CONTENT_OUTPUT_DIR || '.next',
  skipProxyUrlNormalize: true,
  assetPrefix: '/content-static',
  serverExternalPackages: ['@mosaic-base/shell'],
  async rewrites() {
    return [
      {
        source: "/.well-known/mosaic-manifest",
        destination: "/mosaic-manifest.json",
      },
    ];
  },
};

export default nextConfig;
