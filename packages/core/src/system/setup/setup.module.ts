import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { SetupController } from "./setup.controller";
import { SetupService } from "./setup.service";
import { DatabaseInitializerModule } from "../../shared/database/database-initializer.module";
import { InitializationModule } from "../../shared/guards/initialization.module";
import { UserEntity } from "../user/user.entity";
import { RoleEntity } from "../role/entities/role.entity";
import { UserRoleEntity } from "../user/user-role.entity";
import { ServiceOpsModule } from "../service-ops/service-ops.module";
import { ContentEngineModule } from "../content-engine/content-engine.module";
import { SiteModule } from "../site/site.module";
import { CategoryModule } from "../category/category.module";
import { ContentInstallationService } from "./content-installation.service";

@Module({
    imports: [
        TypeOrmModule.forFeature([UserEntity, RoleEntity, UserRoleEntity]),
        DatabaseInitializerModule,
        InitializationModule, // 导入初始化守卫模块以使用 InitializationGuard
        // onboard 阶段 best-effort 触发(design.md 决策 8):需要
        // ServiceRegistryService/ServiceManifestService/
        // ServiceInstallReconcilerService 三个 provider,不产生反向依赖
        // (ServiceOpsModule 不导入 SetupModule,无循环依赖)
        ServiceOpsModule,
        ContentEngineModule,
        SiteModule,
        CategoryModule,
    ],
    controllers: [SetupController],
    providers: [SetupService, ContentInstallationService],
    exports: [SetupService],
})
export class SetupModule {}
