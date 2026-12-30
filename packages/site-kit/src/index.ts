/**
 * @mosaic-base/site-kit — C 端站点共享原语(shell 与业务镜像共用)。
 *
 * 四个入口按运行侧分开,避免把 'server-only' / 'use client' 拖进错误的图:
 * - `.`        纯工具与文案(两侧安全)
 * - `./server` 取数桥、SEO、站点配置(含 server-only)
 * - `./browser` 浏览器运行时(use client)
 * - `./ui`     站点 chrome 与设计系统组件
 */
export * from './lib/locale';
export { createPublicNavigation, createPortalLinks, type PortalMountAddress } from './lib/portal-links';
export * from './lib/ui-text';
export * from './lib/utils';
export * from './lib/site-icons';
export * from './lib/language-alternates';
export * from './lib/private-paths';
export * from './lib/auth-return-path';
export { navItemsFromZoneRoutes, siteMenuDraftFromZoneRoutes, type NavItem, type ZoneRouteRow } from './lib/nav';
