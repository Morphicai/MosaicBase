import { BadRequestException, Body, Controller, Delete, Get, Param, Patch, Post, Query, Req } from "@nestjs/common";
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsOptional, IsString, Matches, MaxLength, MinLength } from "class-validator";
import { PermResource } from "../../../shared/decorators/perm.decorator";
import { RequireSuperAdmin } from "../../../shared/decorators/super-admin.decorator";
import { ResultData } from "../../../shared/utils/result";
import { ManagedRepositoriesService, RepositoryActor } from "./managed-repositories.service";
import { RepositoryGrantsService } from "./repository-grants.service";

class NewRepositoryConnectionDto {
    @IsString() @Matches(/^[a-z0-9][a-z0-9-]{0,62}$/) name: string;
    @IsIn(["gitea", "gitlab"]) provider: "gitea" | "gitlab";
    @IsString() @MaxLength(255) baseUrl: string;
    @IsString() @MinLength(1) @MaxLength(8192) credentialToken: string;
    @IsArray() @ArrayMinSize(1) @ArrayMaxSize(32) @IsString({ each: true }) @MaxLength(255, { each: true }) namespaces: string[];
    @IsOptional() @IsArray() @ArrayMaxSize(100) @IsString({ each: true }) operatorIds?: string[];
}
class UpdateRepositoryConnectionDto {
    @IsOptional() @IsBoolean() enabled?: boolean;
    @IsOptional() @IsString() @MinLength(1) @MaxLength(8192) credentialToken?: string;
    @IsOptional() @IsArray() @ArrayMaxSize(100) @IsString({ each: true }) operatorIds?: string[];
    @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(32) @IsString({ each: true }) @MaxLength(255, { each: true }) namespaces?: string[];
}
class CreateRepositoryDto {
    @IsString() @Matches(/^[1-9][0-9]{0,19}$/) namespaceId: string;
    @IsString() @Matches(/^[a-z0-9][a-z0-9-]{0,62}$/) name: string;
    @IsOptional() @IsString() @MaxLength(500) description?: string;
    @IsString() @Matches(/^[a-zA-Z0-9_-]{1,64}$/) requestId: string;
}
class BindRepositoryDto {
    @IsString() @Matches(/^[1-9][0-9]{0,19}$/) remoteId: string;
}
class UpdateRepositoryDto {
    @IsString() @MaxLength(500) description: string;
}
class GrantRepositoryDto {
    @IsString() @Matches(/^[1-9][0-9]{0,19}$/) targetId: string;
}
function pageNumber(value?: string): number {
    if (value === undefined) return 1;
    if (!/^[1-9][0-9]{0,5}$/.test(value)) throw new BadRequestException("INVALID_REPO_PAGE");
    return Number(value);
}
type Request = { user: RepositoryActor };

@Controller("system/deploy/repositories")
@PermResource("platform:deploy")
export class ManagedRepositoriesController {
    constructor(private readonly service: ManagedRepositoriesService, private readonly grants: RepositoryGrantsService) {}

    @Get("connections")
    async connections(@Req() req: Request) { return ResultData.ok(await this.service.listConnections(req.user)); }

    @Post("connections")
    @RequireSuperAdmin()
    async newConnection(@Req() req: Request, @Body() dto: NewRepositoryConnectionDto) {
        return ResultData.ok(await this.service.createConnection(req.user, dto));
    }

    @Patch("connections/:id")
    @RequireSuperAdmin()
    async updateConnection(@Req() req: Request, @Param("id") id: string, @Body() dto: UpdateRepositoryConnectionDto) {
        return ResultData.ok(await this.service.updateConnection(req.user, id, dto));
    }

    @Post("connections/:id/probe")
    async probeConnection(@Req() req: Request, @Param("id") id: string) {
        return ResultData.ok(await this.service.probeConnection(req.user, id));
    }

    @Get("connections/:id/discover")
    async discover(@Req() req: Request, @Param("id") id: string, @Query("namespaceId") namespaceId: string, @Query("page") page?: string) {
        return ResultData.ok(await this.service.discover(req.user, id, namespaceId, pageNumber(page)));
    }

    @Post("connections/:id/bind")
    async bind(@Req() req: Request, @Param("id") id: string, @Body() dto: BindRepositoryDto) {
        return ResultData.ok(await this.service.bind(req.user, id, dto.remoteId));
    }

    @Post("connections/:id/create")
    async create(@Req() req: Request, @Param("id") id: string, @Body() dto: CreateRepositoryDto) {
        return ResultData.ok(await this.service.create(req.user, id, dto));
    }

    @Get("connections/:id/receipts/:receiptId")
    async receipt(@Req() req: Request, @Param("id") id: string, @Param("receiptId") receiptId: string) {
        return ResultData.ok(await this.service.receipt(req.user, id, receiptId));
    }

    @Get()
    async repositories(@Req() req: Request, @Query("forRelease") forRelease?: string) {
        return ResultData.ok(await this.service.listRepositories(req.user, forRelease === "1"));
    }

    @Get(":id")
    async details(@Req() req: Request, @Param("id") id: string) { return ResultData.ok(await this.service.details(req.user, id)); }

    @Post(":id/refresh")
    async refresh(@Req() req: Request, @Param("id") id: string) { return ResultData.ok(await this.service.refresh(req.user, id)); }

    @Patch(":id")
    async update(@Req() req: Request, @Param("id") id: string, @Body() dto: UpdateRepositoryDto) {
        return ResultData.ok(await this.service.updateDescription(req.user, id, dto.description));
    }

    @Get(":id/branches")
    async branches(@Req() req: Request, @Param("id") id: string, @Query("page") page?: string) {
        return ResultData.ok(await this.service.branches(req.user, id, pageNumber(page)));
    }

    @Get(":id/commits")
    async commits(@Req() req: Request, @Param("id") id: string, @Query("branch") branch: string, @Query("page") page?: string) {
        if (!branch || branch.length > 255 || /[\x00-\x1f\x7f]/.test(branch)) throw new BadRequestException("INVALID_REPO_BRANCH");
        return ResultData.ok(await this.service.commits(req.user, id, branch, pageNumber(page)));
    }

    @Get(":id/manifest")
    async manifest(@Req() req: Request, @Param("id") id: string, @Query("sha") sha: string) {
        return ResultData.ok(await this.service.manifest(req.user, id, sha));
    }

    @Post(":id/grants")
    async grant(@Req() req: Request, @Param("id") id: string, @Body() dto: GrantRepositoryDto) {
        return ResultData.ok(await this.grants.grant(req.user, id, dto.targetId));
    }

    @Delete(":id/grants/:grantId")
    async revoke(@Req() req: Request, @Param("id") id: string, @Param("grantId") grantId: string) {
        return ResultData.ok(await this.grants.revoke(req.user, id, grantId));
    }

    @Delete(":id")
    async unbind(@Req() req: Request, @Param("id") id: string) { return ResultData.ok(await this.service.unbind(req.user, id)); }
}
