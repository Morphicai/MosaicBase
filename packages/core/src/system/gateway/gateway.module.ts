import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { ServiceOpsModule } from "../service-ops/service-ops.module";
import { GatewayService } from "./gateway.service";

/** Gateway 只依赖平台服务目录，不依赖任何 L2 业务模块。 */
@Module({
    imports: [AuthModule, ServiceOpsModule],
    providers: [GatewayService],
    exports: [GatewayService],
})
export class GatewayModule {}
