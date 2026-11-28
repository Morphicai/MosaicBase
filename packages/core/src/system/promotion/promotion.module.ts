import { Module } from "@nestjs/common";
import { MetadataModule } from "../metadata/metadata.module";
import { ContentEngineModule } from "../content-engine/content-engine.module";
import { OssModule } from "../oss/oss.module";
import { SiteModule } from "../site/site.module";
import { PromotionController, PublicPromotionController } from "./promotion.controller";
import { PromotionService } from "./promotion.service";

@Module({
    imports: [ContentEngineModule, OssModule, SiteModule, MetadataModule],
    controllers: [PromotionController, PublicPromotionController],
    providers: [PromotionService],
    exports: [PromotionService],
})
export class PromotionModule {}
