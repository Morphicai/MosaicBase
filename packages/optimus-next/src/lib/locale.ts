/**
 * 门户的语言代码工具。
 *
 * 只有一件事需要在这里判断：某段路径前缀是不是一个语言。站点**声明**了哪些语言
 * 由 CMS 决定（`SiteConfig.enabledLanguages`），但边缘层（`proxy.ts`）读不到 CMS，
 * 所以这里只做「形状」判断，不维护语言清单——真正合法的语言由服务端校验，
 * 未声明的语言请求公开接口会得到 400（见 `public-content.ts`）。
 */
const LANGUAGE_PATTERN = /^[a-z]{2}(-[A-Z]{2})?$/;

/**
 * 默认语言。
 *
 * 边缘层（`proxy.ts`）无法读 CMS，所以这里从环境变量读，并要求它与站点配置的
 * 默认语言一致（design.md D5）。不一致时**以配置为准**：中间件只负责重定向，
 * 落地页仍按配置渲染，运营者能直接看到实际语言。
 */
export const DEFAULT_LANGUAGE =
    process.env.SITE_DEFAULT_LANGUAGE || "zh-CN";

/** 这段路径的第一段是不是语言前缀。 */
export function localeFromPathname(pathname: string): string | null {
    const segment = pathname.split("/")[1];
    return segment && LANGUAGE_PATTERN.test(segment) ? segment : null;
}

/** 从路由参数里取语言；非法或缺失时回退默认语言。 */
export function localeFromParams(value: unknown): string {
    return typeof value === "string" && LANGUAGE_PATTERN.test(value)
        ? value
        : DEFAULT_LANGUAGE;
}

/**
 * 不该被语言重定向的路径。
 *
 * `/api` 与静态资源是基础设施；`/auth`、`/profile`、`/console-*` 是账户与控制台
 * 入口，它们的地址需要跨语言稳定（邮件链接、外部系统回调都直接写这些路径）。
 */
export function isLocaleExempt(pathname: string): boolean {
    if (pathname.startsWith("/_next/") || pathname === "/favicon.ico") return true;
    if (/\.(?:png|jpg|jpeg|gif|svg|webp|ico|txt|xml|json|css|js|map|woff2?)$/i.test(pathname))
        return true;
    return [
        "/api",
        "/auth",
        "/profile",
        "/console-api",
        "/console-ui",
        "/sitemap.xml",
        "/robots.txt",
    ].some((prefix) => pathname === prefix || pathname.startsWith(prefix + "/"));
}

/**
 * 给站内路径加上语言段。
 *
 * 只处理以单个 `/` 开头的站内路径：外部链接、`mailto:` / `tel:` 与带协议的
 * 绝对地址原样返回。已经带语言段的不重复添加——导航链接在两种语言里各存一份，
 * 运营者可能已经自己写了语言段。
 */
export function localHref(href: string, language: string): string {
    if (!href.startsWith("/") || href.startsWith("//")) return href;
    if (localeFromPathname(href)) return href;
    if (isLocaleExempt(href)) return href;
    return `/${language}${href === "/" ? "" : href}`;
}
