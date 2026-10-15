import { Module } from "@nestjs/common";
import { LargeUploadfileGateway } from "./large-uploadfile.gateway";
import { UserModule } from "../user/user.module";
import { PermModule } from "../perm/perm.module";
import { ChunkUploadModule } from "../oss/chunk-upload.module";

@Module({
    imports: [UserModule, PermModule, ChunkUploadModule],
    providers: [LargeUploadfileGateway],
})
export class WSModule {}
