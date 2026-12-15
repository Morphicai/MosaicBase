import { databaseTransaction } from "../../../shared/database/transaction";
import { AuthConnectionEntity } from "../entities/auth-connection.entity";
import { AuthRealmConnectionEntity } from "../entities/auth-realm-connection.entity";
import { AuthRealmEntity } from "../entities/auth-realm.entity";
import { validateFields, ProviderInspection, ProviderInspectionContext, assertProviderInspection, assertSafeSettingsOutput } from "@mosaic-base/auth-provider-contract";
import { AuthProviderSourceService, integrationConfigRevision } from "../auth-provider-source.service";
import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { randomUUID } from "crypto";
import { Repository, In, Like } from "typeorm";
import { AuthExternalIdentityEntity } from "../entities/auth-external-identity.entity";
import { AuthSessionEntity } from "../entities/auth-session.entity";
import { AuthCanonicalIdentityEntity } from "../entities/auth-canonical-identity.entity";
import { AuthTransactionEntity } from "../entities/auth-transaction.entity";
import { AuthCredentialMutation } from "../auth-credential.service";
import { AuthCredentialService } from "../auth-credential.service";
import { AuthOnboardingPlanEntity } from "./auth-onboarding-plan.entity";
import { AuthOnboardingRunEntity, AuthOnboardingRunStatus } from "./auth-onboarding-run.entity";
import { AuthProviderIntegrationEntity, AuthIntegrationMode, AuthIntegrationStatus } from "./auth-provider-integration.entity";
import { ProviderOnboardingRegistry } from "./provider-onboarding.registry";
import { AuthControlPlaneService } from "../auth-control-plane.service";
import { AuthSsoDiscoveryService } from "../auth-sso-discovery.service";
import { OperationLogService } from "../../../shared/services/operation-log.service";
import { emitAdminSourceChanged } from "../../auth/auth-events";

@Injectable()
export class AuthProviderIntegrationService {
    constructor(
        @InjectRepository(AuthProviderIntegrationEntity) private readonly integrations: Repository<AuthProviderIntegrationEntity>,
        @InjectRepository(AuthOnboardingRunEntity) private readonly runs: Repository<AuthOnboardingRunEntity>,
        @InjectRepository(AuthOnboardingPlanEntity) private readonly plans: Repository<AuthOnboardingPlanEntity>,
        private readonly credentials: AuthCredentialService,
        private readonly catalog: ProviderOnboardingRegistry,
        private readonly control: AuthControlPlaneService,
        private readonly operationLogs: OperationLogService,
        private readonly sources: AuthProviderSourceService,
        private readonly discovery: AuthSsoDiscoveryService,
    ) {}

    async createSource(input: { providerKind: string; displayName: string; values: Record<string,unknown> }, actorId?:string, integrationKey?: string) {
        if(!input.displayName.trim())throw new BadRequestException("显示名称不能为空");
        const adapter = this.catalog.get(input.providerKind), kind=adapter.manifest.sourceKind;
        if (!kind) throw new BadRequestException("该适配器未提供来源配置能力");
        const normalized=this.normalizeSource(adapter,input.values,false);
        const key=integrationKey || sourceKey(input.providerKind);
        if (kind === "integration") {
            const row=await this.createIntegration({integrationKey:key,displayName:input.displayName,providerKind:input.providerKind,...normalized},actorId);
            return { sourceType:"integration", sourceKey:key, source:row };
        }
        const method=Object.values(adapter.manifest.runtimeMethods || {}).find(item=>item.driverKey===adapter.manifest.driverKey);
        if(!method)throw new BadRequestException("适配器未声明可执行登录方式");
        const row=await this.control.createConnection({connectionKey:key,displayName:input.displayName,driverKey:adapter.manifest.driverKey,
            methodKind:method.methodKind,...normalized} as any,actorId);
        return { sourceType:"connection", sourceKey:key, source:row };
    }

    async configureSource(type:string,key:string,input:{displayName:string;values:Record<string,unknown>},actorId?:string) {
        if(!input.displayName.trim())throw new BadRequestException("显示名称不能为空");
        if(type==="integration") {
            const row=await this.requireIntegration(key),adapter=this.catalog.get(row.providerKind);
            const normalized=this.normalizeSource(adapter,input.values,!!row.credentialRef);
            return this.configureIntegration(key,{displayName:input.displayName,...normalized},actorId);
        }
        if(type!=="connection")throw new BadRequestException("来源类型无效");
        const row=await this.connectionRepository().findOne({where:{connectionKey:key}});
        if(!row||row.integrationId||row.archivedAt)throw new NotFoundException("独立认证来源不存在");
        const candidates=this.catalog.list().filter(manifest=>manifest.sourceKind!=="integration" && manifest.driverKey===row.driverKey &&
            Object.values(manifest.runtimeMethods || {}).some(method=>method.methodKind===row.methodKind));
        if(candidates.length!==1)throw new BadRequestException("此独立来源尚无唯一的已部署配置适配器");
        const normalized=this.normalizeSource(this.catalog.get(candidates[0].providerKind),input.values,!!row.credentialRef);
        return this.control.updateConnectionConfiguration(key,{displayName:input.displayName,...normalized} as any,actorId);
    }

    private normalizeSource(adapter:ReturnType<ProviderOnboardingRegistry["get"]>, values:Record<string,unknown>, hasSecret:boolean) {
        const fields=adapter.manifest.sourcePublicFields || adapter.manifest.manualPublicFields;
        const secrets=adapter.manifest.runtimeSecretFields.map(field=>({...field,required:field.required&&!hasSecret}));
        if(Object.keys(values).some(key=>![...fields,...secrets].some(field=>field.key===key)))throw new BadRequestException("来源配置包含未知字段");
        if(fields.some(field=>field.disabled&&values[field.key]===true))throw new BadRequestException("当前尚未支持该登录能力");
        const validation=validateFields([...fields,...secrets],values);
        if(!validation.valid)throw new BadRequestException({message:"请补齐来源配置",errors:validation.errors});
        try {
            const result=adapter.normalizeSource?adapter.normalizeSource(values):adapter.normalizeManual(values);
            return result;
        } catch(error) {throw new BadRequestException(error instanceof Error ? error.message : "来源配置无效");}
    }

    async checkRecords(type:string,key:string) {
        if(!["integration","connection"].includes(type))throw new BadRequestException("来源类型无效");
        const integration=type==="integration"?await this.requireIntegration(key):null;
        const paths=await this.connectionRepository().find({where:integration?{integrationId:integration.integrationId}:{connectionKey:key}});
        if(!paths.length && !integration)throw new NotFoundException("来源不存在");
        const transactions=paths.length?await this.integrations.manager.getRepository(AuthTransactionEntity).find({where:{connectionId:In(paths.map(row=>row.connectionId))},order:{createdAt:"DESC"},take:20}):[];
        return { observedAt:integration?.lastDiscoveredAt||null,syncStatus:integration?.syncStatus||null,
            checks:paths.map(row=>({connectionKey:row.connectionKey,displayName:row.displayName,readiness:row.readinessSnapshot||null})),
            authentications:transactions.map(row=>({transactionId:row.transactionId,connectionKey:paths.find(path=>String(path.connectionId)===String(row.connectionId))?.connectionKey,
                status:row.status,createdAt:row.createdAt,consumedAt:row.consumedAt})) };
    }

    async listIntegrations() {
        const rows = await this.integrations.find({ order: { updatedAt: "DESC" } as any });
        return rows.map(safeIntegration);
    }

    async checkConnection(key: string) {
        const row=await this.connectionRepository().findOne({where:{connectionKey:key}});
        if(!row)throw new NotFoundException("Auth connection not found");return this.sources.check(row);
    }
    async createIntegration(input: { integrationKey: string; providerKind: string; displayName?: string; publicConfig?: Record<string, unknown>; runtimeSecret?: Record<string, string> }, actorId?: string) {
        this.catalog.get(input.providerKind);
        if (input.runtimeSecret) this.validateRuntimeSecret(input.providerKind, input.runtimeSecret);
        if (await this.integrations.findOne({ where: { integrationKey: input.integrationKey } })) throw new ConflictException("Integration key already exists");
        const config = safeRuntimeConfig(input.publicConfig || {}, this.catalog.get(input.providerKind).manifest.runtimePublicFields);
        assertSourceCarriesNoPolicy(config);
        const draft = this.integrations.create({ integrationKey: input.integrationKey, displayName: input.displayName?.trim() || input.integrationKey, providerKind: input.providerKind,
            mode: AuthIntegrationMode.MANUAL, ownerScope: "system", status: AuthIntegrationStatus.ACTIVE, enabled: true, sessionVersion: 1,
            publicConfig: config, credentialRef: null, credentialVersion: 1, syncStatus: "manual", discoverySnapshot: null });
        const mutations: AuthCredentialMutation[] = [];
        const row = await databaseTransaction(this.integrations.manager, async manager => {
            if (input.runtimeSecret) {
                const mutation = await this.credentials.storeForConnection(manager, null, assertStringMap(input.runtimeSecret), actorId);
                mutations.push(mutation); draft.credentialRef=mutation.metadata.credentialRef; draft.credentialVersion=mutation.metadata.version;
            }

            return manager.getRepository(AuthProviderIntegrationEntity).save(draft);
        });
        for (const mutation of mutations) await this.credentials.recordMutation(mutation, actorId);
        await this.discovery.invalidate();
        await this.audit("create_integration", row, actorId);
        return safeIntegration(row);
    }
    async configureIntegration(key: string, input: { displayName?: string; publicConfig?: Record<string, unknown>; runtimeSecret?: Record<string,string> }, actorId?: string) {
        const row = { ...await this.requireIntegration(key) };
        if (input.runtimeSecret) this.validateRuntimeSecret(row.providerKind, input.runtimeSecret);
        if (input.displayName !== undefined) {
            if (!input.displayName.trim()) throw new BadRequestException("显示名称不能为空");
            row.displayName=input.displayName.trim();
        }
        if (input.publicConfig) {
            const config = safeRuntimeConfig(input.publicConfig, this.catalog.get(row.providerKind).manifest.runtimePublicFields);
            assertSourceCarriesNoPolicy(config);
            const connected = await this.connectionRepository().count({ where: { integrationId: row.integrationId } });
            if (connected && (this.catalog.get(row.providerKind).manifest.identityFields || ["issuer", "clientId"]).some(field => row.publicConfig?.[field] !== config[field])) {
                throw new ConflictException("身份来源和登录应用已固定，更换时请新建认证来源");
            }
            row.publicConfig = config;
        }
        const mutations:AuthCredentialMutation[]=[];
        await databaseTransaction(this.integrations.manager, async manager=>{
            if(input.runtimeSecret){
                const prior = row.credentialRef ? await this.credentials.resolve(row.credentialRef) : {};
                const mutation=await this.credentials.storeForConnection(manager,row.credentialRef,{ ...prior, ...assertStringMap(input.runtimeSecret) },actorId);
                mutations.push(mutation);row.credentialRef=mutation.metadata.credentialRef;row.credentialVersion=mutation.metadata.version;
            }

            await manager.getRepository(AuthProviderIntegrationEntity).save(row);
        });
        for(const mutation of mutations)await this.credentials.recordMutation(mutation,actorId);
        await this.discovery.invalidate();
        await this.audit("configure_integration", row, actorId);
        return safeIntegration(row);
    }
    async setIntegrationStatus(key: string, enabled: boolean, sessionAction: "pause" | "revoke", actorId?: string) {
        const row=await this.requireIntegration(key);
        row.enabled=enabled;
        if(!enabled && sessionAction==="revoke")row.sessionVersion=(row.sessionVersion||1)+1;
        row.status=enabled ? row.syncStatus==="failed" ? AuthIntegrationStatus.DEGRADED : AuthIntegrationStatus.ACTIVE : AuthIntegrationStatus.DISABLED;
        await this.integrations.save(row);
        if (!enabled) {
            const connections = await this.integrations.manager.getRepository(AuthConnectionEntity).find({ where: { integrationId: row.integrationId as never } });
            for (const connection of connections) emitAdminSourceChanged({ connectionId: String(connection.connectionId) });
        }
        await this.discovery.invalidate();await this.audit("integration_"+sessionAction,row,actorId);return safeIntegration(row);
    }

    async deleteIntegration(key: string, actorId?: string) {
        const result = await databaseTransaction(this.integrations.manager, async manager => {
            const repo = manager.getRepository(AuthProviderIntegrationEntity);
            const row = await repo.findOne({ where: { integrationKey: key }, ...(manager.connection.options.type === "mysql" ? { lock: { mode: "pessimistic_write" as const } } : {}) });
            if (!row) throw new NotFoundException("认证来源不存在");
            const connectionRepo = manager.getRepository(AuthConnectionEntity);
            const connections = manager.connection.options.type === "mysql"
                ? await connectionRepo.createQueryBuilder("connection").where("connection.integrationId = :integrationId", { integrationId: row.integrationId }).setLock("pessimistic_write").getMany()
                : await connectionRepo.find({ where: { integrationId: row.integrationId } });
            const connectionIds = connections.map(connection => connection.connectionId);
            const externalIdentities = connectionIds.length ? await manager.getRepository(AuthExternalIdentityEntity).count({ where: { connectionId: In(connectionIds) } }) : 0;
            const sessions = connectionIds.length ? await manager.getRepository(AuthSessionEntity).count({ where: { connectionId: In(connectionIds) } }) : 0;
            const canonicalIdentities = await manager.getRepository(AuthCanonicalIdentityEntity).count({ where: { canonicalIssuer: Like(`mosaic://provider/${encodeURIComponent(String(row.integrationId))}/%`) } });
            if (externalIdentities || sessions || canonicalIdentities) throw new ConflictException("此来源已关联用户身份或用户会话，不能删除。请暂停来源以保留账号关系。");
            const runRepo = manager.getRepository(AuthOnboardingRunEntity);
            const runs = await runRepo.find({ where: { integrationKey: key }, select: ["runId"] });
            if (runs.length) await manager.getRepository(AuthOnboardingPlanEntity).delete({ runId: In(runs.map(run => run.runId)) });
            await runRepo.delete({ integrationKey: key });
            if (connectionIds.length) {
                await manager.getRepository(AuthTransactionEntity).delete({ connectionId: In(connectionIds) });
                await manager.getRepository(AuthRealmConnectionEntity).delete({ connectionId: In(connectionIds) });
                await connectionRepo.delete({ connectionId: In(connectionIds) });
            }
            await repo.delete({ integrationId: row.integrationId });
            const deletedCredentialRefs = await this.credentials.removeUnreferenced(manager, [row.credentialRef, row.provisioningCredentialRef, ...connections.map(connection => connection.credentialRef)]);
            return { row, deletedCredentialRefs, deletedConnections: connectionIds.length };
        });
        await this.discovery.invalidate();
        await this.audit("delete_integration", result.row, actorId);
        return { deleted: true, integrationKey: key, deletedCredentialRefs: result.deletedCredentialRefs, deletedConnections: result.deletedConnections };
    }
    private readonly inspections = new Map<string, Promise<ProviderInspection>>();

    private revision(row: AuthProviderIntegrationEntity): string {
        return integrationConfigRevision(row);
    }
    private async inspectionContext(row: AuthProviderIntegrationEntity): Promise<ProviderInspectionContext> {
        return { providerKind: row.providerKind, integrationKey: row.integrationKey, publicConfig: row.publicConfig || {},
            configRevision: this.revision(row), secrets: row.credentialRef ? await this.credentials.resolve(row.credentialRef) : undefined };
    }
    async inspection(key: string, force = false, actorId?: string): Promise<ProviderInspection> {
        const row = await this.requireIntegration(key);
        const cached = this.currentInspection(row);
        if (!force && cached) return cached;
        const pendingKey = String(row.integrationId) + ':' + this.revision(row);
        const pending = this.inspections.get(pendingKey);
        if (pending) return pending;
        const operation = this.inspectRow(row, actorId).finally(() => this.inspections.delete(pendingKey));
        this.inspections.set(pendingKey, operation);
        return operation;
    }
    private currentInspection(row: AuthProviderIntegrationEntity): ProviderInspection | null {
        const cached = row.discoverySnapshot;
        if (cached?.version !== 5 || cached.configRevision !== this.revision(row) ||
            !(Date.parse(String(cached.validUntil)) > Date.now()) || !Array.isArray(cached.methods)) return null;
        const { version, methods, inspectionGeneration, ...view } = cached;
        return { ...view, methods: methods.map(({ lastKnownUpstreamState, ...method }) => method) } as ProviderInspection;
    }

    private async inspectRow(row: AuthProviderIntegrationEntity, actorId?: string): Promise<ProviderInspection> {
        const context = await this.inspectionContext(row);
        const adapter = this.catalog.get(row.providerKind);
        const result = await adapter.inspect(context);
        assertProviderInspection(result);
        if (result.providerKind !== row.providerKind || result.scope.key !== row.integrationKey || result.configRevision !== context.configRevision) throw new BadRequestException('Plugin inspection scope mismatch');
        const latest = await this.requireIntegration(row.integrationKey);
        if (String(latest.integrationId) !== String(row.integrationId) || this.revision(latest) !== context.configRevision) throw new ConflictException('Source changed during inspection; please retry');
        const previous = latest.discoverySnapshot?.version === 5 ? latest.discoverySnapshot : null;
        const methods = result.methods.map(method => {
            const prior = (previous?.methods as any[] || []).find(item => item.methodKey === method.methodKey);
            return { ...method, lastKnownUpstreamState: method.upstreamState === 'unknown' ? prior?.lastKnownUpstreamState || prior?.upstreamState || 'unknown' : null };
        });
        for (const prior of (previous?.methods as any[] || [])) if (!methods.some(method => method.methodKey === prior.methodKey)) methods.push({ ...prior,
            listed: result.coverage.complete ? false : prior.listed, upstreamState: result.coverage.complete ? 'disabled' : 'unknown', lastKnownUpstreamState: result.coverage.complete ? null : prior.lastKnownUpstreamState || prior.upstreamState });
        const snapshot = { ...result, version: 5, methods, inspectionGeneration: latest.discoverySnapshot?.inspectionGeneration || null };
        const updated = await this.integrations.update({ integrationId: row.integrationId }, { discoverySnapshot: snapshot,
            lastDiscoveredAt: new Date(result.observedAt), syncStatus: result.connectionStatus === 'ready' ? 'runtime-probed' : result.connectionStatus,
            failureSummary: result.connectionStatus === 'ready' ? null : result.issues[0]?.code || null });
        if (!updated.affected) throw new NotFoundException('Auth integration deleted');
        await this.audit('inspect', latest, actorId);
        return result;
    }
    async methodDirectory(key: string, options?: { savedInspectionOnly?: boolean }) {
        const fresh = options?.savedInspectionOnly ? null : await this.inspection(key);
        const integration = await this.requireIntegration(key);
        const inspection = fresh || this.currentInspection(integration);
        if (!inspection) throw new ConflictException("AUTH_PROBE_REQUIRED");
        const paths = await this.connectionRepository().find({ where: { integrationId: integration.integrationId } });
        const adapter = this.catalog.get(integration.providerKind);
        const context = await this.inspectionContext(integration);
        const methods = (integration.discoverySnapshot.methods as any[] || inspection.methods);
        return { integration: safeIntegration(integration), inspection, complete: inspection.coverage.complete, observedAt: inspection.observedAt,
            methods: await Promise.all(methods.map(async method => {
            const connection = paths.find(path => path.upstreamMethodKey === method.methodKey);
                const runtime = adapter.describeMethod(context, method.methodKey);
                const declared = runtime && (Object.values(adapter.manifest.runtimeMethods || {}).some(item => item.driverKey === runtime.driverKey && item.methodKind === runtime.methodKind && item.mode === runtime.mode) ||
                    adapter.manifest.runtimeMethodFamilies?.some(item => item.driverKey === runtime.driverKey && item.mode === runtime.mode));
                const supported = !!declared && this.control.canExecuteDriver(runtime.driverKey);
                return { ...method, supported, unsupportedReason: supported ? null : declared ? 'runtime_driver_unavailable' : 'method_driver_not_implemented',
                    connectionKey: connection?.connectionKey || null, connectionId: connection?.connectionId || null,
                    localEnabled: connection?.enabled || false, check: connection ? await this.sources.check(connection) : { signIn: 'not_imported' },
                    realms: connection ? await this.integrations.manager.getRepository(AuthRealmConnectionEntity).find({ where: { connectionId: connection.connectionId } }) : [] };
            })) };
    }
    async readSettings(key: string) {
        const row = await this.requireIntegration(key), adapter = this.catalog.get(row.providerKind);
        if (!adapter.readSettings) throw new NotFoundException('此适配器未提供管理设置');
        const result = await adapter.readSettings(await this.inspectionContext(row)); assertSafeSettingsOutput(result); return result;
    }
    async updateSettings(key: string, change: import('@mosaic-base/auth-provider-contract').ProviderSettingsChange, actorId?: string) {
        const row = await this.requireIntegration(key), adapter = this.catalog.get(row.providerKind);
        if (!adapter.updateSettings || !adapter.manifest.settings?.operations.some(operation => operation.key === change?.operationKey)) throw new NotFoundException('此适配器未提供该管理操作');
        if (typeof change.expectedRevision !== 'string' || change.expectedRevision.length > 100 || JSON.stringify(change).length > 65536) throw new BadRequestException('管理设置输入无效');
        const result = await adapter.updateSettings(await this.inspectionContext(row), change); assertSafeSettingsOutput(result);
        await this.audit('update_supplier_settings', row, actorId);
        // A successful write is fact; a subsequent inspection failure must not imply it rolled back.
        // Retain the previous directory so a complete refresh can mark omitted methods disabled.
        const latest = await this.requireIntegration(key);
        const snapshot = { ...latest.discoverySnapshot, validUntil: new Date(0).toISOString(), inspectionGeneration: randomUUID() };
        await this.integrations.update({ integrationId: row.integrationId }, { discoverySnapshot: snapshot });
        return result;
    }
    /**
     * 按（上游方式 × 目标应用）派生登录方式（D3）：
     * - 目标应用经 realmKey 的 Realm 行解析;复用判定限于「同一上游方式 × 同一目标应用」——
     *   同一来源可向 client-app 与 admin-app 各派生一条方式行,策略互不污染;
     * - 纯协议方式(未指定 realmKey)全库复用既有派生行;
     * - 派生行 credentialRef 置空,运行时统一回落来源行凭据(D3,resolve 现有回落);
     * - 策略键(loginDomains/ssoEnforced)只能从方式层写入,派生不复制来源旧值(来源层已无策略)。
     */
    async importMethod(key: string, methodKey: string, input: { connectionKey?: string; realmKey?: string; isDefault?: boolean }, actorId?: string,
        options?: { savedInspectionOnly?: boolean }) {
        const row = await this.requireIntegration(key), directory = await this.methodDirectory(key, options);
        const method = directory.methods.find(item => item.methodKey === methodKey);
        if (!method?.supported) throw new BadRequestException('Method is not implemented by a deployed adapter');
        const runtime = this.catalog.get(row.providerKind).describeMethod(await this.inspectionContext(row), methodKey);
        const targetRealm = input.realmKey
            ? await this.connectionRepository().manager.getRepository(AuthRealmEntity).findOne({ where: { realmKey: input.realmKey } })
            : null;
        if (input.realmKey && !targetRealm) throw new NotFoundException('Auth realm not found');
        const targetApp = targetRealm ? (targetRealm.applicationKey || "client-app") : null;
        // 复用判定:(上游方式 × 目标应用)——目标应用经候选行的发布记录(含停用)推断
        const derived = await this.connectionRepository().find({ where: { integrationId: row.integrationId, upstreamMethodKey: methodKey } });
        const bindings = derived.length
            ? await this.connectionRepository().manager.getRepository(AuthRealmConnectionEntity).find({ where: { connectionId: In(derived.map((item) => item.connectionId)) as never } })
            : [];
        const realmById = new Map((await this.connectionRepository().manager.getRepository(AuthRealmEntity).find())
            .map((realm) => [String(realm.realmId), realm]));
        const appsOf = (connectionId: unknown) => new Set(bindings.filter((binding) => String(binding.connectionId) === String(connectionId))
            .map((binding) => realmById.get(String(binding.realmId))?.applicationKey || "client-app"));
        const existing = targetApp === null
            ? derived.find((item) => appsOf(item.connectionId).size === 0)
            : derived.find((item) => appsOf(item.connectionId).has(targetApp)) ??
                derived.find((item) => item.connectionKey === input.connectionKey && appsOf(item.connectionId).size === 0);
        if (existing) {
            if (input.realmKey && targetRealm) {
                // 复用幂等:已有该入口的发布记录则不重复绑定
                const alreadyPublished = bindings.some((binding) => String(binding.connectionId) === String(existing.connectionId)
                    && String(binding.realmId) === String(targetRealm.realmId));
                if (!alreadyPublished) {
                    await this.control.bindConnection(input.realmKey, { connectionId: String(existing.connectionId), enabled: false, isDefault: input.isDefault === true } as any, actorId);
                }
            }
            return { connectionKey: existing.connectionKey, reused: true };
        }
        const connection = await this.control.createConnection({ connectionKey: input.connectionKey || sourceKey(`${key}-${method.slug}`), displayName: method.name,
            driverKey: runtime.driverKey, integrationId: String(row.integrationId), upstreamMethodKey: methodKey, methodKind: runtime.methodKind, publicConfig: runtime.publicConfig } as any, actorId);
        if (input.realmKey) await this.control.bindConnection(input.realmKey, { connectionId: String(connection.connectionId), enabled: false, isDefault: input.isDefault === true } as any, actorId);
        return { connectionKey: connection.connectionKey, reused: false, next: method.configuration === 'needs_setup' ? 'configure_then_publish' : 'publish_when_ready' };
    }
    private async requireIntegration(key: string) {
        const row = await this.integrations.findOne({ where: { integrationKey: key } });
        if (!row) throw new NotFoundException('Auth integration not found');
        return row;
    }
    private validateRuntimeSecret(kind: string, input: Record<string, string>) {
        const adapter = this.catalog.get(kind);
        const fields = adapter.manifest.runtimeSecretFields.map(field => field.key);
        if (Object.keys(input).some(key => !fields.includes(key))) throw new BadRequestException('Unknown runtime credential field');
        assertStringMap(input);
        try { adapter.validateRuntimeSecret?.(input); }
        catch { throw new BadRequestException('运行凭据无效，请使用插件指定的凭据类型'); }
    }
    private connectionRepository() { return this.integrations.manager.getRepository(AuthConnectionEntity); }
    private async audit(action: string, row: AuthProviderIntegrationEntity, actorId?: string) {
        await this.operationLogs.createLog({ module: 'auth-onboarding', action, userId: actorId, description: `Auth integration ${action}`,
            afterData: { integrationKey: row.integrationKey, providerKind: row.providerKind, enabled: row.enabled, syncStatus: row.syncStatus } });
    }
}

function assertStringMap(value: Record<string, string>): Record<string, string> {
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.values(value).some(item => typeof item !== 'string' || !item || item.length > 16384)) throw new BadRequestException('Invalid runtime credentials');
    return { ...value };
}

function safeIntegration(row: AuthProviderIntegrationEntity) {
    return { displayName: row.displayName, integrationId: row.integrationId, integrationKey: row.integrationKey, providerKind: row.providerKind, mode: row.mode, status: row.status, enabled: row.enabled, sessionVersion: row.sessionVersion, publicConfig: row.publicConfig, credentialRef: row.credentialRef, credentialVersion: row.credentialVersion, failureSummary: row.failureSummary, provisioningCredentialRef: row.provisioningCredentialRef, lastDiscoveredAt: row.lastDiscoveredAt, syncStatus: row.syncStatus, configFingerprint: row.configFingerprint };
}

/**
 * 来源层消费策略拒收(P1/D2):loginDomains/ssoEnforced 的唯一权威在方式(LoginMethod)层,
 * 认证来源不承载消费策略——写入即拒绝,读取侧无合并回退。
 */
function assertSourceCarriesNoPolicy(config: Record<string, unknown>): void {
    if ("loginDomains" in config) throw new BadRequestException("登录域名是登录方式的消费策略,认证来源不承载;请在派生的登录方式上声明");
    if ("ssoEnforced" in config) throw new BadRequestException("强制 SSO 是登录方式的消费策略,认证来源不承载;请在派生的登录方式上开启");
}

function safeRuntimeConfig(value:Record<string,unknown>, pluginFields?:string[]):Record<string,unknown>{
    try { assertSafeSettingsOutput(value); }
    catch { throw new BadRequestException('Public configuration cannot contain credentials'); }
    if (Object.keys(value).some(key => /^(clientKey|publishableKey|anonKey|apiKey|privateKey)$/i.test(key))) throw new BadRequestException('Runtime keys must use Credential Store');
    const allowed=pluginFields || ["issuer","clientId","redirectUri","scope","discoveryUrl","jwksUrl","audience","projectUrl","projectRef","algorithms","accessTokenAudience","maxAge"];
    if(Object.keys(value).some(key=>!allowed.includes(key)))throw new BadRequestException("Unknown or sensitive runtime field");
    for(const field of ["issuer","redirectUri","discoveryUrl","jwksUrl","projectUrl"]){
        if(value[field]===undefined)continue;let url:URL;try{url=new URL(String(value[field]));}catch{throw new BadRequestException("Invalid runtime URL");}
        const local=process.env.NODE_ENV!=="production" && url.protocol==="http:" && ["localhost","127.0.0.1"].includes(url.hostname);
        if(url.protocol!=="https:"&&!local||url.username||url.password||url.hash)throw new BadRequestException("Runtime URL must be fixed HTTPS");
    }
    return { ...value, ...(value.clientId ? { scope: value.scope || "openid profile email" } : {}) };
}

function sourceKey(prefix:string):string { return prefix.toLowerCase().replace(/[^a-z0-9-]/g,"-").slice(0,45)+"-"+randomUUID().slice(0,8); }
