import { Body, Controller, ForbiddenException, Get, Header, HttpCode, NotFoundException, Param, Post, Put, Query, Req, UseGuards } from "@nestjs/common";
import { matches } from "@mosaic-base/permission";
import { AnonymousAuth, ServiceAuth } from "../../shared/decorators/auth-mode.decorator";
import { AllowNoPerm, Perm } from "../../shared/decorators/perm.decorator";
import { RequireGrant } from "../../shared/decorators/require-grant.decorator";
import { UserType } from "../../shared/enums/user.enum";
import { ServiceGrantGuard } from "../../shared/guards/service-grant.guard";
import { ResultData } from "../../shared/utils/result";
import { MetadataService } from "./metadata.service";

type Actor = { user: { id: string; type: UserType; perms?: string[] } };

function mayManageAppScopes(request: Actor) {
    return request.user.type === UserType.SUPER_ADMIN || request.user.perms?.some(held => matches(held, "platform:content-model:grant")) === true;
}

function ensureScope(scope: string, request: Actor) {
    if (scope !== "shared" && !mayManageAppScopes(request)) throw new NotFoundException("METADATA_SCOPE_MISSING");
    return scope;
}

@Controller("manage/content/metadata")
export class MetadataController {
    constructor(private readonly metadata: MetadataService) {}

    @Get("references/candidates")
    @AllowNoPerm()
    @Header("Cache-Control", "no-store")
    async candidates(@Req() request: Actor, @Query("locale") locale?: string, @Query("appKey") appKey?: string,
        @Query("modelKey") modelKey?: string, @Query("path") path?: string, @Query("exact") exact?: string) {
        return ResultData.ok(await this.metadata.referenceCandidates(request.user, locale, appKey, modelKey, path, exact === "true"));
    }

    @Post("references/preview")
    @AllowNoPerm()
    @HttpCode(200)
    @Header("Cache-Control", "no-store")
    async preview(@Req() request: Actor, @Body() body: unknown) {
        return ResultData.ok(await this.metadata.previewReference(request.user, body));
    }

    @Get("groups")
    @Perm("platform:content:read")
    async list(@Req() request: Actor) {
        return ResultData.ok(await this.metadata.list(mayManageAppScopes(request)));
    }

    @Get("groups/:scope/:key")
    @Perm("platform:content:read")
    async read(@Param("scope") scope: string, @Param("key") key: string, @Req() request: Actor) {
        return ResultData.ok(await this.metadata.read(ensureScope(scope, request), key));
    }

    @Put("groups/:scope/:key/definition")
    @Perm("platform:content-model:define")
    async definition(@Param("scope") scope: string, @Param("key") key: string,
        @Body() body: unknown, @Req() request: Actor) {
        return ResultData.ok(await this.metadata.mutate(ensureScope(scope, request), key, "definition", body, String(request.user.id)));
    }

    @Put("groups/:scope/:key/values")
    @Perm("platform:content:write")
    async values(@Param("scope") scope: string, @Param("key") key: string, @Body() body: unknown, @Req() request: Actor) {
        return ResultData.ok(await this.metadata.mutate(ensureScope(scope, request), key, "values", body, String(request.user.id)));
    }

    @Post("groups/:scope/:key/publish")
    @HttpCode(200)
    @Perm("platform:content:publish")
    async publish(@Param("scope") scope: string, @Param("key") key: string,
        @Body() body: unknown, @Req() request: Actor) {
        return ResultData.ok(await this.metadata.mutate(ensureScope(scope, request), key, "publish", body, String(request.user.id),
            request.user.type === UserType.SUPER_ADMIN));
    }

    @Post("groups/:scope/:key/withdraw")
    @HttpCode(200)
    @Perm("platform:content:publish")
    async withdraw(@Param("scope") scope: string, @Param("key") key: string,
        @Body() body: unknown, @Req() request: Actor) {
        return ResultData.ok(await this.metadata.mutate(ensureScope(scope, request), key, "withdraw", body, String(request.user.id),
            request.user.type === UserType.SUPER_ADMIN));
    }
}

@Controller("public/content/metadata")
@AnonymousAuth("external")
export class PublicMetadataController {
    constructor(private readonly metadata: MetadataService) {}

    @Get("groups/:key")
    @Header("Cache-Control", "no-store")
    async read(@Param("key") key: string, @Query("locale") locale?: string, @Query("field") field?: string) {
        return ResultData.ok(await this.metadata.readPublished("shared", key, locale, field));
    }
}

@Controller("manage/content/self/metadata")
@UseGuards(ServiceGrantGuard)
export class AppMetadataController {
    constructor(private readonly metadata: MetadataService) {}

    @Get("commerce/shared-candidates")
    @ServiceAuth()
    @RequireGrant("auth:introspect")
    @Header("Cache-Control", "no-store")
    async commerceSharedCandidates(@Req() request: { service: { key: string } }, @Query("locale") locale?: string) {
        if (request.service.key !== "order-service") throw new ForbiddenException("Commerce service required");
        return ResultData.ok(await this.metadata.referenceCandidates(undefined, locale));
    }

    @Get("groups/:key")
    @ServiceAuth()
    @RequireGrant("content-record:read")
    async read(@Param("key") key: string, @Req() request: { service: { key: string } },
        @Query("locale") locale?: string, @Query("field") field?: string) {
        return ResultData.ok(await this.metadata.readPublished("app:" + request.service.key, key, locale, field));
    }
}
