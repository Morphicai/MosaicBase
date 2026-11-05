import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { PermModule } from "../perm/perm.module";
import { SecretsController } from "./secrets.controller";
import { SecretsService } from "./secrets.service";
import { SecretGroupEntity } from "./entities/secret-group.entity";
import { SecretEntity } from "./entities/secret.entity";
import { SecretValueEntity } from "./entities/secret-value.entity";

@Module({
    imports: [TypeOrmModule.forFeature([SecretGroupEntity, SecretEntity, SecretValueEntity]), PermModule],
    providers: [SecretsService],
    controllers: [SecretsController],
    exports: [SecretsService],
})
export class SecretsModule {}
