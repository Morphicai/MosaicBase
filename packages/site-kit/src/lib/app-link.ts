import { stripLanguage } from './locale';

/**
 * 站内链接的"命名空间根":去掉语言前缀后的第一段路径;首页(`/`、`/en-US`)是空串。
 * 外部地址、`mailto:` / `tel:`、协议相对地址(`//cdn…`)、锚点返回 null(不属于任何应用)。
 *
 * 页面命名空间 = 一个独立 Next 应用(c-end-page-namespace):链接目标的根是否被**本应用**
 * 服务,决定它能不能走客户端软导航——跨应用的 next/link 客户端路由无法提交(RSC payload
 * 拉回但页面不换),点击会毫无反应。所以共享铬必须先分清"本应用内"与"跨应用"。
 */
export function hrefAppRoot(href: string): string | null {
    if (!href.startsWith("/") || href.startsWith("//")) return null;
    const path = href.split(/[?#]/)[0] || "/";
    const rest = stripLanguage(path);
    return rest.split("/").filter(Boolean)[0] ?? "";
}

/**
 * 目标是否可客户端软导航(属于本应用)。
 *
 * 两条判定:
 * 1. 与当前页同命名空间根——同一根只会注册给一个服务、由同一个应用服务,天然同应用
 *    (语言切换、译文链接、同栏目翻页都命中这条,不需要任何配置);
 * 2. 根在 `appRoots` 清单内——跨命名空间但同应用(如 zone-content 的 blog → docs)。
 *    清单由应用的根布局经 `AppRootsProvider` 声明;未声明时只剩规则 1,其余整页加载
 *    (安全降级)。清单只写本应用**确实**服务的根:漏报只是退回整页加载,错报会把
 *    跨应用链接变成死点击,所以宁缺勿多。
 */
export function isAppLocal(href: string, appRoots: readonly string[], currentPathname: string): boolean {
    const root = hrefAppRoot(href);
    if (root === null) return false;
    return root === hrefAppRoot(currentPathname) || appRoots.includes(root);
}
