import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { OssController } from "./oss.controller";
import { FileProxyController } from "./file-proxy.controller";
import { ChunkUploadModule } from "./chunk-upload.module";
import { OssService } from "./oss.service";
import { OssEntity } from "./oss.entity";
import { STORAGE_ENTITIES } from "./storage.entity";
import { StorageTransactions } from "./storage-transaction.service";
import { StorageCredentialService } from "./storage-credential.service";
import { StorageRegistry } from "./storage-registry.service";
import { StorageConfigurationService } from "./storage-configuration.service";
import { StorageOperationService } from "./storage-operation.service";
import { FileCatalog } from "./file-catalog.service";
import { FileService } from "./file.service";
import { StorageInventoryService } from "./storage-inventory.service";
import { StorageController } from "./storage.controller";
import { ArticleVersionEntity } from "../article-version/entities/article-version.entity";
import { SiteEntity } from "../site/site.entity";
import { ContentEngineModule } from "../content-engine/content-engine.module";
import { mediaDatabaseProviders } from "./media-database";

@Module({
    imports: [ChunkUploadModule, ContentEngineModule, TypeOrmModule.forFeature([OssEntity, ...STORAGE_ENTITIES, ArticleVersionEntity, SiteEntity])],
    providers: [...mediaDatabaseProviders, OssService, StorageTransactions, StorageCredentialService, StorageRegistry, StorageConfigurationService, StorageOperationService, StorageInventoryService, FileCatalog, FileService],
    controllers: [OssController, FileProxyController, StorageController],
    exports: [StorageTransactions, FileCatalog, FileService, StorageConfigurationService, StorageInventoryService, StorageOperationService],
})
export class OssModule {}
