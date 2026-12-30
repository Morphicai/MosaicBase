import type { UiText } from './ui-text';
import { parseRoutePattern } from '@mosaic-base/common';
import { isPrivatePath } from './private-paths';
import { PUBLIC_SITE_NAMESPACE, publicSiteCopy, type PublicSiteCopy, type PublicSiteCopyKey, type SiteMenuItem } from '@mosaic-base/site-contract';
import type { ResolvedText, TextReference } from '@mosaic-base/site-contract';

/**
 * 全局导航 = 注册数据驱动(spec: c-end-page-namespace / portal-content-rendering)。
 * 项来自服务目录的 enabled zone 行,随启停联动——业务停用后其入口不再出现。
 *
 * 标签解析顺序:
 * 1. 已知命名空间根的产品文案键(products/use-cases/blog/docs 保持既有双语标签);
 * 2. 注册时填写的 menuTitle(第三方业务的自定义名);
 * 3. 命名空间根本身。
 *
 * href 只给命名空间根(`/{根}`);是否加语言前缀由渲染侧 localHref 决定,与既有契约一致。
 */

export interface ZoneRouteRow {
    key: string;
    pathPattern: string;
    portalAsset?: true;
    menuTitle?: string | null;
    menuTitleReference?: TextReference;
    resolvedMenuTitle?: ResolvedText;
    sortOrder?: number | null;
    publicHref?: string;
}

export interface NavItem {
    href: string;
    label: string;
    labelLocale?: string;
    publication?: 'blog' | 'news' | 'announcements' | 'article';
}

const LABEL_BY_ROOT: Record<string, keyof UiText> = {
    products: 'navProducts',
    'use-cases': 'navUseCases',
    blog: 'blog',
    docs: 'navDocs',
};

const PUBLIC_CONTENT_ZONES: Readonly<Record<string, { publication: NonNullable<NavItem['publication']>; label: PublicSiteCopyKey } | undefined>> = {
    "zone-content-blog-plain": { publication: 'blog', label: "nav.blog" },
    "zone-content-news": { publication: 'news', label: "nav.news" },
    "zone-content-announcements": { publication: 'announcements', label: "nav.announcements" },
    "zone-content-articles": { publication: 'article', label: "nav.articles" },
};

/** 命名空间根:pattern 的首个静态段(跳过首段参数,如 /:locale/blog/* → blog);纯参数/通配条目(如 /* 整站接管)不进导航 */
export function namespaceRoot(pathPattern: string): string | null {
    for (const segment of pathPattern.split('/').filter(Boolean)) {
        if (segment === '*' || segment.startsWith(':')) continue;
        return segment;
    }
    return null;
}

/** Use only paths that the registered pattern can serve without supplying parameters. */
export function concreteZoneEntryPath(raw: string): string | null {
    const pattern = parseRoutePattern(raw);
    if (!pattern || pattern.segments.some(segment => segment.kind === 'param')) return null;
    const path = '/' + pattern.segments.flatMap(segment => segment.kind === 'static' ? [segment.value] : []).join('/');
    return isPrivatePath(path) ? null : path;
}

function selectZoneNav(rows: ReadonlyArray<ZoneRouteRow>, text: UiText, concrete: boolean, copy?: Partial<PublicSiteCopy>) {
    const seen = new Set<string>();
    const items: Array<{ item: NavItem; order: number; root: string; labelReference?: TextReference; labelKey?: PublicSiteCopyKey }> = [];
    for (const row of rows) {
        if (row.portalAsset) continue;
        const root = namespaceRoot(row.pathPattern);
        const href = row.publicHref ?? (concrete ? concreteZoneEntryPath(row.pathPattern) : root && `/${root}`);
        if (!root || !href || seen.has(href)) continue;
        const key = LABEL_BY_ROOT[root];
        const zone = Object.hasOwn(PUBLIC_CONTENT_ZONES, row.key) ? PUBLIC_CONTENT_ZONES[row.key] : undefined;
        const publication = zone?.publication;
        const labelLocale = row.resolvedMenuTitle ? row.resolvedMenuTitle.locale : zone && copy?.fallbackLocales?.[zone.label];
        const translated = (zone && copy?.[zone.label]) || (key ? text[key] : undefined);
        const custom = row.menuTitle?.trim();
        const label = row.resolvedMenuTitle?.text || (typeof translated === 'string' && translated) || custom;
        // 导航意愿 = menuTitle 声明或已知命名空间根;两者皆无 = 仅分发不进导航(如 preview 内部路由)
        if (!label) continue;
        seen.add(href);
        items.push({
            item: {
                href, label,
                ...(publication && (row.publicHref || href === '/' + publication) && { publication }),
                ...(labelLocale && { labelLocale }),
            },
            labelReference: row.menuTitleReference,
            labelKey: zone?.label ?? (root === 'blog' ? 'nav.blog' : undefined),
            order: row.sortOrder ?? 100,
            root,
        });
    }
    return items.sort((a, b) => a.order - b.order || a.root.localeCompare(b.root));
}

export function navItemsFromZoneRoutes(rows: ReadonlyArray<ZoneRouteRow>, text: UiText, concrete = false, copy?: PublicSiteCopy): NavItem[] {
    return selectZoneNav(rows, text, concrete, copy).map(entry => entry.item);
}

export function siteMenuDraftFromZoneRoutes(rows: ReadonlyArray<ZoneRouteRow>, text: UiText, locale: string): SiteMenuItem[] {
    const copy: Partial<PublicSiteCopy> = {};
    for (const key of Object.keys(publicSiteCopy) as PublicSiteCopyKey[]) {
        copy[key] = publicSiteCopy[key][locale === 'zh-CN' ? 1 : 0];
    }
    return selectZoneNav(rows, text, true, copy).map(({ item, labelKey, labelReference }) => {
        const reference = labelReference ?? (labelKey ? {
            kind: 'message' as const, namespace: PUBLIC_SITE_NAMESPACE, key: labelKey,
            fallback: { text: item.label, locale },
        } : undefined);
        return { href: item.href, label: item.label, ...(reference && { labelReference: reference }) };
    });
}
