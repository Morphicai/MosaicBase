import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { CategoryService } from "./category.service";
import { CategoryController } from "./category.controller";
import { CategoryEntity } from "./entities/category.entity";
import { ContentEngineModule } from "../content-engine/content-engine.module";
import { CategoryContentStore } from "./category-content.store";
import { MetadataModule } from "../metadata/metadata.module";
import { SiteModule } from "../site/site.module";

@Module({
    imports: [
        TypeOrmModule.forFeature([CategoryEntity]),
        ContentEngineModule,
        MetadataModule,
        SiteModule,
    ],
    controllers: [CategoryController],
    providers: [CategoryService, CategoryContentStore],
    exports: [CategoryService, CategoryContentStore],
})
export class CategoryModule {}
