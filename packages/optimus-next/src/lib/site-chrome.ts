import type { ResolvedSiteConfig } from "@mosaic-base/site-contract";
import { getSite, PublicContentError } from "./public-content";

/**
 * 页头页脚用的站点配置。**取不到不抛错，返回 `null`。**
 *
 * 页头页脚挂在根布局上，管着所有页面——文档、个人中心、登录回调也在内。站点配置读不到时
 * 如果这里抛出，这些与站点内容无关的页面也会一起挂掉。所以这里吞掉故障，由页头页脚降级
 * 成只有登录入口的最简形态；内容页面（`[locale]`）自己照常 `getSite`，读不到就报故障。
 * 降级形态里没有任何写死的站点名、导航或页脚文案——没有数据就是没有，不拿旧内容顶替。
 *
 * 一种例外的回退：请求的语言站点没有启用（后端回 400）。该页面随后会是 404，
 * 但 404 页面的页头仍应有站点名与导航，所以此时改用默认语言的配置。
 */
export async function getChromeSite(language?: string): Promise<ResolvedSiteConfig | null> {
    try {
        return await getSite(language);
    } catch (error) {
        if (language && error instanceof PublicContentError && error.status === 400) {
            return getChromeSite(undefined);
        }
        console.error("[site-chrome] 站点配置读取失败，页头页脚降级：", (error as Error).message);
        return null;
    }
}
