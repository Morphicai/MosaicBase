import { Interval } from "@nestjs/schedule";
import { AuthConnectionEntity } from "../entities/auth-connection.entity";
import { AuthRealmConnectionEntity } from "../entities/auth-realm-connection.entity";
import { OnboardingDiscoverySnapshot, ProviderMethod, ProviderManagementError, validateFields } from "@optimus/auth-provider-contract";
import { AuthProviderSourceService } from "../auth-provider-source.service";
import { BadRequestException, ConflictException, Injectable, NotFoundException, Optional } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { createHash, randomUUID } from "crypto";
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
import { OperationLogService } from "../../../shared/services/operation-log.service";
import { DEFAULT_CLIENT_AUTH_REALM_KEY } from "../../../shared/database/auth-bootstrap-definition";
import { ProviderProbeRegistry } from "./provider-probe.registry";
import { ProviderManagementRegistry } from "./provider-management.registry";

@Injectable()
export class AuthManagedDiscoveryService {
    constructor(
        @InjectRepository(AuthProviderIntegrationEntity) private readonly integrations: Repository<AuthProviderIntegrationEntity>,
        @InjectRepository(AuthOnboardingRunEntity) private readonly runs: Repository<AuthOnboardingRunEntity>,
        @InjectRepository(AuthOnboardingPlanEntity) private readonly plans: Repository<AuthOnboardingPlanEntity>,
        private readonly credentials: AuthCredentialService,
        private readonly catalog: ProviderOnboardingRegistry,
        private readonly control: AuthControlPlaneService,
        private readonly operationLogs: OperationLogService,
        private readonly sources: AuthProviderSourceService,
        @Optional() private readonly probes?: ProviderProbeRegistry,
        @Optional() private readonly management?: ProviderManagementRegistry,
    ) {}

    async createSource(input: { providerKind: string; displayName: string; values: Record<string,unknown>; managementCredential?: Record<string,string> }, actorId?:string) {
        if(!input.displayName.trim())throw new BadRequestException("显示名称不能为空");
        const adapter = this.catalog.get(input.providerKind), kind=adapter.manifest.sourceKind;
        if (!kind) throw new BadRequestException("该适配器未提供来源配置能力");
        const normalized=this.normalizeSource(adapter,input.values,false);
        const key=sourceKey(input.providerKind);
        if (kind === "integration") {
            const row=await this.createIntegration({integrationKey:key,displayName:input.displayName,providerKind:input.providerKind,...normalized,managementCredential:input.managementCredential},actorId);
            return { sourceType:"integration", sourceKey:key, source:row };
        }
        if (input.managementCredential) throw new BadRequestException("该来源无需管理凭据");
        const method=Object.values(adapter.manifest.runtimeMethods || {}).find(item=>item.driverKey===adapter.manifest.driverKey);
        if(!method)throw new BadRequestException("适配器未声明可执行登录方式");
        const row=await this.control.createConnection({connectionKey:key,displayName:input.displayName,driverKey:adapter.manifest.driverKey,
            methodKind:method.methodKind,...normalized} as any,actorId);
        return { sourceType:"connection", sourceKey:key, source:row };
    }

    async configureSource(type:string,key:string,input:{displayName:string;values:Record<string,unknown>;managementCredential?:Record<string,string>},actorId?:string) {
        if(!input.displayName.trim())throw new BadRequestException("显示名称不能为空");
        if(type==="integration") {
            const row=await this.requireIntegration(key),adapter=this.catalog.get(row.providerKind);
            const normalized=this.normalizeSource(adapter,input.values,!!row.credentialRef);
            return this.configureIntegration(key,{displayName:input.displayName,...normalized,managementCredential:input.managementCredential},actorId);
        }
        if(type!=="connection")throw new BadRequestException("来源类型无效");
        const row=await this.connectionRepository().findOne({where:{connectionKey:key}});
        if(!row||row.integrationId||row.archivedAt)throw new NotFoundException("独立认证来源不存在");
        const candidates=this.catalog.list().filter(manifest=>manifest.sourceKind!=="integration" && manifest.driverKey===row.driverKey &&
            Object.values(manifest.runtimeMethods || {}).some(method=>method.methodKind===row.methodKind));
        if(candidates.length!==1)throw new BadRequestException("此独立来源尚无唯一的已部署配置适配器");
        const normalized=this.normalizeSource(this.catalog.get(candidates[0].providerKind),input.values,!!row.credentialRef);
        if(input.managementCredential)throw new BadRequestException("该来源无需管理凭据");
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
            if(adapter.manifest.sourceKind==="local" && !(result.publicConfig.loginIdentifiers as string[])?.includes("username"))throw new Error("请开放当前已支持的用户名登录");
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
    async createIntegration(input: { integrationKey: string; providerKind: string; displayName?: string; publicConfig?: Record<string, unknown>; runtimeSecret?: Record<string, string>; managementCredential?: Record<string,string> }, actorId?: string) {
        this.catalog.get(input.providerKind);
        if (await this.integrations.findOne({ where: { integrationKey: input.integrationKey } })) throw new ConflictException("Integration key already exists");
        const config = safeRuntimeConfig(input.publicConfig || {});
        const draft = this.integrations.create({ integrationKey: input.integrationKey, displayName: input.displayName?.trim() || input.integrationKey, providerKind: input.providerKind,
            mode: input.managementCredential ? AuthIntegrationMode.MANAGED : AuthIntegrationMode.MANUAL, ownerScope: "system", status: AuthIntegrationStatus.ACTIVE, enabled: true, sessionVersion: 1,
            publicConfig: config, credentialRef: null, credentialVersion: 1, syncStatus: "manual", discoverySnapshot: null });
        if (input.managementCredential) await this.assertManagementScope(draft, input.managementCredential);
        const mutations: AuthCredentialMutation[] = [];
        const row = await this.integrations.manager.transaction(async manager => {
            if (input.runtimeSecret) {
                const mutation = await this.credentials.storeForConnection(manager, null, assertStringMap(input.runtimeSecret), actorId);
                mutations.push(mutation); draft.credentialRef=mutation.metadata.credentialRef; draft.credentialVersion=mutation.metadata.version;
            }
            if (input.managementCredential) {
                const mutation = await this.credentials.storeForConnection(manager, null, assertStringMap(input.managementCredential), actorId);
                mutations.push(mutation); draft.provisioningCredentialRef=mutation.metadata.credentialRef;
            }
            return manager.getRepository(AuthProviderIntegrationEntity).save(draft);
        });
        for (const mutation of mutations) await this.credentials.recordMutation(mutation, actorId);
        await this.audit("create_integration", row, actorId);
        if (input.managementCredential) await this.rediscover(row.integrationKey, actorId);
        return safeIntegration(row);
    }
    async configureIntegration(key: string, input: { displayName?: string; publicConfig?: Record<string, unknown>; runtimeSecret?: Record<string,string>; managementCredential?: Record<string,string> }, actorId?: string) {
        const row = { ...await this.requireIntegration(key) };
        if (input.displayName !== undefined) {
            if (!input.displayName.trim()) throw new BadRequestException("显示名称不能为空");
            row.displayName=input.displayName.trim();
        }
        if (input.publicConfig) {
            const config = safeRuntimeConfig(input.publicConfig);
            const connected = await this.connectionRepository().count({ where: { integrationId: row.integrationId } });
            if (connected && ["issuer","clientId","projectRef","projectUrl","jwksUrl","discoveryUrl"].some(field => row.publicConfig?.[field] !== config[field])) {
                throw new ConflictException("身份来源和登录应用已固定，更换时请新建认证来源");
            }
            row.publicConfig = config;
        }
        if (input.managementCredential) await this.assertManagementScope(row,input.managementCredential);
        const mutations:AuthCredentialMutation[]=[];
        await this.integrations.manager.transaction(async manager=>{
            if(input.runtimeSecret){
                const mutation=await this.credentials.storeForConnection(manager,row.credentialRef,assertStringMap(input.runtimeSecret),actorId);
                mutations.push(mutation);row.credentialRef=mutation.metadata.credentialRef;row.credentialVersion=mutation.metadata.version;
            }
            if(input.managementCredential){
                const mutation=await this.credentials.storeForConnection(manager,row.provisioningCredentialRef,assertStringMap(input.managementCredential),actorId);
                mutations.push(mutation);row.provisioningCredentialRef=mutation.metadata.credentialRef;row.mode=AuthIntegrationMode.MANAGED;
            }
            await manager.getRepository(AuthProviderIntegrationEntity).save(row);
        });
        for(const mutation of mutations)await this.credentials.recordMutation(mutation,actorId);
        await this.audit("configure_integration", row, actorId);
        if (input.managementCredential) await this.rediscover(key, actorId);
        return safeIntegration(row);
    }
    async setIntegrationStatus(key: string, enabled: boolean, sessionAction: "pause" | "revoke", actorId?: string) {
        const row=await this.requireIntegration(key);row.enabled=enabled;
        if(!enabled && sessionAction==="revoke")row.sessionVersion=(row.sessionVersion||1)+1;
        row.status=enabled ? row.syncStatus==="failed" ? AuthIntegrationStatus.DEGRADED : AuthIntegrationStatus.ACTIVE : AuthIntegrationStatus.DISABLED;
        await this.integrations.save(row);await this.audit("integration_"+sessionAction,row,actorId);return safeIntegration(row);
    }

    async deleteIntegration(key: string, actorId?: string) {
        const result = await this.integrations.manager.transaction(async manager => {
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
            const canonicalIdentities = await manager.getRepository(AuthCanonicalIdentityEntity).count({ where: { canonicalIssuer: Like(`optimus://provider/${encodeURIComponent(String(row.integrationId))}/%`) } });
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
        await this.audit("delete_integration", result.row, actorId);
        return { deleted: true, integrationKey: key, deletedCredentialRefs: result.deletedCredentialRefs, deletedConnections: result.deletedConnections };
    }
    async methodDirectory(key: string) {
        const integration=await this.requireIntegration(key);
        const paths=await this.connectionRepository().find({where:{integrationId:integration.integrationId}});
        const manifest = this.catalog.get(integration.providerKind).manifest;
        let discovered=Array.isArray(integration.discoverySnapshot?.methods) ? integration.discoverySnapshot.methods as any[] : [];
        if (!discovered.length && integration.providerKind === "supabase" && this.probes?.has("supabase-google") && integration.credentialRef) {
            discovered = await this.probeIntegration(integration, manifest);
        }
        const methods=discovered.length ? discovered : manifest.runtimeMethods?.federated ? [{methodKey:"hosted-login",kind:"federated",interaction:"redirect",displayName:integration.providerKind,upstreamState:"unknown",capabilities:{signIn:true,signUp:false,recovery:false}}] : [];
        return {integration:safeIntegration(integration),complete:integration.discoverySnapshot?.complete===true,observedAt:integration.lastDiscoveredAt,
            methods:await Promise.all(methods.map(async method=>{
                const connection=paths.find(path=>path.upstreamMethodKey===method.methodKey);
                const runtime=manifest.runtimeMethods?.[method.kind];
                const supported=!!runtime && this.control.canExecuteDriver(runtime.driverKey);
                return {...method,supported,unsupportedReason:supported?null:runtime?"runtime_driver_unavailable":"method_driver_not_implemented",connectionKey:connection?.connectionKey||null,connectionId:connection?.connectionId||null,
                    localEnabled:connection?.enabled||false,check:connection?await this.sources.check(connection):{signIn:"not_imported"},
                    realms:connection?await this.integrations.manager.getRepository(AuthRealmConnectionEntity).find({where:{connectionId:connection.connectionId}}):[]};
            }))};
    }

    private async probeIntegration(integration: AuthProviderIntegrationEntity, manifest: ReturnType<ProviderOnboardingRegistry["get"]>["manifest"]): Promise<any[]> {
        const secrets = await this.credentials.resolve(integration.credentialRef!);
        const result = await this.probes.probe("supabase-google", {
            connectionId: `integration:${integration.integrationId}`,
            connectionKey: integration.integrationKey,
            driverKey: "supabase-google",
            integrationId: String(integration.integrationId),
            publicConfig: integration.publicConfig || {},
            secrets,
        }, { integrationKey: integration.integrationKey });
        const methods = result.methods?.length ? result.methods : Object.entries(manifest.runtimeMethods || {}).map(([methodKey, method]) => ({
            methodKey, kind: method.methodKind, interaction: method.interaction, displayName: methodKey,
            upstreamState: "unknown" as const, capabilities: { signIn: true, signUp: false, recovery: false },
        } as ProviderMethod));
        const snapshot: OnboardingDiscoverySnapshot = {
            providerKind: integration.providerKind,
            discoveredAt: result.checkedAt,
            expiresAt: result.validUntil,
            resources: [{ connectionKey: integration.integrationKey, projectRef: integration.publicConfig?.projectRef || null }],
            redacted: true,
            complete: result.status === "ready",
            methods,
            warnings: result.reasonCode ? [result.reasonCode] : [],
            scope: { projectRef: typeof integration.publicConfig?.projectRef === "string" ? integration.publicConfig.projectRef : null },
        };
        integration.discoverySnapshot = snapshot as any;
        integration.lastDiscoveredAt = new Date(result.checkedAt);
        integration.syncStatus = result.status === "ready" ? "runtime-probed" : "partial";
        integration.failureSummary = result.reasonCode || null;
        const updated = await this.integrations.update({ integrationId: integration.integrationId }, {
            discoverySnapshot: integration.discoverySnapshot, lastDiscoveredAt: integration.lastDiscoveredAt, syncStatus: integration.syncStatus, failureSummary: integration.failureSummary });
        if (!updated.affected) throw new NotFoundException("认证来源已删除");
        return methods;
    }
    async importMethod(key:string,methodKey:string,input:{connectionKey?:string;realmKey?:string;isDefault?:boolean},actorId?:string){
        const row=await this.requireIntegration(key),directory=await this.methodDirectory(key);
        const method=directory.methods.find(item=>item.methodKey===methodKey);
        if(!method || !method.supported)throw new BadRequestException("Method is not implemented by a deployed adapter");
        const existing=await this.connectionRepository().findOne({where:{integrationId:row.integrationId,upstreamMethodKey:methodKey}});
        if(existing)return{connectionKey:existing.connectionKey,reused:true};
        const config = isRecord((method as any).upstreamConfig) ? pickRuntimeResource((method as any).upstreamConfig) : {};
        const runtime=this.catalog.get(row.providerKind).manifest.runtimeMethods[method.kind];
        const connection=await this.control.createConnection({connectionKey:input.connectionKey || sourceKey(`${key}-${method.kind}`),displayName:method.displayName,driverKey:runtime.driverKey,integrationId:String(row.integrationId),upstreamMethodKey:methodKey,
            methodKind:runtime.methodKind,publicConfig:config} as any,actorId);
        if(input.realmKey)await this.control.bindConnection(input.realmKey,{connectionId:String(connection.connectionId),enabled:false,isDefault:false} as any,actorId);
        return{connectionKey:connection.connectionKey,reused:false,next:method.kind==="google"&&!row.credentialRef?"configure_runtime_then_trial":"trial_then_publish"};
    }
    async rediscover(integrationKey: string, actorId?: string) {
        const row=await this.requireIntegration(integrationKey);
        if(!row.provisioningCredentialRef)throw new BadRequestException("Integration has no management credential");
        const adapter=this.catalog.get(row.providerKind);
        if(!adapter.discover)throw new BadRequestException("Management discovery is not supported");
        try {
            const provisioning = await this.credentials.resolve(row.provisioningCredentialRef);
            const management = this.management?.get(row.providerKind);
            const managementToken = management?.authenticate ? await management.authenticate(provisioning) : null;
            if (managementToken && managementToken.accessToken !== provisioning.accessToken && row.provisioningCredentialRef) {
                await this.credentials.rotate(row.provisioningCredentialRef, managementCredentialPayload(provisioning, managementToken), actorId);
            }
            const snapshot = managementToken && management?.discover
                ? await management.discover(managementToken, { providerKind: row.providerKind, integrationKey, publicConfig: row.publicConfig || {}, providerScope: managementToken.providerScope })
                : adapter.discover ? await adapter.discover(provisioning, { publicConfig: row.publicConfig || {} })
                : (() => { throw new BadRequestException("Management discovery is not supported"); })();
            let settingsRevisions: Record<string, string> | undefined;
            if (managementToken && management?.readSettings) {
                try { settingsRevisions = (await management.readSettings(managementToken, { providerKind: row.providerKind, integrationKey, publicConfig: row.publicConfig || {}, providerScope: managementToken.providerScope })).methodRevisions; }
                catch { /* Settings observation failure never erases an existing revision. */ }
            }
            row.discoverySnapshot={...mergeSnapshot(row.discoverySnapshot, snapshot), ...(settingsRevisions ? { settingsMethodRevisions: settingsRevisions } : {})};row.lastDiscoveredAt=new Date();row.syncStatus=snapshot.complete ? "discovered" : "partial";row.failureSummary=null;
            row.status=row.enabled ? snapshot.complete ? AuthIntegrationStatus.ACTIVE : AuthIntegrationStatus.DEGRADED : AuthIntegrationStatus.DISABLED;
            const updated = await this.integrations.update({ integrationId: row.integrationId }, { discoverySnapshot: row.discoverySnapshot,
                lastDiscoveredAt: row.lastDiscoveredAt, syncStatus: row.syncStatus, failureSummary: row.failureSummary, status: row.status });
            if (!updated.affected) throw new NotFoundException("认证来源已删除");
            await this.audit("rediscover",row,actorId);return this.methodDirectory(integrationKey);
        } catch(error) {row.syncStatus="failed";row.failureSummary=error instanceof ProviderManagementError ? error.reasonCode : "provider_management_unavailable";if(row.enabled)row.status=AuthIntegrationStatus.DEGRADED;
            const updated = await this.integrations.update({ integrationId: row.integrationId }, { syncStatus: row.syncStatus, failureSummary: row.failureSummary, status: row.status });
            if (!updated.affected) throw new NotFoundException("认证来源已删除");
            await this.audit("rediscover_failed",row,actorId);return this.methodDirectory(integrationKey);}
    }
    @Interval(5*60_000)
    async reconcile():Promise<void>{
        const rows=await this.integrations.find({where:{enabled:true,mode:AuthIntegrationMode.MANAGED}});
        for(const row of rows)if(row.provisioningCredentialRef)await this.rediscover(row.integrationKey).catch(()=>undefined);
    }
    private async requireIntegration(key:string){const row=await this.integrations.findOne({where:{integrationKey:key}});if(!row)throw new NotFoundException("Auth integration not found");return row;}
    private connectionRepository(){return this.integrations.manager.getRepository(AuthConnectionEntity);}
    private async audit(action:string,row:AuthProviderIntegrationEntity,actorId?:string){await this.operationLogs.createLog({module:"auth-onboarding",action,userId:actorId,description:`Auth integration ${action}`,afterData:{integrationKey:row.integrationKey,providerKind:row.providerKind,enabled:row.enabled,syncStatus:row.syncStatus,observedAt:row.lastDiscoveredAt,failureSummary:row.failureSummary}});}

    private async assertManagementScope(row: AuthProviderIntegrationEntity, payload: Record<string,string>): Promise<void> {
        const adapter = this.catalog.get(row.providerKind);
        if (!adapter.discover) throw new BadRequestException("Management discovery is not supported");
        if (!validateFields(adapter.manifest.provisioningCredentialFields, payload).valid) throw new BadRequestException("Management credential is incomplete");
        if (row.publicConfig?.projectRef && payload.projectRef !== row.publicConfig.projectRef) throw new ConflictException("管理凭据必须属于当前 Supabase 项目");
        if (row.provisioningCredentialRef) {
            const prior = await this.credentials.resolve(row.provisioningCredentialRef);
            if ((adapter.manifest.managementIdentityFields || []).some(field => prior[field] !== payload[field])) {
                throw new ConflictException("Management scope is fixed; create a new integration");
            }
        }
    }

    async discover(input: { providerKind: string; integrationKey: string; provisioningPayload: Record<string, unknown>; displayName?: string; publicConfig?: Record<string, unknown>; requireExistingIntegrationId?: string; realmKey?: string; isDefault?: boolean; actorId?: string }) {
        const adapter = this.catalog.get(input.providerKind);
        if (!adapter.manifest.capabilities.includes("managed") || !adapter.manifest.capabilities.includes("discover")) {
            throw new BadRequestException("Provider does not support managed discovery");
        }
        const provisioning = assertStringMap(input.provisioningPayload);
        if (!adapter.discover) throw new BadRequestException("Provider has no management discovery implementation");
        const existing = await this.integrations.findOne({ where: { integrationKey: input.integrationKey } });
        if (input.requireExistingIntegrationId !== undefined && (!existing || String(existing.integrationId) !== input.requireExistingIntegrationId)) {
            throw new ConflictException("Auth source changed during authorization");
        }
        if (existing && existing.providerKind !== input.providerKind) throw new ConflictException("Integration provider kind is fixed");
        if (existing) await this.assertManagementScope(existing, provisioning);
        const publicConfig = safeRuntimeConfig(input.publicConfig || existing?.publicConfig || {});
        if (existing && input.publicConfig && ["issuer", "clientId", "projectRef", "projectUrl"].some(key => existing.publicConfig?.[key] !== publicConfig[key])) {
            throw new ConflictException("Management source is fixed; create a new integration");
        }
        const management = this.management?.get(input.providerKind);
        const managementToken = management?.authenticate ? await management.authenticate(provisioning) : null;
        const snapshot = managementToken && management?.discover
            ? await management.discover(managementToken, { providerKind: input.providerKind, integrationKey: input.integrationKey, publicConfig, providerScope: managementToken.providerScope })
            : adapter.discover ? await adapter.discover(provisioning, { publicConfig })
            : (() => { throw new BadRequestException("Provider has no management discovery implementation"); })();
        const credentialPayload = managementToken ? managementCredentialPayload(provisioning, managementToken) : provisioning;
        const provisioningRef = (existing?.provisioningCredentialRef
            ? await this.credentials.rotate(existing.provisioningCredentialRef, credentialPayload, input.actorId)
            : await this.credentials.create(credentialPayload, input.actorId)).credentialRef;
        const realmKey = input.realmKey || DEFAULT_CLIENT_AUTH_REALM_KEY;
        const isDefault = input.isDefault === true;
        const configFingerprint = hash(snapshot);
        const planFingerprint = hash({ snapshot, realmKey, isDefault });
        const integration = await this.integrations.save(this.integrations.create({
            integrationId: existing?.integrationId,
            integrationKey: input.integrationKey,
            displayName: input.displayName?.trim() || existing?.displayName || input.integrationKey,
            providerKind: input.providerKind,
            mode: AuthIntegrationMode.MANAGED,
            ownerScope: existing?.ownerScope || "system",
            provisioningCredentialRef: provisioningRef,
            enabled: existing ? existing.enabled : true,
            sessionVersion: existing?.sessionVersion || 1,
            publicConfig, credentialRef: existing?.credentialRef || null, credentialVersion: existing?.credentialVersion || 1,
            status: existing?.enabled === false ? AuthIntegrationStatus.DISABLED : snapshot.complete ? AuthIntegrationStatus.ACTIVE : AuthIntegrationStatus.DEGRADED,
            lastDiscoveredAt: new Date(),
            lastVerifiedAt: existing?.lastVerifiedAt || null,
            syncStatus: snapshot.complete ? "discovered" : "partial",
            configFingerprint,
            discoverySnapshot: mergeSnapshot(existing?.discoverySnapshot, snapshot),
            failureSummary: null,
        }));
        await this.operationLogs.createLog({ module: "auth-onboarding", action: "discover", description: `Provider discovery ${input.integrationKey}`, userId: input.actorId, afterData: { integrationKey: input.integrationKey, providerKind: input.providerKind, configFingerprint } });
        const run = await this.runs.save(this.runs.create({
            runId: randomUUID(), providerKind: input.providerKind, mode: "managed", integrationKey: input.integrationKey,
            actorId: input.actorId || null, status: AuthOnboardingRunStatus.AWAITING_CONFIRMATION,
            expiresAt: new Date(Date.now() + 15 * 60 * 1000), planVersion: 1, idempotencyKey: planFingerprint, failureSummary: null,
        }));
        const resources = Array.isArray(snapshot.resources) ? snapshot.resources : [];
        const plan = await this.plans.save(this.plans.create({
            runId: run.runId, version: 1, configFingerprint: planFingerprint, expiresAt: run.expiresAt,
            actions: [
                ...resources.map((resource: any) => ({ action: "create", resource: "auth-connection", key: resource.connectionKey, summary: `Create ${input.providerKind} Connection`, highImpact: false })),
                { action: "bind", resource: "auth-realm", key: realmKey, summary: realmBindingSummary(realmKey), highImpact: false, isDefault },
            ],
            publicPreview: { providerKind: input.providerKind, resources }, permissionSummary: adapter.manifest.minimumProvisioningScopes || [], confirmedAt: null, confirmedBy: null, appliedAt: null,
        }));
        return { integration: safeIntegration(integration), runId: run.runId, status: run.status, plan: { runId: plan.runId, version: plan.version, actions: plan.actions, publicPreview: plan.publicPreview, permissionSummary: plan.permissionSummary, configFingerprint: plan.configFingerprint, expiresAt: plan.expiresAt } };
    }

    async apply(input: { runId: string; planVersion: number; providerKind: string; connectionKey: string; realmKey?: string; isDefault?: boolean; actorId?: string }) {
        const run = await this.runs.findOne({ where: { runId: input.runId } });
        if (!run || run.status !== AuthOnboardingRunStatus.AWAITING_CONFIRMATION) throw new BadRequestException("Onboarding run is not awaiting confirmation");
        if (run.expiresAt.getTime() <= Date.now() || run.planVersion !== input.planVersion) throw new BadRequestException("Onboarding plan is expired or stale");
        if (run.providerKind !== input.providerKind) throw new BadRequestException("Provider kind does not match onboarding run");
        const plan = await this.plans.findOne({ where: { runId: input.runId, version: input.planVersion } });
        if (!plan) throw new BadRequestException("Onboarding plan not found");
        const resources = (plan.publicPreview.resources || []) as Array<Record<string, unknown>>;
        const resource = resources.length === 1 ? resources[0] : resources.find(item => item.connectionKey === input.connectionKey);
        if (!resource) throw new BadRequestException("Select a specific discovered method using integration import");
        const realmKey = input.realmKey || DEFAULT_CLIENT_AUTH_REALM_KEY;
        const isDefault = input.isDefault === true;
        const binding = (plan.actions || []).find((action: any) => action?.action === "bind" && action?.resource === "auth-realm");
        if (!binding || binding.key !== realmKey || Boolean(binding.isDefault) !== isDefault) throw new BadRequestException("Submitted Realm target does not match the preview plan");
        const integration = await this.requireIntegration(run.integrationKey);
        const manifest = this.catalog.get(input.providerKind).manifest;
        const methodKind = typeof resource.kind === "string" ? resource.kind : "federated";
        const runtime = manifest.runtimeMethods?.[methodKind] || manifest.runtimeMethods?.federated;
        const runtimeAvailable = runtime && (typeof (this.control as any).canExecuteDriver !== "function" || this.control.canExecuteDriver(runtime.driverKey));
        if (!runtimeAvailable) throw new BadRequestException("Discovered method has no deployed runtime adapter");
        const publicConfig = { ...integration.publicConfig, ...pickRuntimeResource(resource) };
        const connection = await this.control.createConnection({ connectionKey: input.connectionKey || String(resource.connectionKey), integrationId: String(integration.integrationId), driverKey: runtime.driverKey, methodKind: runtime.methodKind, upstreamMethodKey: typeof resource.methodKey === "string" ? resource.methodKey : null, publicConfig } as any, input.actorId);
        await this.control.bindConnection(realmKey, { connectionId: String(connection.connectionId), enabled: false, isDefault: false } as any, input.actorId);
        run.status = AuthOnboardingRunStatus.COMPLETED;
        await this.runs.save(run);
        await this.operationLogs.createLog({ module: "auth-onboarding", action: "apply_managed", description: `应用托管 Provider onboarding plan ${run.runId}`, userId: input.actorId, afterData: { runId: run.runId, providerKind: input.providerKind, connectionKey: input.connectionKey } });
        plan.confirmedAt = new Date(); plan.confirmedBy = input.actorId || null; plan.appliedAt = new Date(); await this.plans.save(plan);
        return { runId: run.runId, status: run.status, connection };
    }
}

function assertStringMap(value: Record<string, unknown>): Record<string, string> {
    const output: Record<string, string> = {};
    for (const [key, item] of Object.entries(value)) {
        if (!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(key) || typeof item !== "string" || !item) throw new BadRequestException("Provisioning payload must be a non-empty string map");
        output[key] = item;
    }
    return output;
}

export function managementCredentialPayload(previous: Record<string, string>, token: { accessToken: string; refreshToken?: string; expiresAt?: string; scopes?: string[]; providerScope?: Record<string, string | null> }): Record<string, string> {
    const scope = token.providerScope || {};
    return {
        ...previous,
        accessToken: token.accessToken,
        ...(token.refreshToken ? { refreshToken: token.refreshToken } : {}),
        ...(token.expiresAt ? { expiresAt: token.expiresAt } : {}),
        ...(token.scopes?.length ? { scopes: token.scopes.join(" ") } : {}),
        ...(typeof scope.projectRef === "string" ? { projectRef: scope.projectRef } : {}),
        ...(typeof scope.tenantDomain === "string" ? { domain: scope.tenantDomain } : {}),
    };
}

function hash(value: unknown): string {
    return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function safeIntegration(row: AuthProviderIntegrationEntity) {
    return { displayName: row.displayName, integrationId: row.integrationId, integrationKey: row.integrationKey, providerKind: row.providerKind, mode: row.mode, status: row.status, enabled: row.enabled, sessionVersion: row.sessionVersion, publicConfig: row.publicConfig, credentialRef: row.credentialRef, credentialVersion: row.credentialVersion, failureSummary: row.failureSummary, provisioningCredentialRef: row.provisioningCredentialRef, lastDiscoveredAt: row.lastDiscoveredAt, syncStatus: row.syncStatus, configFingerprint: row.configFingerprint };
}

function realmBindingSummary(realmKey: string): string {
    return realmKey === DEFAULT_CLIENT_AUTH_REALM_KEY ? "绑定默认 C端认证入口" : `绑定 Realm ${realmKey}`;
}

function safeRuntimeConfig(value:Record<string,unknown>):Record<string,unknown>{
    const allowed=["issuer","clientId","redirectUri","scope","discoveryUrl","jwksUrl","audience","projectUrl","projectRef","algorithms","accessTokenAudience","maxAge"];
    if(Object.keys(value).some(key=>!allowed.includes(key)))throw new BadRequestException("Unknown or sensitive runtime field");
    for(const field of ["issuer","redirectUri","discoveryUrl","jwksUrl","projectUrl"]){
        if(value[field]===undefined)continue;let url:URL;try{url=new URL(String(value[field]));}catch{throw new BadRequestException("Invalid runtime URL");}
        const local=process.env.NODE_ENV!=="production" && url.protocol==="http:" && ["localhost","127.0.0.1"].includes(url.hostname);
        if(url.protocol!=="https:"&&!local||url.username||url.password||url.hash)throw new BadRequestException("Runtime URL must be fixed HTTPS");
    }
    return { ...value, ...(value.clientId ? { scope: value.scope || "openid profile email" } : {}) };
}

/** Missing rows are closure evidence only for a complete directory; partial observations retain prior facts. */
function mergeSnapshot(previous: Record<string,unknown> | null | undefined, snapshot: any): Record<string,unknown> {
    const old = new Map<string,any>((Array.isArray(previous?.methods) ? previous.methods : []).map((method:any) => [method.methodKey, method]));
    const methods = (snapshot.methods || []).map((method:any) => {
        const prior = old.get(method.methodKey); old.delete(method.methodKey);
        if (!snapshot.complete || method.upstreamState === "unknown") return { ...prior, ...method,
            upstreamState: "unknown", lastKnownUpstreamState: prior?.lastKnownUpstreamState || prior?.upstreamState || "unknown" };
        return { ...method, lastKnownUpstreamState: null };
    });
    for (const method of old.values()) methods.push({ ...method, upstreamState: snapshot.complete ? "disabled" : "unknown",
        lastKnownUpstreamState: snapshot.complete ? null : method.lastKnownUpstreamState || method.upstreamState });
    return { ...(previous?.settingsMethodRevisions ? { settingsMethodRevisions: previous.settingsMethodRevisions } : {}), ...snapshot, methods };
}

function pickRuntimeResource(resource: Record<string, unknown>): Record<string, unknown> {
    const allowed = ["connection"];
    return Object.fromEntries(Object.entries(resource).filter(([key]) => allowed.includes(key)));
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return !!value && typeof value === "object" && !Array.isArray(value);
}

function sourceKey(prefix:string):string { return prefix.toLowerCase().replace(/[^a-z0-9-]/g,"-").slice(0,45)+"-"+randomUUID().slice(0,8); }
