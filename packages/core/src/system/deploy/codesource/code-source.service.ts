import { BadRequestException, ConflictException, Injectable, NotFoundException, Optional } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { createPublicKey, generateKeyPairSync, randomBytes } from "crypto";
import { Repository } from "typeorm";
import { CodeSourceEntity, CodeSourceKind } from "../entities/code-source.entity";
import { SecretsService } from "../../secrets/secrets.service";
import { OperationLogService } from "../../../shared/services/operation-log.service";
import { ForgeProvider, ForgeRepoView } from "./forge-provider";
import { authorizedKeyBlob, toAuthorizedKeyLine } from "./ssh-public-key";
import { releaseAddress, releaseImageRepository } from "./release-source";
import { DeployableAppEntity } from "../entities/deployable-app.entity";
import { UserType } from "../../../shared/enums/user.enum";
import { ManagedRepositoriesService } from "../repositories/managed-repositories.service";

/**
 * 代码源接入(openspec code-source-integration)。
 *
 * 四形态:git-url(公开仓零配置)/ git-deploykey(任意宿主)/
 * github-app / gitlab / forge。凭据一律进密钥管理,本表只存引用;
 * 供应商拉私有代码统一走平台生成下发的 Deploy Key(D4),
 * 代码源凭据不过供应商的手。GitHub/GitLab 的 provider 细节在接入任务里
 * 挂到 kind 对应的 config,本服务只管凭据边界与 Deploy Key 签发。
 */

export interface CodeSourceActor { id: string; type?: UserType; }

export interface CreateCodeSourceInput {
    name: string;
    kind: CodeSourceKind;
    /** 非秘密配置(repo url、baseUrl、安装引用等)。 */
    config?: Record<string, unknown>;
    /** 凭据(write-only:GitHub 私钥/webhook secret、GitLab token、forge token)。 */
    credential?: Record<string, string>;
}

export interface PrepareForgeRepoInput {
    /** owner/repo 或裸 repo 名(owner 缺省 = token 所属用户)。 */
    repoRef: string;
    /** 注册到仓库的 Deploy Key 公钥(authorized_keys 行;不传则只建仓)。 */
    deployKeyPublic?: string | null;
    /** Deploy Key 标题(默认 mosaic-{repo})。 */
    deployKeyTitle?: string | null;
    /** 同信任域 push webhook 目标(可选;二期 push 自动部署的入站)。 */
    webhookUrl?: string | null;
    /** webhook 验签密钥(write-only;缺省复用已存值,没有则生成并入库)。 */
    webhookSecret?: string | null;
}

export interface PrepareForgeRepoResult {
    repo: ForgeRepoView;
    deployKey: { registered: boolean; keyId?: number; created?: boolean };
    webhook: { registered: boolean; hookId?: number; created?: boolean; secretRef?: string };
}

const NAME_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;
const KINDS: CodeSourceKind[] = ["git-url", "git-deploykey", "image", "github-app", "gitlab", "forge"];

@Injectable()
export class CodeSourceService {
    constructor(
        @InjectRepository(CodeSourceEntity)
        private readonly sources: Repository<CodeSourceEntity>,
        private readonly secrets: SecretsService,
        private readonly operationLogs: OperationLogService,
        private readonly forge: ForgeProvider = new ForgeProvider(),
        @Optional() private readonly repositories?: ManagedRepositoriesService,
    ) {}

    async list(actor?: CodeSourceActor) {
        const rows = await this.sources.find({ order: { createdAt: "ASC" } });
        const allowed = new Map(actor && this.repositories && rows.some(row => row.managedRepositoryId)
            ? (await this.repositories.listRepositories(actor)).map(row => [row.id, row] as const) : []);
        return rows.flatMap(row => {
            const view = this.sanitize(row);
            if (!row.managedRepositoryId) return [view];
            const repository = allowed.get(row.managedRepositoryId);
            return repository?.sshUrl ? [{ ...view, repository: { id: repository.id, path: repository.path, connectionName: repository.connectionName },
                config: { releaseAddress: repository.sshUrl } }] : [];
        });
    }

    // 手动来源的名称与地址可在后台维护。托管来源由仓库绑定决定地址,不走此入口。
    async update(actor: CodeSourceActor, codeSourceId: string, input: { name?: string; address?: string }) {
        const row = await this.get(codeSourceId);
        if (row.managedRepositoryId) throw new BadRequestException("CODE_SOURCE_MANAGED");
        const fields: Partial<CodeSourceEntity> = {};
        if (input.name !== undefined && input.name !== row.name) {
            if (!NAME_RE.test(input.name)) throw new BadRequestException("INVALID_CODE_SOURCE_NAME");
            if (await this.sources.findOne({ where: { name: input.name } })) throw new ConflictException("CODE_SOURCE_NAME_TAKEN");
            fields.name = input.name;
        }
        if (input.address !== undefined) {
            const address = releaseAddress(row.kind, input.address);
            const sameAddress = (value: string) => row.kind === "image"
                ? releaseImageRepository(value) === releaseImageRepository(address) : value === address;
            const others = await this.sources.find({ where: { kind: row.kind } });
            if (others.some(other => other.codeSourceId !== row.codeSourceId
                && sameAddress(String(JSON.parse(other.configJson).releaseAddress ?? ""))))
                throw new ConflictException("RELEASE_SOURCE_EXISTS");
            fields.configJson = JSON.stringify({ ...JSON.parse(row.configJson), releaseAddress: address });
        }
        if (!Object.keys(fields).length) return this.sanitize(row);
        await this.sources.update({ codeSourceId: row.codeSourceId }, fields);
        const name = fields.name ?? row.name;
        await this.operationLogs.createLog({
            module: "deploy-code-source", action: "code-source-update",
            description: `CodeSource ${name} (${row.kind}) updated`,
            userId: actor.id, afterData: { target: name, kind: row.kind, addressChanged: "configJson" in fields }, status: "success",
        });
        return this.sanitize(await this.get(codeSourceId));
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

        let config = input.config ?? {};
        if (config.releaseAddress !== undefined || input.kind === "image") {
            const address = releaseAddress(input.kind, config.releaseAddress);
            const sameAddress = (value: string) => input.kind === "image"
                ? releaseImageRepository(value) === releaseImageRepository(address) : value === address;
            const sources = await this.sources.find({ where: { kind: input.kind } });
            if (sources.some(row => {
                const existing = JSON.parse(row.configJson).releaseAddress;
                return typeof existing === "string" && sameAddress(existing);
            })) throw new ConflictException("RELEASE_SOURCE_EXISTS");
            const { deployKeyRef, deployKeyPublic } = config;
            if (input.kind === "git-deploykey") {
                if (typeof deployKeyRef !== "string" || !/^deploy-keys\/KEY_[A-Z0-9_]{1,63}$/.test(deployKeyRef)
                    || typeof deployKeyPublic !== "string" || !/^ssh-ed25519 [A-Za-z0-9+/=]+(?: [a-z0-9-]+)?$/.test(deployKeyPublic)
                    || deployKeyPublic.length > 512)
                    throw new BadRequestException("RELEASE_DEPLOY_KEY_REQUIRED");
                try {
                    const privateKey = await this.secrets.resolve(deployKeyRef, "default", `release-source:${input.name}`);
                    const exported = createPublicKey(privateKey).export({ type: "spki", format: "pem" }).toString();
                    if (authorizedKeyBlob(deployKeyPublic) !== authorizedKeyBlob(toAuthorizedKeyLine(exported))) throw new Error();
                } catch {
                    throw new BadRequestException("RELEASE_DEPLOY_KEY_REQUIRED");
                }
            }
            if (Object.keys(input.credential ?? {}).length) throw new BadRequestException("INVALID_RELEASE_ADDRESS");
            config = { releaseAddress: address, ...(input.kind === "git-deploykey" ? { deployKeyRef, deployKeyPublic } : {}) };
        }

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
            configJson: JSON.stringify(config),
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
     * 公钥输出 authorized_keys 行格式(ssh-ed25519 ...):Deploy Key 注册的
     * 通用形态(GitHub 等宿主只收行格式;Gitea 收 PEM 但归一化,2026-11-10
     * 真实实例实测)——统一行格式,四形态宿主行为一致。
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
        return { publicKey: toAuthorizedKeyLine(publicKey, label), privateKeyRef };
    }

    /**
     * forge 代码源仓库准备(任务 7.1「勾选后建仓可部署」):建仓 + Deploy Key
     * 公钥注册 + 可选同信任域 webhook,全部幂等可重复。token 从密钥管理解析,
     * 只经连接对象进传输层;响应与操作日志不出现任何秘密(webhook secret 只回
     * 引用)。当前仅 kind=forge,其它 kind 明确拒绝(通用兜底是手动贴公钥)。
     */
    async prepareForgeRepo(actor: CodeSourceActor, codeSourceId: string, input: PrepareForgeRepoInput): Promise<PrepareForgeRepoResult> {
        const source = await this.get(codeSourceId);
        if (source.kind !== "forge") throw new BadRequestException("CODE_SOURCE_NOT_FORGE");
        const config = JSON.parse(source.configJson) as { baseUrl?: unknown };
        const baseUrl = typeof config.baseUrl === "string" ? config.baseUrl.trim() : "";
        if (!baseUrl) throw new BadRequestException("FORGE_BASE_URL_MISSING");
        const conn = { baseUrl, token: await this.resolveForgeToken(source) };

        const ref = this.forge.parseRepoRef(input.repoRef);
        const repo = await this.forge.ensureRepo(conn, ref, { private: true });

        let deployKey: PrepareForgeRepoResult["deployKey"] = { registered: false };
        if (input.deployKeyPublic && input.deployKeyPublic.trim().length > 0) {
            const r = await this.forge.ensureDeployKey(conn, ref, {
                title: (input.deployKeyTitle ?? "").trim() || `mosaic-${repo.name}`,
                publicKey: input.deployKeyPublic.trim(),
            });
            deployKey = { registered: true, keyId: r.keyId, created: r.created };
        }

        let webhook: PrepareForgeRepoResult["webhook"] = { registered: false };
        if (input.webhookUrl && input.webhookUrl.trim().length > 0) {
            const secretRef = `${source.credentialRef ?? this.credentialRefFor(source.name)}_WEBHOOK_SECRET`;
            let secret = (input.webhookSecret ?? "").trim();
            if (!secret) {
                try {
                    secret = await this.secrets.resolve(secretRef, "default", `forge-webhook-secret-use:${source.name}`);
                } catch {
                    secret = randomBytes(24).toString("hex");
                    await this.secrets.writeInternal(secretRef, "default", secret, `forge-webhook-secret:${source.name}`);
                }
            } else {
                await this.secrets.writeInternal(secretRef, "default", secret, `forge-webhook-secret:${source.name}`);
            }
            const r = await this.forge.ensureWebhook(conn, ref, { url: input.webhookUrl.trim(), secret });
            webhook = { registered: true, hookId: r.hookId, created: r.created, secretRef };
        }

        await this.operationLogs.createLog({
            module: "deploy-code-source", action: "forge-prepare-repo",
            description: `Forge repo ${repo.owner}/${repo.name} prepared for ${source.name}`,
            userId: actor.id,
            afterData: {
                target: `${repo.owner}/${repo.name}`,
                repoCreated: repo.created,
                deployKeyRegistered: deployKey.registered,
                webhookRegistered: webhook.registered,
            },
            status: "success",
        });
        return { repo, deployKey, webhook };
    }

    /**
     * forge token 解析:建源时单键 {token} 落 base 引用,多键落 _TOKEN 后缀
     * (credentialRefFor 的分存规则),两种布局都认;都没有 = 未配凭据。
     */
    private async resolveForgeToken(source: CodeSourceEntity): Promise<string> {
        const base = source.credentialRef;
        if (!base) throw new BadRequestException("FORGE_TOKEN_MISSING");
        for (const ref of [`${base}_TOKEN`, base]) {
            try {
                return await this.secrets.resolve(ref, "default", `forge-token-use:${source.name}`);
            } catch {
                // 尝试另一种布局
            }
        }
        throw new BadRequestException("FORGE_TOKEN_MISSING");
    }

    async remove(actor: CodeSourceActor, codeSourceId: string) {
        const row = await this.get(codeSourceId);
        if (row.managedRepositoryId) throw new ConflictException("MANAGED_SOURCE_OWNED_BY_REPOSITORY");
        if ((row.managedRepositoryId || JSON.parse(row.configJson).releaseAddress) && await this.sources.manager.getRepository(DeployableAppEntity)
            .count({ where: { codeSourceId: row.codeSourceId } }))
            throw new ConflictException("RELEASE_SOURCE_IN_USE");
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
        const { deployKeyRef: _privateRef, ...config } = JSON.parse(row.configJson);
        return {
            ...(row.managedRepositoryId ? { managedRepositoryId: row.managedRepositoryId } : {}),
            codeSourceId: row.codeSourceId,
            name: row.name,
            kind: row.kind,
            config,
            credentialRef: row.credentialRef,
            createdAt: row.createdAt,
        };
    }
}
