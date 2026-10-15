import { Module } from "@nestjs/common";
import { ChunkUploadService } from "./chunk-upload.service";

@Module({ providers: [ChunkUploadService], exports: [ChunkUploadService] })
export class ChunkUploadModule {}
