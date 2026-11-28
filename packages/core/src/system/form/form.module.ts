import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";

import { FormSchemaEntity } from "./entities/form-schema.entity";
import { FormEntryEntity } from "./entities/form-entry.entity";
import { FormService } from "./form.service";
import { FormController } from "./form.controller";
import { PublicFormController } from "./public-form.controller";
import { AiModule } from "../ai/ai.module";
import { ContentEngineModule } from "../content-engine/content-engine.module";
import { SiteModule } from "../site/site.module";
import { FormContentService } from "./form-content.service";
import { MetadataModule } from "../metadata/metadata.module";

@Module({
    imports: [TypeOrmModule.forFeature([FormSchemaEntity, FormEntryEntity]), AiModule, ContentEngineModule, SiteModule, MetadataModule],
    controllers: [FormController, PublicFormController],
    providers: [FormService, FormContentService],
})
export class FormModule {}
