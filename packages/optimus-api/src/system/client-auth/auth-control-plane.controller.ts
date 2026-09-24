import { Body, Controller, Get, Param, Post, Req, UseInterceptors } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { OperationLog } from "../../shared/decorators/operation-log.decorator";
import { OperationLogInterceptor } from "../../shared/interceptors/operation-log.interceptor";
import { RequireSuperAdmin } from "../../shared/decorators/super-admin.decorator";
import { ResultData } from "../../shared/utils/result";
import { AuthControlPlaneService } from "./auth-control-plane.service";
import { BindAuthConnectionDto, CreateAuthConnectionDto, CreateAuthRealmDto, SetAuthConnectionStatusDto, UpdateAuthRealmDto } from "./dto/auth-control.dto";

@ApiTags("Auth 控制面")
@ApiBearerAuth()
@RequireSuperAdmin()
@UseInterceptors(OperationLogInterceptor)
@Controller("auth/control")
export class AuthControlPlaneController {
    constructor(private readonly control: AuthControlPlaneService) {}

    @Post("connections")
    @OperationLog({ module: "auth-control", action: "create_connection", description: "创建 Auth Connection" })
    @ApiOperation({ summary: "创建 Auth Connection（仅超管）" })
    async createConnection(@Body() dto: CreateAuthConnectionDto, @Req() req: any): Promise<ResultData> {
        return ResultData.ok(await this.control.createConnection(dto, String(req.user?.id ?? "")));
    }

    @Post("realms")
    @OperationLog({ module: "auth-control", action: "create_realm", description: "创建 Auth Realm" })
    @ApiOperation({ summary: "创建 Auth Realm（仅超管）" })
    async createRealm(@Body() dto: CreateAuthRealmDto, @Req() req: any): Promise<ResultData> {
        return ResultData.ok(await this.control.createRealm(dto, String(req.user?.id ?? "")));
    }

    @Post("realms/:realmKey")
    @OperationLog({ module: "auth-control", action: "update_realm", description: "更新 Auth Realm" })
    @ApiOperation({ summary: "更新 Auth Realm 的安全运行配置（仅超管）" })
    async updateRealm(@Param("realmKey") realmKey: string, @Body() dto: UpdateAuthRealmDto, @Req() req: any): Promise<ResultData> {
        return ResultData.ok(await this.control.updateRealm(realmKey, dto, String(req.user?.id ?? "")));
    }

    @Post("realms/:realmKey/connections")
    @OperationLog({ module: "auth-control", action: "bind_connection", description: "绑定 Auth Connection 到 Realm" })
    @ApiOperation({ summary: "绑定 Auth Connection 到 Realm（仅超管）" })
    async bindConnection(@Param("realmKey") realmKey: string, @Body() dto: BindAuthConnectionDto, @Req() req: any): Promise<ResultData> {
        return ResultData.ok(await this.control.bindConnection(realmKey, dto, String(req.user?.id ?? "")));
    }

    @Post("connections/:connectionKey/status")
    @OperationLog({ module: "auth-control", action: "set_connection_status", description: "变更 Auth Connection 状态" })
    @ApiOperation({ summary: "启停 Auth Connection；停用会撤销其 session（仅超管）" })
    async setConnectionStatus(@Param("connectionKey") connectionKey: string, @Body() dto: SetAuthConnectionStatusDto, @Req() req: any): Promise<ResultData> {
        return ResultData.ok(await this.control.setConnectionStatus(connectionKey, dto.enabled, String(req.user?.id ?? "")));
    }

    @Get("summary")
    @ApiOperation({ summary: "读取 Auth Realm/Connection 拓扑摘要（仅超管）" })
    async summary(): Promise<ResultData> {
        return ResultData.ok(await this.control.summary());
    }

    @Get("readiness")
    @ApiOperation({ summary: "读取 Auth 本地/生产基础设施 readiness（仅超管）" })
    async readiness(): Promise<ResultData> {
        return ResultData.ok(this.control.readiness());
    }
}
