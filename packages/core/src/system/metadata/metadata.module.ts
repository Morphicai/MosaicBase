import { forwardRef, Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { ContentEngineModule } from "../content-engine/content-engine.module";
import { OssModule } from "../oss/oss.module";
import { ServiceOpsModule } from "../service-ops/service-ops.module";
import { SiteModule } from "../site/site.module";
import { AppMetadataController, MetadataController, PublicMetadataController } from "./metadata.controller";
import { MetadataService } from "./metadata.service";

@Module({
    imports: [forwardRef(() => AuthModule), ContentEngineModule, OssModule, SiteModule, ServiceOpsModule],
    controllers: [MetadataController, PublicMetadataController, AppMetadataController],
    providers: [MetadataService],
    exports: [MetadataService],
})
export class MetadataModule {}
