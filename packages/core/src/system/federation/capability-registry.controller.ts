import { BadRequestException, Body, Controller, Get, Header, NotFoundException, Post, Query, Req, UseGuards } from "@nestjs/common";
import { AnonymousAuth, ServiceAuth } from "../../shared/decorators/auth-mode.decorator";
import { Perm } from "../../shared/decorators/perm.decorator";
import { RequireGrant } from "../../shared/decorators/require-grant.decorator";
import { ServiceGrantGuard } from "../../shared/guards/service-grant.guard";
import { ResultData } from "../../shared/utils/result";
import { CapabilityRegistry } from "./capability-registry.service";
import { CapabilityIdentity, mfCredentialHeader, mfExtensions, mfNodeExtensions } from "./capability-identity.service";
import { CapabilityDiscoveryService } from "./capability-discovery.service";

const actor = (request: any) => String(request.user?.account || request.user?.id || "admin");
function requireExtensions() { if (!mfExtensions()) throw new NotFoundException("MF_EXTENSIONS_NOT_ENABLED"); }

@Controller("system/mf")
export class AdminCapabilityRegistryController {
    constructor(private readonly registry: CapabilityRegistry, private readonly identities: CapabilityIdentity,
        private readonly discovery: CapabilityDiscoveryService) {}

    @Get("registry")
    @Perm("platform:mf:read")
    @Header("Cache-Control", "no-store")
    async browse() {
        const [registry, namespaces, identities] = await Promise.all([
            this.registry.browse(), this.discovery.list(), this.identities.listGrants(),
        ]);
        const publishers = await this.discovery.publisherDetails(registry.producers.filter(producer => !producer.official).map(producer => producer.owner));
        return ResultData.ok({ ...registry, extensions: mfExtensions(), nodeExtensions: mfNodeExtensions(), namespaces, identities,
            producers: registry.producers.map(producer => ({ ...producer, application: publishers.get(producer.owner) ?? null })) });
    }

    @Post("identities")
    @Perm("platform:mf:grant")
    @Header("Cache-Control", "no-store")
    async issue(@Body() body: any) {
        requireExtensions();
        return ResultData.ok(await this.identities.issue(body?.serviceKey, body?.expectedServiceId, body?.nodeCapabilities ?? []));
    }

    @Post("identities/revoke")
    @Perm("platform:mf:grant")
    async revoke(@Body() body: any) {
        requireExtensions();
        await this.identities.revoke(body?.serviceId);
        return ResultData.ok({ revoked: true });
    }

    @Post("selection")
    @Perm("platform:mf:activate")
    async select(@Body() body: any, @Req() request: any) {
        if (body?.version !== null) requireExtensions();
        return ResultData.ok(await this.registry.select(body?.producer, body?.version, body?.expectedRevision, actor(request), false,
            (tx, owner) => this.discovery.authorizeFirst(tx, owner, body.producer)));
    }
}

@Controller("public/mf")
@AnonymousAuth("external")
export class BrowserCapabilityRegistryController {
    constructor(private readonly registry: CapabilityRegistry) {}

    @Get("registry")
    @Header("Cache-Control", "no-store")
    async view(@Query("format") format?: string) {
        if (format === "2" || format === "3") return ResultData.ok(await this.registry.browserProjection(format));
        if (format !== undefined) throw new BadRequestException("MF_UNKNOWN_BROWSER_FORMAT");
        return ResultData.ok(await this.registry.browserProjection());
    }
}

@Controller("internal/mf")
@UseGuards(ServiceGrantGuard)
export class NodeCapabilityRegistryController {
    constructor(private readonly registry: CapabilityRegistry, private readonly identities: CapabilityIdentity) {}

    @Get("registry")
    @ServiceAuth()
    @RequireGrant("shell-config:read")
    @Header("Cache-Control", "no-store")
    async view(@Req() request: any, @Query("format") format?: string) {
        if (format !== undefined && format !== "3") throw new BadRequestException("MF_UNKNOWN_NODE_FORMAT");
        const allowed = new Set(await this.identities.consumer(request.headers[mfCredentialHeader], request.service.key));
        return ResultData.ok(await this.registry.projections(false, (_producer, capability) => allowed.has(capability), format !== "3"));
    }
}
