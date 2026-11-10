import { cache } from 'react';
import { apiBaseUrl } from '../platform/server';
import { navItemsFromZoneRoutes, namespaceRoot, type NavItem, type ZoneRouteRow } from './nav';

/**
 * 从 Core 的 zone 路由投影读取导航数据(与 Portal 分发同一数据源)。
 * 模块级 TTL 缓存 60s:每渲染必读但对 Core 只是每分钟一拉,不撞投影端点的限频。
 */
const TTL_MS = 60_000;
let cached: { rows: ZoneRouteRow[]; at: number } | undefined;

async function readZoneRoutes(): Promise<ZoneRouteRow[]> {
    if (cached && Date.now() - cached.at < TTL_MS) return cached.rows;
    // 内部匿名端点:生产部署(容器网络非回环)必须带内部调用密钥,与 Portal 的
    // directoryHeaders 同一契约;开发态未配置时靠回环豁免放行。
    const internalSecret = process.env.OPTIMUS_INTERNAL_CALL_SECRET;
    const response = await fetch(`${apiBaseUrl().replace(/\/$/, '')}/public/zone-routes`, {
        ...(internalSecret ? { headers: { 'X-Optimus-Internal-Secret': internalSecret } } : {}),
        cache: 'no-store',
        signal: AbortSignal.timeout(3000),
    });
    const body = (await response.json()) as { code?: number; data?: unknown };
    if (!response.ok || body?.code !== 200 || !Array.isArray(body.data)) throw new Error('Zone directory unavailable');
    cached = { rows: body.data as ZoneRouteRow[], at: Date.now() };
    return cached.rows;
}

/** 取当前注册的全局导航项;目录不可用时抛错由调用方决定降级。 */
export const fetchZoneNav = cache(async (text: Parameters<typeof navItemsFromZoneRoutes>[1]): Promise<NavItem[]> =>
    navItemsFromZoneRoutes(await readZoneRoutes(), text),
);

/** sitemap 聚合用:启用注册的命名空间根(与 Portal 分发同一投影);目录不可用时抛错由调用方决定降级。 */
export const fetchZoneRoots = cache(async (): Promise<string[]> => {
    const roots = new Set<string>();
    for (const row of await readZoneRoutes()) {
        const root = namespaceRoot(row.pathPattern);
        if (root) roots.add(`/${root}`);
    }
    return [...roots];
});
