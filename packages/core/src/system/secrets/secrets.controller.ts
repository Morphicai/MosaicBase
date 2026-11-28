import { Body, Controller, Delete, Get, Param, Patch, Post, Req } from "@nestjs/common";
import { IsOptional, IsString, Matches, MaxLength } from "class-validator";
import { PermResource, Perm } from "../../shared/decorators/perm.decorator";
import { ResultData } from "../../shared/utils/result";
import { SecretsService } from "./secrets.service";

class CreateGroupDto {
    @IsString() @Matches(/^[a-z][a-z0-9-]{0,62}$/) name: string;
    @IsOptional() @IsString() @MaxLength(512) description?: string;
}
class CreateSecretDto {
    @IsString() @Matches(/^[A-Za-z][A-Za-z0-9_]{0,63}$/) keyName: string;
    @IsOptional() @IsString() @MaxLength(512) note?: string;
}
class WriteValueDto {
    @IsString() @Matches(/^[a-z][a-z0-9-]{0,62}$/) env: string;
    @IsString() value: string;
}

class EnvironmentLabelDto {
    @IsOptional() @IsString() @MaxLength(80) label?: string;
}
class CreateEnvironmentDto extends EnvironmentLabelDto {
    @IsString() @Matches(/^[a-z][a-z0-9-]{0,62}$/) name: string;
}

/**
 * 密钥管理。值 write-only:不存在任何回读明文的路由。
 * 权限:类级 PermResource 推导 GET→secrets:read / 写→secrets:write;
 * 轮换(rotate)在方法级显式声明 secrets:rotate。
 * 本 controller 不挂通用请求/响应日志装饰器(同 StorageController 纪律)。
 */
@Controller("system/secrets")
@PermResource("platform:secrets")
export class SecretsController {
    constructor(private readonly secrets: SecretsService) {}

    @Get("environments")
    async listEnvironments(@Req() req: any) {
        return ResultData.ok(await this.secrets.listEnvironments(req.user));
    }

    @Post("environments")
    async createEnvironment(@Req() req: any, @Body() dto: CreateEnvironmentDto) {
        await this.secrets.createEnvironment(req.user, dto.name, dto.label);
        return ResultData.ok();
    }

    @Patch("environments/:name")
    async updateEnvironment(@Req() req: any, @Param("name") name: string, @Body() dto: EnvironmentLabelDto) {
        await this.secrets.updateEnvironment(req.user, name, dto.label);
        return ResultData.ok();
    }

    @Delete("environments/:name")
    async deleteEnvironment(@Req() req: any, @Param("name") name: string) {
        await this.secrets.deleteEnvironment(req.user, name);
        return ResultData.ok();
    }

    @Get("groups")
    async listGroups(@Req() req: any) {
        return ResultData.ok(await this.secrets.listGroups(req.user));
    }

    @Post("groups")
    async createGroup(@Req() req: any, @Body() dto: CreateGroupDto) {
        return ResultData.ok(await this.secrets.createGroup(req.user, dto.name, dto.description));
    }

    @Delete("groups/:name")
    async deleteGroup(@Req() req: any, @Param("name") name: string) {
        await this.secrets.deleteGroup(req.user, name);
        return ResultData.ok();
    }

    @Get("groups/:name/secrets")
    async listSecrets(@Req() req: any, @Param("name") name: string) {
        return ResultData.ok(await this.secrets.listSecrets(req.user, name));
    }

    @Post("groups/:name/secrets")
    async createSecret(@Req() req: any, @Param("name") name: string, @Body() dto: CreateSecretDto) {
        return ResultData.ok(await this.secrets.createSecret(req.user, name, dto.keyName, dto.note));
    }

    @Get("groups/:name/secrets/:key")
    async secretMetadata(@Req() req: any, @Param("name") name: string, @Param("key") key: string) {
        return ResultData.ok(await this.secrets.secretMetadata(req.user, name, key));
    }

    @Delete("groups/:name/secrets/:key")
    async deleteSecret(@Req() req: any, @Param("name") name: string, @Param("key") key: string) {
        await this.secrets.deleteSecret(req.user, name, key);
        return ResultData.ok();
    }

    /** write-only:只写不读;rotate=true 时要求 secrets:rotate。 */
    @Post("groups/:name/secrets/:key/values")
    async writeValue(@Req() req: any, @Param("name") name: string, @Param("key") key: string, @Body() dto: WriteValueDto) {
        return ResultData.ok(await this.secrets.writeValue(req.user, name, key, dto.env, dto.value));
    }

    @Post("groups/:name/secrets/:key/rotate")
    @Perm("platform:secrets:rotate")
    async rotateValue(@Req() req: any, @Param("name") name: string, @Param("key") key: string, @Body() dto: WriteValueDto) {
        return ResultData.ok(await this.secrets.writeValue(req.user, name, key, dto.env, dto.value, true));
    }
}
