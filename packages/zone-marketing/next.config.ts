import type { NextConfig } from "next";

/**
 * zone-marketing 的 Next 配置:营销页(产品/用例/定价/组件展示)无语言前缀、完整 URL 路径直达
 * (注册 pattern 是 `/products/*`、`/use-cases/*`、`/pricing/*`、`/components/*`),
 * 所以**不设 basePath/assetPrefix**。
 *
 * - skipProxyUrlNormalize:重定向必须保留请求的原始来源(含回环主机)。
 * - serverExternalPackages:服务端取数走 @mosaic-base/shell 的模块装配,保持外部化。
 * - `/.well-known/optimus-manifest` 是 manifest 拉取协议的固定路径(manifest.parser 的
 *   MANIFEST_PATH);真实文件放在 public/optimus-manifest.json,这里做一次内部重写对齐协议路径。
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
