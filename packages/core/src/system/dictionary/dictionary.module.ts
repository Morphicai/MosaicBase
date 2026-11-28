import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { DictionaryEntity } from "./entities/dictionary.entity";
import { DictionaryCollectionEntity } from "./entities/dictionary-collection.entity";
import { DictionaryService } from "./dictionary.service";
import { DictionaryCollectionService } from "./dictionary-collection.service";
import { DictionaryController } from "./dictionary.controller";
import { DictionaryCollectionController } from "./dictionary-collection.controller";
import { PublicDictionaryController } from "./public-dictionary.controller";
import { PublicDynamicContentController } from "./public-dynamic-content.controller";
import { UserDictionaryController } from "./user-dictionary.controller";
import { PayloadHomeCopyController } from "./payload-home-copy.controller";
import { PayloadHomeCopy } from "./payload-home-copy";
import { ContentEngineModule } from "../content-engine/content-engine.module";
import { SiteModule } from "../site/site.module";
import { OssModule } from "../oss/oss.module";
import { MetadataModule } from "../metadata/metadata.module";

@Module({
    imports: [TypeOrmModule.forFeature([DictionaryEntity, DictionaryCollectionEntity]), ContentEngineModule, SiteModule, OssModule, MetadataModule],
    controllers: [
        DictionaryController,
        DictionaryCollectionController,
        PublicDictionaryController,
        PublicDynamicContentController,
        UserDictionaryController,
        PayloadHomeCopyController,
    ],
    providers: [DictionaryService, DictionaryCollectionService, PayloadHomeCopy],
    exports: [DictionaryService, DictionaryCollectionService],
})
export class DictionaryModule {}
