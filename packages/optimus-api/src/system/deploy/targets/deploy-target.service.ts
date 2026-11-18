import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import { DeployTargetEntity } from "../entities/deploy-target.entity";
import { DeploymentEntity } from "../entities/deployment.entity";
import { DeployDriverRegistry } from "../contract/driver-registry";
import { SupplierTargetConfig } from "../contract/supplier-contract";
import { SecretsService } from "../../secrets/secrets.service";
import { OperationLogService } from "../../../shared/services/operation-log.service";

/**
 * DeployTarget 生命周期(方案 D1,openspec deploy-target-management)。
 *
 * 握手先行、失败不留半成品;凭据 write-only 进密钥管理(ref 形态
 * deploy-targets/TOKEN_{NAME},env=default),Target 行只存引用;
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

const NAME_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;

@Injectable()
export class DeployTargetService {
    constructor(
        @InjectRepository(DeployTargetEntity)
        private readonly targets: Repository<DeployTargetEntity>,
        @InjectRepository(DeploymentEntity)
        private readonly deployments: Repository<DeploymentEntity>,
        private readonly registry: DeployDriverRegistry,
        private readonly secrets: SecretsService,
        private readonly operationLogs: OperationLogService,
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

        const report = await driver.handshake({ baseUrl: input.baseUrl, token: input.credentialToken, config: input.driverConfig });
        if (!report.ok) {
            await this.log(actor, "target-handshake", input.name, { reason: report.reason }, report.reason ?? "HANDSHAKE_FAILED");
            throw new BadRequestException(`HANDSHAKE_FAILED:${report.reason ?? "UNKNOWN"}`);
        }
        if (report.capabilities.managedCloud && !input.cloudConfirmed) {
            throw new BadRequestException("CLOUD_TARGET_CONFIRMATION_REQUIRED");
        }

        const credentialRef = this.credentialRefFor(input.name);
        await this.secrets.writeInternal(credentialRef, "default", input.credentialToken, `deploy-target:${input.name}`);
        const row = await this.targets.save(this.targets.create({
            name: input.name,
            driverKey: input.driverKey,
            baseUrl: input.baseUrl.replace(/\/$/, ""),
            credentialRef,
            capabilitiesJson: JSON.stringify(report.capabilities),
            driverConfigJson: input.driverConfig ? JSON.stringify(input.driverConfig) : null,
            state: "active",
            cloudLabeled: report.capabilities.managedCloud && !!input.cloudConfirmed,
            lastProbeAt: new Date(),
            lastProbeOk: true,
            createdBy: actor.id,
        }));
        await this.log(actor, "target-create", input.name, { driverKey: input.driverKey, baseUrl: row.baseUrl });
        return this.sanitize(row);
    }

    /** token 轮换:write-only 更新同一引用(密钥管理版本化),不回显。 */
    async rotateToken(actor: TargetActor, targetId: string, credentialToken: string) {
        const row = await this.get(targetId);
        await this.secrets.writeInternal(row.credentialRef, "default", credentialToken, `deploy-target-rotate:${row.name}`);
        await this.log(actor, "target-rotate-token", row.name, { credentialRef: row.credentialRef });
        return { rotated: true };
    }

    /** 停用:只拒绝新部署;已部署应用活在供应商侧,投影继续更新。 */
    async disable(actor: TargetActor, targetId: string) {
        const row = await this.get(targetId);
        row.state = "disabled";
        await this.targets.save(row);
        await this.log(actor, "target-disable", row.name);
        return this.sanitize(row);
    }

    async enable(actor: TargetActor, targetId: string) {
        const row = await this.get(targetId);
        row.state = "active";
        await this.targets.save(row);
        await this.log(actor, "target-enable", row.name);
        return this.sanitize(row);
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
            const token = await this.secrets.resolve(row.credentialRef, "default", `deploy-target-remove:${row.name}`);
            const removed = new Set<string>();
            for (const deployment of deployments) {
                if (!deployment.supplierAppId || !driver || removed.has(deployment.supplierAppId)) continue;
                removed.add(deployment.supplierAppId);
                try {
                    await driver.remove(this.targetConfig(row, token), { supplierAppId: deployment.supplierAppId, url: deployment.resolvedUrl });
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
            const token = await this.secrets.resolve(row.credentialRef, "default", `deploy-target-probe:${row.name}`);
            report = await driver.handshake(this.targetConfig(row, token));
        } catch (error) {
            report = { ok: false, reason: error instanceof Error ? error.message : "PROBE_FAILED", capabilities: undefined as never };
        }
        row.lastProbeAt = new Date();
        row.lastProbeOk = report.ok;
        await this.targets.save(row);
        return report.ok ? { ok: true } : { ok: false, reason: report.reason };
    }

    /** 构造 Driver 侧 Target 配置(token 由密钥管理解析后注入)。 */
    targetConfig(row: DeployTargetEntity, token: string): SupplierTargetConfig {
        return {
            baseUrl: row.baseUrl,
            token,
            config: row.driverConfigJson ? JSON.parse(row.driverConfigJson) : undefined,
        };
    }

    credentialRefFor(name: string): string {
        return `deploy-targets/TOKEN_${name.replace(/-/g, "_").toUpperCase()}`;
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
