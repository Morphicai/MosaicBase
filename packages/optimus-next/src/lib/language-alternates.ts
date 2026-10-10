import { articlePath, languageFromPathname, localHref, switchLanguageHref } from './locale';

/**
 * 页面级的"其他语言版本"登记处，给页头的语言切换用。
 *
 * 语言切换是挂在根布局上的客户端组件，拿不到页面的数据；而文章详情页要把切换链接指到
 * **译文各自的 slug**（译文 slug 不要求相同），并隐藏没有已发布译文的语言。所以文章页渲染一个
 * 小的客户端组件（`LanguageAlternates`），在挂载后把「路径 → 各语言 slug」登记到这里，
 * 卸载时撤销；`LanguageSwitch` 用 `useSyncExternalStore` 读取。
 *
 * 两道防线避免「页面已经离开、登记还在」的陈旧状态：
 * 1. 撤销函数只清除**自己**登记的那一份（先登记的页面晚卸载也不会误清后登记的）；
 * 2. 读取时必须路径相符（`alternatesForPath`），即使撤销漏了，换了页面也读不到旧登记。
 *
 * 登记只发生在浏览器的 effect 里，服务端渲染时恒为空——首屏先用旧的"去博客列表"链接，
 * 水合后换成精确链接。
 */

/** 语言 → 该语言下这篇文章的 slug（含当前语言自己）。 */
export type LanguageSlugs = Record<string, string>;

export interface AlternatesRegistration {
    /** 登记时页面的 `usePathname()`，读取时以它核对是否仍是同一页。 */
    pathname: string;
    slugs: LanguageSlugs;
}

let registration: AlternatesRegistration | null = null;
const listeners = new Set<() => void>();

function emit(): void {
    listeners.forEach((listener) => listener());
}

/** 登记当前页面的译文；返回撤销函数（幂等，且只撤销这一次登记）。 */
export function registerAlternates(pathname: string, slugs: LanguageSlugs): () => void {
    const mine: AlternatesRegistration = { pathname, slugs };
    registration = mine;
    emit();
    return () => {
        if (registration !== mine) return;
        registration = null;
        emit();
    };
}

/** `useSyncExternalStore` 的 getSnapshot：未变化时引用稳定。 */
export function getAlternates(): AlternatesRegistration | null {
    return registration;
}

/** `useSyncExternalStore` 的 subscribe。 */
export function subscribeAlternates(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

/** 登记属于 `pathname` 这一页才返回其各语言 slug，否则 null（视为没有登记）。 */
export function alternatesForPath(
    current: AlternatesRegistration | null,
    pathname: string,
): LanguageSlugs | null {
    return current && current.pathname === pathname ? current.slugs : null;
}

/**
 * 当前页面切到 `target` 语言的链接。
 *
 * - 该页登记了译文（`slugs`）：有 `target` 的译文就链到 `/{target}/blog/{译文 slug}`，没有就返回 null
 *   （调用方据此隐藏这个语言）；
 * - 没有登记：保持 `switchLanguageHref` 的行为（首页去首页、列表去列表、文章去列表）。
 */
export function switchLanguageTarget(
    pathname: string,
    target: string,
    slugs: LanguageSlugs | null,
): string | null {
    if (!languageFromPathname(pathname)) return null;
    if (!slugs) return switchLanguageHref(pathname, target);
    const slug = slugs[target];
    return slug ? localHref(articlePath(slug), target) : null;
}

export interface SwitchLink {
    code: string;
    /** 当前语言自己的条目为 `null`（只显示名字，不是链接）。 */
    href: string | null;
}

/**
 * 语言切换要显示的条目（含当前语言自己）；没有可切的语言返回 `null`，调用方整个不渲染。
 * 没有可切语言有两种情形：页面没有语言前缀 / 启用语言不足两种，或译文页上其他语言都没有已发布译文。
 */
export function switchLinks(
    pathname: string,
    languages: readonly string[],
    slugs: LanguageSlugs | null,
): SwitchLink[] | null {
    const current = languageFromPathname(pathname);
    if (!current || languages.length < 2) return null;
    const links: SwitchLink[] = [];
    let switchable = false;
    for (const code of languages) {
        if (code === current) {
            links.push({ code, href: null });
            continue;
        }
        const href = switchLanguageTarget(pathname, code, slugs);
        if (!href) continue;
        switchable = true;
        links.push({ code, href });
    }
    return switchable ? links : null;
}
