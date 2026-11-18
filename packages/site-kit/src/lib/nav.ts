import type { UiText } from './ui-text';
import { parseRoutePattern } from '@mosaic-base/common';
import { isPrivatePath } from './private-paths';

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
    menuTitle?: string | null;
    sortOrder?: number | null;
}

export interface NavItem {
    href: string;
    label: string;
}

const LABEL_BY_ROOT: Record<string, keyof UiText> = {
    products: 'navProducts',
    'use-cases': 'navUseCases',
    blog: 'blog',
    docs: 'navDocs',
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

export function navItemsFromZoneRoutes(rows: ReadonlyArray<ZoneRouteRow>, text: UiText, concrete = false): NavItem[] {
    const seen = new Set<string>();
    const items: Array<{ item: NavItem; order: number; root: string }> = [];
    for (const row of rows) {
        const root = namespaceRoot(row.pathPattern);
        const href = concrete ? concreteZoneEntryPath(row.pathPattern) : root && `/${root}`;
        if (!root || !href || seen.has(href)) continue;
        const key = LABEL_BY_ROOT[root];
        const translated = key ? text[key] : undefined;
        const custom = row.menuTitle?.trim();
        // 导航意愿 = menuTitle 声明或已知命名空间根;两者皆无 = 仅分发不进导航(如 preview 内部路由)
        if (typeof translated !== 'string' && !custom) continue;
        seen.add(href);
        items.push({
            item: { href, label: (typeof translated === 'string' && translated) || custom! },
            order: row.sortOrder ?? 100,
            root,
        });
    }
    return items.sort((a, b) => a.order - b.order || a.root.localeCompare(b.root)).map((entry) => entry.item);
}
