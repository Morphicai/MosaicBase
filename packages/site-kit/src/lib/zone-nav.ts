import { cache } from 'react';
import { BaseHttpService, SiteSDK } from '@mosaic-base/client-sdk';
import { apiBaseUrl, withPublicSdk } from '../platform/server';
import { concreteZoneEntryPath, navItemsFromZoneRoutes, type NavItem, type ZoneRouteRow } from './nav';

/**
 * 从 Core 的 zone 路由投影读取导航数据(与 Portal 分发同一数据源)。
 * 模块级 TTL 缓存 60s:每渲染必读但对 Core 只是每分钟一拉,不撞投影端点的限频。
 */
const TTL_MS = 60_000;
let cached: { rows: ZoneRouteRow[]; at: number } | undefined;

async function readZoneRoutes(origin?: string): Promise<ZoneRouteRow[]> {
    if (!origin && cached && Date.now() - cached.at < TTL_MS) return cached.rows;
    // 内部匿名端点:生产部署(容器网络非回环)必须带内部调用密钥,与 Portal 的
    // directoryHeaders 同一契约;开发态未配置时靠回环豁免放行。
    const internalSecret = process.env.MOSAIC_INTERNAL_CALL_SECRET;
    const path = origin ? '/public/portal-entries?' + new URLSearchParams({ origin }) : '/public/zone-routes';
    const response = await fetch(apiBaseUrl().replace(/\/$/, '') + path, {
        ...(internalSecret ? { headers: { 'X-Mosaic-Internal-Secret': internalSecret } } : {}),
        cache: 'no-store',
        signal: AbortSignal.timeout(3000),
    });
    const body = (await response.json()) as { code?: number; data?: unknown };
    if (!response.ok || body?.code !== 200 || !Array.isArray(body.data)) throw new Error('Zone directory unavailable');
    const rows = body.data as ZoneRouteRow[];
    if (!origin) cached = { rows, at: Date.now() };
    return rows;
}

/** Navigation may cross domains. Keep the sitemap and legacy directory cache strictly local. */
const readNavigation = cache(async (origin?: string) => {
    const secret = process.env.MOSAIC_INTERNAL_CALL_SECRET;
    const query = new URLSearchParams({ navigation: '1', ...(origin && { origin }) });
    const response = await fetch(apiBaseUrl() + '/public/portal-entries?' + query, {
        ...(secret && { headers: { 'X-Mosaic-Internal-Secret': secret } }),
        cache: 'no-store', signal: AbortSignal.timeout(3000),
    });
    const body = await response.json();
    if (!response.ok || body?.code !== 200 || !Array.isArray(body.data?.rows))
        throw new Error('Portal navigation unavailable');
    return body.data as { rows: ZoneRouteRow[]; homeHref: string | null };
});

export const fetchSiteHome = async (origin?: string) => (await readNavigation(origin)).homeHref ?? null;

/** 取当前注册的全局导航项;目录不可用时抛错由调用方决定降级。 */
export const fetchZoneNav = cache(async (text: Parameters<typeof navItemsFromZoneRoutes>[1], copy?: Parameters<typeof navItemsFromZoneRoutes>[3], locale?: string, origin?: string): Promise<NavItem[]> => {
    const { rows } = await readNavigation(origin);
    const references = rows.flatMap(row => row.menuTitleReference ? [row.menuTitleReference] : []);
    const resolved = locale && references.length
        ? await withPublicSdk('mosaic.i18n', sdk => sdk.resolveText?.(references, locale) ?? Promise.resolve([])).catch(() => [])
        : [];
    let index = 0;
    return navItemsFromZoneRoutes(rows.map(row => row.menuTitleReference
        ? { ...row, resolvedMenuTitle: resolved[index++] ?? undefined }
        : row), text, true, copy);
});

/** The menu uses the public SDK and can be read by independently deployed applications. */
export const fetchSiteMenu = cache(async (language: string) => {
    const sdk = new SiteSDK(new BaseHttpService({ baseURL: apiBaseUrl(), withCredentials: false, timeout: 3000 }));
    return sdk.getMenu(language);
});

/** Sitemap lists concrete registered entry paths, without inventing locale or article URLs. */
export const fetchZoneEntryPaths = cache(async (origin?: string): Promise<string[]> =>
    [...new Set((await readZoneRoutes(origin)).flatMap(row => row.portalAsset ? [] : row.publicHref ?? concreteZoneEntryPath(row.pathPattern) ?? []))],
);
