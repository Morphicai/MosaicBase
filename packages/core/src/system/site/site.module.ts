import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { SiteEntity } from "./site.entity";
import { SiteService } from "./site.service";
import { PublicSiteController, SiteController } from "./site.controller";
import { PublicLocaleController } from "./public-locale.controller";
import { OssModule } from "../oss/oss.module";
import { ContentEngineModule } from "../content-engine/content-engine.module";
@Module({
    imports: [TypeOrmModule.forFeature([SiteEntity]), OssModule, ContentEngineModule],
    providers: [SiteService],
    controllers: [SiteController, PublicSiteController, PublicLocaleController],
    exports: [SiteService],
})
export class SiteModule {}
