import type { NextConfig } from "next";

/**
 * zone-content 的 Next 配置:内置内容与演示(blog/docs/演示/activity)合为一个镜像,
 * 多组注册 pattern 由 Portal 分发整路径过来,所以不设 basePath;
 * 但按 Next Multi-Zones 约定**必须设 assetPrefix**隔离 /_next/ 资产(同域多 zone 会撞)。
 *
 * - assetPrefix:一应用多命名空间时取主根的资产伴生前缀 `/blog-static`(与 zone-marketing
 *   取 `/products-static` 同约定);其余命名空间根的伴生行闲置无害。
 * - skipProxyUrlNormalize:认证/语言重定向必须保留请求的原始来源(含回环主机)。
 * - serverExternalPackages:服务端取数走 @mosaic-base/shell 的模块装配,保持外部化。
 * - `/.well-known/optimus-manifest` 是 manifest 拉取协议的固定路径(manifest.parser 的
 *   MANIFEST_PATH);平台按 `baseUrl + 该路径` 拉取。真实文件放在 public/optimus-manifest.json,
 *   这里做一次内部重写对齐协议路径(无 basePath 时相对 destination 即可)。
 */
const nextConfig: NextConfig = {
  reactStrictMode: true,
  async headers() {
    // 浏览器侧 MF 远程模块是跨源加载的:manifest 拉取需要 CORS(资产本身经 script 标签加载)
    return [{ source: "/mf/:path*", headers: [{ key: "Access-Control-Allow-Origin", value: "*" }] }];
  },
  skipProxyUrlNormalize: true,
  // Next Multi-Zones:资产前缀 = 主命名空间根 + '-static'(与平台 zone 资产伴生约定一致)
  assetPrefix: '/blog-static',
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
