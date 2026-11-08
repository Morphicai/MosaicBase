import type { NextConfig } from "next";

/**
 * zone 应用的全部微前端配置:
 * - basePath:本 zone 的页面都挂在 /activity 下,与目录登记的 pathPattern(/activity/*)一致
 * - assetPrefix:静态资产走 /activity-static,与其他 zone 的资产互不冲突。
 *   约定 = 命名空间根 + "-static"(pattern 去尾部通配、末段接 -static/*),主 zone 分发依赖这个约定
 * - rewrites 的 well-known 例外:manifest 拉取器按协议 v1 固定路径拼
 *   `baseUrl + /.well-known/optimus-manifest`,baseUrl 是 zone 的裸源站
 *   （不含 /activity 前缀）。basePath 默认会把站内所有路径都套上前缀，
 *   这一条必须显式 `basePath: false` 跳出去，否则这个文件只会活在
 *   `/activity/.well-known/optimus-manifest`，拉取器永远打不中。
 *   `basePath: false` 的 source 落在 Next 的路由体系之外,Next 16 要求
 *   destination 必须是带 host 的绝对 URL（试过相对路径,启动时报
 *   "Invalid rewrite found"）——这里指回自己监听的地址,本质是一次
 *   自我代理，不是外部跳转。
 *   目标路径必须带 /activity：`public/` 下的静态文件本身也吃 basePath
 *   （实测 `/optimus-manifest.json` 裸路径 404，`/activity/optimus-manifest.json`
 *   才 200），destination 写裸路径会把自我代理导向一个同样不存在的地址。
 */
const ORIGIN = `http://localhost:${process.env.PORT || 8180}`;

const nextConfig: NextConfig = {
    basePath: "/activity",
    assetPrefix: "/activity-static",
    reactStrictMode: true,
    async rewrites() {
        return [
            {
                source: "/.well-known/optimus-manifest",
                destination: `${ORIGIN}/activity/optimus-manifest.json`,
                basePath: false,
            },
        ];
    },
};

export default nextConfig;
