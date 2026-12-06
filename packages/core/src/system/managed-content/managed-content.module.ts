import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { ContentEngineModule } from "../content-engine/content-engine.module";
import { ServiceOpsModule } from "../service-ops/service-ops.module";
import { SiteModule } from "../site/site.module";
import { OssModule } from "../oss/oss.module";
import { MetadataModule } from "../metadata/metadata.module";
import { ManagedContentAppController } from "./managed-content-app.controller";
import { ManagedContentDatabase } from "./managed-content.database";
import { PublicContentController } from "./managed-content-public.controller";
import { ManagedContentSelfController } from "./managed-content-self.controller";
import { ManagedContentService } from "./managed-content.service";
import { ManagedContentSiteController } from "./managed-content-site.controller";
import { ManagedContentWorkspaceController } from "./managed-content-workspace.controller";
import { SystemContentModelController } from "./system-content-model.controller";

@Module({
    imports: [AuthModule, ContentEngineModule, ServiceOpsModule, SiteModule, OssModule, MetadataModule],
    controllers: [
        ManagedContentWorkspaceController,
        ManagedContentSiteController,
        ManagedContentAppController,
        ManagedContentSelfController,
        PublicContentController,
        SystemContentModelController,
    ],
    providers: [ManagedContentDatabase, ManagedContentService],
    exports: [ManagedContentService],
})
export class ManagedContentModule {}
