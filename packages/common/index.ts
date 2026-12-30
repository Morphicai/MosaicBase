// 导出加密工具
export { CryptoUtil, encryptPasswordFields, decryptPasswordFields } from './utils/crypto';

// 页面命名空间 pattern 引擎(注册/分发/试配共用一份实现)
export {
    parseRoutePattern,
    routeStaticRoot,
    matchRoutePattern,
    compareRouteSpecificity,
    findBestRouteMatch,
    simulateRouteMatch,
    routePatternsOverlap,
    matchShellReservedRoute,
    matchPrimaryRendererAsset,
    matchPrimaryReservedRoute,
    INTERNAL_APP_ROOT,
    isInternalAppPath,
    isReservedRootedPattern,
    isPrimaryRendererAssetRootedPattern,
    isPrivateApplicationDiscoveryPath,
    splitPath,
    SHELL_RESERVED_ROUTES,
    PRIMARY_RENDERER_ASSET_ROUTES,
    ROUTE_PATTERN_MAX_LENGTH,
} from './utils/route-pattern';
export type { ParsedRoutePattern, RouteSegment, RouteSegmentKind, RouteEntryLike, RouteMatch, RouteSimulation, RouteSimulationEntry } from './utils/route-pattern';
export { GATEWAY_SCOPE_RE, GATEWAY_RESERVED_SCOPES, isGatewayScope } from './utils/gateway-scope';
export {
    isPublicLinkQuery, normalizePortalOrigin, portalPathSuffix, joinPortalPath, rebasePortalPath,
    PORTAL_ROUTING_SECRET_HEADER, PORTAL_ORIGIN_HEADER, PORTAL_MOUNT_HEADER, PORTAL_ZONE_HEADER, PORTAL_UPSTREAM_HEADER, PORTAL_SESSION_REALM_HEADER,
} from './utils/portal-origin';
export { isMosaicPagePath, parseMosaicPageTarget, parseMosaicPageTargetInput, parseMosaicPageMount, MOSAIC_PAGE_MOUNT_HEADER } from './utils/mosaic-link';
export type { MosaicPageTarget, MosaicPageMount } from './utils/mosaic-link';
