/**
 * 服务端入口:平台取数桥 + 内容读取 + SEO/站点配置。
 * 含 `server-only`,业务镜像与壳的服务端组件从这里取数。
 */
export * from './platform/server';
export * from './lib/public-content';
export * from './lib/seo';
export * from './lib/cms-text';
export * from './lib/site-chrome';
export * from './lib/sitemap';
export * from './lib/robots';
export { fetchZoneNav, fetchZoneEntryPaths, fetchSiteMenu, fetchSiteHome } from './lib/zone-nav';
export { readMosaicPageMount, readPortalMount } from './lib/portal-mount';
export { navItemsFromZoneRoutes, type NavItem, type ZoneRouteRow } from './lib/nav';
export { MosaicLink, getNavigation, getNavigationV2 } from './components/ServerMosaicLink';
