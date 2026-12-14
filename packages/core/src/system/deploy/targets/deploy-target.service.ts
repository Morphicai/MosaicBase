import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, Logger, NotFoundException, Optional } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { EntityManager, In, IsNull, Not, Repository } from "typeorm";
import { DefaultNamingStrategy } from "typeorm/naming-strategy/DefaultNamingStrategy";
import { randomUUID } from "crypto";
import { deploymentWriteLock } from "../apps/deployable-app-lock";
import { matches } from "@mosaic-base/permission";
import { DeployTargetEntity } from "../entities/deploy-target.entity";
import { DeploymentEntity } from "../entities/deployment.entity";
import { DeployDriverRegistry } from "../contract/driver-registry";
import { SupplierCapabilities, SupplierTargetConfig, projectTargetCapabilities } from "../contract/supplier-contract";
import { OnboardingError, TARGET_PROBE_FRESHNESS_MS } from "../onboarding/onboarding-flow.service";
import { OnboardingCommandEntity, OnboardingFlowEntity, wasEnabledTarget } from "../onboarding/onboarding.entity";
import { REMOTE_ENDPOINT_POLICY, RemoteEndpointPolicy } from "../onboarding/remote-endpoint-policy";
import { SecretEnrollmentService } from "../onboarding/secret-enrollment.service";
import { SecretsService, SecretWriteConflictError } from "../../secrets/secrets.service";
import { OperationLogService } from "../../../shared/services/operation-log.service";
import { AuthService } from "../../auth/auth.service";
import { UserType } from "../../../shared/enums/user.enum";
import { databaseTransaction } from "../../../shared/database/transaction";
import { classifyUniqueConflict, UniqueIndexSpec } from "../../../shared/utils/unique-conflict";

/**
 * DeployTarget 生命周期(方案 D1,openspec deploy-target-management)。
 *
 * 握手先行、失败不留半成品;凭据 write-only 进密钥管理(ref 形态
 * deploy-targets/TOKEN_{RANDOM},env=default),Target 行只存引用;引用与名称解耦且全表唯一,
 * 改名后用旧名重建不会触碰原目标的凭据;
 * 停用只拒新部署;移除只删平台侧引用与投影,「同时拆除」需显式确认。
 */

export interface TargetActor { id: string; }

export interface CreateTargetInput {
    name: string;
    driverKey: string;
    baseUrl: string;
    /** API token:write-only,写入密钥管理后不再回显。 */
    credentialToken: string;
    /** Driver 专属实例布局(如 Coolify project/server uuid),非秘密。 */
    driverConfig?: Record<string, unknown>;
    /** 托管 SaaS 类的「云目标」显式确认。 */
    cloudConfirmed?: boolean;
}

type TargetInput = Omit<CreateTargetInput, "credentialToken">;

const NAME_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;
/** 密钥分组首次并发创建冲突时,整个事务的有界重试次数;每次重试都是全新的随机引用与全新的行。 */
const TARGET_CREATE_MAX_ATTEMPTS = 3;
const TARGET_TABLE = "op_deploy_target";
/**
 * 与实体/迁移一致的索引名:TypeORM 的 IndexMetadata.name 与迁移都由
 * DefaultNamingStrategy.indexName(table, columnDatabaseNames) 生成,这里是同一公式的精确复刻。
 */
const naming = new DefaultNamingStrategy();
export const TARGET_UNIQUE_INDEXES: Record<string, string> = {
    [naming.indexName(TARGET_TABLE, ["name"])]: "name",
    [naming.indexName(TARGET_TABLE, ["credential_ref"])]: "credential_ref",
};

/**
 * 只凭错误对象分类唯一冲突,绝不回到已中止的事务里再查库(PostgreSQL 23505 之后事务已中止)。
 * PostgreSQL 按哈希索引名精确比对;MySQL(mysql2)解析 for key 的表名与索引名;SQLite 按失败列集合精确匹配。
 * 这里每个索引都是单列,故把 Record 展开为单列 spec;任何无法精确归因的错误返回 null,调用方必须原样传播。
 */
/** 导出仅供单元测试直接喂入各数据库的真实错误形态;业务调用方只经 createTarget 使用。 */
export function uniqueConflictKind(error: unknown, table: string, uniqueIndexes: Record<string, string>): string | null {
    const specs: UniqueIndexSpec[] = Object.entries(uniqueIndexes).map(([name, column]) => ({ name, columns: [column] }));
    const hit = classifyUniqueConflict(error, table, specs);
    return hit ? uniqueIndexes[hit] ?? null : null;
}

@Injectable()
export class DeployTargetService {
    private readonly logger = new Logger(DeployTargetService.name);
    constructor(
        @InjectRepository(DeployTargetEntity)
        private readonly targets: Repository<DeployTargetEntity>,
        @InjectRepository(DeploymentEntity)
        private readonly deployments: Repository<DeploymentEntity>,
        private readonly registry: DeployDriverRegistry,
        private readonly secrets: SecretsService,
        private readonly operationLogs: OperationLogService,
        private readonly enrollment?: SecretEnrollmentService,
        @Inject(REMOTE_ENDPOINT_POLICY) private readonly endpointPolicy = new RemoteEndpointPolicy(),
        @Optional() private readonly auth?: AuthService,
    ) {}

    async list() {
        const rows = await this.targets.find({ order: { createdAt: "ASC" } });
        return rows.map((r) => this.sanitize(r));
    }

    async get(targetId: string): Promise<DeployTargetEntity> {
        const row = await this.targets.findOne({ where: { targetId } });
        if (!row) throw new NotFoundException("TARGET_NOT_FOUND");
        return row;
    }

    /**
     * 接入:握手(探活+权限探测+能力发现)先行,成功后凭据入库并落能力快照。
     * 握手失败不留半成品——不写密钥、不建 Target 行。
     */
    async create(actor: TargetActor, input: CreateTargetInput) {
        if (!NAME_RE.test(input.name)) throw new BadRequestException("INVALID_TARGET_NAME");
        const driver = this.registry.get(input.driverKey);
        if (!driver) throw new BadRequestException("UNKNOWN_DRIVER");
        if (await this.targets.findOne({ where: { name: input.name } })) throw new ConflictException("TARGET_NAME_TAKEN");

        const report = await this.handshake(input, input.credentialToken);
        if (!report.ok) {
            await this.log(actor, "target-handshake", input.name, { reason: report.reason }, report.reason ?? "HANDSHAKE_FAILED");
            throw new BadRequestException(`HANDSHAKE_FAILED:${report.reason ?? "UNKNOWN"}`);
        }
        if (report.capabilities.managedCloud && !input.cloudConfirmed) {
            throw new BadRequestException("CLOUD_TARGET_CONFIRMATION_REQUIRED");
        }

        const row = await this.createTarget(actor, input, report.capabilities);
        await this.log(actor, "target-create", input.name, { driverKey: input.driverKey, baseUrl: row.baseUrl });
        return this.sanitize(row);
    }

    /**
     * 凭据与目标行在同一事务内提交:先以随机引用独占一行(唯一索引裁决并发),再写入凭据,
     * 任一步失败整体回滚。引用不再由名称派生——名称可改,改名后用旧名重建不得触碰原目标的凭据。
     * 凭据键保持共享归属:部署、探活与运行控制以各自的 caller 解析,不能绑定到单一调用方。
     */
    private async createTarget(actor: TargetActor, input: CreateTargetInput, capabilities: SupplierCapabilities) {
        let lastConflict: unknown;
        for (let attempt = 1; attempt <= TARGET_CREATE_MAX_ATTEMPTS; attempt += 1) {
            try {
                return await this.persistTargetWithCredential(actor, input, capabilities);
            } catch (error) {
                // 仅当密钥存储报告"分组首次并发创建冲突"时重试:此时事务已回滚、无任何残留与外部副作用。
                // 键/版本/主键等其他唯一冲突不是可重试冲突,原样抛出。
                // 握手已在事务外完成且不在此重做;名称/引用冲突(ConflictException)与其他错误原样抛出。
                if (!(error instanceof SecretWriteConflictError)) throw error;
                lastConflict = error;
            }
        }
        this.logger.warn(`Target create retries exhausted after ${TARGET_CREATE_MAX_ATTEMPTS} attempts: ${lastConflict instanceof Error ? lastConflict.message : String(lastConflict)}`);
        // 不把原始驱动错误(可能含内部表/索引名)回显给调用方;只给稳定的错误码。
        throw new ConflictException({ code: "TARGET_CREATE_RETRY_EXHAUSTED", message: "TARGET_CREATE_RETRY_EXHAUSTED" });
    }

    private async persistTargetWithCredential(actor: TargetActor, input: CreateTargetInput, capabilities: SupplierCapabilities) {
        const credentialRef = `deploy-targets/TOKEN_${randomUUID().replace(/-/g, "").toUpperCase()}`;
        return databaseTransaction(this.targets.manager, async manager => {
            const store = manager.getRepository(DeployTargetEntity);
            let row: DeployTargetEntity;
            try {
                row = await this.persistTarget(store, { id: actor.id }, input, credentialRef, capabilities, "active");
            } catch (error) {
                const kind = uniqueConflictKind(error, TARGET_TABLE, TARGET_UNIQUE_INDEXES);
                if (!kind) throw error;
                // 名称或引用已被并发创建占用;分类只依据错误对象,不在中止的事务内再发语句。
                throw new ConflictException(kind === "name" ? "TARGET_NAME_TAKEN" : "TARGET_CREDENTIAL_REF_TAKEN");
            }
            await this.secrets.writeInternal(credentialRef, "default", input.credentialToken, `deploy-target-create:${row.targetId}`, manager);
            return row;
        });
    }


    /** Only the server-side onboarding adapter calls these methods. */
    onboardingInput(flow: OnboardingFlowEntity): TargetInput {
        const driverKey = flow.driverKey!;
        const driver = this.registry.get(driverKey);
        if (flow.resourceType !== "target" || flow.strategy !== "access-token"
            || this.registry.describe(driverKey)?.exposure !== "production" || !driver?.onboardingConfig)
            throw new OnboardingError("SETUP_CAPABILITY_UNSUPPORTED");
        const { name, baseUrl, cloudConfirmed } = flow.options;
        if (typeof name !== "string" || !NAME_RE.test(name) || typeof baseUrl !== "string" || typeof cloudConfirmed !== "boolean")
            throw new OnboardingError("SETUP_INPUT_INVALID");
        let driverConfig: Record<string, unknown>;
        try { driverConfig = driver.onboardingConfig(flow.options); }
        catch { throw new OnboardingError("SETUP_SCOPE_INVALID"); }
        const canonical = this.endpointPolicy.normalizeBaseUrl(baseUrl);
        this.endpointPolicy.assertRequestUrl(new URL(canonical));
        return { name, driverKey, baseUrl: canonical, driverConfig, cloudConfirmed };
    }

    async verifyOnboarding(flow: OnboardingFlowEntity, input: TargetInput) {
        const credentialRef = await this.enrolledRef(flow);
        const token = await this.enrollment!.resolve({ flowId: flow.id, kind: "access-token", secretRef: credentialRef,
            caller: `onboarding-flow:${flow.id}` });
        const report = await this.handshake(input, token, this.endpointPolicy.fetch);
        if (!report.ok) {
            if (report.reason === "RATE_LIMITED") throw new OnboardingError("SETUP_RATE_LIMITED", { retryable: true, retryAfter: report.retryAfter ?? 60 });
            if (report.reason === "AUTH_FAILED") throw new OnboardingError("AUTHENTICATION_FAILED");
            if (report.reason === "LAYOUT_UNAVAILABLE") throw new OnboardingError("SETUP_SCOPE_INVALID", { retryable: true });
            throw new OnboardingError("SETUP_REMOTE_UNAVAILABLE", { retryable: true });
        }
        return projectTargetCapabilities(report.capabilities);
    }

    async finalizeOnboarding(manager: EntityManager, flow: OnboardingFlowEntity, input: TargetInput) {
        if (flow.targetId || !flow.capabilities) throw new OnboardingError("SETUP_STATE_CONFLICT");
        const credentialRef = await this.enrolledRef(flow, manager);
        const capabilities = projectTargetCapabilities(flow.capabilities);
        this.assertCloud(input, capabilities);
        const store = manager.getRepository(DeployTargetEntity);
        if (await store.findOne({ name: input.name })) throw new OnboardingError("TARGET_NAME_TAKEN");
        try {
            return await this.persistTarget(store, { id: flow.createdBy }, input, credentialRef, capabilities, "disabled");
        } catch (error) {
            // 只凭错误对象分类,不在已中止的事务内再发语句:名称冲突是可重试的业务错误,
            // 引用冲突(onboarding 凭据引用被另一条已定稿流程占用)是流程状态冲突而非名称问题。
            const kind = uniqueConflictKind(error, TARGET_TABLE, TARGET_UNIQUE_INDEXES);
            if (kind === "name") throw new OnboardingError("TARGET_NAME_TAKEN");
            if (kind === "credential_ref") throw new OnboardingError("SETUP_STATE_CONFLICT");
            throw error;
        }
    }

    async probeOnboarding(flow: OnboardingFlowEntity, input: TargetInput) {
        await this.ownedTarget(flow, input);
        try {
            const capabilities = await this.verifyOnboarding(flow, input);
            this.assertCloud(input, capabilities);
            return { capabilities, at: this.probeTime() };
        } catch (error) {
            if (!(error instanceof OnboardingError)) throw error;
            return { failure: { code: error.code, retryable: error.options.retryable === true, retryAfter: error.options.retryAfter }, at: this.probeTime() };
        }
    }

    private probeTime() {
        // Both tables use portable datetime columns. Match the evidence at second precision.
        return new Date(Math.floor(Date.now() / 1000) * 1000);
    }

    async saveOnboardingProbe(manager: EntityManager, flow: OnboardingFlowEntity, input: TargetInput,
        evidence: Awaited<ReturnType<DeployTargetService["probeOnboarding"]>>) {
        const row = await this.ownedTarget(flow, input, manager);
        await manager.getRepository(DeployTargetEntity).update(row.targetId, {
            ...(evidence.capabilities ? { capabilitiesJson: JSON.stringify(evidence.capabilities) } : {}),
            lastProbeAt: evidence.at, lastProbeOk: !evidence.failure,
        });
    }

    async enableOnboarding(manager: EntityManager, flow: OnboardingFlowEntity, input: TargetInput) {
        const row = await this.ownedTarget(flow, input, manager);
        const probedAt = flow.targetProbedAt?.getTime();
        const age = probedAt === undefined ? Infinity : Date.now() - probedAt;
        if (!row.lastProbeOk || row.lastProbeAt?.getTime() !== probedAt || age < 0 || age > TARGET_PROBE_FRESHNESS_MS)
            throw new OnboardingError("SETUP_TARGET_PROBE_REQUIRED", { retryable: true });
        await manager.getRepository(DeployTargetEntity).update(row.targetId, { state: "active" });
    }

    async auditOnboarding(actor: TargetActor, action: string, flowId: string, targetId: string | null, state: string, failureCode: string | null) {
        try {
            await this.log(actor, "target-setup-" + action, flowId, { flowId, targetId, state }, failureCode ?? undefined);
        } catch {
            this.logger.warn("Target setup audit unavailable");
        }
    }

    async driverTarget(row: DeployTargetEntity, caller: string): Promise<SupplierTargetConfig> {
        const enrolled = this.usesEnrollment(row);
        const token = enrolled
            ? await this.enrollment!.resolveTargetConnection(String(row.targetId), row.driverKey, row.credentialRef)
            : await this.secrets.resolve(row.credentialRef, "default", caller);
        return { ...this.targetConfig(row, token), ...(enrolled ? { fetch: this.endpointPolicy.fetch } : {}) };
    }

    private usesEnrollment(row: DeployTargetEntity) {
        return row.credentialRef?.startsWith("onboarding/");
    }

    private async enrolledRef(flow: OnboardingFlowEntity, manager?: EntityManager) {
        const receipt = await this.enrollment!.targetReceipt(flow.id, flow.driverKey!, manager);
        if (!receipt) throw new OnboardingError("SETUP_STATE_CONFLICT");
        return receipt.secretRef;
    }

    private async ownedTarget(flow: OnboardingFlowEntity, input: TargetInput, manager?: EntityManager) {
        const store = manager ? manager.getRepository(DeployTargetEntity) : this.targets;
        const lock = manager && !["sqlite", "better-sqlite3"].includes(manager.connection.options.type)
            ? { lock: { mode: "pessimistic_write" as const } } : {};
        const row = flow.targetId && await store.findOne({ targetId: flow.targetId }, lock);
        const credentialRef = await this.enrolledRef(flow, manager);
        if (!row || row.state !== "disabled" || row.name !== input.name || row.driverKey !== input.driverKey
            || row.baseUrl !== input.baseUrl || row.driverConfigJson !== JSON.stringify(input.driverConfig) || row.credentialRef !== credentialRef)
            throw new OnboardingError("SETUP_RESOURCE_NOT_FOUND");
        return row;
    }

    private assertCloud(input: TargetInput, capabilities: SupplierCapabilities) {
        if (capabilities.managedCloud && !input.cloudConfirmed) throw new OnboardingError("CLOUD_TARGET_CONFIRMATION_REQUIRED");
    }

    private async handshake(input: TargetInput, token: string, fetch?: typeof globalThis.fetch) {
        const driver = this.registry.get(input.driverKey);
        if (!driver) throw new BadRequestException("UNKNOWN_DRIVER");
        return driver.handshake({ baseUrl: input.baseUrl, token, config: input.driverConfig, ...(fetch ? { fetch } : {}) });
    }

    private persistTarget(store: Repository<DeployTargetEntity>, actor: TargetActor, input: TargetInput,
        credentialRef: string, capabilities: SupplierCapabilities, state: DeployTargetEntity["state"]) {
        return store.save(store.create({
            name: input.name, driverKey: input.driverKey, baseUrl: input.baseUrl.replace(/\/$/, ""), credentialRef,
            capabilitiesJson: JSON.stringify(capabilities), driverConfigJson: input.driverConfig ? JSON.stringify(input.driverConfig) : null,
            state, cloudLabeled: capabilities.managedCloud && !!input.cloudConfirmed,
            lastProbeAt: state === "active" ? new Date() : null, lastProbeOk: state === "active", createdBy: actor.id,
        }));
    }

    /** token 轮换:write-only 更新同一引用(密钥管理版本化),不回显。 */
    async rotateToken(actor: TargetActor, targetId: string, credentialToken: string) {
        const row = await this.get(targetId);
        if (this.usesEnrollment(row)) throw new ConflictException("TARGET_ONBOARDING_CREDENTIAL_MANAGED");
        await this.secrets.writeInternal(row.credentialRef, "default", credentialToken, `deploy-target-rotate:${row.name}`);
        await this.log(actor, "target-rotate-token", row.name, { credentialRef: row.credentialRef });
        return { rotated: true };
    }

    /** 停用:只拒绝新部署;已部署应用活在供应商侧,投影继续更新。 */
    /** 改名只换显示用的名称;凭据引用、部署和授权按 target_id 关联。流程归属的目标同步更新选项快照,在途命令期间拒绝。 */
    async rename(actor: TargetActor, targetId: string, name: string) {
        if (!NAME_RE.test(name)) throw new BadRequestException("INVALID_TARGET_NAME");
        const previous = await databaseTransaction(this.targets.manager, async manager => {
            const store = manager.getRepository(DeployTargetEntity);
            const row = await store.findOne({ where: { targetId }, ...deploymentWriteLock(manager) });
            if (!row) throw new NotFoundException("TARGET_NOT_FOUND");
            if (row.name === name) return row.name;
            if (await store.findOne({ where: { name, targetId: Not(row.targetId) } })) throw new ConflictException("TARGET_NAME_TAKEN");
            const flows = manager.getRepository(OnboardingFlowEntity);
            const flow = await flows.findOne({ targetId: String(row.targetId) });
            if (flow) {
                if (await manager.getRepository(OnboardingCommandEntity).count({ flowId: flow.id, state: In<OnboardingCommandEntity["state"]>(["pending", "unconfirmed"]) }))
                    throw new ConflictException("TARGET_RENAME_BUSY");
                await flows.update({ id: flow.id }, { options: { ...flow.options, name } });
            }
            await store.update({ targetId: row.targetId, name: row.name }, { name });
            return row.name;
        });
        await this.log(actor, "target-rename", name, { targetId, previous });
        return this.sanitize(await this.get(targetId));
    }

    async disable(actor: TargetActor, targetId: string) {
        const row = await this.get(targetId);
        const runtimeInvalidatedAt = new Date();
        if (this.usesEnrollment(row)) {
            const flow = await this.targetFlow(row);
            const probe = { lastProbeAt: null, lastProbeOk: false, runtimeInvalidatedAt };
            await databaseTransaction(this.targets.manager, async manager => {
                const updated = await manager.getRepository(DeployTargetEntity).update(
                    { targetId: row.targetId, state: row.state, credentialRef: row.credentialRef }, { state: "disabled", ...probe });
                if (!updated.affected) throw new ConflictException("SETUP_STATE_CONFLICT");
                const canResume = flow.state === "READY" || flow.state === "DISABLED" || flow.state === "SCOPE_CONFIGURED";
                await this.updateAdminFlow(manager, flow, {
                    ...(canResume ? { state: "DISABLED", resumeState: null, failureCode: null, retryable: false } : {}),
                    context: { ...flow.context, targetPreviouslyEnabled: flow.state === "READY" || flow.context?.targetPreviouslyEnabled === true },
                    targetProbedAt: null,
                });
            });
            Object.assign(row, probe);
        } else await this.targets.save(Object.assign(row, { state: "disabled", runtimeInvalidatedAt }));
        row.state = "disabled";
        await this.log(actor, "target-disable", row.name);
        return this.sanitize(row);
    }

    async enable(actor: TargetActor, targetId: string) {
        let row = await this.get(targetId);
        if (this.usesEnrollment(row)) {
            const flow = await this.targetFlow(row);
            if (flow.state !== "READY" && !(flow.state === "DISABLED" && wasEnabledTarget(flow)))
                throw new ForbiddenException("TARGET_ONBOARDING_NOT_READY");
            await this.assertOnboardingAdmin(actor);
            if (row.state !== "active") {
                try {
                    const input = this.onboardingInput(flow);
                    const evidence = await this.probeOnboarding(flow, input);
                    if (evidence.failure) throw new ConflictException(evidence.failure.code);
                    await this.assertOnboardingAdmin(actor);
                    await databaseTransaction(this.targets.manager, async manager => {
                        await this.saveOnboardingProbe(manager, flow, input, evidence);
                        await this.enableOnboarding(manager, { ...flow, targetProbedAt: evidence.at }, input);
                        await this.updateAdminFlow(manager, flow, { state: "READY", resumeState: null, failureCode: null, retryable: false,
                            targetProbedAt: evidence.at, capabilities: evidence.capabilities,
                            context: { ...flow.context, targetPreviouslyEnabled: true } });
                    });
                } catch (error) {
                    if (error instanceof OnboardingError) throw new ConflictException(error.code);
                    throw error;
                }
                row = await this.get(targetId);
            }
        } else await this.targets.save(Object.assign(row, { state: "active" }));
        await this.log(actor, "target-enable", row.name);
        return this.sanitize(row);
    }

    private async targetFlow(row: DeployTargetEntity) {
        const flow = await this.targets.manager.getRepository(OnboardingFlowEntity).findOne({
            targetId: String(row.targetId), driverKey: row.driverKey, resourceType: "target",
        });
        const receipt = flow && await this.enrollment?.targetReceipt(flow.id, row.driverKey);
        if (!flow || receipt?.secretRef !== row.credentialRef) throw new ForbiddenException("TARGET_ONBOARDING_NOT_READY");
        if (flow.unconfirmedAction) throw new ConflictException("SETUP_STATE_CONFLICT");
        return flow;
    }

    private async assertOnboardingAdmin(actor: TargetActor) {
        const current = await this.auth?.validateUser({ id: actor.id });
        if (current?.type !== UserType.SUPER_ADMIN || current.mustChangePassword
            || !current.perms?.some(code => matches(code, "platform:deploy:bootstrap")))
            throw new ForbiddenException("SETUP_ACCESS_DENIED");
    }

    private async updateAdminFlow(manager: EntityManager, flow: OnboardingFlowEntity, update: Partial<OnboardingFlowEntity>) {
        const changed = await manager.getRepository(OnboardingFlowEntity).update(
            { id: flow.id, revision: flow.revision, unconfirmedAction: IsNull() }, { ...update, revision: flow.revision + 1 });
        if (!changed.affected) throw new ConflictException("SETUP_STATE_CONFLICT");
    }

    /**
     * 移除:默认只删平台侧引用与投影,供应商侧资源保留;
     * teardown=true(显式确认)才逐个拆除供应商应用。
     */
    async remove(actor: TargetActor, targetId: string, teardown = false) {
        const row = await this.get(targetId);
        const deployments = await this.deployments.find({ where: { targetId: row.targetId } });
        if (teardown) {
            const driver = this.registry.get(row.driverKey);
            const config = await this.driverTarget(row, `deploy-target-remove:${row.name}`);
            const removed = new Set<string>();
            for (const deployment of deployments) {
                if (!deployment.supplierAppId || !driver || removed.has(deployment.supplierAppId)) continue;
                removed.add(deployment.supplierAppId);
                try {
                    await driver.remove(config, { supplierAppId: deployment.supplierAppId, url: deployment.resolvedUrl });
                } catch {
                    // 拆除失败不阻塞平台侧清理,残留可见于供应商控制台(深链排错)。
                }
            }
        }
        await this.deployments.delete({ targetId: row.targetId });
        await this.targets.delete({ targetId: row.targetId });
        await this.log(actor, teardown ? "target-remove-teardown" : "target-remove", row.name, { deployments: deployments.length });
        return { removed: true, teardown };
    }

    /** 握手探活:更新 lastProbe 结果(健康巡检与手动探活共用)。 */
    async probe(targetId: string): Promise<{ ok: boolean; reason?: string }> {
        const row = await this.get(targetId);
        const driver = this.registry.get(row.driverKey);
        if (!driver) return { ok: false, reason: "UNKNOWN_DRIVER" };
        let report;
        try {
            const config = await this.driverTarget(row, `deploy-target-probe:${row.name}`);
            report = await driver.handshake(config);
        } catch (error) {
            report = { ok: false, reason: error instanceof Error ? error.message : "PROBE_FAILED", capabilities: undefined as never };
        }
        if (!this.usesEnrollment(row) || row.state === "active")
            await this.targets.update(row.targetId, { lastProbeAt: new Date(), lastProbeOk: report.ok, ...(!report.ok ? { runtimeInvalidatedAt: new Date() } : {}) });
        return report.ok ? { ok: true } : { ok: false, reason: report.reason };
    }

    /** 构造 Driver 侧 Target 配置(token 由密钥管理解析后注入)。 */
    private targetConfig(row: DeployTargetEntity, token: string): SupplierTargetConfig {
        return {
            baseUrl: row.baseUrl,
            token,
            config: row.driverConfigJson ? JSON.parse(row.driverConfigJson) : undefined,
        };
    }

    sanitize(row: DeployTargetEntity) {
        // 凭据永不回显:只有引用句柄。
        return {
            targetId: row.targetId,
            name: row.name,
            driverKey: row.driverKey,
            baseUrl: row.baseUrl,
            credentialRef: row.credentialRef,
            capabilities: row.capabilitiesJson ? JSON.parse(row.capabilitiesJson) : null,
            driverConfig: row.driverConfigJson ? JSON.parse(row.driverConfigJson) : null,
            state: row.state,
            cloudLabeled: row.cloudLabeled,
            lastProbeAt: row.lastProbeAt,
            lastProbeOk: row.lastProbeOk,
            createdAt: row.createdAt,
        };
    }

    private async log(actor: TargetActor, action: string, target: string, extra?: Record<string, unknown>, failed?: string) {
        await this.operationLogs.createLog({
            module: "deploy-target",
            action,
            description: `DeployTarget ${action}`,
            userId: actor.id,
            afterData: { target, ...extra },
            status: failed ? "failed" : "success",
            ...(failed ? { errorMessage: failed } : {}),
        });
    }
}
