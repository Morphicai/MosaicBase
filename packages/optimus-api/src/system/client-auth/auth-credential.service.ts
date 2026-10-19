import { databaseTransaction } from "../../shared/database/transaction";
import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { InjectRepository } from "@nestjs/typeorm";
import { randomUUID } from "crypto";
import { EntityManager, Repository } from "typeorm";
import { OperationLogService } from "../../shared/services/operation-log.service";
import { AuthCredentialEntity } from "./entities/auth-credential.entity";
import { AuthConnectionEntity } from "./entities/auth-connection.entity";
import { AuthProviderIntegrationEntity } from "./onboarding/auth-provider-integration.entity";
import { AuthSecretCipher, isSecretPayload, readAuthSecretEncryptionKey } from "./auth-secret-cipher";

export interface AuthCredentialMetadata {
    credentialRef: string;
    version: number;
    keyVersion: number;
    createdAt: Date;
    rotatedAt: Date | null;
}

export interface AuthCredentialMutation {
    action: "create" | "rotate";
    metadata: AuthCredentialMetadata;
}

/**
 * Auth Connection 的唯一 Secret 访问入口。
 *
 * `resolve()` 仅供后续 Provider Runtime 注入使用；Controller 永远只调用返回 metadata
 * 的方法。审计事件也只记录 ref/version，绝不传入 payload。
 */
@Injectable()
export class AuthCredentialService {
    private cipher?: AuthSecretCipher;

    constructor(
        @InjectRepository(AuthCredentialEntity)
        private readonly credentials: Repository<AuthCredentialEntity>,
        private readonly config: ConfigService,
        private readonly operationLogs: OperationLogService,
    ) {}

    async create(payload: unknown, actorId?: string): Promise<AuthCredentialMetadata> {
        const mutation = await databaseTransaction(this.credentials.manager, (manager) => this.storeForConnection(manager, null, payload, actorId));
        await this.recordMutation(mutation, actorId);
        return mutation.metadata;
    }

    async rotate(credentialRef: string, payload: unknown, actorId?: string): Promise<AuthCredentialMetadata> {
        const mutation = await databaseTransaction(this.credentials.manager, (manager) => this.storeForConnection(manager, credentialRef, payload, actorId));
        await this.recordMutation(mutation, actorId);
        return mutation.metadata;
    }

    /** The caller may include its Connection row in this same TypeORM transaction. */
    async storeForConnection(manager: EntityManager, credentialRef: string | null, payload: unknown, actorId?: string): Promise<AuthCredentialMutation> {
        const normalized = this.assertPayload(payload);
        const encrypted = this.getCipher().encrypt(normalized);
        const repository = manager.getRepository(AuthCredentialEntity);
        const active = credentialRef ? await repository.findOne({ where: { credentialRef, isActive: true } }) : null;
        if (credentialRef && !active) throw new NotFoundException("Auth credential not found");
        if (active) {
            active.isActive = false;
            active.rotatedAt = new Date();
            active.rotatedBy = actorId ?? null;
            await repository.save(active);
        }
        const next = await repository.save(repository.create({
            credentialRef: credentialRef || `authcred_${randomUUID()}`,
            version: active ? active.version + 1 : 1,
            keyVersion: active?.keyVersion ?? 1,
            isActive: true,
            rotatedBy: actorId ?? null,
            rotatedAt: null,
            ...encrypted,
        }));
        return { action: active ? "rotate" : "create", metadata: toMetadata(next) };
    }

    async recordMutation(mutation: AuthCredentialMutation, actorId?: string): Promise<void> {
        await this.audit(mutation.action, mutation.metadata, actorId);
    }

    async getMetadata(credentialRef: string): Promise<AuthCredentialMetadata> {
        const active = await this.credentials.findOne({ where: { credentialRef, isActive: true } });
        if (!active) throw new NotFoundException("Auth credential not found");
        return toMetadata(active);
    }

    async listMetadata(): Promise<AuthCredentialMetadata[]> {
        const active = await this.credentials.find({ where: { isActive: true } });
        return active.map(toMetadata).sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime());
    }

    async resolve(credentialRef: string): Promise<Record<string, string>> {
        const active = await this.credentials.findOne({ where: { credentialRef, isActive: true } });
        if (!active) throw new NotFoundException("Auth credential not found");
        return this.getCipher().decrypt(active);
    }

    /** Called inside source deletion's transaction, after removing its refs. */
    async removeUnreferenced(manager: EntityManager, refs: Array<string | null>): Promise<number> {
        let removed = 0;
        for (const credentialRef of new Set(refs.filter((ref): ref is string => !!ref))) {
            const integrations = await manager.getRepository(AuthProviderIntegrationEntity).count({ where: [{ credentialRef }, { provisioningCredentialRef: credentialRef }] });
            const connections = await manager.getRepository(AuthConnectionEntity).count({ where: { credentialRef } });
            if (integrations || connections) continue;
            const result = await manager.getRepository(AuthCredentialEntity).delete({ credentialRef });
            if (result.affected) removed++;
        }
        return removed;
    }

    private assertPayload(payload: unknown): Record<string, string> {
        if (!isSecretPayload(payload)) {
            throw new BadRequestException("credential payload must be a non-empty string map with safe key names");
        }
        return payload;
    }

    private async audit(action: "create" | "rotate", row: Pick<AuthCredentialEntity, "credentialRef" | "version" | "keyVersion">, actorId?: string): Promise<void> {
        await this.operationLogs.createLog({
            module: "auth-credential",
            action,
            description: `Auth credential ${action}: ${row.credentialRef} v${row.version}`,
            userId: actorId,
            afterData: { credentialRef: row.credentialRef, version: row.version, keyVersion: row.keyVersion },
        });
    }

    /**
     * 没有 Connection Secret 的旧部署不该因这个可选能力无法启动；但一旦有人尝试
     * 写入或读取 Auth Secret，缺少独立服务端 key 必须立即拒绝，绝不能回退默认值。
     */
    private getCipher(): AuthSecretCipher {
        if (!this.cipher) {
            this.cipher = new AuthSecretCipher(
                readAuthSecretEncryptionKey(this.config.get<string>("AUTH_SECRET_ENCRYPTION_KEY")),
            );
        }
        return this.cipher;
    }
}

function toMetadata(row: AuthCredentialEntity): AuthCredentialMetadata {
    return {
        credentialRef: row.credentialRef,
        version: row.version,
        keyVersion: row.keyVersion,
        createdAt: row.createdAt,
        rotatedAt: row.rotatedAt,
    };
}
