import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { PermModule } from "../perm/perm.module";
import { SecretsController } from "./secrets.controller";
import { SecretsService } from "./secrets.service";
import { CommerceSandboxSecretService } from "./commerce-sandbox-secret.service";
import { SecretGroupEntity } from "./entities/secret-group.entity";
import { SecretEntity } from "./entities/secret.entity";
import { SecretValueEntity } from "./entities/secret-value.entity";
import { SecretEnvironmentEntity } from "./entities/secret-environment.entity";
import { SecretBindingEntity } from "./entities/secret-binding.entity";

@Module({
    imports: [TypeOrmModule.forFeature([SecretGroupEntity, SecretEntity, SecretValueEntity, SecretEnvironmentEntity, SecretBindingEntity]), PermModule],
    providers: [SecretsService, CommerceSandboxSecretService],
    controllers: [SecretsController],
    exports: [SecretsService],
})
export class SecretsModule {}
