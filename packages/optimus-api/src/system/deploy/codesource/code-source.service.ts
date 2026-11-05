import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { generateKeyPairSync } from "crypto";
import { Repository } from "typeorm";
import { CodeSourceEntity, CodeSourceKind } from "../entities/code-source.entity";
import { SecretsService } from "../../secrets/secrets.service";
import { OperationLogService } from "../../../shared/services/operation-log.service";

/**
 * 代码源接入(openspec code-source-integration)。
 *
 * 四形态:git-url(公开仓零配置)/ git-deploykey(任意宿主)/
 * github-app / gitlab / forge。凭据一律进密钥管理,本表只存引用;
 * 供应商拉私有代码统一走平台生成下发的 Deploy Key(D4),
 * 代码源凭据不过供应商的手。GitHub/GitLab 的 provider 细节在接入任务里
 * 挂到 kind 对应的 config,本服务只管凭据边界与 Deploy Key 签发。
 */

export interface CodeSourceActor { id: string; }

export interface CreateCodeSourceInput {
    name: string;
    kind: CodeSourceKind;
    /** 非秘密配置(repo url、baseUrl、安装引用等)。 */
    config?: Record<string, unknown>;
    /** 凭据(write-only:GitHub 私钥/webhook secret、GitLab token、forge token)。 */
    credential?: Record<string, string>;
}

const NAME_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;
const KINDS: CodeSourceKind[] = ["git-url", "git-deploykey", "github-app", "gitlab", "forge"];

@Injectable()
export class CodeSourceService {
    constructor(
        @InjectRepository(CodeSourceEntity)
        private readonly sources: Repository<CodeSourceEntity>,
        private readonly secrets: SecretsService,
        private readonly operationLogs: OperationLogService,
    ) {}

    async list() {
        const rows = await this.sources.find({ order: { createdAt: "ASC" } });
        return rows.map((r) => this.sanitize(r));
    }

    async get(codeSourceId: string): Promise<CodeSourceEntity> {
        const row = await this.sources.findOne({ where: { codeSourceId } });
        if (!row) throw new NotFoundException("CODE_SOURCE_NOT_FOUND");
        return row;
    }

    async create(actor: CodeSourceActor, input: CreateCodeSourceInput) {
        if (!NAME_RE.test(input.name)) throw new BadRequestException("INVALID_CODE_SOURCE_NAME");
        if (!KINDS.includes(input.kind)) throw new BadRequestException("INVALID_CODE_SOURCE_KIND");
        if (await this.sources.findOne({ where: { name: input.name } })) throw new ConflictException("CODE_SOURCE_NAME_TAKEN");

        // 凭据先行入密钥管理(write-only),本表只留引用。
        // 单键直接用 base 引用;多键按 _{KEY} 后缀分存,credentialRef 存 base 前缀。
        let credentialRef: string | null = null;
        const credentialEntries = Object.entries(input.credential ?? {});
        if (credentialEntries.length > 0) {
            credentialRef = this.credentialRefFor(input.name);
            for (const [key, value] of credentialEntries) {
                const ref = credentialEntries.length === 1
                    ? credentialRef
                    : `${credentialRef}_${key.replace(/-/g, "_").toUpperCase()}`;
                await this.secrets.writeInternal(ref, "default", value, `code-source:${input.name}:${key}`);
            }
        }

        const row = await this.sources.save(this.sources.create({
            name: input.name,
            kind: input.kind,
            configJson: JSON.stringify(input.config ?? {}),
            credentialRef,
            createdBy: actor.id,
        }));
        await this.operationLogs.createLog({
            module: "deploy-code-source", action: "code-source-create",
            description: `CodeSource ${input.name} (${input.kind})`,
            userId: actor.id, afterData: { target: input.name, kind: input.kind }, status: "success",
        });
        return this.sanitize(row);
    }

    /**
     * 签发 Deploy Key(4.1 通用兜底):平台生成 ed25519 密钥对,私钥入密钥管理,
     * 公钥一次性返回给操作者注册到任意代码宿主;部署时私钥经 git-deploykey
     * 形态注入供应商。publicKey 同时挂在 DeployableApp 上。
     */
    async issueDeployKey(actor: CodeSourceActor, label: string): Promise<{ publicKey: string; privateKeyRef: string }> {
        if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(label)) throw new BadRequestException("INVALID_KEY_LABEL");
        const { publicKey, privateKey } = generateKeyPairSync("ed25519", {
            publicKeyEncoding: { type: "spki", format: "pem" },
            privateKeyEncoding: { type: "pkcs8", format: "pem" },
        });
        const privateKeyRef = `deploy-keys/KEY_${label.replace(/-/g, "_").toUpperCase()}`;
        await this.secrets.writeInternal(privateKeyRef, "default", privateKey, `deploy-key-issue:${label}`);
        await this.operationLogs.createLog({
            module: "deploy-code-source", action: "deploy-key-issue",
            description: `DeployKey issued for ${label}`,
            userId: actor.id, afterData: { target: label, privateKeyRef }, status: "success",
        });
        // 公钥可回显(注册到代码宿主必需);私钥只有引用。
        return { publicKey: publicKey.trim(), privateKeyRef };
    }

    async remove(actor: CodeSourceActor, codeSourceId: string) {
        const row = await this.get(codeSourceId);
        await this.sources.delete({ codeSourceId: row.codeSourceId });
        await this.operationLogs.createLog({
            module: "deploy-code-source", action: "code-source-remove",
            description: `CodeSource ${row.name} removed`,
            userId: actor.id, afterData: { target: row.name }, status: "success",
        });
        return { removed: true };
    }

    credentialRefFor(name: string): string {
        return `code-sources/CRED_${name.replace(/-/g, "_").toUpperCase()}`;
    }

    sanitize(row: CodeSourceEntity) {
        return {
            codeSourceId: row.codeSourceId,
            name: row.name,
            kind: row.kind,
            config: JSON.parse(row.configJson),
            credentialRef: row.credentialRef,
            createdAt: row.createdAt,
        };
    }
}
