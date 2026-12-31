import { commerceReservationKey } from "@mosaic-base/common/dist/utils/commerce-reservation";
import { createHash } from "node:crypto";
import { findBestRouteMatch, joinPortalPath, matchShellReservedRoute, normalizePortalOrigin, routeStaticRoot } from "@mosaic-base/common";
import { PortalDomainService } from "../service-ops/portal-domain.service";
import { allowedSiteApi, validSiteResource } from "../service-ops/portal-site-identity";
import { InjectConnection } from "@nestjs/typeorm";
import type { Connection } from "typeorm";
import { AuthApplicationEntity } from "../client-auth/entities/auth-application.entity";
import { AuthRealmEntity } from "../client-auth/entities/auth-realm.entity";
import { canOpenEmbed } from "./embed-permissions";
import { Body, Controller, ForbiddenException, HttpException, HttpStatus, Post, Req, UseGuards } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { Request } from "express";
import { AnonymousAuth } from "../../shared/decorators/auth-mode.decorator";
import { ResultData } from "../../shared/utils/result";
import { AuthService } from "./auth.service";
import { UserService } from "../user/user.service";
import { ClientUserService } from "../../business/client-user/client-user.service";
import type { ServiceRegistryEntity } from "../service-ops/service-registry.entity";
import { ServiceRegistryService } from "../service-ops/service-registry.service";
import { DEFAULT_TRUST_LEVEL } from "../service-ops/service-trust.constants";
import { ServiceTokenService } from "./service-token.service";
import { ServiceAuth } from "../../shared/decorators/auth-mode.decorator";
import { RequireGrant } from "../../shared/decorators/require-grant.decorator";
import { ServiceGrantGuard } from "../../shared/guards/service-grant.guard";

type CommerceBinding = {
    applicationKey: string;
    realmKey: string;
    publicOrigin: string;
    shopScope?: string | null;
    shopPath?: string | null;
    checkoutPath?: string | null;
    checkoutReturnPath?: string | null;
};
type CommerceSourceOperation =
    | "pay"
    | "checkouts"
    | "v2_create"
    | "v2_read"
    | "v2_quote"
    | "v2_confirm"
    | "v2_handoff"
    | "v2_pay"
    | "v2_refresh"
    | "v2_complete"
    | "v2_cancel";

type CommerceCheckout = CommerceBinding & {
    appKey: string;
    site?: { origin: string; prefix: string; clientId: string; version?: number } | null;
    connectionId?: string;
    sessionId?: string;
    orderNo?: string;
    sourceOperation?: CommerceSourceOperation;
    checkoutKind?: "product" | "draft" | "order";
    requireHostedPage?: boolean;
    checkoutReturnBinding?: string | null;
};
const namespaceKey = /^[a-z][a-z0-9-]{0,49}$/;
const identityKey = /^[a-z][a-z0-9-]{0,63}$/;
const commerceRoot = /^\/[a-z][a-z0-9-]{0,49}$/;
const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/;
const checkoutProbe = "00000000-0000-4000-8000-000000000000";
const validSourceOperations = new Set<CommerceSourceOperation>([
    "pay", "checkouts", "v2_create", "v2_read", "v2_quote", "v2_confirm",
    "v2_handoff", "v2_pay", "v2_refresh", "v2_complete", "v2_cancel",
]);
const validCheckoutKinds = new Set(["product", "draft", "order"]);

function validReturnPath(path: string) {
    if (typeof path !== "string" || path.length > 255 || !path.startsWith("/") || matchShellReservedRoute(path)) return false;
    const segments = path.slice(1).split("/");
    return segments.filter(part => part === "{orderNo}").length === 1 &&
        segments.every(part => part === "{orderNo}" || /^[a-zA-Z0-9_-]+$/.test(part));
}

function validBinding(input: CommerceBinding) {
    if (!input || ![input.applicationKey, input.realmKey].every(value => typeof value === "string" && identityKey.test(value))) return false;
    const { shopPath, shopScope, checkoutPath, checkoutReturnPath } = input;
    if ((shopPath == null) !== (shopScope == null)) return false;
    if (shopScope != null && (typeof shopScope !== "string" || !namespaceKey.test(shopScope))) return false;
    if ([shopPath, checkoutPath].some(path => path != null && (typeof path !== "string" ||
        !commerceRoot.test(path) || matchShellReservedRoute(path)))) return false;
    if (checkoutReturnPath != null && (!checkoutPath || !validReturnPath(checkoutReturnPath) ||
        checkoutReturnPath.startsWith(checkoutPath + "/"))) return false;
    const portal = process.env.MOSAIC_PORTAL_PUBLIC_URL || process.env.MOSAIC_AUTH_PUBLIC_ORIGIN;
    const origin = normalizePortalOrigin(portal);
    if (!origin || origin !== input.publicOrigin) return false;
    return !checkoutPath || origin.startsWith("https://") || ["localhost", "127.0.0.1", "[::1]"].includes(new URL(origin).hostname);
}

/**
 * Token 自省（RFC 7662 的极简子集）。
 * 给"别的团队自己的后端"用：他们拿到用户请求里的 token,想知道这是谁、有什么权限,
 * 又不能把 JWT 密钥发出去——密钥出了边界就等于交出签发权。所以密钥留在这,
 * 翻译服务开在这。
 *
 * 匿名可调是想清楚的:token 本身就是秘密,能递 token 进来的人本来就能直接冒充
 * 该用户调业务接口,introspect 不放大任何权限。service token 仍然只返回已登记
 * 服务的最小身份,不返回平台内部配置。防滥用靠 IP 限频。
 */
const INTROSPECT_LIMIT_PER_MINUTE = 60;
const buckets = new Map<string, { windowStart: number; count: number }>();
function checkRate(ip: string): boolean {
    const now = Date.now();
    const b = buckets.get(ip);
    if (!b || now - b.windowStart >= 60000) {
        buckets.set(ip, { windowStart: now, count: 1 });
        return true;
    }
    b.count += 1;
    return b.count <= INTROSPECT_LIMIT_PER_MINUTE;
}

@ApiTags("认证")
@AnonymousAuth("external")
@Controller("auth")
export class AuthIntrospectController {
    constructor(
        private readonly authService: AuthService,
        private readonly userService: UserService,
        private readonly clientUserService: ClientUserService,
        private readonly serviceTokenService: ServiceTokenService,
        private readonly serviceRegistry: ServiceRegistryService,
        @InjectConnection() private readonly database?: Connection,
        private readonly domains?: PortalDomainService,
    ) {}

    @Post("introspect")
    @ApiOperation({ summary: "Token 自省：验证 token 并返回用户与权限" })
    async introspect(
        @Body() body: { token?: string; type?: string; audience?: string },
        @Req() req: Request,
    ): Promise<ResultData> {
        return this.performIntrospection(body, req);
    }

    /**
     * 新的内部入口：调用方必须先证明自己是已登记服务，并持有 auth:introspect
     * grant。旧匿名入口保留为迁移兼容，不允许新的平台内部代码继续使用。
     */
    @Post("internal-introspect")
    @ServiceAuth()
    @RequireGrant("auth:introspect")
    @UseGuards(ServiceGrantGuard)
    @ApiOperation({ summary: "内部 Token 自省（需要服务身份与 auth:introspect grant）" })
    async internalIntrospect(
        @Body() body: { token?: string; type?: string; audience?: string },
        @Req() req: Request,
    ): Promise<ResultData> {
        return this.performIntrospection(body, req);
    }

    @Post("internal-commerce-draft-authorization")
    @ServiceAuth()
    @RequireGrant("auth:introspect")
    @UseGuards(ServiceGrantGuard)
    async commerceDraftAuthorization(
        @Body() body: { serviceKey?: string; businessPricing?: boolean },
        @Req() req: Request & { service?: { key: string } },
    ): Promise<ResultData> {
        if (req.service?.key !== "order-service") throw new ForbiddenException("Commerce service required");
        if (typeof body?.serviceKey !== "string" || !/^[a-z][a-z0-9-]{0,49}$/.test(body.serviceKey) ||
            typeof body.businessPricing !== "boolean") {
            throw new HttpException("Invalid draft authorization request", HttpStatus.BAD_REQUEST);
        }
        const service = await this.serviceRegistry.getByKey(body.serviceKey);
        const grants = service?.grants ?? [];
        return ResultData.ok({
            authorized: !!service && service.enabled !== false && grants.includes("commerce:transaction:prepare") &&
                (!body.businessPricing || grants.includes("commerce:transaction:price")),
        });
    }

    private async commerceIdentity({ applicationKey, realmKey }: CommerceBinding) {
        const [application, realm] = await Promise.all([
            this.database!.getRepository(AuthApplicationEntity).findOne({ applicationKey, enabled: true }),
            this.database!.getRepository(AuthRealmEntity).findOne({ applicationKey, realmKey, enabled: true }),
        ]);
        return !!application && application.sessionIssuerRef === "client-session" && !!realm;
    }

    private async commercePage(path: string, basePath: string, scope: string | null, suffix: string,
        reservationAppKey?: string, directory?: Awaited<ReturnType<ServiceRegistryService["portalDirectory"]>>): Promise<boolean | ServiceRegistryEntity> {
        const { entries, zones, byId } = directory ?? await this.serviceRegistry.portalDirectory();
        const root = findBestRouteMatch(path, entries);
        const child = findBestRouteMatch(path + suffix, entries);
        if (root && !root.viaAsset && child && !child.viaAsset && root.key === child.key) {
            const zone = zones.get(root.key);
            if (!zone || zone.row.trustLevel !== "first-party" || zone.target.trustLevel !== "first-party" ||
                zone.target.key !== "order-service" || zone.basePath !== basePath) return false;
            const route = this.serviceRegistry.resolvePortalZone(zone, path);
            return route?.mountRoot === path && (scope === null || (route.scope || path.slice(1)) === scope);
        }
        if (!reservationAppKey) return false;
        const rows = [...byId.values()];
        const order = rows.find(row => row.key === "order-service");
        if (!order || order.enabled === false || order.trustLevel !== "first-party") return false;
        const key = commerceReservationKey(reservationAppKey, basePath === "/checkout");
        const reserved = rows.find(row =>
            row.entryType === "zone" &&
            row.enabled === false &&
            row.portalVisibility !== "mapped-only" &&
            row.pathPattern === path + "/*" &&
            row.key === key &&
            row.trustLevel === "first-party" &&
            row.gatewayTargets?.page?.serviceKey === "order-service" &&
            row.gatewayTargets?.page?.basePath === basePath &&
            (scope === null || (row.scope || path.slice(1)) === scope),
        );
        if (!reserved?.pathPattern) return false;
        const withReserved = [...entries, { key: reserved.key, pathPattern: reserved.pathPattern }];
        const reservedRoot = findBestRouteMatch(path, withReserved);
        const reservedChild = findBestRouteMatch(path + suffix, withReserved);
        return reservedRoot && !reservedRoot.viaAsset && reservedRoot.key === reserved.key &&
            reservedChild && !reservedChild.viaAsset && reservedChild.key === reserved.key ? reserved : false;
    }

    private async commerceShop(path: string, scope: string, appKey: string | undefined) {
        // Mapped-only stores carry an explicit signing scope, independent of the logical or public path.
        const { zones } = await this.serviceRegistry.portalDirectory();
        const mapped = [...zones.values()].find(zone => zone?.row.scope === scope && zone.row.portalVisibility === "mapped-only");
        if (mapped) {
            const root = routeStaticRoot(mapped.pattern);
            return mapped.target.key === "order-service" && mapped.target.trustLevel === "first-party" &&
                mapped.row.trustLevel === "first-party" && !mapped.row.portalAsset && mapped.basePath === "/storefront" &&
                !!this.serviceRegistry.resolvePortalZone(mapped, joinPortalPath(root, "/orders/" + checkoutProbe));
        }
        return this.commercePage(path, "/storefront", scope, "/orders/" + checkoutProbe, appKey);
    }

    private async primaryShopMounted(path: string, scope: string, orderPath: string) {
        const directory = await this.serviceRegistry.portalDirectory();
        return !this.mappedShop(directory.byId.values(), scope) &&
            !!await this.commercePage(path, "/storefront", scope, orderPath, undefined, directory);
    }

    @Post("internal-commerce-primary-shop")
    @ServiceAuth()
    @RequireGrant("auth:introspect")
    @UseGuards(ServiceGrantGuard)
    async commercePrimaryShop(
        @Body() input: Partial<CommerceBinding> & { orderNo?: string },
        @Req() req: Request & { service?: { key: string } },
    ): Promise<ResultData> {
        if (req.service?.key !== "order-service") throw new ForbiddenException("Commerce service required");
        const { publicOrigin, shopPath, shopScope, orderNo } = input ?? {};
        const primary = normalizePortalOrigin(process.env.MOSAIC_PORTAL_PUBLIC_URL || process.env.MOSAIC_AUTH_PUBLIC_ORIGIN);
        if (!primary || primary !== publicOrigin || typeof shopPath !== "string" || !commerceRoot.test(shopPath) ||
            matchShellReservedRoute(shopPath) || typeof shopScope !== "string" || !namespaceKey.test(shopScope) ||
            typeof orderNo !== "string" || !uuid.test(orderNo)) return ResultData.ok({ authorized: false });
        return ResultData.ok({ authorized: await this.primaryShopMounted(shopPath, shopScope, "/orders/" + orderNo) });
    }

    private mappedShop(rows: Iterable<ServiceRegistryEntity>, scope: string | null | undefined) {
        return Boolean(scope && [...rows].some(row =>
            row.entryType === "zone" && row.scope === scope && row.portalVisibility === "mapped-only" &&
            row.gatewayTargets?.page?.serviceKey === "order-service" && row.gatewayTargets.page.basePath === "/storefront"));
    }

    /** Bind the approved primary-site destination, not merely its pathname. */
    private async primaryReturnBinding(input: CommerceBinding, template: string, orderNo = checkoutProbe) {
        const path = template.replace("{orderNo}", orderNo);
        const { entries, zones, byId } = await this.serviceRegistry.portalDirectory();
        const rows = [...byId.values()];
        if (input.shopPath && path.startsWith(input.shopPath + "/") && this.mappedShop(rows, input.shopScope)) return;
        const match = findBestRouteMatch(path, entries);
        const identity = [input.publicOrigin, template];
        if (!match) {
            // An inactive page or legacy gateway scope must never be mistaken for the default site.
            if (rows.some(row => row.scope === path.split("/")[1])) return;
            const inactive = rows.filter(row => !row.enabled && row.entryType === "zone" && row.pathPattern)
                .map(row => ({ key: row.key, pathPattern: row.pathPattern! }));
            if (findBestRouteMatch(path, inactive)) return;
            identity.push("default-site");
        } else {
            const zone = zones.get(match.key);
            if (match.viaAsset || !zone || zone.row.trustLevel !== "first-party" || zone.target.trustLevel !== "first-party" ||
                (zone.target.key === "order-service" && zone.basePath === "/checkout")) return;
            const owner = zone.row.declarationOwnerId ? byId.get(zone.row.declarationOwnerId) : zone.row;
            if (!owner?.enabled || owner.trustLevel !== "first-party") return;
            identity.push(zone.contract, zone.target.baseUrl, String(zone.row.configurationRevision),
                String(zone.target.configurationRevision), String(owner.configurationRevision));
        }
        return createHash("sha256").update(JSON.stringify(identity)).digest("hex");
    }

    @Post("internal-commerce-app-binding")
    @ServiceAuth()
    @RequireGrant("auth:introspect")
    @UseGuards(ServiceGrantGuard)
    async commerceAppBinding(
        @Body() input: CommerceBinding & { serviceKeys: string[]; appKey?: string },
        @Req() req: Request & { service?: { key: string } },
    ): Promise<ResultData> {
        if (req.service?.key !== "order-service") throw new ForbiddenException("Commerce service required");
        if (!validBinding(input) || input.appKey !== undefined && (typeof input.appKey !== "string" || !namespaceKey.test(input.appKey)) ||
            !Array.isArray(input.serviceKeys) || input.serviceKeys.length > 100 ||
            !input.serviceKeys.every(value => typeof value === "string" && namespaceKey.test(value))) {
            throw new HttpException("Invalid Commerce binding", HttpStatus.BAD_REQUEST);
        }
        const [valid, shop, checkout, services, checkoutReturnBinding] = await Promise.all([
            this.commerceIdentity(input),
            !input.shopPath || this.commerceShop(input.shopPath, input.shopScope!, input.appKey),
            !input.checkoutPath || this.commercePage(input.checkoutPath, "/checkout", null, "/" + checkoutProbe, input.appKey),
            Promise.all(input.serviceKeys.map(key => this.serviceRegistry.getByKey(key))),
            input.checkoutReturnPath && this.primaryReturnBinding(input, input.checkoutReturnPath),
        ]);
        const authorized = valid && shop && checkout && (!input.checkoutReturnPath || !!checkoutReturnBinding) &&
            services.every(service => !!service && service.enabled !== false);
        if (authorized) {
            const reservations = [shop, checkout].filter((result): result is ServiceRegistryEntity => typeof result === "object");
            if (reservations.length) await this.serviceRegistry.beginCommerceBindings(reservations);
        }
        return ResultData.ok({ authorized: Boolean(authorized), ...(authorized && checkoutReturnBinding && { checkoutReturnBinding }) });
    }

    @Post("internal-commerce-checkout-authorization")
    @ServiceAuth()
    @RequireGrant("auth:introspect")
    @UseGuards(ServiceGrantGuard)
    async commerceCheckoutAuthorization(
        @Body() input: CommerceCheckout,
        @Req() req: Request & { service?: { key: string } },
    ): Promise<ResultData> {
        if (req.service?.key !== "order-service") throw new ForbiddenException("Commerce service required");
        const denied = ResultData.ok({ authorized: false });
        const requireHostedPage = input.requireHostedPage !== false;
        if (!validBinding(input) || (requireHostedPage && !input.checkoutPath) || typeof input.appKey !== "string" || !namespaceKey.test(input.appKey) ||
            input.connectionId !== undefined && !validSiteResource(input.connectionId) ||
            input.sessionId !== undefined && (typeof input.sessionId !== "string" || !uuid.test(input.sessionId)) ||
            input.orderNo !== undefined && (typeof input.orderNo !== "string" || !uuid.test(input.orderNo)) ||
            input.sourceOperation !== undefined && !validSourceOperations.has(input.sourceOperation) ||
            input.checkoutKind !== undefined && !validCheckoutKinds.has(input.checkoutKind)) return denied;
        const { appKey, checkoutPath, site, orderNo, publicOrigin, shopPath, shopScope, checkoutReturnPath } = input;
        if (!await this.commerceIdentity(input) ||
            (requireHostedPage && !await this.commercePage(checkoutPath!, "/checkout", null, "/" + (input.sessionId ?? checkoutProbe)))) return denied;
        const orderPath = "/orders/" + (orderNo ?? checkoutProbe);
        const query = "?app=" + appKey;
        if (site != null) return this.siteCheckoutAuthorization(input, site, orderPath, query);
        const shopMounted = shopPath && await this.primaryShopMounted(shopPath, shopScope!, orderPath);
        const approval = { authorized: true, ...(shopMounted && { shopMounted: true }) };
        const approved = ResultData.ok(approval);
        if (!orderNo) return approved;
        if (checkoutReturnPath) {
            const binding = await this.primaryReturnBinding(input, checkoutReturnPath, orderNo);
            if (!binding || input.checkoutReturnBinding !== binding) return approved;
            return ResultData.ok({ ...approval, returnUrl: publicOrigin + checkoutReturnPath.replace("{orderNo}", orderNo) });
        }
        if (!shopMounted) return approved;
        return ResultData.ok({ ...approval, returnUrl: publicOrigin + shopPath + orderPath + query });
    }

    private async siteCheckoutAuthorization(input: CommerceCheckout, site: NonNullable<CommerceCheckout["site"]>,
        orderPath: string, query: string) {
        const denied = ResultData.ok({ authorized: false });
        if (!site.origin || normalizePortalOrigin(site.origin) !== site.origin || !site.origin.startsWith("https://") ||
            typeof site.clientId !== "string" || !site.clientId || typeof site.prefix !== "string" ||
            (site.version !== undefined && (!Number.isInteger(site.version) || site.version < 1))) return denied;
        const { appKey, shopPath, shopScope, checkoutReturnPath, orderNo } = input;
        const current = await this.domains!.siteContext(site.origin);
        const registered = current?.registration;
        const api = registered?.api;
        if (!api || registered.clientId !== site.clientId || registered.realmKey !== input.realmKey ||
            (site.version !== undefined && registered.version !== site.version) ||
            registered.applicationKey !== input.applicationKey || api.scope !== "commerce" ||
            api.appKey !== appKey || site.prefix !== api.prefix) return denied;
        const op = input.sourceOperation ?? "pay";
        const probeId = input.sessionId ?? checkoutProbe;
        let method = "POST";
        let requiredPath: string;
        if (op === "checkouts") requiredPath = "/api/commerce/v1/apps/" + appKey + "/checkouts";
        else if (op === "pay") requiredPath = "/api/commerce/v1/apps/" + appKey + orderPath + "/pay";
        else if (op === "v2_create") requiredPath = "/api/commerce/v2/apps/" + appKey + "/checkouts";
        else if (op === "v2_read") {
            method = "GET";
            requiredPath = "/api/commerce/v2/apps/" + appKey + "/checkouts/" + probeId;
        } else {
            const suffix = op.slice(3);
            requiredPath = "/api/commerce/v2/apps/" + appKey + "/checkouts/" + probeId + "/" + suffix;
        }
        if (!allowedSiteApi(api, method, requiredPath)) return denied;
        if (op === "v2_create" || (op === "v2_handoff" && input.checkoutKind !== undefined)) {
            const kind = input.checkoutKind ?? "product";
            const allowedKinds = api.checkoutKinds ?? ["product"];
            if (!allowedKinds.includes(kind)) return denied;
        }
        const resourceKeys = api.resourceKeys ?? (api.resourceKey ? [api.resourceKey] : []);
        if (!resourceKeys.length || input.connectionId && !resourceKeys.includes(input.connectionId)) return denied;
        const delegatedOperations = api.checkoutDelegation?.operations ?? [];
        const delegatedConnections = api.checkoutDelegation?.resourceKeys
            ? api.checkoutDelegation.resourceKeys.filter(key => resourceKeys.includes(key))
            : delegatedOperations.length ? [...resourceKeys] : undefined;
        if (op === "v2_handoff" && (!delegatedOperations.length || !delegatedConnections?.length ||
            (input.connectionId && !delegatedConnections.includes(input.connectionId)))) return denied;

        const mount = current.mounts.find(item => item.zoneKey === api.zoneKey && item.path === site.prefix);
        const zone = mount && await this.serviceRegistry.portalZone(api.zoneKey);
        if (!zone || zone.contract !== mount.contract || (zone.target.key === "order-service" && zone.basePath === "/checkout")) return denied;
        const shop = zone.target.key === "order-service" && zone.basePath === "/storefront";
        if (shop) {
            const logicalRoot = routeStaticRoot(zone.pattern);
            const expectedRoot = zone.row.portalVisibility === "mapped-only" && zone.row.scope ? logicalRoot : shopPath;
            if (!shopPath || (mount.targetPrefix ?? mount.path) !== expectedRoot ||
                (zone.row.scope || shopPath.slice(1)) !== shopScope) return denied;
        }

        // A newly added alias or more-specific mount can shadow a return URL without invalidating the source identity.
        const extra = {
            ...(delegatedOperations.length ? { delegatedOperations, delegatedConnections } : {}),
            ...(shop ? { shopMounted: true } : {}),
        };
        const approved = ResultData.ok({ authorized: true, resourceKeys, ...extra });
        if (!orderNo || (!shop && !checkoutReturnPath)) return approved;
        const suffix = shop ? orderPath : checkoutReturnPath!.replace("{orderNo}", orderNo);
        const path = joinPortalPath(site.prefix, suffix) + (shop ? query : "");
        const target = await this.domains!.route(site.origin, path, "GET");
        if (target.kind !== "zone" || target.mount.zoneKey !== api.zoneKey || target.mount.path !== site.prefix ||
            target.mount.kind !== "page" || target.mount.contract !== mount.contract ||
            target.route.serviceKey !== zone.target.key || target.route.basePath !== zone.basePath ||
            target.originalPrefix !== (mount.targetPrefix ?? mount.path) ||
            joinPortalPath(target.route.mountRoot, target.route.rest) !== joinPortalPath(target.originalPrefix, suffix)) return approved;
        return ResultData.ok({ authorized: true, resourceKeys, ...extra, returnUrl: site.origin + path });
    }

    private async performIntrospection(
        body: { token?: string; type?: string; audience?: string },
        req: Request,
    ): Promise<ResultData> {
        const ip = req.ip || "unknown";
        if (!checkRate(ip)) {
            throw new HttpException("操作太频繁，请稍后再试", HttpStatus.TOO_MANY_REQUESTS);
        }

        const token = String(body?.token ?? "").trim();
        const type = body?.type === "service" ? "service" : body?.type === "client" ? "client" : "admin";
        // 无效 token 一律 { active: false },HTTP 200。不区分过期/篡改/格式错——
        // 那些区分只对探测者有用,对合法调用方没用
        const inactive = ResultData.ok({ active: false });
        if (!token || token.length > 2048) return inactive;

        if (type === "service") {
            const audience = body?.audience ? String(body.audience) : undefined;
            const payload = this.serviceTokenService.verify(token, audience);
            if (!payload) return inactive;
            const service = await this.serviceRegistry.getByKey(payload.sub);
            if (!service || service.enabled === false) return inactive;
            // grants 每次自省都从目录现读,不写进 token:调整授权后立即生效,
            // 不必等旧 token 过期,也不需要服务重启
            return ResultData.ok({
                active: true,
                type: "service",
                service: {
                    key: service.key,
                    name: service.name,
                    trustLevel: service.trustLevel ?? DEFAULT_TRUST_LEVEL,
                    grants: Array.isArray(service.grants) ? service.grants : [],
                },
            });
        }

        if (type === "client") {
            const user = await this.clientUserService.verifyToken(token);
            if (!user) return inactive;
            return ResultData.ok({
                active: true,
                type: "client",
                user: {
                    id: user.userId,
                    username: user.username,
                    nickname: user.nickname,
                    email: user.email,
                },
            });
        }

        // admin 分支。verifyToken 名不副实:它返回的是整个 jwt payload,不是 id
        const payload = await this.userService.verifyToken(token);
        if (!payload?.id) return inactive;
        try {
            const user = await this.authService.validateUser({ id: String(payload.id) });
            if (!user) return inactive;
            const embed = payload.mosaicEmbed;
            if (!embed && body.audience && body.audience !== "admin") return inactive;
            let trustLevel: string | undefined;
            if (embed) {
                if (body.audience !== embed.serviceKey || ((req as any).serviceIdentity?.key && (req as any).serviceIdentity.key !== embed.serviceKey)) return inactive;
                const owner = await this.serviceRegistry.getRawByKey(embed.ownerKey);
                if (!owner || owner.scope !== embed.scope || !canOpenEmbed(owner, user)) return inactive;
                trustLevel = owner.trustLevel;
                const target = await this.serviceRegistry.resolveGatewayTarget(embed.scope, "admin");
                if (!target || target.serviceKey !== embed.serviceKey) return inactive;
                if (embed.esmAppRevision !== undefined &&
                    (owner.configurationRevision !== embed.esmAppRevision || !await this.serviceRegistry.approvedAdminEsmApp(owner, target))) return inactive;
            }


            return ResultData.ok({
                active: true,
                type: "admin",
                tokenFamily: embed ? "admin-embed" : "admin",
                audience: payload.aud,
                expiresAt: payload.exp,
                ...(embed ? { embed: { ...embed, trustLevel } } : {}),
                user: {
                    id: user.id,
                    account: user.account,
                    fullName: user.fullName,
                    email: user.email,
                    type: user.type,
                },
                perms: Array.isArray(user.perms) ? user.perms : [],
            });
        } catch {
            // 用户已删/已禁,对外同样只是 inactive
            return inactive;
        }
    }
}
