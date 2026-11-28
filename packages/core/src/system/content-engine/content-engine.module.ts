import { Module } from "@nestjs/common";
import { ContentEngine } from "./content-engine.service";

@Module({ providers: [ContentEngine], exports: [ContentEngine] })
export class ContentEngineModule {}
