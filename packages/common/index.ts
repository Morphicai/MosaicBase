// 导出加密工具
export { CryptoUtil, encryptPasswordFields, decryptPasswordFields } from './utils/crypto';

// 页面命名空间 pattern 引擎(注册/分发/试配共用一份实现)
export {
    parseRoutePattern,
    matchRoutePattern,
    compareRouteSpecificity,
    findBestRouteMatch,
    simulateRouteMatch,
    routePatternsOverlap,
    matchShellReservedRoute,
    isReservedRootedPattern,
    isPrivateApplicationDiscoveryPath,
    splitPath,
    SHELL_RESERVED_ROUTES,
    ROUTE_PATTERN_MAX_LENGTH,
} from './utils/route-pattern';
export type { ParsedRoutePattern, RouteSegment, RouteSegmentKind, RouteEntryLike, RouteMatch, RouteSimulation, RouteSimulationEntry } from './utils/route-pattern';
export {
    isPublicLinkQuery, normalizePortalOrigin, portalPathSuffix, joinPortalPath, rebasePortalPath,
    PORTAL_ROUTING_SECRET_HEADER, PORTAL_ORIGIN_HEADER, PORTAL_MOUNT_HEADER, PORTAL_ZONE_HEADER,
} from './utils/portal-origin';
