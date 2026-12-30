/**
 * 页面命名空间 pattern 引擎(spec: c-end-page-namespace)。
 *
 * 语法子集(对齐 Next/React Router 的 URL 语义):
 * - 静态段 `/blog`:逐字匹配一段;
 * - 参数段 `:id`:匹配任意单段;
 * - 通配段 `*`:只允许出现在结尾,匹配零个或多个剩余段(命名空间整树归属,
 *   `/blog/*` 覆盖 `/blog` 与 `/blog/**`);
 * - 根 `/`:零段精确条目(首页)。
 *
 * 优先级(具体度):逐段比较 静态 > 参数 > 通配;全同后更短者胜
 * (精确条目压过同形的 `/*` 扩展)。同形状(参数仅按位置计)在注册侧拒绝,
 * 这里只保证排序是全序。
 *
 * 该模块被 Portal(分发)、Core(注册校验/模拟)与 Admin(试配、遮蔽警告)
 * 共同消费——分发与试配必须走同一份实现,不允许各写一份"差不多"的匹配。
 */

export type RouteSegmentKind = "static" | "param" | "wildcard";
export type RouteSegment = { kind: RouteSegmentKind; value?: string };
export interface ParsedRoutePattern {
    raw: string;
    segments: RouteSegment[];
    /** 形状键:参数按位置归一(:p1/:p2),用于注册唯一性判断 */
    shape: string;
    /** 命名空间资产约定(pattern 去尾部通配 + 末段接 -static + /*);无约定时 null */
    assetCompanion: string | null;
}

const STATIC_NAMESPACE_SLUG_RE = /^[a-z][a-z0-9-]{0,49}$/;
const PARAM_SEGMENT_RE = /^:[a-z][a-z0-9]{0,19}$/;
export const ROUTE_PATTERN_MAX_LENGTH = 200;

function isStaticSegment(part: string): boolean {
    if (part.length === 0 || part.length > 64) return false;
    if (part.startsWith(".") || part.endsWith(".") || part.includes("..")) return false;
    if (!/^[a-z0-9_][a-z0-9._-]*$/.test(part)) return false;
    return /[a-z0-9]/.test(part);
}

export function parseRoutePattern(raw: string): ParsedRoutePattern | null {
    if (typeof raw !== "string" || raw.length === 0 || raw.length > ROUTE_PATTERN_MAX_LENGTH) return null;
    if (!raw.startsWith("/")) return null;
    if (raw === "/") return { raw, segments: [], shape: "/", assetCompanion: null };
    const parts = raw.slice(1).split("/");
    const segments: RouteSegment[] = [];
    for (let i = 0; i < parts.length; i += 1) {
        const part = parts[i];
        if (part === "*") {
            if (i !== parts.length - 1) return null; // 通配段只允许在结尾
            segments.push({ kind: "wildcard" });
        } else if (PARAM_SEGMENT_RE.test(part)) {
            segments.push({ kind: "param", value: part.slice(1) });
        } else if (isStaticSegment(part)) {
            segments.push({ kind: "static", value: part });
        } else {
            return null;
        }
    }
    let params = 0;
    const shape = `/${segments
        .map((segment) => (segment.kind === "static" ? segment.value : segment.kind === "param" ? `:p${(params += 1)}` : "*"))
        .join("/")}`;
    return { raw, segments, shape, assetCompanion: assetCompanionOf(segments) };
}

/** 命名空间资产约定:仅通配结尾的 pattern 拥有;末段须为静态段才能拼接 -static */
function assetCompanionOf(segments: RouteSegment[]): string | null {
    if (!segments.length || segments[segments.length - 1].kind !== "wildcard") return null;
    const root = segments.slice(0, -1);
    if (!root.length || root[root.length - 1].kind !== "static") return null;
    if (root.some((segment) => segment.kind === "static" && !STATIC_NAMESPACE_SLUG_RE.test(segment.value!))) return null;
    const head = root.slice(0, -1).map((segment) => (segment.kind === "static" ? segment.value : `:${segment.value ?? "p"}`));
    const last = root[root.length - 1].value as string;
    return `/${[...head, `${last}-static`].join("/")}/*`;
}

/**
 * 壳保留路由清单(单一来源)。注册侧拒绝清单内路径的 pattern,分发侧永远优先——
 * 外部约定的回调(/auth/callback 之类)因此不可被任何业务 pattern 抢占,包括 `/*`。
 * 清单须随壳新增固定路由同步(spec: c-end-page-namespace)。
 */
export const INTERNAL_APP_ROOT = "/_apps";

export function isInternalAppPath(path: string): boolean {
    try {
        return splitPath(decodeURIComponent(path).replace(/\\/g, "/"))[0] === INTERNAL_APP_ROOT.slice(1);
    } catch {
        return splitPath(path)[0] === INTERNAL_APP_ROOT.slice(1);
    }
}

export const SHELL_RESERVED_ROUTES: ReadonlyArray<string> = [
    "/api", "/auth", "/embed", "/profile", "/mf", "/admin", "/internal", "/_mosaic",
    "/oauth", "/mcp", "/socket.io", INTERNAL_APP_ROOT, "/.well-known/mosaic/apps",
    "/.well-known/oauth-authorization-server", "/.well-known/oauth-protected-resource",
];

export const PRIMARY_RENDERER_ASSET_ROUTES: ReadonlyArray<string> = [
    "/_next", "/favicon.ico",
];

function matchRoutePrefixList(path: string, routes: ReadonlyArray<string>): string | null {
    const pathSegments = splitPath(path);
    for (const reserved of routes) {
        const reservedSegments = reserved.slice(1).split("/");
        if (pathSegments.length >= reservedSegments.length && reservedSegments.every((segment, i) => pathSegments[i] === segment)) {
            return reserved;
        }
    }
    return null;
}

export function routeStaticRoot(pattern: ParsedRoutePattern): string {
    const firstDynamic = pattern.segments.findIndex(segment => segment.kind !== "static");
    return "/" + pattern.segments.slice(0, firstDynamic < 0 ? undefined : firstDynamic)
        .map(segment => segment.value).join("/");
}

function matchPatternStaticRoot(raw: string, matcher: (path: string) => string | null): string | null {
    const parsed = parseRoutePattern(raw);
    return parsed ? matcher(routeStaticRoot(parsed)) : null;
}

/** Raw application discovery files are only read directly from registered origins. */
export function isPrivateApplicationDiscoveryPath(pathname: string): boolean {
    const match = /(?:^|\/)\.well-known\/(?:mosaic-manifest|mosaic-mf|mosaic-install)(?:\/|$)/i;
    const normalized = (value: string) => value.replace(/[\\/]+/g, "/");
    if (match.test(normalized(pathname))) return true;
    try { return match.test(normalized(decodeURIComponent(pathname))); }
    catch { return false; }
}

/** 命中壳保留路由时返回其清单项(段边界前缀语义:/auth 覆盖 /auth/**,但不覆盖 /authx) */
export function matchShellReservedRoute(path: string): string | null {
    if (isPrivateApplicationDiscoveryPath(path)) return "/.well-known";
    if (isInternalAppPath(path)) return INTERNAL_APP_ROOT;
    return matchRoutePrefixList(path, SHELL_RESERVED_ROUTES);
}

export function matchPrimaryRendererAsset(path: string): string | null {
    const segments = splitPath(path);
    if (segments[0] === "_next") return "/_next";
    if (segments.length === 1 && segments[0] === "favicon.ico") return "/favicon.ico";
    return null;
}

export function matchPrimaryReservedRoute(path: string): string | null {
    return matchShellReservedRoute(path) ?? matchPrimaryRendererAsset(path);
}

/** 注册侧拒绝依据:pattern 是否以保留路由为静态根(如 /profile、/auth/*、/api/foo) */
export function isReservedRootedPattern(raw: string): string | null {
    return matchPatternStaticRoot(raw, matchShellReservedRoute);
}

export function isPrimaryRendererAssetRootedPattern(raw: string): string | null {
    return matchPatternStaticRoot(raw, matchPrimaryRendererAsset);
}

/** 路径切段:根为 [],尾斜杠与重复斜杠不参与语义 */
export function splitPath(path: string): string[] {
    if (typeof path !== "string" || path === "/") return [];
    return path
        .replace(/\/+$/, "")
        .replace(/^\//, "")
        .split("/")
        .filter((segment) => segment.length > 0);
}

export function matchRoutePattern(pattern: ParsedRoutePattern, path: string): boolean {
    const pathSegments = splitPath(path);
    const count = pattern.segments.length;
    for (let i = 0; i < count; i += 1) {
        const segment = pattern.segments[i];
        if (segment.kind === "wildcard") return true; // 结尾通配:零个或多个剩余段
        if (i >= pathSegments.length) return false;
        if (segment.kind === "static" && pathSegments[i] !== segment.value) return false;
    }
    return pathSegments.length === count;
}

const RANK: Record<RouteSegmentKind, number> = { static: 3, param: 2, wildcard: 1 };

/** >0 表示 a 更具体(应当优先);<0 表示 b 更具体;0 仅当形状相同(注册侧已拒绝) */
export function compareRouteSpecificity(a: ParsedRoutePattern, b: ParsedRoutePattern): number {
    const shared = Math.min(a.segments.length, b.segments.length);
    for (let i = 0; i < shared; i += 1) {
        const delta = RANK[a.segments[i].kind] - RANK[b.segments[i].kind];
        if (delta !== 0) return delta;
    }
    // 全同前缀:更短的精确条目压过同形 /* 扩展(/blog 胜 /blog/*)
    return b.segments.length - a.segments.length;
}

export interface RouteEntryLike {
    key: string;
    pathPattern: string;
    explicitAssets?: true;
}

export interface RouteMatch {
    key: string;
    pathPattern: string;
    viaAsset: boolean;
}

interface Candidate {
    entry: RouteEntryLike;
    parsed: ParsedRoutePattern;
    viaAsset: boolean;
}

function candidatesFor(entries: ReadonlyArray<RouteEntryLike>): Candidate[] {
    const candidates: Candidate[] = [];
    for (const entry of entries) {
        const parsed = parseRoutePattern(entry.pathPattern);
        if (!parsed) continue;
        candidates.push({ entry, parsed, viaAsset: false });
        if (parsed.assetCompanion && !entry.explicitAssets) {
            const companion = parseRoutePattern(parsed.assetCompanion);
            if (companion) candidates.push({ entry, parsed: companion, viaAsset: true });
        }
    }
    return candidates;
}

/**
 * 分发裁决:壳保留路由 > 注册 pattern(具体度)> 未命中(null,由壳兜底)。
 * `/*` 不设特殊类别——它只是排序垫底的普通通配条目。
 */
export function findBestRouteMatch(
    path: string,
    entries: ReadonlyArray<RouteEntryLike>,
    options?: { includePrimaryRendererAssets?: boolean },
): RouteMatch | null {
    const reserved = options?.includePrimaryRendererAssets
        ? matchShellReservedRoute(path)
        : matchPrimaryReservedRoute(path);
    if (reserved) return null;
    let best: Candidate | null = null;
    for (const candidate of candidatesFor(entries)) {
        if (!matchRoutePattern(candidate.parsed, path)) continue;
        if (!best || compareRouteSpecificity(candidate.parsed, best.parsed) > 0) best = candidate;
    }
    return best ? { key: best.entry.key, pathPattern: best.entry.pathPattern, viaAsset: best.viaAsset } : null;
}

export interface RouteSimulationEntry {
    key: string;
    pattern: string;
    matched: boolean;
    viaAsset: boolean;
    shadowed: boolean;
}

export interface RouteSimulation {
    path: string;
    reserved: string | null;
    matchedKey: string | null;
    matchedPattern: string | null;
    viaAsset: boolean;
    /** 按裁决顺序排列;shadowed=命中但被更高优先级/保留路由压过 */
    considered: RouteSimulationEntry[];
}

/** 试配工具:与 findBestRouteMatch 同一判定,额外输出命中链 */
export function simulateRouteMatch(
    path: string,
    entries: ReadonlyArray<RouteEntryLike>,
    options?: { includePrimaryRendererAssets?: boolean },
): RouteSimulation {
    const reserved = options?.includePrimaryRendererAssets
        ? matchShellReservedRoute(path)
        : matchPrimaryReservedRoute(path);
    const matched: Candidate[] = candidatesFor(entries).filter((candidate) => matchRoutePattern(candidate.parsed, path));
    matched.sort((a, b) => compareRouteSpecificity(b.parsed, a.parsed));
    const winner = reserved ? null : matched[0] ?? null;
    const seen = new Set<string>();
    const considered: RouteSimulationEntry[] = [];
    for (const candidate of matched) {
        if (seen.has(candidate.entry.key)) continue;
        seen.add(candidate.entry.key);
        considered.push({
            key: candidate.entry.key,
            pattern: candidate.entry.pathPattern,
            matched: winner !== null && candidate.entry.key === winner.entry.key && candidate.viaAsset === winner.viaAsset,
            viaAsset: candidate.viaAsset,
            shadowed: winner === null || candidate.entry.key !== winner.entry.key || candidate.viaAsset !== winner.viaAsset,
        });
    }
    return {
        path,
        reserved,
        matchedKey: winner?.entry.key ?? null,
        matchedPattern: winner?.entry.pathPattern ?? null,
        viaAsset: winner?.viaAsset ?? false,
        considered,
    };
}

/** 两 pattern 是否存在共同命中的路径(注册保存时的遮蔽警告依据;保守结构判定) */
export function routePatternsOverlap(a: string, b: string): boolean {
    const parsedA = parseRoutePattern(a), parsedB = parseRoutePattern(b);
    if (!parsedA || !parsedB) return false;
    const segsA = parsedA.segments, segsB = parsedB.segments;
    const shared = Math.min(segsA.length, segsB.length);
    for (let i = 0; i < shared; i += 1) {
        const x = segsA[i], y = segsB[i];
        if (x.kind === "static" && y.kind === "static" && x.value !== y.value) return false;
    }
    if (segsA.length === segsB.length) return true;
    const shorter = segsA.length < segsB.length ? segsA : segsB;
    const longer = segsA.length < segsB.length ? segsB : segsA;
    if (shorter[shorter.length - 1]?.kind === "wildcard") return true;
    return longer.slice(shared).length === 1 && longer[shared].kind === "wildcard";
}
