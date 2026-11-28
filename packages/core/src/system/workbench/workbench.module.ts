import { Module } from "@nestjs/common";
import { ServiceOpsModule } from "../service-ops/service-ops.module";
import { OssModule } from "../oss/oss.module";
import { SiteModule } from "../site/site.module";
import { WorkbenchController } from "./workbench.controller";
import { WorkbenchService } from "./workbench.service";

/** 工作台:跨模块只读聚合;实体读取走默认连接,探测/manifest/目录/站点配置复用各源模块 */
@Module({
    imports: [ServiceOpsModule, SiteModule, OssModule],
    controllers: [WorkbenchController],
    providers: [WorkbenchService],
})
export class WorkbenchModule {}
