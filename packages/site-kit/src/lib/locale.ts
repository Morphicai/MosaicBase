/**
 * 内容驱动页面的语言前缀（`/{语言}/…`）。
 *
 * 哪些路径算"内容驱动"用**白名单**识别：首页与 `blog`。不是列举要豁免的路径——
 * 新增任何静态路由（营销页、文档、认证回调、接口……）默认就不会被识别，也就不会被误加
 * 前缀或误重定向；漏登记的代价是少一个重定向，而不是破坏一个页面。
 *
 * 这份判定同时被 `proxy.ts`（决定要不要 301）与页面里的站内链接（决定要不要加前缀）使用，
 * 两处必须是同一份实现。
 */

/** 站点配置不可达且没有旧值可用时，proxy 回退到的默认语言。 */
export const FALLBACK_LANGUAGE = "en-US";

const RTL_SCRIPTS = new Set(['Adlm', 'Arab', 'Armi', 'Avst', 'Hebr', 'Mand', 'Merc', 'Mero', 'Narb', 'Nbat',
    'Nkoo', 'Orkh', 'Palm', 'Phli', 'Phlp', 'Phnx', 'Prti', 'Rohg', 'Samr', 'Sarb', 'Sogd', 'Sogo', 'Syrc', 'Thaa', 'Yezi']);

export function writingDirection(locale: string): 'ltr' | 'rtl' {
    try {
        const script = new Intl.Locale(locale).maximize().script;
        return script && RTL_SCRIPTS.has(script) ? 'rtl' : 'ltr';
    } catch {
        return 'ltr';
    }
}

/**
 * URL 里的语言段只支持带地区的写法（`zh-CN`），不支持单独的 `zh`：
 * 两个字母的单段容易与普通路由冲突。
 */
const LANGUAGE_SEGMENT = /^[a-z]{2}-[A-Z]{2}$/;

/** 内容驱动的路径根。首页（`/`）总是内容路径，不在此列。 */
const CONTENT_ROOTS = ["blog"] as const;

export function isLanguageSegment(value: string | undefined | null): value is string {
    return typeof value === "string" && LANGUAGE_SEGMENT.test(value);
}

/** 路径第一段若是语言则返回它，否则 null。 */
export function languageFromPathname(pathname: string): string | null {
    const first = pathname.split("/")[1];
    return isLanguageSegment(first) ? first : null;
}

/** Documentation has its own bilingual copy, selected through its locale query. */
export function pageLanguage(pathname: string, query: Pick<URLSearchParams, 'get'>): string | null {
    if (pathname === '/docs' || pathname.startsWith('/docs/')) {
        return query.get('locale') === 'zh-CN' ? 'zh-CN' : 'en-US';
    }
    return languageFromPathname(pathname);
}

/** 去掉语言前缀，返回其后的路径（至少是 `/`）。 */
export function stripLanguage(pathname: string): string {
    const language = languageFromPathname(pathname);
    if (!language) return pathname || "/";
    const rest = pathname.slice(language.length + 1);
    return rest === "" ? "/" : rest;
}

/** 无语言前缀的内容驱动路径：首页，或 `blog` 及其子路径。 */
export function isContentPath(pathname: string): boolean {
    if (languageFromPathname(pathname)) return false;
    if (pathname === "" || pathname === "/") return true;
    return CONTENT_ROOTS.some((root) => pathname === `/${root}` || pathname.startsWith(`/${root}/`));
}

/**
 * 已下线的旧内容路径 → 现行路径。旧站的 `/news`、`/news/<slug>` 已并入博客（按 slug 取文章，
 * 所以 slug 可以原样带过去）。不匹配返回 null；`/newsletter` 这类只是前缀相同的路径不算。
 */
export function legacyContentPath(pathname: string): string | null {
    const match = /^\/news(\/.*)?$/.exec(pathname);
    if (!match) return null;
    const rest = (match[1] ?? "").replace(/\/+$/, "");
    return `/blog${rest}`;
}

/** 给无前缀的内容路径加上语言；其他路径原样返回。 */
export function withLanguage(pathname: string, language: string): string {
    if (!isContentPath(pathname)) return pathname;
    return pathname === "" || pathname === "/" ? `/${language}` : `/${language}${pathname}`;
}

/**
 * 站内链接加当前语言前缀。
 *
 * 只改站内的内容路径；外部链接、`mailto:` / `tel:`、协议相对地址（`//cdn…`）、
 * 锚点、已经带前缀的路径、以及不含译文的页面（`/products` 等）都原样返回。
 * 查询串与锚点保留。
 */
export function localHref(href: string, language: string): string {
    if (!href.startsWith("/") || href.startsWith("//")) return href;
    const match = href.match(/^([^?#]*)([?#].*)?$/);
    const path = match?.[1] ?? href;
    const suffix = match?.[2] ?? "";
    return isContentPath(path) ? `${withLanguage(path, language)}${suffix}` : href;
}

/**
 * 当前页面切到另一种语言时该去哪里；页面本身没有语言前缀时返回 null（无处可切）。
 *
 * 首页与博客列表去另一种语言的同一页。**文章详情去另一种语言的博客列表**：
 * 译文的 slug 不要求相同（design D11），把当前 slug 原样拼到另一种语言下，十有八九是 404。
 * 精确的译文链接由文章页自己依据 `translations` 给出。查询串不带过去——页码和分类
 * 在另一种语言里没有对应关系。
 */
export function switchLanguageHref(pathname: string, target: string): string | null {
    if (!languageFromPathname(pathname)) return null;
    const rest = stripLanguage(pathname.split(/[?#]/)[0]);
    if (rest === "/") return `/${target}`;
    const [root] = rest.slice(1).split("/");
    return `/${target}/${root}`;
}

/**
 * 文章的无前缀内容路径 `/blog/{slug}`。slug 可能已被百分号编码也可能没有，统一成编码一次
 * （与 sitemap、路由参数的处理一致），调用方再用 `localHref` 加语言前缀。
 */
export function articlePath(slug: string): string {
    let normalized: string;
    try {
        normalized = encodeURIComponent(decodeURIComponent(slug));
    } catch {
        normalized = encodeURIComponent(slug);
    }
    return `/blog/${normalized}`;
}

/**
 * 在站点启用的语言里挑出可用于站内链接的语言：请求的语言启用了就用它，否则用后备语言
 * （通常是站点默认语言）；两者都没有返回 undefined（调用方退回无前缀链接，由 proxy 301）。
 * 404 页用它：访客在一个未启用的语言前缀下撞 404 时，"返回首页"不能再指向同一个未启用的前缀。
 */
export function pickServedLanguage(
    requested: string | undefined | null,
    enabled: readonly string[] | undefined,
    fallback: string | undefined | null,
): string | undefined {
    if (requested && enabled?.includes(requested)) return requested;
    return fallback || undefined;
}

/**
 * 语言自称对照表：语言用它自己的名字显示（"中文（中国）"、"English (United States)"），
 * 访客不必认识当前界面语言。
 *
 * 自称来自**固定表**而不是 `Intl.DisplayNames`：这些文字由客户端组件在 SSR 与水合
 * 两条路径上各渲染一次，必须逐字一致；`Intl.DisplayNames` 的输出取决于运行时自带的
 * CLDR 数据版本，实测 Node 22 对 en-US 返回 "American English" 而部分浏览器返回
 * "English (United States)"，两端不同就触发水合失败（React 重建整棵树）。
 * 表里没有的语言退回语言代码本身——给站点新增语言时把自称补进表里。
 */
const NATIVE_LANGUAGE_NAMES: Readonly<Record<string, string>> = {
    "en": "English",
    "en-US": "English (United States)",
    "zh": "中文",
    "zh-CN": "中文（中国）",
};

/** 语言用它自己的名字显示；表里没有的语言退回语言代码本身。 */
export function nativeLanguageName(code: string): string {
    return NATIVE_LANGUAGE_NAMES[code] ?? code;
}
