import type { NextConfig } from "next";

/**
 * zone-blog 的 Next 配置:完整 URL 路径直达(注册 pattern 是 `/:locale/blog/*` 与 `/blog/*`,
 * 由 Portal 分发整路径过来),所以**不设 basePath/assetPrefix**——与 zone-activity 不同。
 *
 * - skipProxyUrlNormalize:认证/语言重定向必须保留请求的原始来源(含回环主机)。
 * - serverExternalPackages:服务端取数走 @mosaic-base/shell 的模块装配,保持外部化。
 * - `/.well-known/optimus-manifest` 是 manifest 拉取协议的固定路径(manifest.parser 的
 *   MANIFEST_PATH);平台按 `baseUrl + 该路径` 拉取。真实文件放在 public/optimus-manifest.json,
 *   这里做一次内部重写对齐协议路径(无 basePath 时相对 destination 即可)。
 */
const nextConfig: NextConfig = {
  reactStrictMode: true,
  skipProxyUrlNormalize: true,
  serverExternalPackages: ['@mosaic-base/shell', '@module-federation/enhanced', '@module-federation/node'],
  async rewrites() {
    return [
      {
        source: "/.well-known/optimus-manifest",
        destination: "/optimus-manifest.json",
      },
    ];
  },
};

export default nextConfig;
