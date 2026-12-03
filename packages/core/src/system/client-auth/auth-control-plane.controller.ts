import { BadRequestException, Body, Controller, Get, Param, Post, Query, Req, UseInterceptors } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { OperationLog } from "../../shared/decorators/operation-log.decorator";
import { OperationLogInterceptor } from "../../shared/interceptors/operation-log.interceptor";
import { RequireSuperAdmin } from "../../shared/decorators/super-admin.decorator";
import { ResultData } from "../../shared/utils/result";
import { AuthControlPlaneService } from "./auth-control-plane.service";
import { AccountIdentifierClaimService } from "./account-identifier-claim.service";
import { AdminIdentityLinkService } from "./admin-identity-link.service";
import { AdminInvitationService } from "./admin-invitation.service";
import { BindAuthConnectionDto, CreateAdminInvitationDto, CreateAuthApplicationDto, CreateAuthConnectionDto, CreateAuthIdentityDomainDto, CreateAuthRealmDto, RegisterAdminIdentityDto, ReviewAuthIdentifierDisputeDto, SetAuthConnectionStatusDto, UpdateAuthConnectionConfigurationDto, UpdateAuthIdentityDomainLinkPolicyDto, UpdateAuthRealmBindingDto, UpdateAuthRealmDto } from "./dto/auth-control.dto";

@ApiTags("Auth 控制面")
@ApiBearerAuth()
@RequireSuperAdmin()
@UseInterceptors(OperationLogInterceptor)
@Controller("auth/control")
export class AuthControlPlaneController {
    constructor(private readonly control: AuthControlPlaneService, private readonly identifierClaims: AccountIdentifierClaimService, private readonly adminIdentityLinks: AdminIdentityLinkService, private readonly adminInvitationsService: AdminInvitationService) {}

    @Get("identifier-disputes")
    @ApiOperation({ summary: "列出账号标识归属争议审计（仅超管）" })
    async identifierDisputes(): Promise<ResultData> {
        return ResultData.ok(await this.identifierClaims.listDisputes());
    }

    @Post("identifier-disputes/:disputeId/review")
    @OperationLog({ module: "auth-control", action: "review_identifier_dispute", description: "审查账号标识归属争议" })
    @ApiOperation({ summary: "记录争议审查结果，不自动转移标识（仅超管）" })
    async reviewIdentifierDispute(@Param("disputeId") disputeId: string, @Body() dto: ReviewAuthIdentifierDisputeDto, @Req() req: any): Promise<ResultData> {
        return ResultData.ok(await this.identifierClaims.reviewDispute(disputeId, String(req.user?.id ?? ""), dto.decision));
    }

    @Get("applications")
    @ApiOperation({ summary: "列出应用及其 Realm 入口与已发布方式（仅超管）" })
    async listApplications(): Promise<ResultData> {
        return ResultData.ok(await this.control.listApplications());
    }

    @Post("applications")
    @OperationLog({ module: "auth-control", action: "create_application", description: "注册身份消费应用" })
    @ApiOperation({ summary: "注册新应用（能力引用限已注册泳道；仅超管）" })
    async createApplication(@Body() dto: CreateAuthApplicationDto, @Req() req: any): Promise<ResultData> {
        return ResultData.ok(await this.control.createApplication(dto, String(req.user?.id ?? "")));
    }

    @Post("identity-domains")
    @OperationLog({ module: "auth-control", action: "create_identity_domain", description: "创建 Identity Domain" })
    @ApiOperation({ summary: "创建可供 Realm 共享或独立使用的 Identity Domain（仅超管）" })
    async createIdentityDomain(@Body() dto: CreateAuthIdentityDomainDto, @Req() req: any): Promise<ResultData> {
        return ResultData.ok(await this.control.createIdentityDomain(dto, String(req.user?.id ?? "")));
    }

    @Post("identity-domains/:domainKey/link-policy")
    @OperationLog({ module: "auth-control", action: "update_identity_domain_link_policy", description: "更新 Identity Domain 账号关联策略" })
    @ApiOperation({ summary: "配置 Domain 可信邮箱证明和自动关联来源（仅超管）" })
    async updateIdentityDomainLinkPolicy(@Param("domainKey") domainKey: string, @Body() dto: UpdateAuthIdentityDomainLinkPolicyDto, @Req() req: any): Promise<ResultData> {
        return ResultData.ok(await this.control.updateIdentityDomainLinkPolicy(domainKey, dto, String(req.user?.id ?? "")));
    }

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

    @Post("realms/:realmKey/connections/:connectionKey")
    @OperationLog({ module: "auth-control", action: "update_realm_binding", description: "更新 Realm Connection 绑定" })
    @ApiOperation({ summary: "调整 Realm 登录方式排序、启停和默认项（仅超管）" })
    async updateBinding(@Param("realmKey") realmKey: string, @Param("connectionKey") connectionKey: string, @Body() dto: UpdateAuthRealmBindingDto, @Req() req: any): Promise<ResultData> {
        return ResultData.ok(await this.control.updateBinding(realmKey, connectionKey, dto, String(req.user?.id ?? "")));
    }

    @Post("connections/:connectionKey/status")
    @OperationLog({ module: "auth-control", action: "set_connection_status", description: "变更 Auth Connection 状态" })
    @ApiOperation({ summary: "启停 Auth Connection；停用会撤销其 session（仅超管）" })
    async setConnectionStatus(@Param("connectionKey") connectionKey: string, @Body() dto: SetAuthConnectionStatusDto, @Req() req: any): Promise<ResultData> {
        return ResultData.ok(await this.control.setConnectionStatus(connectionKey, dto.enabled, String(req.user?.id ?? ""), dto.sessionAction || "revoke"));
    }

    @Post("connections/:connectionKey/configuration")
    // The service emits an explicit redacted audit event. Never let the
    // generic interceptor copy runtimeSecret from this request body.
    @OperationLog({ module: "auth-control", action: "update_connection_configuration_request", description: "更新 Auth Connection 配置请求", recordParams: false, recordResponse: false })
    @ApiOperation({ summary: "更新公开配置并可选轮换运行时 Secret（仅超管）" })
    async updateConnectionConfiguration(@Param("connectionKey") connectionKey: string, @Body() dto: UpdateAuthConnectionConfigurationDto, @Req() req: any): Promise<ResultData> {
        return ResultData.ok(await this.control.updateConnectionConfiguration(connectionKey, dto, String(req.user?.id ?? "")));
    }

    @Post("connections/:connectionKey/archive")
    @OperationLog({ module: "auth-control", action: "archive_connection", description: "归档 Auth Connection" })
    @ApiOperation({ summary: "归档 Auth Connection；会先停用并撤销会话（仅超管）" })
    async archiveConnection(@Param("connectionKey") connectionKey: string, @Req() req: any): Promise<ResultData> {
        return ResultData.ok(await this.control.archiveConnection(connectionKey, String(req.user?.id ?? "")));
    }

    @Post("connections/:connectionKey/restore")
    @OperationLog({ module: "auth-control", action: "restore_connection", description: "恢复已归档 Auth Connection" })
    @ApiOperation({ summary: "恢复已归档 Connection；保持停用，需另行启用（仅超管）" })
    async restoreConnection(@Param("connectionKey") connectionKey: string, @Req() req: any): Promise<ResultData> {
        return ResultData.ok(await this.control.restoreConnection(connectionKey, String(req.user?.id ?? "")));
    }

    @Get("connections/archived")
    @ApiOperation({ summary: "列出已归档 Auth Connection（仅超管）" })
    async archivedConnections(): Promise<ResultData> {
        return ResultData.ok(await this.control.archivedConnections());
    }

    @Get("connections/test")
    @ApiOperation({ summary: "列出测试 Auth Connection（仅超管）" })
    async testConnections(): Promise<ResultData> {
        return ResultData.ok(await this.control.testConnections());
    }

    @Get("admin-identities")
    @ApiOperation({ summary: "列出管理员账号的外部身份链接（仅超管）" })
    async adminIdentities(@Query("userId") userId: string): Promise<ResultData> {
        if (!/^\d+$/.test(String(userId ?? ""))) throw new BadRequestException("userId must be a numeric user id / userId 必须是数字用户 id");
        return ResultData.ok(await this.adminIdentityLinks.listByUser(userId));
    }

    @Post("admin-identities")
    @OperationLog({ module: "auth-control", action: "register_admin_identity", description: "预绑定管理员身份源标识" })
    @ApiOperation({ summary: "为管理员账号登记身份源标识 issuer+subject（仅超管）" })
    async registerAdminIdentity(@Body() dto: RegisterAdminIdentityDto, @Req() req: any): Promise<ResultData> {
        return ResultData.ok(await this.adminIdentityLinks.register(dto, String(req.user?.id ?? "")));
    }

    @Post("admin-identities/:adminIdentityId/revoke")
    @OperationLog({ module: "auth-control", action: "revoke_admin_identity", description: "解除管理员身份源链接" })
    @ApiOperation({ summary: "解除管理员身份链接；保留审计痕迹（仅超管）" })
    async revokeAdminIdentity(@Param("adminIdentityId") adminIdentityId: string, @Req() req: any): Promise<ResultData> {
        return ResultData.ok(await this.adminIdentityLinks.revoke(adminIdentityId, String(req.user?.id ?? "")));
    }

    @Get("admin-invitations")
    @ApiOperation({ summary: "列出管理端邀请（仅超管；邮箱解密展示本身留审计）" })
    async adminInvitations(): Promise<ResultData> {
        return ResultData.ok(await this.adminInvitationsService.list());
    }

    @Get("invitation-delivery")
    async invitationDelivery(): Promise<ResultData> {
        return ResultData.ok(await this.adminInvitationsService.deliveryMode());
    }

    @Post("invitation-delivery")
    async changeInvitationDelivery(@Body() input: unknown, @Req() req: any): Promise<ResultData> {
        return ResultData.ok(await this.adminInvitationsService.changeDeliveryMode(input, String(req.user?.id ?? "")));
    }

    @Post("admin-invitations")
    @OperationLog({ module: "auth-control", action: "create_admin_invitation", description: "创建管理端邀请", recordParams: false, recordResponse: false })
    @ApiOperation({ summary: "按邮箱创建管理端邀请（仅超管）" })
    async createAdminInvitation(@Body() dto: CreateAdminInvitationDto, @Req() req: any): Promise<ResultData> {
        return ResultData.ok(await this.adminInvitationsService.create(dto, String(req.user?.id ?? "")));
    }

    @Post("admin-invitations/:invitationId/revoke")
    @OperationLog({ module: "auth-control", action: "revoke_admin_invitation", description: "撤销管理端邀请", recordResponse: false })
    @ApiOperation({ summary: "撤销管理端邀请（仅超管）" })
    async revokeAdminInvitation(@Param("invitationId") invitationId: string, @Req() req: any): Promise<ResultData> {
        return ResultData.ok(await this.adminInvitationsService.revoke(invitationId, String(req.user?.id ?? "")));
    }

    @Post("admin-invitations/:invitationId/resend")
    @OperationLog({ module: "auth-control", action: "resend_admin_invitation", description: "重发管理端邀请(token 轮换)", recordResponse: false })
    @ApiOperation({ summary: "重发管理端邀请（仅超管）" })
    async resendAdminInvitation(@Param("invitationId") invitationId: string, @Req() req: any): Promise<ResultData> {
        return ResultData.ok(await this.adminInvitationsService.resend(invitationId, String(req.user?.id ?? "")));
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
