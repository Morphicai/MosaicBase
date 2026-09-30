import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { createHash, randomUUID } from "crypto";
import { Repository } from "typeorm";
import { AuthOnboardingPlanEntity } from "./auth-onboarding-plan.entity";
import { AuthOnboardingRunEntity, AuthOnboardingRunStatus } from "./auth-onboarding-run.entity";
import { ProviderOnboardingRegistry } from "./provider-onboarding.registry";
import { AuthCredentialService } from "../auth-credential.service";
import { AuthControlPlaneService } from "../auth-control-plane.service";
import { OperationLogService } from "../../../shared/services/operation-log.service";
import {
    DEFAULT_CLIENT_AUTH_REALM_KEY,
    USERNAME_PASSWORD_CONNECTION_KEY,
} from "../../../shared/database/auth-bootstrap-definition";

@Injectable()
export class AuthOnboardingService {
    constructor(
        @InjectRepository(AuthOnboardingRunEntity) private readonly runs: Repository<AuthOnboardingRunEntity>,
        @InjectRepository(AuthOnboardingPlanEntity) private readonly plans: Repository<AuthOnboardingPlanEntity>,
        private readonly catalog: ProviderOnboardingRegistry,
        private readonly credentials: AuthCredentialService,
        private readonly control: AuthControlPlaneService,
        private readonly operationLogs: OperationLogService,
    ) {}

    listCatalog() {
        return this.catalog.list().map((manifest) => ({ ...manifest }));
    }

    async createManualPlan(input: {
        providerKind: string;
        connectionKey: string;
        values: Record<string, unknown>;
        realmKey?: string;
        isDefault?: boolean;
        actorId?: string;
    }) {
        const adapter = this.catalog.get(input.providerKind);
        if (!adapter.manifest.capabilities.includes("manual")) throw new BadRequestException("Provider does not support manual onboarding");
        const connectionKey = validateConnectionKey(input.providerKind, input.connectionKey);
        const validation = adapter.validateManual(input.values);
        if (!validation.valid) throw new BadRequestException({ message: "Invalid provider configuration", errors: validation.errors });
        const normalized = adapter.normalizeManual(input.values);
        const realmKey = input.realmKey || DEFAULT_CLIENT_AUTH_REALM_KEY;
        const isDefault = input.isDefault === true;
        const configFingerprint = makeFingerprint({ providerKind: input.providerKind, connectionKey, publicConfig: normalized.publicConfig, realmKey, isDefault });
        const existing = await this.runs.findOne({ where: { idempotencyKey: configFingerprint, status: AuthOnboardingRunStatus.AWAITING_CONFIRMATION } });
        if (existing && existing.expiresAt.getTime() > Date.now()) {
            const existingPlan = await this.plans.findOne({ where: { runId: existing.runId, version: existing.planVersion } });
            if (existingPlan) return { runId: existing.runId, status: existing.status, plan: safePlan(existingPlan), runtimeSecretFields: adapter.manifest.runtimeSecretFields.map((field) => field.key) };
        }
        const runId = randomUUID();
        const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
        const run = await this.runs.save(this.runs.create({
            runId,
            providerKind: input.providerKind,
            mode: "manual",
            integrationKey: null,
            actorId: input.actorId || null,
            status: AuthOnboardingRunStatus.AWAITING_CONFIRMATION,
            expiresAt,
            planVersion: 1,
            idempotencyKey: configFingerprint,
            failureSummary: null,
        }));
        const plan = await this.plans.save(this.plans.create({
            runId,
            version: 1,
            actions: [
                { action: "create", resource: "auth-connection", key: connectionKey, summary: providerConnectionSummary(input.providerKind, connectionKey) },
                { action: "bind", resource: "auth-realm", key: realmKey, summary: realmBindingSummary(realmKey), highImpact: false, isDefault },
            ],
            publicPreview: normalized.publicConfig,
            permissionSummary: [],
            configFingerprint,
            expiresAt,
            confirmedAt: null,
            confirmedBy: null,
            appliedAt: null,
        }));
        return { runId: run.runId, status: run.status, plan: safePlan(plan), runtimeSecretFields: adapter.manifest.runtimeSecretFields.map((field) => field.key) };
    }

    async getRun(runId: string) {
        const run = await this.runs.findOne({ where: { runId } });
        if (!run) throw new NotFoundException("Onboarding run not found");
        const plan = await this.plans.findOne({ where: { runId, version: run.planVersion } });
        return { runId: run.runId, providerKind: run.providerKind, mode: run.mode, status: run.status, planVersion: run.planVersion, expiresAt: run.expiresAt, failureSummary: run.failureSummary, plan: plan ? safePlan(plan) : null };
    }

    async cancel(runId: string, actorId?: string) {
        const run = await this.runs.findOne({ where: { runId } });
        if (!run) throw new NotFoundException("Onboarding run not found");
        if ([AuthOnboardingRunStatus.COMPLETED, AuthOnboardingRunStatus.CANCELLED].includes(run.status)) return this.getRun(runId);
        run.status = AuthOnboardingRunStatus.CANCELLED;
        run.actorId = actorId || run.actorId;
        await this.runs.save(run);
        await this.operationLogs.createLog({ module: "auth-onboarding", action: "cancel", description: `取消 Provider onboarding run ${runId}`, userId: actorId, afterData: { runId } });
        return this.getRun(runId);
    }

    async applyManual(input: {
        runId: string;
        planVersion: number;
        providerKind: string;
        connectionKey: string;
        values: Record<string, unknown>;
        realmKey?: string;
        isDefault?: boolean;
        actorId?: string;
    }) {
        const run = await this.runs.findOne({ where: { runId: input.runId } });
        if (!run) throw new NotFoundException("Onboarding run not found");
        if (run.status !== AuthOnboardingRunStatus.AWAITING_CONFIRMATION) throw new ConflictException("Onboarding run is not awaiting confirmation");
        if (run.expiresAt.getTime() <= Date.now()) throw new ConflictException("Onboarding plan has expired");
        if (run.planVersion !== input.planVersion) throw new ConflictException("Onboarding plan version is stale");
        if (run.providerKind !== input.providerKind) throw new ConflictException("Provider kind does not match the onboarding run");
        const plan = await this.plans.findOne({ where: { runId: input.runId, version: input.planVersion } });
        if (!plan) throw new NotFoundException("Onboarding plan not found");
        const adapter = this.catalog.get(input.providerKind);
        const connectionKey = validateConnectionKey(input.providerKind, input.connectionKey);
        const validation = adapter.validateManual(input.values);
        if (!validation.valid) throw new BadRequestException({ message: "Invalid provider configuration", errors: validation.errors });
        const normalized = adapter.normalizeManual(input.values);
        const realmKey = input.realmKey || DEFAULT_CLIENT_AUTH_REALM_KEY;
        const isDefault = input.isDefault === true;
        const actualFingerprint = makeFingerprint({ providerKind: input.providerKind, connectionKey, publicConfig: normalized.publicConfig, realmKey, isDefault });
        if (actualFingerprint !== plan.configFingerprint) throw new ConflictException("Submitted configuration does not match the preview plan");
        await this.verifyPublicConfig(input.providerKind, normalized.publicConfig);
        run.status = AuthOnboardingRunStatus.APPLYING;
        run.actorId = input.actorId || run.actorId;
        await this.runs.save(run);

        let credentialRef: string | undefined;
        if (normalized.runtimeSecret) credentialRef = (await this.credentials.create(normalized.runtimeSecret, input.actorId)).credentialRef;
        try {
            const connection = await this.control.createConnection({ connectionKey, driverKey: adapter.manifest.driverKey, methodKind: input.providerKind === "google" ? "google" : undefined, credentialRef, publicConfig: normalized.publicConfig } as any, input.actorId);
            await this.control.bindConnection(realmKey, { connectionId: String(connection.connectionId), enabled: normalized.publicConfig && adapter.manifest.driverKey === "local-password", isDefault: adapter.manifest.driverKey === "local-password" && isDefault } as any, input.actorId);
            run.status = AuthOnboardingRunStatus.COMPLETED;
            await this.runs.save(run);
            await this.operationLogs.createLog({ module: "auth-onboarding", action: "apply_manual", description: `应用手动 Provider onboarding plan ${run.runId}`, userId: input.actorId, afterData: { runId: run.runId, providerKind: input.providerKind, connectionKey } });
            plan.confirmedAt = new Date();
            plan.confirmedBy = input.actorId || null;
            plan.appliedAt = new Date();
            await this.plans.save(plan);
            return { runId: run.runId, status: run.status, connection };
        } catch (error) {
            run.status = AuthOnboardingRunStatus.FAILED;
            run.failureSummary = error instanceof Error ? error.message : "Onboarding apply failed";
            await this.runs.save(run);
            throw error;
        }
    }

    private async verifyPublicConfig(providerKind: string, config: Record<string, unknown>): Promise<void> {
        if (providerKind === "username-password") return;
        const issuer = String(config.issuer || "");
        const url = providerKind === "supabase" ? String(config.jwksUrl || "") : `${issuer.replace(/\/$/, "")}/.well-known/openid-configuration`;
        if (!url) throw new BadRequestException("Provider verification URL is missing");
        const response = await fetch(url);
        if (!response.ok) throw new BadRequestException(`Provider verification failed with HTTP ${response.status}`);
        const body = await response.json().catch(() => null);
        if (!body || (providerKind === "supabase" ? !Array.isArray(body.keys) : !body.issuer)) throw new BadRequestException("Provider verification response is invalid");
        if (providerKind === "google" && body.issuer !== "https://accounts.google.com") throw new BadRequestException("Google discovery issuer is invalid");
    }
}

function makeFingerprint(value: unknown): string {
    return createHash("sha256").update(stableJson(value)).digest("hex");
}

function stableJson(value: unknown): string {
    if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
    if (value && typeof value === "object") return `{${Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`).join(",")}}`;
    return JSON.stringify(value);
}

function safePlan(plan: AuthOnboardingPlanEntity) {
    return { runId: plan.runId, version: plan.version, actions: plan.actions, publicPreview: plan.publicPreview, permissionSummary: plan.permissionSummary, configFingerprint: plan.configFingerprint, expiresAt: plan.expiresAt };
}

function realmBindingSummary(realmKey: string): string {
    return realmKey === DEFAULT_CLIENT_AUTH_REALM_KEY ? "绑定默认 C端认证入口" : `绑定 Realm ${realmKey}`;
}

function validateConnectionKey(providerKind: string, connectionKey: string): string {
    if (providerKind === "username-password" && connectionKey !== USERNAME_PASSWORD_CONNECTION_KEY) {
        throw new BadRequestException(`内置用户名密码方式必须使用 Connection key: ${USERNAME_PASSWORD_CONNECTION_KEY}`);
    }
    return connectionKey;
}

function providerConnectionSummary(providerKind: string, connectionKey: string): string {
    return providerKind === "username-password" ? "启用内置用户名密码登录方式" : `Create ${providerKind} Connection (${connectionKey})`;
}
