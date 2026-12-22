import { Controller, Get, HttpException, HttpStatus, Req } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { Request } from "express";
import { parseRoutePattern } from "@mosaic-base/common";
import { AnonymousAuth } from "../../shared/decorators/auth-mode.decorator";
import { ResultData } from "../../shared/utils/result";
import { ServiceRegistryService } from "./service-registry.service";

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
    constructor(private readonly registry: ServiceRegistryService) {}

    @Get("zone-routes")
    @ApiOperation({ summary: "enabled zone 的路由表(主 zone 生成 rewrites 用)" })
    async zoneRoutes(@Req() req: Request): Promise<ResultData> {
        const ip = req.ip || "unknown";
        if (!checkRate(ip)) {
            throw new HttpException("请求太频繁，请稍后再试", HttpStatus.TOO_MANY_REQUESTS);
        }
        return ResultData.ok(await this.registry.listZoneRoutes());
    }

    @Get("site-navigation")
    @AnonymousAuth("external")
    async navigation(): Promise<ResultData> {
        const routes = await this.registry.listZoneRoutes();
        const links = routes.flatMap(({ pathPattern, menuTitle, sortOrder }) => {
            const pattern = parseRoutePattern(pathPattern);
            if (!pattern || pattern.segments.some(segment => segment.kind === "param")) return [];
            const href = "/" + pattern.segments.flatMap(segment => segment.kind === "static" ? [segment.value] : []).join("/");
            const root = href.split("/")[1];
            if (!menuTitle && !["products", "use-cases", "blog", "docs"].includes(root)) return [];
            return [{ href, label: menuTitle || root, order: sortOrder ?? 100 }];
        }).sort((a, b) => a.order - b.order || a.href.localeCompare(b.href));
        const navigation = new Map<string, { href: string; label: string }>();
        for (const { href, label } of links) if (!navigation.has(href)) navigation.set(href, { href, label });
        return ResultData.ok([...navigation.values()]);
    }
}
