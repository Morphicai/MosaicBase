import { databaseTransaction } from "../../shared/database/transaction";
import { supabaseGoogleConfig } from "./providers/supabase-google.provider";
import { betterAuthMethodConfig } from './providers/better-auth-oidc.provider';
import { AuthProviderIntegrationEntity } from "./onboarding/auth-provider-integration.entity";
import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { STANDARD_AUTH_METHOD_ICONS } from "@mosaic-base/auth-provider-contract";
import { InjectRepository } from "@nestjs/typeorm";
import { EntityManager, In, Not, Repository } from "typeorm";
import { OperationLogService } from "../../shared/services/operation-log.service";
import { AuthConnectionEntity, AuthConnectionResourceKind, AuthMethodKind } from "./entities/auth-connection.entity";
import { AuthIdentityDomainEntity } from "./entities/auth-identity-domain.entity";
import { AuthRealmConnectionEntity } from "./entities/auth-realm-connection.entity";
import { AuthRealmEntity } from "./entities/auth-realm.entity";
import { ClientSessionService } from "./client-session.service";
import { ServiceRegistryEntity } from "../service-ops/service-registry.entity";
import { readRemoteConfig } from "./providers/remote-provider";
import { allowedAuthDriverKeys, isAuthDriverKey } from "./auth-control.constants";
import { AuthEntryDomain, authEntryDomainOf, parseAuthEntryDomain } from "./auth-entry-domain";
import { authApplicationKeyScalar } from "./auth-application-domain";
import { AuthApplicationEntity, COMPLETION_POLICY_SESSION_ISSUERS, KNOWN_COMPLETION_POLICY_REFS, KNOWN_SESSION_ISSUER_REFS } from "./entities/auth-application.entity";
import { BindAuthConnectionDto, CreateAuthConnectionDto, CreateAuthIdentityDomainDto, CreateAuthRealmDto, UpdateAuthConnectionConfigurationDto, UpdateAuthIdentityDomainLinkPolicyDto, UpdateAuthRealmBindingDto, UpdateAuthRealmDto } from "./dto/auth-control.dto";
import { DEFAULT_AUTH_DOMAIN_LINK_POLICY, parseAuthDomainLinkPolicy } from "./auth-domain-link-policy";
import { collectLoginDomainClaims, connectionLoginDomains, connectionSsoEnforced, normalizeLoginPolicy, SSO_IDP_LOCKED_FIELDS } from "./auth-login-domains";
import { AuthCredentialService } from "./auth-credential.service";
import { DEFAULT_LOCAL_PASSWORD_POLICY, parseLocalPasswordPolicy } from "@mosaic-base/auth-provider-contract";
import { assertGoogleMethodConfig } from "./providers/google-preset";
import { AuthProviderRegistry } from "./providers/auth-provider-registry.service";
import { AuthProviderSourceService } from "./auth-provider-source.service";
import { AuthSsoDiscoveryService } from "./auth-sso-discovery.service";
import { defaultPasswordLoginLabel, isPublicTextReference } from "@mosaic-base/site-contract";
import { emitAdminSourceChanged } from "../auth/auth-events";

// Public OIDC fields such as `accessTokenAudience` and `jwksUrl` contain “token/key”
// in their names but are not credentials. Reject explicit secret-bearing names instead.
const SECRET_FIELD = /(^|_)(client[_-]?secret|app[_-]?secret|signing[_-]?secret|jwt[_-]?secret|api[_-]?key|private[_-]?key|password|credential[_-]?ref|access[_-]?token|refresh[_-]?token)($|_)/i;

const clearPublicationCommand = {
    publicationRevision: () => "publication_revision + 1",
    lastPublicationCommand: null,
};

@Injectable()
export class AuthControlPlaneService {
    constructor(
        @InjectRepository(AuthConnectionEntity) private readonly connections: Repository<AuthConnectionEntity>,
        @InjectRepository(AuthRealmEntity) private readonly realms: Repository<AuthRealmEntity>,
        @InjectRepository(AuthRealmConnectionEntity) private readonly bindings: Repository<AuthRealmConnectionEntity>,
        @InjectRepository(AuthIdentityDomainEntity) private readonly domains: Repository<AuthIdentityDomainEntity>,
        @InjectRepository(ServiceRegistryEntity) private readonly serviceRegistry: Repository<ServiceRegistryEntity>,
        private readonly operationLogs: OperationLogService,
        private readonly sessions: ClientSessionService,
        private readonly credentials: AuthCredentialService,
        private readonly providerRegistry: AuthProviderRegistry,
        private readonly sources: AuthProviderSourceService,
        private readonly discovery: AuthSsoDiscoveryService,
    ) {}

    canExecuteDriver(driverKey: string): boolean {
        return isAuthDriverKey(driverKey) && this.providerRegistry.has(driverKey);
    }

    /**
     * 应用注册（identity-application-model）：创建应用 = 受授权管理员插入一行数据，
     * 能力引用必须在已注册泳道内；新增应用零代码分支、零枚举扩展。
     */
    async createApplication(dto: { applicationKey: string; name: string; sessionIssuerRef: string; completionPolicyRef: string }, actorId?: string): Promise<Record<string, unknown>> {
        const repo = this.connections.manager.getRepository(AuthApplicationEntity);
        if (await repo.findOne({ where: { applicationKey: dto.applicationKey } })) throw new ConflictException("Application key already exists");
        if (!KNOWN_SESSION_ISSUER_REFS.includes(dto.sessionIssuerRef as never)) throw new BadRequestException(`未知会话签发器: ${dto.sessionIssuerRef}`);
        if (!KNOWN_COMPLETION_POLICY_REFS.includes(dto.completionPolicyRef as never)) throw new BadRequestException(`未知完成策略: ${dto.completionPolicyRef}`);
        // 组合一致性(review M1):两个 ref 各自合法不代表组合成立——交叉组合(如
        // admin-ticket + client-jit)会让某个引用形同虚设,注册时即拒绝。
        if (COMPLETION_POLICY_SESSION_ISSUERS[dto.completionPolicyRef] !== dto.sessionIssuerRef) {
            throw new BadRequestException(`完成策略 ${dto.completionPolicyRef} 只能搭配会话签发器 ${COMPLETION_POLICY_SESSION_ISSUERS[dto.completionPolicyRef]}`);
        }
        const row = await repo.save(repo.create({
            applicationKey: dto.applicationKey, name: dto.name.trim(),
            sessionIssuerRef: dto.sessionIssuerRef, completionPolicyRef: dto.completionPolicyRef, enabled: true,
        }));
        await this.operationLogs.createLog({
            module: "auth-control", action: "create_application", description: `创建应用 ${row.applicationKey}`,
            userId: actorId, afterData: { applicationKey: row.applicationKey, sessionIssuerRef: row.sessionIssuerRef, completionPolicyRef: row.completionPolicyRef },
        });
        return { applicationId: row.applicationId, applicationKey: row.applicationKey, name: row.name, sessionIssuerRef: row.sessionIssuerRef, completionPolicyRef: row.completionPolicyRef, enabled: row.enabled };
    }

    /** 应用目录：应用 → 其 Realm 入口 → 经发布关系关联的方式（启停/排序沿用 binding 语义）。 */
    async listApplications(): Promise<Record<string, unknown>[]> {
        const [applications, realms, bindings, connections] = await Promise.all([
            this.connections.manager.getRepository(AuthApplicationEntity).find(),
            this.realms.find(), this.bindings.find(), this.connections.find(),
        ]);
        const connectionById = new Map(connections.map((connection) => [String(connection.connectionId), connection]));
        return applications.sort((a, b) => a.applicationKey.localeCompare(b.applicationKey)).map((application) => {
            const appRealms = realms.filter((realm) => realm.applicationKey === application.applicationKey);
            const realmIds = new Set(appRealms.map((realm) => String(realm.realmId)));
            const published = bindings.filter((binding) => realmIds.has(String(binding.realmId)))
                .map((binding) => ({ connectionKey: connectionById.get(String(binding.connectionId))?.connectionKey ?? String(binding.connectionId),
                    realmKey: appRealms.find((realm) => String(realm.realmId) === String(binding.realmId))?.realmKey,
                    enabled: binding.enabled, isDefault: binding.isDefault, displayOrder: binding.displayOrder }))
                .sort((a, b) => a.displayOrder - b.displayOrder || a.connectionKey.localeCompare(b.connectionKey));
            return {
                applicationKey: application.applicationKey, name: application.name,
                sessionIssuerRef: application.sessionIssuerRef, completionPolicyRef: application.completionPolicyRef,
                enabled: application.enabled,
                realms: appRealms.map((realm) => ({ realmKey: realm.realmKey, name: realm.name, enabled: realm.enabled })),
                methods: published,
            };
        });
    }

    async createIdentityDomain(dto: CreateAuthIdentityDomainDto, actorId?: string): Promise<Record<string, unknown>> {
        if (await this.domains.findOne({ where: { domainKey: dto.domainKey } })) {
            throw new ConflictException("Identity domain key already exists");
        }
        const row = await this.domains.save(this.domains.create({
            domainKey: dto.domainKey,
            name: dto.name,
            ownerScope: "system",
            enabled: true,
            linkPolicy: DEFAULT_AUTH_DOMAIN_LINK_POLICY,
        })).catch((error) => {
            const code = error?.driverError?.code || error?.code;
            if (["ER_DUP_ENTRY", "SQLITE_CONSTRAINT_UNIQUE", "SQLITE_CONSTRAINT_PRIMARYKEY", "23505"].includes(code)) {
                throw new ConflictException("Identity domain key already exists");
            }
            throw error;
        });
        await this.operationLogs.createLog({ module: "auth-control", action: "create_identity_domain", description: `创建 Identity Domain ${row.domainKey}`, userId: actorId, afterData: { identityDomainId: row.identityDomainId, domainKey: row.domainKey } });
        return { identityDomainId: row.identityDomainId, domainKey: row.domainKey, name: row.name, enabled: row.enabled, linkPolicy: row.linkPolicy };
    }

    async updateIdentityDomainLinkPolicy(domainKey: string, dto: UpdateAuthIdentityDomainLinkPolicyDto, actorId?: string): Promise<Record<string, unknown>> {
        const domain = await this.domains.findOne({ where: { domainKey, enabled: true } });
        if (!domain) throw new NotFoundException("Identity domain not found or disabled");
        const policy = parseAuthDomainLinkPolicy(dto.policy);
        domain.linkPolicy = policy;
        await this.domains.save(domain);
        await this.operationLogs.createLog({ module: "auth-control", action: "update_identity_domain_link_policy", description: `更新 Identity Domain ${domain.domainKey} 账号关联策略`, userId: actorId, afterData: { identityDomainId: domain.identityDomainId, policy } });
        return { identityDomainId: domain.identityDomainId, domainKey: domain.domainKey, linkPolicy: policy };
    }

    async createConnection(dto: CreateAuthConnectionDto, actorId?: string): Promise<Record<string, unknown>> {
        const connectionKey = dto.connectionKey;
        if (!isAuthDriverKey(dto.driverKey)) {
            throw new BadRequestException(`未允许的 Auth Driver: ${dto.driverKey}; 当前允许值: ${allowedAuthDriverKeys().join(", ")}`);
        }
        // D9：方式不持标量应用归属——归属只经发布关系(绑定)表达,创建时不定域;
        // 「管理端不承载域名路由/内置密码」等规则在发布(bindConnection/updateBinding)时按目标 Realm 判定。
        if (!this.providerRegistry.has(dto.driverKey)) {
            throw new BadRequestException(`Auth Driver 未在当前部署注册: ${dto.driverKey}`);
        }
        // methodKind 解析顺序:内置密码 > 调用方显式指定 > generic-oidc 缺省 federated >
        // 按 Driver 清单唯一推导(feishu-web 等单方法 Driver;推导不出才为 null,绑定期再拦)。
        const methodKind = dto.driverKey === "local-password" ? AuthMethodKind.PASSWORD : dto.methodKind ?? (dto.driverKey === "generic-oidc" ? AuthMethodKind.FEDERATED : this.sources.defaultMethodKindForDriver(dto.driverKey));
        if (methodKind !== null && (typeof methodKind !== 'string' || !/^[a-zA-Z0-9._:-]{1,32}$/.test(methodKind))) throw new BadRequestException('Invalid adapter method kind');
        if (dto.methodKind && dto.methodKind !== methodKind) throw new BadRequestException("Auth methodKind 与 Driver 不匹配");
        const integration = dto.integrationId ? await this.connections.manager.getRepository(AuthProviderIntegrationEntity).findOne({ where: { integrationId: dto.integrationId } }) : null;
        if (dto.integrationId && (!integration || !integration.enabled)) throw new BadRequestException("Auth integration is unavailable");
        const effectivePublicConfig = { ...(integration?.publicConfig || {}), ...(dto.publicConfig || {}) };
        const effectiveCredentialRef = dto.credentialRef || integration?.credentialRef;
        if (methodKind === AuthMethodKind.GOOGLE) {
            if (!["generic-oidc", "supabase-google", "better-auth-oidc"].includes(dto.driverKey)) throw new BadRequestException("Google 登录需要受支持的 Driver");
            // An integrated path may be imported before the shared runtime secret
            // is configured. Runtime checks and publication still require it.
            if (!integration && !effectiveCredentialRef && !dto.runtimeSecret) throw new BadRequestException("Google 登录需要 Credential Store 引用");
            if (dto.driverKey === "supabase-google") supabaseGoogleConfig(effectivePublicConfig);
            else if (dto.driverKey === 'better-auth-oidc') betterAuthMethodConfig({ connectionId: '', connectionKey: '', driverKey: dto.driverKey, publicConfig: effectivePublicConfig });
            else assertGoogleMethodConfig(effectivePublicConfig);
            if (effectiveCredentialRef) await this.credentials.getMetadata(effectiveCredentialRef);
        }
        if (dto.driverKey === "remote-provider") {
            const remote = readRemoteConfig(dto.publicConfig || {});
            const service = await this.serviceRegistry.findOne({ where: { key: remote.remoteService, enabled: true } });
            if (!service || !Array.isArray(service.grants) || !service.grants.includes("identity:assert")) {
                throw new BadRequestException("Remote Provider service must be registered with identity:assert before creating the Connection");
            }
        }
        const existing = await this.connections.findOne({ where: { connectionKey } });
        if (existing) throw new ConflictException("Auth connection key already exists");
        const publicConfig = normalizeConnectionPublicConfig(dto.driverKey, dto.publicConfig);
        // 派生方式(D3):协议键可回落来源行,创建时不强制方式行自带 issuer/clientId/redirectUri。
        if (publicConfig && integration && dto.driverKey !== "local-password") assertKnownDriverPublicConfig(dto.driverKey, { ...effectivePublicConfig });
        const loginPolicyConfig = publicConfig ? normalizeLoginPolicy(publicConfig) : publicConfig;
        if (loginPolicyConfig?.ssoEnforced === true) {
            throw new BadRequestException("新建 Connection 不能直接开启强制 SSO;请先创建、绑定并完成一次成功登录,确认身份源可用后再开启");
        }
        await this.assertLoginDomainPolicy(undefined, loginPolicyConfig);
        const input = this.connections.create({
            connectionKey,
            displayName: dto.displayName?.trim() || connectionKey,
            driverKey: dto.driverKey,
            methodKind,
            ownerScope: "system",
            integrationId: integration ? String(integration.integrationId) : null,
            upstreamMethodKey: dto.upstreamMethodKey || null,
            sessionVersion: 1,
            resourceKind: dto.resourceKind === AuthConnectionResourceKind.TEST
                ? AuthConnectionResourceKind.TEST
                : AuthConnectionResourceKind.STANDARD,
            archivedAt: null,
            archivedBy: null,
            credentialRef: dto.credentialRef ?? null,
            credentialVersion: 1,
            publicConfig: loginPolicyConfig,
            enabled: true,
        });
        let mutation: Awaited<ReturnType<AuthCredentialService["storeForConnection"]>> | undefined;
        const row = dto.runtimeSecret ? await databaseTransaction(this.connections.manager, async manager => {
            mutation = await this.credentials.storeForConnection(manager, null, dto.runtimeSecret, actorId);
            input.credentialRef = mutation.metadata.credentialRef; input.credentialVersion = mutation.metadata.version;
            return manager.getRepository(AuthConnectionEntity).save(input);
        }) : await this.connections.save(input);
        if (mutation) await this.credentials.recordMutation(mutation, actorId);
        await this.discovery.invalidate();
        await this.operationLogs.createLog({ module: "auth-control", action: "create_connection", description: `创建 Auth Connection ${row.connectionKey}`, userId: actorId, afterData: safeConnection(row) });
        return this.presentConnection(row);
    }

    async createRealm(dto: CreateAuthRealmDto, actorId?: string): Promise<Record<string, unknown>> {
        const realmKey = dto.realmKey;
        const domain = await this.domains.findOne({ where: { identityDomainId: dto.identityDomainId, enabled: true } });
        if (!domain) throw new NotFoundException("Identity domain not found or disabled");
        const existing = await this.realms.findOne({ where: { realmKey } });
        if (existing) throw new ConflictException("Auth realm key already exists");
        // Realm 定应用归属与方式一致(关卡①):applicationKey 指向已注册应用行(内置两行随迁移
        // 播种),entryDomain 为旧写法映射(admin→admin-app);创建后不可更改。
        let applicationKey: string;
        if (dto.applicationKey) {
            const application = await this.connections.manager.getRepository(AuthApplicationEntity)
                .findOne({ where: { applicationKey: dto.applicationKey, enabled: true } });
            if (!application) throw new BadRequestException("应用未注册或已停用");
            applicationKey = dto.applicationKey;
        } else {
            const entryDomain = parseAuthEntryDomain(dto.entryDomain);
            if (!entryDomain) throw new BadRequestException("入口域必须是 client 或 admin");
            applicationKey = entryDomain;
        }
        const row = await this.realms.save(this.realms.create({
            realmKey,
            name: dto.name,
            identityDomainId: dto.identityDomainId,
            applicationKey,
            publicConfig: sanitizeRealmPublicConfig(dto.publicConfig),
            sessionPolicy: null,
            enabled: true,
        }));
        await this.operationLogs.createLog({ module: "auth-control", action: "create_realm", description: `创建 Auth Realm ${row.realmKey}`, userId: actorId, afterData: { realmId: row.realmId, realmKey: row.realmKey, applicationKey } });
        return { realmId: row.realmId, realmKey: row.realmKey, identityDomainId: row.identityDomainId, entryDomain: authEntryDomainOf(row) === AuthEntryDomain.ADMIN ? "admin" : "client", applicationKey, enabled: row.enabled };
    }

    /**
     * Update safe Realm runtime configuration. Existing fields are merged so a
     * completion redirect cannot erase another administrator-owned policy.
     */
    async updateRealm(realmKey: string, dto: UpdateAuthRealmDto, actorId?: string): Promise<Record<string, unknown>> {
        const realm = await this.realms.findOne({ where: { realmKey } });
        if (!realm) throw new NotFoundException("Auth realm not found");
        const publicConfig = sanitizePublicConfig(dto.publicConfig);
        if (publicConfig) realm.publicConfig = sanitizeRealmPublicConfig({ ...(realm.publicConfig || {}), ...publicConfig });
        const saved = await this.realms.save(realm);
        await this.operationLogs.createLog({
            module: "auth-control",
            action: "update_realm",
            description: `更新 Auth Realm ${saved.realmKey}`,
            userId: actorId,
            afterData: { realmId: saved.realmId, realmKey: saved.realmKey, publicConfig: saved.publicConfig },
        });
        return {
            realmId: saved.realmId,
            realmKey: saved.realmKey,
            identityDomainId: saved.identityDomainId,
            publicConfig: saved.publicConfig,
            enabled: saved.enabled,
        };
    }

    async bindConnection(realmKey: string, dto: BindAuthConnectionDto, actorId?: string): Promise<Record<string, unknown>> {
        validateBindingConfig(dto.bindingConfig);
        const realm = await this.realms.findOne({ where: { realmKey, enabled: true } });
        const connection = await this.connections.findOne({ where: { connectionId: dto.connectionId, enabled: true } });
        if (!realm || !connection || connection.archivedAt) throw new NotFoundException("Auth realm or connection not found");
        // 发布规则(D9/关卡②):绑定即「方式发布到应用入口」。
        // 管理端应用入口不承载域名路由,也不接受内置密码方式——规则挂在发布动作上而非方式的标量归属。
        if (authEntryDomainOf(realm) === AuthEntryDomain.ADMIN) {
            if (connectionLoginDomains(connection.publicConfig).length) {
                throw new BadRequestException("登录域名路由仅适用于 client-app 入口,发布到管理端应用的方式不能声明登录域名");
            }
            if (connection.driverKey === "local-password") {
                throw new BadRequestException("管理端应用入口不支持内置密码方式");
            }
        }
        // Test Connections are deliberately absent from the normal console
        // picker, but an isolated E2E harness may bind one explicitly through
        // this super-admin control-plane API. Runtime callers still need the
        // exact Connection key; a test Connection is never a default option.
        const existing = await this.bindings.findOne({ where: { realmId: realm.realmId, connectionId: connection.connectionId } });
        if (existing) throw new ConflictException("Auth connection already bound to realm");
        const enabled = dto.enabled !== false;
        if (!enabled && dto.isDefault) throw new BadRequestException("Disabled binding cannot be default");
        const config = dto.bindingConfig;
        const bindingConfig = sanitizePublicConfig(connection.driverKey === "local-password" &&
            config?.displayName === undefined && config?.displayNameReference === undefined
            ? { ...config, ...defaultPasswordLoginLabel() } : config);
        if (enabled) await this.assertPublishable(connection, { bindingConfig } as AuthRealmConnectionEntity);
        // 发布即参与目标应用的域名路由:同应用内已有声明在此复核(应用内唯一,跨应用不冲突)
        await this.assertPublishableDomains(connection, authApplicationKeyScalar(realm));

        if (dto.isDefault) {
            await this.bindings.update({ realmId: realm.realmId, isDefault: true }, { isDefault: false, ...clearPublicationCommand });
        }
        const row = await this.bindings.save(this.bindings.create({
            realmId: realm.realmId,
            connectionId: connection.connectionId,
            enabled,
            isDefault: dto.isDefault === true,
            displayOrder: dto.displayOrder ?? 0,
            bindingConfig,
        }));
        await this.discovery.invalidate();
        await this.operationLogs.createLog({ module: "auth-control", action: "bind_connection", description: `绑定 Auth Connection ${connection.connectionKey} 到 ${realm.realmKey}`, userId: actorId, afterData: { realmKey, connectionId: connection.connectionId, isDefault: row.isDefault } });
        return { realmConnectionId: row.realmConnectionId, realmKey, connectionId: connection.connectionId, enabled: row.enabled, isDefault: row.isDefault };
    }

    async updateBinding(realmKey: string, connectionKey: string, dto: UpdateAuthRealmBindingDto, actorId?: string,
        publication?: { expectedRevision: number; command: string }): Promise<Record<string, unknown>> {
        const realm = await this.realms.findOne({ where: { realmKey, enabled: true } });
        const connection = await this.connections.findOne({ where: { connectionKey } });
        if (!realm || !connection) throw new NotFoundException("Auth realm or connection not found");
        const current = await this.bindings.findOne({ where: { realmId: realm.realmId, connectionId: connection.connectionId } });
        if (!current) throw new NotFoundException("Auth realm binding not found");
        const binding = { ...current };
        if (publication) {
            if (binding.lastPublicationCommand === publication.command) return this.publicationResult(realmKey, connectionKey, binding);
            if (binding.publicationRevision !== publication.expectedRevision) throw new ConflictException("AUTH_PUBLICATION_CONFLICT");
        }
        if (dto.enabled === true && (!connection.enabled || connection.archivedAt)) {
            throw new BadRequestException("Unavailable Connection cannot be enabled for this Realm");
        }
        if (dto.enabled === false && dto.isDefault === true) throw new BadRequestException("Disabled binding cannot be default");
        if (dto.isDefault === true && (dto.enabled === false || (dto.enabled === undefined && !binding.enabled) || !connection.enabled || connection.archivedAt)) {
            throw new BadRequestException("Unavailable Connection cannot be the default");
        }
        if (dto.bindingConfig) {
            validateBindingConfig(dto.bindingConfig);
            binding.bindingConfig = { ...binding.bindingConfig, ...dto.bindingConfig };
        }
        if (dto.enabled === true || dto.isDefault === true) await this.assertPublishable(connection, binding);
        // 发布门禁与 bindConnection 同构(review 修复):重新启用/设默认=重新发布,
        // admin 入口拒收域名/密码方式,域名冲突按目标应用复核——updateBinding 不得绕过。
        if (dto.enabled === true) {
            if (authEntryDomainOf(realm) === AuthEntryDomain.ADMIN) {
                if (connectionLoginDomains(connection.publicConfig).length) {
                    throw new BadRequestException("登录域名路由仅适用于 client-app 入口,发布到管理端应用的方式不能声明登录域名");
                }
                if (connection.driverKey === "local-password") {
                    throw new BadRequestException("管理端应用入口不支持内置密码方式");
                }
            }
            await this.assertPublishableDomains(connection, authApplicationKeyScalar(realm));
        }
        if (dto.isDefault === true) await this.bindings.update({
            realmId: realm.realmId, realmConnectionId: Not(binding.realmConnectionId), isDefault: true,
        }, { isDefault: false, ...clearPublicationCommand });
        if (dto.enabled === false && dto.sessionAction !== "pause") binding.sessionVersion = (binding.sessionVersion || 1) + 1;
        if (dto.enabled !== undefined) binding.enabled = dto.enabled;
        if (dto.displayOrder !== undefined) binding.displayOrder = dto.displayOrder;
        if (dto.isDefault !== undefined) binding.isDefault = dto.isDefault;
        if (!binding.enabled) binding.isDefault = false;
        const previousRevision = binding.publicationRevision || 0;
        binding.publicationRevision = previousRevision + 1;
        binding.lastPublicationCommand = publication?.command ?? null;
        const changed = await this.bindings.update({ realmConnectionId: binding.realmConnectionId, publicationRevision: previousRevision }, {
            enabled: binding.enabled, isDefault: binding.isDefault, sessionVersion: binding.sessionVersion,
            displayOrder: binding.displayOrder, bindingConfig: binding.bindingConfig,
            publicationRevision: binding.publicationRevision, lastPublicationCommand: binding.lastPublicationCommand,
        });
        if (!changed.affected) {
            const latest = await this.bindings.findOne({ where: { realmConnectionId: binding.realmConnectionId } });
            if (publication && latest?.lastPublicationCommand === publication.command) return this.publicationResult(realmKey, connectionKey, latest);
            throw new ConflictException("AUTH_PUBLICATION_CONFLICT");
        }
        if (dto.enabled === false) emitAdminSourceChanged({ connectionId: String(connection.connectionId), realmId: String(realm.realmId) });
        if (dto.enabled === false && dto.sessionAction !== "pause") await this.sessions.revokeByRealmConnection(String(realm.realmId), String(connection.connectionId), binding.sessionVersion);
        const result = this.publicationResult(realmKey, connectionKey, binding);
        await this.discovery.invalidate();
        await this.operationLogs.createLog({ module: "auth-control", action: "update_realm_binding", description: `更新 ${realmKey} 的 ${connectionKey} 绑定`, userId: actorId, afterData: result });
        return result;
    }

    private publicationResult(realmKey: string, connectionKey: string, binding: AuthRealmConnectionEntity) {
        return { realmKey, connectionKey, enabled: binding.enabled, isDefault: binding.isDefault, displayOrder: binding.displayOrder,
            revision: binding.publicationRevision };
    }

    async setConnectionStatus(connectionKey: string, enabled: boolean, actorId?: string, sessionAction: "pause" | "revoke" = "revoke"): Promise<Record<string, unknown>> {
        const connection = await this.connections.findOne({ where: { connectionKey } });
        if (!connection) throw new NotFoundException("Auth connection not found");
        if (connection.archivedAt && enabled) throw new BadRequestException("Archived Connection must be restored before it can be enabled");
        if (enabled) await this.assertLoginDomainPolicy(undefined, connection.publicConfig, String(connection.connectionId));
        if (connection.enabled === enabled && sessionAction !== "revoke") return this.presentConnection(connection);

        connection.enabled = enabled;
        if (!enabled && sessionAction === "revoke") connection.sessionVersion = (connection.sessionVersion || 1) + 1;
        await this.connections.save(connection);
        if (!enabled) emitAdminSourceChanged({ connectionId: String(connection.connectionId) });
        if (!enabled && sessionAction === "revoke") {
            // The coarse kill switch revokes sessions, while each Realm binding
            // retains its administrator-selected state for a later re-enable.
            await this.sessions.revokeByConnection(connection.connectionId);
        }
        await this.discovery.invalidate();
        await this.operationLogs.createLog({
            module: "auth-control",
            action: enabled ? "enable_connection" : "disable_connection",
            description: `${enabled ? "启用" : "停用"} Auth Connection ${connection.connectionKey}`,
            userId: actorId,
            afterData: safeConnection(connection),
        });
        return this.presentConnection(connection);
    }

    /**
     * Mutate only runtime-safe configuration. Stable keys, drivers and bindings
     * remain immutable here so existing identity/session references survive.
     */
    async updateConnectionConfiguration(connectionKey: string, dto: UpdateAuthConnectionConfigurationDto, actorId?: string): Promise<Record<string, unknown>> {
        if (dto.publicConfig === undefined && dto.runtimeSecret === undefined && dto.displayName === undefined && dto.sessionPolicy === undefined) {
            throw new BadRequestException("至少需要提交公开配置或新的运行时 Secret");
        }
        const connection = await this.connections.findOne({ where: { connectionKey } });
        if (!connection) throw new NotFoundException("Auth connection not found");
        const before = safeConnection(connection);
        const updated = { ...connection };
        if (dto.displayName !== undefined) {
            if (!dto.displayName.trim()) throw new BadRequestException("显示名称不能为空");
            updated.displayName = dto.displayName.trim();
        }
        if (dto.sessionPolicy !== undefined) {
            if (typeof dto.sessionPolicy.requireProviderLease !== "boolean" || Object.keys(dto.sessionPolicy).some(key => key !== "requireProviderLease")) throw new BadRequestException("会话租约策略无效");
            updated.sessionPolicy = dto.sessionPolicy;
        }

        if (dto.publicConfig !== undefined) {
            const incoming = normalizeConnectionPublicConfig(updated.driverKey, dto.publicConfig);
            if (!incoming) throw new BadRequestException("公开配置必须是对象");
            // 合并语义:漏发键保留、null 显式删除、其余覆盖——漏发不再静默清掉协议键/消费策略。
            // local-password 是封闭 Policy 契约(整体即所提交,parse 填默认值),保持整体替换语义。
            const publicConfig = updated.driverKey === "local-password" ? incoming : mergePublicConfig(updated.publicConfig, incoming);
            // 派生方式(D3):方式行只写消费策略时,协议键按来源行校验——协议归属来源层,方式行不必复制。
            const protocolFallback = updated.integrationId
                ? ((await this.connections.manager.getRepository(AuthProviderIntegrationEntity).findOne({ where: { integrationId: updated.integrationId as never } }))?.publicConfig || {})
                : {};
            if (updated.driverKey !== "local-password") assertKnownDriverPublicConfig(updated.driverKey, { ...protocolFallback, ...publicConfig });
            if (updated.methodKind === AuthMethodKind.GOOGLE) {
                assertGoogleMethodConfig(publicConfig);
                // 身份来源标记不可经编辑翻转:对比合并前后;漏发键经合并保留,不再误判为切换。
                if ((updated.publicConfig?.connection === "google-oauth2") !== (publicConfig.connection === "google-oauth2")) {
                    throw new BadRequestException("Google Connection 的身份来源不能通过编辑配置切换；请创建新的 Connection");
                }
            }
            const withLoginPolicy = normalizeLoginPolicy(publicConfig);
            await this.assertLoginDomainPolicy(undefined, withLoginPolicy, String(updated.connectionId));
            await this.assertSsoEnforcedTransition(connection, withLoginPolicy);
            updated.publicConfig = withLoginPolicy;
        }
        let mutation: Awaited<ReturnType<AuthCredentialService["storeForConnection"]>> | undefined;
        let saved: AuthConnectionEntity;
        if (dto.runtimeSecret !== undefined) {
            saved = await databaseTransaction(this.connections.manager, async (manager) => {
                mutation = await this.credentials.storeForConnection(manager, updated.credentialRef, dto.runtimeSecret, actorId);
                updated.credentialRef = mutation.metadata.credentialRef;
                updated.credentialVersion = mutation.metadata.version;
                return manager.getRepository(AuthConnectionEntity).save(updated);
            });
            await this.credentials.recordMutation(mutation!, actorId);
        } else {
            saved = await this.connections.save(updated);
        }
        await this.discovery.invalidate();
        await this.operationLogs.createLog({
            module: "auth-control",
            action: "update_connection_configuration",
            description: `更新 Auth Connection 配置 ${saved.connectionKey}`,
            userId: actorId,
            beforeData: before,
            afterData: safeConnection(saved),
        });
        return this.presentConnection(saved);
    }

    /** Reversible removal: preserve referenced identities/sessions/audit, never hard-delete by default. */
    async archiveConnection(connectionKey: string, actorId?: string): Promise<Record<string, unknown>> {
        const connection = await this.connections.findOne({ where: { connectionKey } });
        if (!connection) throw new NotFoundException("Auth connection not found");
        if (connection.archivedAt) return this.presentConnection(connection);
        await this.setConnectionStatus(connectionKey, false, actorId);
        await this.bindings.update({ connectionId: connection.connectionId }, { enabled: false, isDefault: false, ...clearPublicationCommand });
        // setConnectionStatus persisted a newer revocation epoch. Update only archival
        // fields so the pre-revocation entity cannot overwrite that epoch or Runtime config.
        await this.connections.update({ connectionId: connection.connectionId }, {
            enabled: false, archivedAt: new Date(), archivedBy: actorId ?? null,
        });
        const saved = await this.connections.findOneOrFail({ where: { connectionId: connection.connectionId } });
        await this.discovery.invalidate();
        await this.operationLogs.createLog({
            module: "auth-control",
            action: "archive_connection",
            description: `归档 Auth Connection ${saved.connectionKey}`,
            userId: actorId,
            afterData: safeConnection(saved),
        });
        return this.presentConnection(saved);
    }

    /** Restoring makes the record visible again, but never silently reopens its login path. */
    async restoreConnection(connectionKey: string, actorId?: string): Promise<Record<string, unknown>> {
        const connection = await this.connections.findOne({ where: { connectionKey } });
        if (!connection) throw new NotFoundException("Auth connection not found");
        if (!connection.archivedAt) return this.presentConnection(connection);
        connection.archivedAt = null;
        connection.archivedBy = null;
        connection.enabled = false;
        const saved = await this.connections.save(connection);
        await this.bindings.update({ connectionId: saved.connectionId }, { enabled: false, isDefault: false, ...clearPublicationCommand });
        await this.discovery.invalidate();
        await this.operationLogs.createLog({
            module: "auth-control",
            action: "restore_connection",
            description: `恢复 Auth Connection ${saved.connectionKey}（保持停用）`,
            userId: actorId,
            afterData: safeConnection(saved),
        });
        return this.presentConnection(saved);
    }

    /** 对外展示形态：safeConnection 基础字段 + 发布关系推导的应用归属（D9）。 */
    private async presentConnection(row: AuthConnectionEntity): Promise<Record<string, unknown>> {
        const derived = await deriveEntryDomain(this.connections.manager, row.connectionId);
        return { ...safeConnection(row), ...derived };
    }

    async archivedConnections(): Promise<Record<string, unknown>[]> {
        const rows = (await this.connections.find()).filter((connection) => !!connection.archivedAt);
        return Promise.all(rows.map((row) => this.presentConnection(row)));
    }

    async testConnections(): Promise<Record<string, unknown>[]> {
        const rows = (await this.connections.find()).filter((connection) => !connection.archivedAt && connection.resourceKind === AuthConnectionResourceKind.TEST);
        return Promise.all(rows.map((row) => this.presentConnection(row)));
    }

    async summary(): Promise<Record<string, unknown>> {
        const [domains, realms, connections, bindings] = await Promise.all([
            this.domains.find(),
            this.realms.find(),
            this.connections.find(),
            this.bindings.find(),
        ]);
        const visibleConnections = connections.filter((connection) => !connection.archivedAt && connection.resourceKind !== AuthConnectionResourceKind.TEST);
        const visibleConnectionIds = new Set(visibleConnections.map((connection) => connection.connectionId));
        const connectionSummaries = await Promise.all(visibleConnections.map(async (connection) => {
            const check = await this.sources.check(connection);
            return { ...(await this.presentConnection(connection)), driverDeployed: this.providerRegistry.has(connection.driverKey), check,
                ...(connection.methodKind === AuthMethodKind.GOOGLE ? { readiness: await this.googleReadiness(connection, realms, bindings, check) } : {}) };
        }));
        const connectionById = new Map(visibleConnections.map((connection, index) => [connection.connectionId, connectionSummaries[index]]));
        return {
            identityDomains: domains.map((domain) => ({ identityDomainId: domain.identityDomainId, domainKey: domain.domainKey, name: domain.name, ownerScope: domain.ownerScope, enabled: domain.enabled, linkPolicy: parseAuthDomainLinkPolicy(domain.linkPolicy) })),
            realms: realms.map((realm) => ({ realmId: realm.realmId, realmKey: realm.realmKey, name: realm.name, identityDomainId: realm.identityDomainId, entryDomain: authEntryDomainOf(realm) === AuthEntryDomain.ADMIN ? "admin" : "client", applicationKey: authApplicationKeyScalar(realm), publicConfig: realm.publicConfig, sessionPolicy: realm.sessionPolicy, enabled: realm.enabled,
                phoneLogin: {
                    mode: readRealmPhoneMode(realm.publicConfig),
                    ready: false,
                    reason: "短信投递与 phone-otp Driver 尚未验收，手机登录不会出现在公开方式中",
                },
            })),
            connections: connectionSummaries,
            bindings: bindings.filter((binding) => visibleConnectionIds.has(binding.connectionId)).map((binding) => ({ realmConnectionId: binding.realmConnectionId, realmId: binding.realmId, connectionId: binding.connectionId, enabled: binding.enabled, isDefault: binding.isDefault, displayOrder: binding.displayOrder, bindingConfig: binding.bindingConfig, connection: connectionById.get(binding.connectionId) })),
        };
    }

    private async googleReadiness(connection: AuthConnectionEntity, realms: AuthRealmEntity[], bindings: AuthRealmConnectionEntity[], check: Record<string, unknown>): Promise<{ ready: boolean; reason?: string }> {
        if (!connection.enabled || connection.archivedAt) return { ready: false, reason: "Connection 已停用" };
        if (!this.providerRegistry.has(connection.driverKey)) return { ready: false, reason: "Driver 未部署" };
        if (check.signIn !== "passed") return { ready: false, reason: String(check.reasonCode) };
        const bound = bindings.some((binding) => binding.enabled && String(binding.connectionId) === String(connection.connectionId) && realms.some((realm) => realm.enabled && String(realm.realmId) === String(binding.realmId)));
        return bound ? { ready: true } : { ready: false, reason: "尚未绑定启用的 Realm" };
    }

    /**
     * 登录域名唯一性按应用隔离(identity-application-model):同一域名在同一应用内启用中的
     * 方式之间唯一,跨应用互不冲突。应用桶来自发布记录(Realm 的原始应用归属,同值比较,
     * 注册应用如 partner-app 各自成桶);未发布的方式视为潜在 client-app 方式(既有锁定语义)。
     * 写方式时若其已发布到管理端应用入口(且无其它入口)则拒收域名声明(管理域不承载路由)。
     */
    private async assertLoginDomainPolicy(_entryDomain: AuthEntryDomain | undefined, publicConfig: Record<string, unknown> | null, selfConnectionId?: string): Promise<void> {
        const loginDomains = connectionLoginDomains(publicConfig);
        if (!loginDomains.length) return;
        const [siblings, publishedApps] = await Promise.all([this.connections.find(), this.loadPublishedAppBuckets()]);
        const appsFor = (connectionId: string): Set<string> => publishedApps.get(connectionId) ?? new Set<string>([AuthEntryDomain.CLIENT]);
        // 管理域拒受理:已发布到管理端应用(且未发布到任何其它入口)的方式不能声明域名
        if (selfConnectionId) {
            const apps = publishedApps.get(String(selfConnectionId));
            if (apps?.size === 1 && apps.has(AuthEntryDomain.ADMIN)) {
                throw new BadRequestException("登录域名路由仅适用于 client-app 入口,发布到管理端应用的方式不能声明登录域名");
            }
        }
        const selfApps = selfConnectionId ? appsFor(String(selfConnectionId)) : new Set<string>([AuthEntryDomain.CLIENT]);
        for (const claim of collectLoginDomainClaims(siblings)) {
            if (selfConnectionId && claim.connectionId === String(selfConnectionId)) continue;
            const claimApps = appsFor(claim.connectionId);
            // 应用内唯一/跨应用隔离:只有共享至少一个参与应用时声明才冲突
            if (![...selfApps].some((app) => claimApps.has(app))) continue;
            const hit = loginDomains.find((domain) => claim.loginDomains.includes(domain));
            if (hit) throw new ConflictException(`登录域名 ${hit} 已被 Connection ${claim.connectionKey} 声明`);
        }
    }

    /** 发布应用桶:connectionId → 参与应用 key 集合(任一绑定即参与,含停用绑定——准入判定同此口径)。 */
    private async loadPublishedAppBuckets(): Promise<Map<string, Set<string>>> {
        const [bindings, realms] = await Promise.all([this.bindings.find(), this.realms.find()]);
        const realmApp = new Map(realms.map((realm) => [String(realm.realmId), authApplicationKeyScalar(realm)]));
        const publishedApps = new Map<string, Set<string>>();
        for (const binding of bindings) {
            const app = realmApp.get(String(binding.realmId));
            if (!app) continue;
            const apps = publishedApps.get(String(binding.connectionId)) || new Set<string>();
            apps.add(app);
            publishedApps.set(String(binding.connectionId), apps);
        }
        return publishedApps;
    }

    /**
     * 发布期域名复核(按应用):同应用内已有声明冲突在此拦截——
     * 「先建未发布方式、再发布到注册应用」不能绕过应用内唯一。
     */
    private async assertPublishableDomains(connection: AuthConnectionEntity, applicationKey: string): Promise<void> {
        const loginDomains = connectionLoginDomains(connection.publicConfig);
        if (!loginDomains.length) return;
        const [siblings, publishedApps] = await Promise.all([this.connections.find(), this.loadPublishedAppBuckets()]);
        for (const claim of collectLoginDomainClaims(siblings)) {
            if (claim.connectionId === String(connection.connectionId)) continue;
            const claimApps = publishedApps.get(claim.connectionId) ?? new Set<string>([AuthEntryDomain.CLIENT]);
            if (!claimApps.has(applicationKey)) continue;
            const hit = loginDomains.find((domain) => claim.loginDomains.includes(domain));
            if (hit) throw new ConflictException(`登录域名 ${hit} 已被 Connection ${claim.connectionKey} 声明,不能发布到同一应用`);
        }
    }

    /**
     * 强制 SSO 过渡护栏(防锁死):开启需先证明该身份源在当前配置下可用——
     * 存在成功的试登录/真实登录记录,且新配置即时检查通过;enforced 生效期间
     * 锁定 issuer/clientId/redirectUri,变更前必须先关闭 enforced。
     */
    private async assertSsoEnforcedTransition(connection: AuthConnectionEntity, nextConfig: Record<string, unknown>): Promise<void> {
        const wasEnforced = connectionSsoEnforced(connection.publicConfig);
        const willEnforce = nextConfig.ssoEnforced === true;
        if (wasEnforced && willEnforce) {
            // 有效协议值对比(D8 白名单同源):方式行未携带的协议键回落来源行——派生方式
            // 不在方式行复制协议配置,锁定对比按有效值,防止误报变更。
            const fallback = connection.integrationId
                ? ((await this.connections.manager.getRepository(AuthProviderIntegrationEntity).findOne({ where: { integrationId: connection.integrationId as never } }))?.publicConfig || {})
                : {};
            const moved = SSO_IDP_LOCKED_FIELDS.filter((field) => {
                const before = connection.publicConfig?.[field] ?? fallback[field];
                const after = nextConfig[field] ?? fallback[field];
                return String(before ?? "") !== String(after ?? "");
            });
            if (moved.length) throw new BadRequestException(`强制 SSO 生效期间不允许变更 ${moved.join("/")};请先关闭强制 SSO`);
        }
        if (!wasEnforced && willEnforce) {
            if (!connection.readinessSnapshot?.lastSuccessfulAuthAt) {
                throw new BadRequestException("开启强制 SSO 前,请先完成一次成功的试登录或真实登录,确认该身份源可用");
            }
            const check = await this.sources.check({ ...connection, publicConfig: nextConfig });
            if (check.configuration !== "passed") {
                throw new BadRequestException(`强制 SSO 需要身份源配置先通过检查: ${String(check.reasonCode || "check_failed")}`);
            }
        }
    }

    private async assertPublishable(connection: AuthConnectionEntity, binding: AuthRealmConnectionEntity): Promise<void> {
        if (!this.providerRegistry.has(connection.driverKey)) throw new BadRequestException("Auth Driver is not deployed");
        const check = await this.sources.check(connection);
        if (check.configuration !== "passed") throw new BadRequestException(String(check.reasonCode));
        const source = await this.sources.resolve(connection, { binding });
        if (!await this.sources.describePublicMethod(connection, source)) throw new BadRequestException("Provider has no executable public method descriptor");
    }

    readiness(): Record<string, unknown> {
        const options = this.connections.manager?.connection?.options;
        const driver = options?.type || process.env.DATABASE_PROVIDER || (process.env.DATABASE_HOST ? "mysql" : "sqlite");
        const requiresSingleInstance = driver === "better-sqlite3" || driver === "sqlite";
        const databaseProvider = requiresSingleInstance ? "sqlite" : driver;
        const database = (options as { database?: unknown } | undefined)?.database;
        const persistentDatabase = typeof database === "string" && !!database.trim() && database !== ":memory:";
        const cacheProvider = process.env.CACHE_PROVIDER || "memory";
        const authStateProvider = process.env.AUTH_STATE_PROVIDER || "database";
        const atomicState = authStateProvider === "redis" || (authStateProvider === "database" && ["sqlite", "mysql"].includes(databaseProvider) && persistentDatabase);
        const productionReady = ["sqlite", "mysql"].includes(databaseProvider) && persistentDatabase && atomicState;
        return {
            databaseProvider,
            cacheProvider,
            authStateProvider,
            persistentDatabase,
            atomicState,
            requiresSingleInstance,
            mode: requiresSingleInstance ? "single-instance" : "shared-infrastructure",
            productionReady,
            message: productionReady
                ? requiresSingleInstance ? "Persistent SQLite and atomic authentication state meet single-instance prerequisites." : "Persistent database and atomic authentication state prerequisites are met."
                : "A supported persistent database and configured atomic authentication-state backend are required for production.",
        };
    }
}

function validateBindingConfig(input?: Record<string, unknown>) {
    if (!input) return;
    if (Object.keys(input).some(key => !["displayName", "displayNameReference", "requireFreshInspection"].includes(key)))
        throw new BadRequestException("Unknown publication field");
    const { displayName, displayNameReference } = input;
    if (displayName !== undefined && (typeof displayName !== "string" || !displayName.trim() || displayName.length > 100))
        throw new BadRequestException("INVALID_LOGIN_METHOD_NAME");
    if (displayNameReference != null && !isPublicTextReference(displayNameReference, 100))
        throw new BadRequestException("INVALID_LOGIN_METHOD_NAME_REFERENCE");
}

function sanitizePublicConfig(input: Record<string, unknown> | undefined): Record<string, unknown> | null {
    if (!input) return null;
    assertNoSecretPublicConfig(input);
    return input;
}

function sanitizeRealmPublicConfig(input: Record<string, unknown> | undefined): Record<string, unknown> | null {
    const config = sanitizePublicConfig(input);
    if (!config) return null;
    const mode = config.phoneLoginMode;
    if (mode !== undefined && !["disabled", "optional", "preferred"].includes(String(mode))) {
        throw new BadRequestException("Realm 手机登录模式无效");
    }
    if (mode === "preferred" && (typeof config.phoneRecoveryConnectionKey !== "string" ||
        !/^[a-z][a-z0-9-]{0,63}$/.test(config.phoneRecoveryConnectionKey))) {
        throw new BadRequestException("手机优先模式需要声明独立恢复 Connection");
    }
    return config;
}

function readRealmPhoneMode(config: Record<string, unknown> | null): "disabled" | "optional" | "preferred" {
    return config?.phoneLoginMode === "optional" || config?.phoneLoginMode === "preferred" ? config.phoneLoginMode : "disabled";
}

function assertNoSecretPublicConfig(input: Record<string, unknown>, path = ""): void {
    for (const [key, value] of Object.entries(input)) {
        const currentPath = path ? `${path}.${key}` : key;
        if (SECRET_FIELD.test(key)) throw new BadRequestException(`敏感配置必须通过 credentialRef 写入: ${currentPath}`);
        if (value && typeof value === "object" && !Array.isArray(value)) assertNoSecretPublicConfig(value as Record<string, unknown>, currentPath);
    }
}

function assertKnownDriverPublicConfig(driverKey: string, config: Record<string, unknown>): void {
    if (driverKey === "generic-oidc") {
        assertUrlField(config, "issuer");
        assertStringField(config, "clientId");
        assertUrlField(config, "redirectUri");
    } else if (driverKey === "supabase-jwks") {
        assertUrlField(config, "issuer");
        assertUrlField(config, "jwksUrl");
        assertStringField(config, "audience");
    } else if (driverKey === "supabase-social") {
        assertStringField(config, "provider");
        if (!/^[a-z][a-z0-9_]{0,63}$/.test(String(config.provider)) || ["email", "phone", "anonymous_users"].includes(String(config.provider))) throw new BadRequestException("Supabase social provider is invalid");
    } else if (driverKey === "local-password") {
        try {
            parseLocalPasswordPolicy(config);
        } catch (error) {
            throw new BadRequestException(error instanceof Error ? error.message : "内置用户名密码 Policy 无效");
        }
    }
}

/**
 * 配置合并(review 修复):incoming 的 undefined 键保留现值、null 键显式删除、其余覆盖。
 * 只改策略不再清掉协议键,反之亦然;需要删除键时显式传 null。
 */
function mergePublicConfig(current: Record<string, unknown> | null | undefined, incoming: Record<string, unknown>): Record<string, unknown> {
    const merged: Record<string, unknown> = { ...(current ?? {}) };
    for (const [key, value] of Object.entries(incoming)) {
        if (value === null) delete merged[key];
        else merged[key] = value;
    }
    return merged;
}

function normalizeConnectionPublicConfig(driverKey: string, input: Record<string, unknown> | undefined): Record<string, unknown> | null {
    if (driverKey === "local-password") {
        try {
            // The local password policy is a closed public contract. Its
            // password object describes only length bounds, never credentials.
            return { ...parseLocalPasswordPolicy(input ?? DEFAULT_LOCAL_PASSWORD_POLICY) };
        } catch (error) {
            throw new BadRequestException(error instanceof Error ? error.message : "内置用户名密码 Policy 无效");
        }
    }
    const config = sanitizePublicConfig(input);
    return config;
}

function assertStringField(config: Record<string, unknown>, field: string): void {
    const value = config[field];
    if (typeof value !== "string" || !value.trim()) {
        throw new BadRequestException(`Connection 公开配置缺少 ${field}`);
    }
}

function assertUrlField(config: Record<string, unknown>, field: string): void {
    assertStringField(config, field);
    try {
        const url = new URL(String(config[field]));
        if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("protocol");
    } catch {
        throw new BadRequestException(`Connection 公开配置 ${field} 必须是完整 HTTP(S) URL`);
    }
}

/**
 * 方式行的对外应用归属(D9):方式不持标量,归属从发布关系推导——
 * 有发布到管理端应用入口的记录(含停用)即视为管理端方式,否则 client。
 * 仅供展示与 UI 过滤;安全判定一律走发布关系本身。
 */
async function deriveEntryDomain(manager: EntityManager, connectionId: unknown): Promise<{ entryDomain: "admin" | "client"; applicationKeys: string[] }> {
    const bindings = await manager.getRepository(AuthRealmConnectionEntity).find({ where: { connectionId: connectionId as never } });
    const realms = bindings.length ? await manager.getRepository(AuthRealmEntity).find({ where: { realmId: In(bindings.map((binding) => binding.realmId)) as never } }) : [];
    const apps = new Set(realms.map((realm) => authApplicationKeyScalar(realm)));
    const keys = apps.size ? Array.from(apps).sort() : [AuthEntryDomain.CLIENT];
    return { entryDomain: apps.has(AuthEntryDomain.ADMIN) ? "admin" : "client", applicationKeys: keys };
}

function safeConnection(row: AuthConnectionEntity): Record<string, unknown> {
    const rawSlug = row.methodKind === 'microsoft' ? 'microsoft' : row.methodKind === 'password' ? 'username-password' : row.methodKind === 'federated' ? 'oidc' : row.methodKind || 'custom';
    const slug = rawSlug.replace(/_/g, '-');
    return {
        connectionId: row.connectionId,
        connectionKey: row.connectionKey,
        displayName: row.displayName,
        driverKey: row.driverKey,
        methodKind: row.methodKind ?? null,
        slug,
        name: row.displayName,
        icon: (STANDARD_AUTH_METHOD_ICONS as Record<string, string>)[slug] || 'custom',
        ownerScope: row.ownerScope,
        resourceKind: row.resourceKind ?? AuthConnectionResourceKind.STANDARD,
        archivedAt: row.archivedAt ?? null,
        archivedBy: row.archivedBy ?? null,
        credentialRef: row.credentialRef,
        credentialVersion: row.credentialVersion,
        integrationId: row.integrationId, upstreamMethodKey: row.upstreamMethodKey, readinessSnapshot: row.readinessSnapshot, sessionPolicy: row.sessionPolicy, sessionVersion: row.sessionVersion,
        publicConfig: row.publicConfig,
        enabled: row.enabled,
    };
}
