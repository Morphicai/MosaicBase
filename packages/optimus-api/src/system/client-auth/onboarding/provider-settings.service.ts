import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, NotFoundException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import { randomUUID } from "crypto";
import { assertSafeSettingsOutput, ManagementContext, ProviderManagementError, ProviderSettingsChange, ProviderSettingsSnapshot } from "@optimus/auth-provider-contract";
import { AuthCredentialService } from "../auth-credential.service";
import { AuthConnectionEntity } from "../entities/auth-connection.entity";
import { OperationLogService } from "../../../shared/services/operation-log.service";
import { AuthProviderIntegrationEntity } from "./auth-provider-integration.entity";
import { ProviderManagementRegistry } from "./provider-management.registry";
import { ProviderOnboardingRegistry } from "./provider-onboarding.registry";
import { AuthManagedDiscoveryService, managementCredentialPayload } from "./auth-managed-discovery.service";

@Injectable()
export class ProviderSettingsService {
    constructor(@InjectRepository(AuthProviderIntegrationEntity) private readonly integrations: Repository<AuthProviderIntegrationEntity>,
        private readonly credentials: AuthCredentialService, private readonly registry: ProviderManagementRegistry,
        private readonly catalog: ProviderOnboardingRegistry, private readonly managed: AuthManagedDiscoveryService,
        private readonly logs: OperationLogService) {}

    async read(key: string, actorId: string) {
        const target = await this.target(key);
        try {
            const auth = await this.authorize(target, actorId);
            const snapshot = await this.snapshot(auth);
            assertSafeSettingsOutput(snapshot);
            await this.observe(target.row, snapshot);
            return { status: "ready", ...snapshot, dashboardUrl: target.dashboardUrl, panelKey: target.descriptor.panelKey,
                operations: target.descriptor.operations.map(op => ({ ...op, availability: auth.token.scopes?.length ? op.requiredScopes.every(scope => auth.token.scopes.includes(scope)) ? "allowed" : "denied" : "unknown" })) };
        } catch (error) {
            if (error instanceof BadRequestException || error instanceof NotFoundException) throw error;
            const reasonCode = this.reason(error);
            await this.failure(target.row, reasonCode);
            return { status: "unavailable", reasonCode, dashboardUrl: target.dashboardUrl, panelKey: target.descriptor.panelKey, operations: [], revision: null, values: null };
        }
    }

    async preview(key: string, change: ProviderSettingsChange, actorId: string) {
        const target = await this.target(key);
        this.assertChange(target.descriptor, change);
        const auth = await this.preflight(() => this.authorize(target, actorId));
        this.assertScopes(auth.token.scopes, target.descriptor, change);
        const current = await this.preflight(() => this.snapshot(auth));
        if (current.revision !== change.expectedRevision) throw new ConflictException("设置已变化，请刷新后重新确认");
        const preview = auth.adapter.validateSettingsChange(auth.context, current, change);
        assertSafeSettingsOutput(preview);
        return { integrationKey: key, providerKind: target.row.providerKind, projectRef: target.row.publicConfig?.projectRef,
            expectedRevision: current.revision, operationKey: change.operationKey, ...preview };
    }

    async update(key: string, change: ProviderSettingsChange, actorId: string) {
        const target = await this.target(key);
        this.assertChange(target.descriptor, change);
        const auth = await this.preflight(() => this.authorize(target, actorId));
        this.assertScopes(auth.token.scopes, target.descriptor, change);
        const current = await this.preflight(() => this.snapshot(auth));
        if (current.revision !== change.expectedRevision) throw new ConflictException("设置已变化，请刷新后重新确认");
        const preview = auth.adapter.validateSettingsChange(auth.context, current, change);
        assertSafeSettingsOutput(preview);
        const operationId = randomUUID();
        // Invalidate before a write, including a write whose response may be lost.
        if (preview.affectedMethods.length) await this.invalidate(target.row, preview.affectedMethods, operationId);
        let result: Record<string, any>;
        try {
            if (change.operationKey === "runtime.prepare") {
                if (!auth.adapter.prepareRuntimeCredential) throw new BadRequestException("此供应商未提供自动准备运行凭据");
                if (preview.changes.length) {
                    const runtimeSecret = await auth.adapter.prepareRuntimeCredential(auth.token, auth.context);
                    await this.managed.configureIntegration(key, { runtimeSecret }, actorId);
                }
            } else await auth.adapter.updateSettings(auth.token, auth.context, current, change);
            const after = await this.snapshot(auth);
            assertSafeSettingsOutput(after);
            const verified = preview.changes.every(item => typeof item.after === "string" && item.field.endsWith("Configured")
                ? after.values[item.field] === true : JSON.stringify(after.values[item.field]) === JSON.stringify(item.after));
            await this.observe(target.row, after);
            await this.managed.rediscover(key, actorId);
            result = { operationId, status: verified ? "verified" : "pending", settings: after,
                ...(verified ? {} : { reasonCode: "settings_verification_pending" }) };
        } catch (error) {
            const reasonCode = this.reason(error);
            await this.failure(target.row, reasonCode);
            result = { operationId, status: reasonCode === "provider_management_unavailable" ? "pending" : "rejected", reasonCode,
                ...(error instanceof ProviderManagementError && error.requiredScope ? { requiredScope: error.requiredScope } : {}) };
        }
        await this.logs.createLog({ module: "auth-settings", action: change.operationKey, userId: actorId, description: "供应商设置更新",
            afterData: { integrationKey: key, operationId, changes: preview.changes, result: result.status, reasonCode: result.reasonCode || null } });
        return result;
    }

    private async target(key: string) {
        const row = await this.integrations.findOne({ where: { integrationKey: key } });
        if (!row) throw new NotFoundException("认证来源不存在");
        const descriptor = this.catalog.get(row.providerKind).manifest.settings;
        const adapter = this.registry.get(row.providerKind);
        const context: ManagementContext = { providerKind: row.providerKind, integrationKey: key, publicConfig: row.publicConfig || {} };
        const dashboardUrl = adapter?.dashboardUrl?.(context) || null;
        if (!descriptor || !adapter?.readSettings || !adapter.validateSettingsChange || !adapter.updateSettings) throw new BadRequestException("此供应商未提供上游设置管理");
        return { row, descriptor, adapter, context, dashboardUrl };
    }

    private async authorize(target: Awaited<ReturnType<ProviderSettingsService["target"]>>, actorId: string) {
        if (!target.row.provisioningCredentialRef) throw new ProviderManagementError("reauthorization_required");
        const prior = await this.credentials.resolve(target.row.provisioningCredentialRef);
        const token = await target.adapter.authenticate(prior);
        if (token.accessToken !== prior.accessToken) await this.credentials.rotate(target.row.provisioningCredentialRef, managementCredentialPayload(prior, token), actorId);
        return { ...target, token, context: { ...target.context, providerScope: token.providerScope } };
    }
    private async snapshot(auth: Awaited<ReturnType<ProviderSettingsService["authorize"]>>): Promise<ProviderSettingsSnapshot> {
        const snapshot = await auth.adapter.readSettings(auth.token, auth.context);
        const current = await this.integrations.findOne({ where: { integrationId: auth.row.integrationId } });
        if (!current) throw new NotFoundException("认证来源已删除");
        return { ...snapshot, values: { ...snapshot.values, runtimeCredentialConfigured: !!current.credentialRef } };
    }
    private assertChange(descriptor: any, change: ProviderSettingsChange) {
        if (!change || typeof change !== "object" || Object.keys(change).some(key => !["operationKey", "input", "expectedRevision"].includes(key)) ||
            typeof change.expectedRevision !== "string" || !/^[a-f0-9]{64}$/.test(change.expectedRevision) || !descriptor.operations.some(op => op.key === change.operationKey)) throw new BadRequestException("设置操作或版本无效");
    }
    private assertScopes(scopes: string[] | undefined, descriptor: any, change: ProviderSettingsChange) {
        const needed = descriptor.operations.find(op => op.key === change.operationKey).requiredScopes;
        if (scopes?.length && !needed.every(scope => scopes.includes(scope))) throw new ForbiddenException("scope_insufficient");
    }
    private async observe(row: AuthProviderIntegrationEntity, snapshot: ProviderSettingsSnapshot) {
        const latest = await this.integrations.findOne({ where: { integrationId: row.integrationId } });
        if (!latest) throw new NotFoundException("认证来源不存在");
        latest.discoverySnapshot = { ...latest.discoverySnapshot, settingsMethodRevisions: snapshot.methodRevisions };
        latest.failureSummary = null;
        const updated = await this.integrations.update({ integrationId: latest.integrationId }, { discoverySnapshot: latest.discoverySnapshot, failureSummary: null });
        if (!updated.affected) throw new NotFoundException("认证来源已删除");
    }
    private async invalidate(row: AuthProviderIntegrationEntity, methods: string[], operationId: string) {
        row.discoverySnapshot = { ...row.discoverySnapshot, settingsMethodRevisions: { ...(row.discoverySnapshot?.settingsMethodRevisions as Record<string, string> || {}),
            ...Object.fromEntries(methods.map(method => [method, "pending:" + operationId])) } };
        const updated = await this.integrations.update({ integrationId: row.integrationId }, { discoverySnapshot: row.discoverySnapshot });
        if (!updated.affected) throw new NotFoundException("认证来源已删除");
        const repo = this.integrations.manager.getRepository(AuthConnectionEntity);
        for (const connection of await repo.find({ where: { integrationId: row.integrationId } })) {
            if (methods.includes(connection.upstreamMethodKey)) {
                connection.readinessSnapshot = { ...connection.readinessSnapshot, lastSuccessfulAuthAt: null };
                await repo.save(connection);
            }
        }
    }
    private reason(error: unknown) { return error instanceof ProviderManagementError ? error.reasonCode : "provider_management_unavailable"; }
    private async preflight<T>(operation: () => Promise<T>): Promise<T> {
        try { return await operation(); }
        catch (error) {
            if (error instanceof ProviderManagementError) throw new HttpException(error.reasonCode, error.reasonCode === "provider_management_unavailable" ? 502 : 403);
            throw error;
        }
    }
    private async failure(row: AuthProviderIntegrationEntity, reasonCode: string) {
        await this.integrations.update({ integrationId: row.integrationId }, { failureSummary: reasonCode, syncStatus: "failed" });
    }
}
