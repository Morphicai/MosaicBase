import { BadRequestException, Controller, Get, Header, HttpException, HttpStatus, Query, Req } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { Request } from "express";
import { normalizePortalOrigin, parseMosaicPageMount, parseMosaicPageTargetInput, parseRoutePattern, PORTAL_ORIGIN_HEADER } from "@mosaic-base/common";
import { AnonymousAuth } from "../../shared/decorators/auth-mode.decorator";
import { ResultData } from "../../shared/utils/result";
import { ServiceRegistryService } from "./service-registry.service";
import { PortalDomainService } from "./portal-domain.service";

/**
 * zone 路由表的内部读口:主 zone(mosaic-portal)按 TTL 拉取可用 scope 的页面命名空间 pattern。
 * 只返回 key/pathPattern，不返回 target 地址；页面实际请求仍必须重新经过 Gateway。
 * 匿名不代表公网开放，生产入口只允许 Internal Plane/内网基础设施访问。
 */
const READ_LIMIT_PER_MINUTE = 30;
const buckets = new Map<string, { windowStart: number; count: number }>();
function checkRate(ip: string): boolean {
    const now = Date.now();
    const b = buckets.get(ip);
    if (!b || now - b.windowStart >= 60000) {
        buckets.set(ip, { windowStart: now, count: 1 });
        return true;
    }
    b.count += 1;
    return b.count <= READ_LIMIT_PER_MINUTE;
}

@ApiTags("服务治理")
@AnonymousAuth("internal")
@Controller("public")
export class PublicZoneRoutesController {
    constructor(private readonly registry: ServiceRegistryService, private readonly domains: PortalDomainService) {}

    @Get("zone-routes")
    @ApiOperation({ summary: "enabled zone 的路由表(主 zone 生成 rewrites 用)" })
    async zoneRoutes(@Req() req: Request): Promise<ResultData> {
        const ip = req.ip || "unknown";
        if (!checkRate(ip)) {
            throw new HttpException("请求太频繁，请稍后再试", HttpStatus.TOO_MANY_REQUESTS);
        }
        return ResultData.ok(await this.registry.listZoneRoutes());
    }

    @Get("site-links")
    @AnonymousAuth("external")
    @Header("Cache-Control", "no-store")
    async links(@Query("paths") raw: string, @Query("origin") origin?: string,
        @Query("prefix") prefix?: string, @Query("original") original?: string,
        @Query("primaryRoot") primaryRoot?: string, @Query("version") version?: string,
        @Query("targets") targets?: string, @Query("mount") mount?: string) {
        if (version !== undefined || targets !== undefined || mount !== undefined) {
            if (version !== "2" || raw !== undefined || origin !== undefined || prefix !== undefined ||
                original !== undefined || primaryRoot !== undefined || typeof targets !== "string" || targets.length > 6000)
                throw new BadRequestException("PORTAL_LINKS_INVALID");
            let values: unknown;
            try { values = JSON.parse(targets); }
            catch { throw new BadRequestException("PORTAL_LINKS_INVALID"); }
            if (!Array.isArray(values) || values.length > 50) throw new BadRequestException("PORTAL_LINKS_INVALID");
            const context = parseMosaicPageMount(mount);
            if (mount !== undefined && !context) throw new BadRequestException("PORTAL_MOUNT_INVALID");
            return ResultData.ok(await this.domains.pageLinks(values.map(parseMosaicPageTargetInput), context));
        }
        let paths: unknown;
        try { paths = typeof raw === "string" && raw.length <= 6000 && JSON.parse(raw); }
        catch { throw new BadRequestException("PORTAL_LINKS_INVALID"); }
        if (!Array.isArray(paths) || paths.length > 50 || !paths.every(path => typeof path === "string"))
            throw new BadRequestException("PORTAL_LINKS_INVALID");
        const local = origin !== undefined || prefix !== undefined || original !== undefined;
        if (local && (!origin || normalizePortalOrigin(origin) !== origin || typeof prefix !== "string" || typeof original !== "string"))
            throw new BadRequestException("PORTAL_MOUNT_INVALID");
        if (primaryRoot !== undefined && (local || typeof primaryRoot !== "string" || !primaryRoot.startsWith("/")))
            throw new BadRequestException("PORTAL_MOUNT_INVALID");
        const current = primaryRoot ? { primaryRoot } : local ? { origin: origin!, prefix: prefix!, original: original! } : undefined;
        return ResultData.ok(await this.domains.links(paths.map(href => ({ href })), current));
    }

    @Get("site-navigation")
    @AnonymousAuth("external")
    @Header("Cache-Control", "no-store")
    async navigation(@Req() request: Request, @Query("chrome") chrome?: string): Promise<ResultData> {
        const origin = request.get(PORTAL_ORIGIN_HEADER);
        const routes = await this.domains.navigationEntries(origin);
        const links = routes.flatMap(entry => {
            const { pathPattern, menuTitle, sortOrder } = entry;
            const pattern = parseRoutePattern(pathPattern);
            if (!pattern) return [];
            const original = "/" + pattern.segments.flatMap(segment => segment.kind === "static" ? [segment.value] : []).join("/");
            if (!origin && pattern.segments.some(segment => segment.kind === "param")) return [];
            const href = entry.publicHref;
            const root = original.split("/")[1];
            if (!menuTitle && !["products", "use-cases", "blog", "docs"].includes(root)) return [];
            return [{ href, label: menuTitle || root, order: sortOrder ?? 100 }];
        }).sort((a, b) => a.order - b.order || a.href.localeCompare(b.href));
        const navigation = new Map<string, { href: string; label: string }>();
        for (const { href, label } of links) if (!navigation.has(href)) navigation.set(href, { href, label });
        const items = [...navigation.values()];
        return ResultData.ok(chrome === "1" ? { items, homeHref: await this.homeHref() } : items);
    }

    private async homeHref() {
        return (await this.domains.pageLinks([{ kind: "home" }]))[0];
    }

    @Get("portal-entries")
    @Header("Cache-Control", "no-store")
    async portalEntries(@Query("origin") requested: string, @Query("navigation") navigation?: string) {
        const origin = normalizePortalOrigin(requested);
        if (navigation === "1") return ResultData.ok({
            rows: await this.domains.navigationEntries(origin ?? undefined), homeHref: await this.homeHref(),
        });
        return ResultData.ok(origin ? await this.domains.publicEntries(origin) : []);
    }
}
