import {
    Controller,
    Query,
    Get,
    Param,
    Put,
    Body,
    Post,
    UseInterceptors,
    UploadedFile,
    HttpCode,
    Req,
    Delete,
    BadRequestException,
} from "@nestjs/common";
import { ApiTags, ApiOperation, ApiBearerAuth, ApiBody, ApiConsumes, ApiQuery, ApiExtraModels } from "@nestjs/swagger";
import { FileInterceptor } from "@nestjs/platform-express";

import { UserService } from "./user.service";
import { UserEntity } from "./user.entity";
import { CurrentAdminDto } from "./dto/current-admin.dto";
import { UpdateOwnProfileDto } from "./dto/update-own-profile.dto";

import { ResultData } from "../../shared/utils/result";
import { ApiResult } from "../../shared/decorators/api-result.decorator";
import { OperationLog } from "../../shared/decorators/operation-log.decorator";
import { OperationLogInterceptor } from "../../shared/interceptors/operation-log.interceptor";

import { FindUserListDto } from "./dto/find-user-list.dto";
import { UpdateUserDto } from "./dto/update-user.dto";
import { CreateOrUpdateRoleUsersDto } from "./dto/createupdate-role-users.dto";
import { UpdateStatusDto } from "./dto/update-status.dto";
import { UpdateSuperAdminDto } from "./dto/update-super-admin.dto";
import { Perm, PermResource, AllowNoPerm } from "../../shared/decorators/perm.decorator";
import { RequireSuperAdmin } from "../../shared/decorators/super-admin.decorator";

@ApiTags("用户账号相关")
@ApiBearerAuth()
@ApiExtraModels(ResultData, UserEntity, CurrentAdminDto)
@PermResource("platform:user")
@Controller("user")
@UseInterceptors(OperationLogInterceptor)
export class UserController {
    constructor(private readonly userService: UserService) {}

    @Put("me")
    @AllowNoPerm()
    @ApiOperation({ summary: "更新当前管理员自己的联系资料" })
    async updateMe(@Body() input: UpdateOwnProfileDto, @Req() req): Promise<ResultData> {
        if (Object.keys(req.body || {}).some(key => !["fullName", "email", "phoneNum"].includes(key))) throw new BadRequestException("Profile fields are invalid");
        return this.userService.updateOwnProfile(String(req.user.id), input);
    }

    @Get("me")
    @AllowNoPerm()
    @ApiOperation({ summary: "当前管理员自己的资料" })
    @ApiResult(CurrentAdminDto)
    async me(@Req() req): Promise<ResultData> {
        const actor = req.user;
        return ResultData.ok({
            id: String(actor.id),
            account: actor.account,
            fullName: actor.fullName || "",
            email: actor.email || "",
            phoneNum: actor.phoneNum || "",
            avatar: actor.avatar || "",
            type: actor.type,
            perms: Array.isArray(actor.perms) ? actor.perms.filter((value) => typeof value === "string") : [],
        } as CurrentAdminDto);
    }

    @Get("list")
    @ApiOperation({ summary: "查询用户列表" })
    @ApiResult(UserEntity, true, true)
    findList(@Query() dto: FindUserListDto): Promise<ResultData> {
        return this.userService.findList(dto);
    }

    @Get("one/info")
    @ApiOperation({ summary: "根据id查询用户信息" })
    @ApiQuery({ name: "id" })
    @ApiResult(UserEntity)
    async findOne(@Query("id") id: string, @Req() req): Promise<ResultData> {
        return await this.userService.findOne(id || req.user.id);
    }

    @Delete(":id")
    @ApiOperation({ summary: "虚拟删除" })
    @ApiResult()
    @OperationLog({
        module: "user",
        action: "delete",
        description: "删除用户 {id}",
    })
    delete(@Param("id") userId: string, @Req() req): Promise<ResultData> {
        return this.userService.delete(userId, req.user);
    }

    @Get(":id/role")
    @ApiOperation({ summary: "查询用户角色id集合" })
    @ApiResult(Number, true)
    async findUserRole(@Param("id") id: string): Promise<ResultData> {
        return await this.userService.findUserRole(id);
    }

    @Post("role/update")
    @ApiOperation({ summary: "角色添加/取消关联用户" })
    @ApiResult()
    @OperationLog({
        module: "user",
        action: "update_role",
        description: "更新用户角色关联",
    })
    async createOrCancelUserRole(@Body() dto: CreateOrUpdateRoleUsersDto, @Req() req): Promise<ResultData> {
        return await this.userService.createOrCancelUserRole(dto.userIds, dto.roleId, dto.type, req.user);
    }

    /**
     * 超管专属：提升 / 降级超级管理员。
     *
     * `@RequireSuperAdmin()` 在守卫里比码校验更早生效——非 `type=0` 一律 403，
     * 持 `platform:user:*` 也进不来。所以这个端点**不消费权限码**，
     * 两个扫描器都为它单列一类（`superadmin`），不然它会被类级
     * `@PermResource("platform:user")` 推导成 `platform:user:write`，
     * 基线就会声称普通管理员能进。
     */
    @Put(":id/super-admin")
    @RequireSuperAdmin()
    @ApiOperation({ summary: "提升/降级超级管理员（仅超管）" })
    @ApiResult()
    @OperationLog({
        module: "user",
        action: "update_super_admin",
        description: "调整超级管理员 {id}",
    })
    async updateSuperAdmin(
        @Param("id") id: string,
        @Body() dto: UpdateSuperAdminDto,
        @Req() req,
    ): Promise<ResultData> {
        return await this.userService.updateSuperAdmin(id, dto.isSuperAdmin, req.user);
    }

    @Put()
    @ApiOperation({ summary: "更新用户信息" })
    @ApiResult()
    @OperationLog({
        module: "user",
        action: "update",
        description: "更新用户信息 {id}",
    })
    async update(@Body() dto: UpdateUserDto, @Req() req): Promise<ResultData> {
        return await this.userService.update(dto, req.user);
    }

    @Put("/status/change")
    @ApiOperation({ summary: "更改用户可用状态" })
    @ApiResult()
    @OperationLog({
        module: "user",
        action: "change_status",
        description: "更改用户状态 {id}",
    })
    async updateStatus(@Body() dto: UpdateStatusDto, @Req() req): Promise<ResultData> {
        return await this.userService.updateStatus(dto.id, dto.status, req.user.id);
    }

    @Put("/password/reset/:userId")
    @ApiOperation({ summary: "重置用户密码" })
    @ApiResult()
    @OperationLog({
        module: "user",
        action: "reset_password",
        description: "重置用户密码 {userId}",
        recordResponse: false,
    })
    async resetPassword(@Param("userId") userId: string, @Req() req): Promise<ResultData> {
        return await this.userService.resetPassword(userId, req.user);
    }

    @Post("/import")
    @ApiOperation({ summary: "excel 批量导入用户" })
    @ApiConsumes("multipart/form-data")
    @ApiBody({
        schema: {
            type: "object",
            properties: {
                file: {
                    type: "string",
                    format: "binary",
                },
            },
        },
    })
    @HttpCode(200)
    @UseInterceptors(FileInterceptor("file", { limits: { fileSize: 5 * 1024 * 1024, files: 1 } }))
    @ApiResult(UserEntity, true)
    @OperationLog({
        module: "user",
        action: "import",
        description: "批量导入用户",
        recordResponse: false,
    })
    async importUsers(@UploadedFile() file: Express.Multer.File): Promise<ResultData> {
        return await this.userService.importUsers(file);
    }
}
