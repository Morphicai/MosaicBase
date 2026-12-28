import { Module } from "@nestjs/common";
import { ClientAuthModule } from "../client-auth/client-auth.module";
import { SiteLoginService, SiteSessionController } from "../site-login/site-login.service";
import { AuthModule } from "../auth/auth.module";
import { ServiceOpsModule } from "../service-ops/service-ops.module";
import { GatewayService } from "./gateway.service";

/** Gateway 只依赖平台服务目录，不依赖任何 L2 业务模块。 */
@Module({
    imports: [AuthModule, ServiceOpsModule, ClientAuthModule],
    controllers: [SiteSessionController],
    providers: [GatewayService, SiteLoginService],
    exports: [GatewayService, SiteLoginService],
})
export class GatewayModule {}
