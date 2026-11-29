import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { I18nNamespaceState } from "./entities/i18n-namespace-state.entity";
import { I18nEntryEntity } from "./entities/i18n-entry.entity";
import { I18nService } from "./i18n.service";
import { I18nController } from "./i18n.controller";
import { PublicI18nController } from "./public-i18n.controller";
import { ContentEngineModule } from "../content-engine/content-engine.module";
import { MetadataModule } from "../metadata/metadata.module";
import { SiteModule } from "../site/site.module";
import { PublicTextService } from "./public-text.service";

@Module({
    imports: [TypeOrmModule.forFeature([I18nEntryEntity, I18nNamespaceState]), ContentEngineModule, MetadataModule, SiteModule],
    controllers: [I18nController, PublicI18nController],
    providers: [I18nService, PublicTextService],
    exports: [PublicTextService],
})
export class I18nModule {}
