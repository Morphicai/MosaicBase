import { Body, Controller, ForbiddenException, NotFoundException, Param, Post, Req } from "@nestjs/common";
import { AllowNoPerm } from "../../shared/decorators/perm.decorator";
import { ResultData } from "../../shared/utils/result";
import { ServiceRegistryService } from "../service-ops/service-registry.service";
import { UserService } from "../user/user.service";
import { canOpenEmbed } from "./embed-permissions";
/** Entry-specific authorization follows the service directory, not a fixed page permission. */
@Controller("auth/embed")
export class EmbedSessionController {
    constructor(private readonly registry: ServiceRegistryService, private readonly users: UserService) {}
    @Post(":key/session")
    @AllowNoPerm()
    async session(@Param("key") key: string, @Req() request: any, @Body() body?: { mode?: "esmapp" }): Promise<ResultData> {
        const entry = await this.registry.getRawByKey(key);
        if (!entry) throw new NotFoundException("嵌入服务不存在");
        if (!canOpenEmbed(entry, request.user)) throw new ForbiddenException("没有该服务入口权限");
        const target = await this.registry.resolveGatewayTarget(entry.scope, "admin");
        if (!target) throw new NotFoundException("服务路由不可用");
        let adminEsmAppId: string | undefined;
        if (body?.mode === "esmapp") {
            const approved = await this.registry.approvedAdminEsmApp(entry, target);
            if (!approved) throw new ForbiddenException("APPLICATION_ESMAPP_APPROVAL_REQUIRED");
            adminEsmAppId = approved.appId;
        }
        const embed = { ownerKey: key, scope: entry.scope, serviceKey: target.serviceKey,
            ...(adminEsmAppId && { esmAppRevision: entry.configurationRevision }) };
        const user = request.user;
        const credential = await this.users.mintEmbedToken(request.adminSession, embed);
        return ResultData.ok({
            ...credential,
            entry: { key, scope: entry.scope, trustLevel: entry.trustLevel, url: `/admin/${entry.scope}/`, ...(adminEsmAppId && { adminEsmAppId }) },
            user: { id: String(user.id), account: user.account, fullName: user.fullName },
            perms: Array.isArray(user.perms) ? user.perms : [],
        });
    }
}
