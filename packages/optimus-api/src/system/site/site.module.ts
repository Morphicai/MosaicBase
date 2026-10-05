import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { SiteEntity } from "./site.entity";
import { SiteService } from "./site.service";
import { PublicSiteController, SiteController } from "./site.controller";
import { OssEntity } from "../oss/oss.entity";
@Module({
    imports: [TypeOrmModule.forFeature([SiteEntity, OssEntity])],
    providers: [SiteService],
    controllers: [SiteController, PublicSiteController],
    exports: [SiteService],
})
export class SiteModule {}
