import { BadRequestException, Body, Controller, Delete, Get, Param, Patch, Post, Put, Query, Req } from "@nestjs/common";
import { IsArray, IsOptional, IsString, Matches, MaxLength } from "class-validator";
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
    @IsOptional() @IsString() @MaxLength(128) label?: string;
}
class SecretMetadataDto {
    @IsOptional() @IsString() @MaxLength(128) label?: string;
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

const OWNER_TYPE = /^[a-z][a-z0-9-]{0,62}$/;
const OWNER_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
const SECRET_FIELD = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const GROUP_NAME = /^[a-z][a-z0-9-]{0,62}$/;
const ENV_NAME = /^[a-z][a-z0-9-]{0,62}$/;

class BindingTargetDto {
    @IsString() @Matches(OWNER_TYPE) ownerType: string;
    @IsString() @Matches(OWNER_ID) ownerId: string;
}
class BindingQueryDto extends BindingTargetDto {
    @IsString() @Matches(SECRET_FIELD) field: string;
    @IsString() @Matches(ENV_NAME) env: string;
    @IsOptional() @IsArray() @IsString({ each: true }) @Matches(ENV_NAME, { each: true }) groups?: string[];
}
class ListBindingsQueryDto extends BindingTargetDto {
    @IsOptional() @IsString() @Matches(ENV_NAME) env?: string;
}
class BindDto {
    @IsString() @Matches(OWNER_TYPE) ownerType: string;
    @IsString() @Matches(OWNER_ID) ownerId: string;
    @IsString() @Matches(SECRET_FIELD) field: string;
    @IsString() @Matches(ENV_NAME) env: string;
    /** 选择已有密钥：`分组/键名`。 */
    @IsOptional() @IsString() @MaxLength(129) ref?: string;
    /** 输入新值：必须人工命名。 */
    @IsOptional() @IsString() @MaxLength(8192) value?: string;
    @IsOptional() @IsString() @Matches(GROUP_NAME) group?: string;
    @IsOptional() @IsString() @Matches(SECRET_FIELD) key?: string;
    @IsOptional() @IsString() @MaxLength(128) label?: string;
    @IsOptional() @IsArray() @IsString({ each: true }) groups?: string[];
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
        return ResultData.ok(await this.secrets.createSecret(req.user, name, dto.keyName, dto.note, dto.label));
    }

    /** 编辑显示名与备注；键名不可改。 */
    @Patch("groups/:name/secrets/:key")
    async updateSecretMetadata(@Req() req: any, @Param("name") name: string, @Param("key") key: string, @Body() dto: SecretMetadataDto) {
        return ResultData.ok(await this.secrets.updateMetadata(req.user, name, key, dto));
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

    // ── 通用密钥绑定（secret-field-bindings）：绑定权限与读取权限分离，路由永不返回值 ──

    /** 某资源当前的绑定（元数据），供密钥字段回显。 */
    @Get("bindings")
    @Perm("platform:secrets:bind")
    async listBindings(@Req() req: any, @Query() query: ListBindingsQueryDto) {
        return ResultData.ok(await this.secrets.listBindings(req.user, { type: query.ownerType, id: query.ownerId }, query.env));
    }

    /** 当前环境可绑定的密钥：共享密钥 + 本资源专用密钥，只返回元数据。 */
    @Get("bindings/options")
    @Perm("platform:secrets:bind")
    async bindingOptions(@Req() req: any, @Query() query: BindingQueryDto) {
        const options = await this.secrets.optionsFor(req.user, { type: query.ownerType, id: query.ownerId }, query.env, { groups: query.groups });
        return ResultData.ok(options);
    }

    /** 绑定已有密钥（`分组/键名`）或输入新值并人工命名。 */
    @Put("bindings")
    @Perm("platform:secrets:bind")
    async bind(@Req() req: any, @Body() dto: BindDto) {
        const selection = bindingSelection(dto);
        return ResultData.ok(await this.secrets.bind(req.user, { type: dto.ownerType, id: dto.ownerId }, dto.field, dto.env, selection, { groups: dto.groups }));
    }

    @Delete("bindings/:ownerType/:ownerId/:field/:env")
    @Perm("platform:secrets:bind")
    async unbind(@Req() req: any, @Param("ownerType") ownerType: string, @Param("ownerId") ownerId: string, @Param("field") field: string, @Param("env") env: string) {
        await this.secrets.unbind(req.user, { type: ownerType, id: ownerId }, field, env);
        return ResultData.ok();
    }

    /** 把资源专用密钥提升为共享；需要 secrets:write。 */
    @Post("groups/:name/secrets/:key/promote")
    @Perm("platform:secrets:write")
    async promoteToShared(@Req() req: any, @Param("name") name: string, @Param("key") key: string) {
        return ResultData.ok(await this.secrets.promoteToShared(req.user, name, key));
    }
}

/** 请求体 → 绑定选择：`ref` 或（`value` + `group` + `key`），二者互斥；新值必须命名。 */
function bindingSelection(dto: BindDto): { ref: string } | { value: string; group: string; key: string; label?: string } {
    if ((dto.ref === undefined) === (dto.value === undefined)) throw new BadRequestException("INVALID_SECRET_SELECTION");
    if (dto.ref !== undefined) return { ref: dto.ref };
    if (!dto.group || !dto.key) throw new BadRequestException("SECRET_NAME_REQUIRED");
    return { value: dto.value!, group: dto.group, key: dto.key, ...(dto.label !== undefined ? { label: dto.label } : {}) };
}
