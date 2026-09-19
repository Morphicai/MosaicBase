import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { ServiceEventEntity } from "./entities/service-event.entity";
import { ServiceRegistryEntity } from "./service-registry.entity";
import { ServiceManifestHistoryEntity } from "./service-manifest-history.entity";
import { ServiceManifestService } from "./manifest/service-manifest.service";
import { ServiceEventService } from "./service-event.service";
import { ServiceProbeService } from "./service-probe.service";
import { ServiceRegistryService } from "./service-registry.service";
import { ServiceInstallReconcilerService } from "./service-install-reconciler.service";
import { ServiceOpsController } from "./service-ops.controller";
import { PublicZoneRoutesController } from "./public-zone-routes.controller";
import { PublicApiRoutesController } from "./public-api-routes.controller";

/** 服务治理:目录(op_sys_service_registry 专表)是唯一事实源,这里管接入面、探测、事件 */
@Module({
    imports: [
        TypeOrmModule.forFeature([ServiceEventEntity, ServiceRegistryEntity, ServiceManifestHistoryEntity]),
    ],
    controllers: [ServiceOpsController, PublicZoneRoutesController, PublicApiRoutesController],
    providers: [
        ServiceEventService,
        ServiceProbeService,
        ServiceRegistryService,
        ServiceManifestService,
        ServiceInstallReconcilerService,
    ],
    // ServiceManifestService 导出给 RoleModule:授权目录汇总接口(9.1)要读
    // 各子应用声明了什么资源,`listStatus().resources` 正是现成的形状,
    // 不必在 RoleService 里重新解析 manifest 列一遍。
    // ServiceInstallReconcilerService 导出给 SetupModule:onboard 阶段
    // best-effort 触发(design.md 决策 8)需要在 SetupService 里同步调用
    // fetchOne()+reconcileOne() 这条快路径(与 Discovery_Anchor 复用同一实现)。
    exports: [ServiceRegistryService, ServiceManifestService, ServiceInstallReconcilerService],
})
export class ServiceOpsModule {}
