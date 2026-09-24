import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { InjectRepository } from "@nestjs/typeorm";
import { randomUUID } from "crypto";
import { Repository } from "typeorm";
import { OperationLogService } from "../../shared/services/operation-log.service";
import { AuthCredentialEntity } from "./entities/auth-credential.entity";
import { AuthSecretCipher, isSecretPayload, readAuthSecretEncryptionKey } from "./auth-secret-cipher";

export interface AuthCredentialMetadata {
    credentialRef: string;
    version: number;
    keyVersion: number;
    createdAt: Date;
    rotatedAt: Date | null;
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
        const normalized = this.assertPayload(payload);
        const encrypted = this.getCipher().encrypt(normalized);
        const row = await this.credentials.save(this.credentials.create({
            credentialRef: `authcred_${randomUUID()}`,
            version: 1,
            keyVersion: 1,
            isActive: true,
            rotatedBy: actorId ?? null,
            rotatedAt: null,
            ...encrypted,
        }));
        await this.audit("create", row, actorId);
        return toMetadata(row);
    }

    async rotate(credentialRef: string, payload: unknown, actorId?: string): Promise<AuthCredentialMetadata> {
        const normalized = this.assertPayload(payload);
        const active = await this.credentials.findOne({ where: { credentialRef, isActive: true } });
        if (!active) throw new NotFoundException("Auth credential not found");

        const encrypted = this.getCipher().encrypt(normalized);
        active.isActive = false;
        active.rotatedAt = new Date();
        active.rotatedBy = actorId ?? null;
        await this.credentials.save(active);

        const next = await this.credentials.save(this.credentials.create({
            credentialRef,
            version: active.version + 1,
            keyVersion: active.keyVersion,
            isActive: true,
            rotatedBy: actorId ?? null,
            rotatedAt: null,
            ...encrypted,
        }));
        await this.audit("rotate", next, actorId);
        return toMetadata(next);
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

    private assertPayload(payload: unknown): Record<string, string> {
        if (!isSecretPayload(payload)) {
            throw new BadRequestException("credential payload must be a non-empty string map with safe key names");
        }
        return payload;
    }

    private async audit(action: "create" | "rotate", row: AuthCredentialEntity, actorId?: string): Promise<void> {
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
