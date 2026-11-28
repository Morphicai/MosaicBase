import { Controller, Get, Post, Put, Param, Delete, Body, Query, Req, UseInterceptors } from "@nestjs/common";
import { ApiTags, ApiOperation, ApiExtraModels, ApiBearerAuth } from "@nestjs/swagger";

import { ResultData } from "../../shared/utils/result";
import { ApiResult } from "../../shared/decorators/api-result.decorator";
import { OperationLog } from "../../shared/decorators/operation-log.decorator";
import { OperationLogInterceptor } from "../../shared/interceptors/operation-log.interceptor";

import { RoleService } from "./role.service";
import { RoleEntity } from "./entities/role.entity";
import { CreateRoleDto } from "./dto/create-role.dto";
import { UpdateRoleDto } from "./dto/update-role.dto";
import { UpdateRolePermsDto } from "./dto/update-role-perms.dto";
import { CreateRoleLeadersDto } from "./dto/create-role-leaders.dto";
import { RemoveRoleLeadersDto } from "./dto/remove-role-leaders.dto";
import { FindRoleListDto } from "./dto/find-role-list.dto";
import { Perm, PermResource } from "../../shared/decorators/perm.decorator";

@ApiTags("角色模块")
@ApiExtraModels(RoleEntity)
@ApiBearerAuth()
@PermResource("platform:role")
@Controller("role")
@UseInterceptors(OperationLogInterceptor)
export class RoleController {
    constructor(private readonly roleService: RoleService) {}

    @Get("list")
    @ApiOperation({ summary: "查询 role 列表" })
    @ApiResult(RoleEntity, true, true)
    async findList(@Query() search: FindRoleListDto): Promise<ResultData> {
        return await this.roleService.findList(search);
    }

    @Get("one/:id/perms")
    @ApiOperation({ summary: "查询单个角色详情及权限菜单" })
    @ApiResult(RoleEntity)
    async findOne(@Param("id") id: string): Promise<ResultData> {
        return await this.roleService.findOnePerm(id);
    }

    // 门与 PUT :id/perms 同一个码——能打开授权界面看清单,与能保存,
    // 是同一件事的两半,不该有人只被授予其中一半
    @Get("grantable-catalog")
    @Perm("platform:permission:write")
    @ApiOperation({ summary: "授权界面数据源:平台目录 + 各子应用 manifest 汇总" })
    @ApiResult()
    async grantableCatalog(): Promise<ResultData> {
        return ResultData.ok(await this.roleService.grantableCatalog());
    }

    @Post()
    @ApiOperation({ summary: "创建角色" })
    @ApiResult(RoleEntity)
    @OperationLog({
        module: "role",
        action: "create",
        description: "创建角色",
    })
    async create(@Body() dto: CreateRoleDto): Promise<ResultData> {
        return await this.roleService.create(dto);
    }

    @Put()
    @ApiOperation({ summary: "更新角色" })
    @ApiResult()
    @OperationLog({
        module: "role",
        action: "update",
        description: "更新角色 {id}",
    })
    async update(@Body() dto: UpdateRoleDto): Promise<ResultData> {
        return await this.roleService.update(dto);
    }

    /**
     * 配权限是独立能力：`platform:permission:write`，不是 `platform:role:write`。
     *
     * 拆成独立端点而非按请求体分叉——守卫拿不到 body，一个端点也只能对应一个码，
     * 可达性基线正是按「端点 → 所需码」建立的。
     */
    @Put(":id/perms")
    @Perm("platform:permission:write")
    @ApiOperation({ summary: "配置角色权限（覆盖式）" })
    @ApiResult()
    @OperationLog({
        module: "role",
        action: "update_perms",
        description: "配置角色权限 {id}",
    })
    async updatePerms(
        @Param("id") id: string,
        @Body() dto: UpdateRolePermsDto,
        @Req() req,
    ): Promise<ResultData> {
        return await this.roleService.updatePerms(id, dto.menuCodes, req.user);
    }

    @Delete(":id")
    @ApiOperation({ summary: "删除角色" })
    @ApiResult()
    @OperationLog({
        module: "role",
        action: "delete",
        description: "删除角色 {id}",
    })
    async delete(@Param("id") id: string): Promise<ResultData> {
        return await this.roleService.delete(id);
    }

    @Get("leaders/:roleId")
    @ApiOperation({ summary: "查询单个角色的负责人" })
    @ApiResult(RoleEntity)
    findAllLeadersByRoleId(@Param("roleId") roleId: string): Promise<ResultData> {
        return this.roleService.findAllLeadersByRoleId(roleId);
    }

    @Post("createRoleLeaders")
    @ApiOperation({ summary: "为角色设置负责人，允许有多个负责人" })
    @ApiResult(RoleEntity)
    @OperationLog({
        module: "role",
        action: "set_leaders",
        description: "设置角色负责人",
    })
    createRoleLeaders(@Body() dto: CreateRoleLeadersDto): Promise<ResultData> {
        return this.roleService.createRoleLeaders(dto);
    }

    @Post("removeRoleLeaders")
    @ApiOperation({ summary: "移除角色负责人" })
    @ApiResult(RoleEntity)
    @OperationLog({
        module: "role",
        action: "remove_leaders",
        description: "移除角色负责人",
    })
    removeRoleLeaders(@Body() dto: RemoveRoleLeadersDto): Promise<ResultData> {
        return this.roleService.removeRoleLeaders(dto);
    }
}
