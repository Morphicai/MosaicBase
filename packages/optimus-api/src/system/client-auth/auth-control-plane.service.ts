import { databaseTransaction } from "../../shared/database/transaction";
import { supabaseGoogleConfig } from "./providers/supabase-google.provider";
import { betterAuthMethodConfig } from './providers/better-auth-oidc.provider';
import { AuthProviderIntegrationEntity } from "./onboarding/auth-provider-integration.entity";
import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { STANDARD_AUTH_METHOD_ICONS } from "@mosaic-base/auth-provider-contract";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import { OperationLogService } from "../../shared/services/operation-log.service";
import { AuthConnectionEntity, AuthConnectionResourceKind, AuthMethodKind } from "./entities/auth-connection.entity";
import { AuthIdentityDomainEntity } from "./entities/auth-identity-domain.entity";
import { AuthRealmConnectionEntity } from "./entities/auth-realm-connection.entity";
import { AuthRealmEntity } from "./entities/auth-realm.entity";
import { ClientSessionService } from "./client-session.service";
import { ServiceRegistryEntity } from "../service-ops/service-registry.entity";
import { readRemoteConfig } from "./providers/remote-provider";
import { allowedAuthDriverKeys, isAuthDriverKey } from "./auth-control.constants";
import { BindAuthConnectionDto, CreateAuthConnectionDto, CreateAuthIdentityDomainDto, CreateAuthRealmDto, UpdateAuthConnectionConfigurationDto, UpdateAuthIdentityDomainLinkPolicyDto, UpdateAuthRealmBindingDto, UpdateAuthRealmDto } from "./dto/auth-control.dto";
import { DEFAULT_AUTH_DOMAIN_LINK_POLICY, parseAuthDomainLinkPolicy } from "./auth-domain-link-policy";
import { AuthCredentialService } from "./auth-credential.service";
import { DEFAULT_LOCAL_PASSWORD_POLICY, parseLocalPasswordPolicy } from "@mosaic-base/auth-provider-contract";
import { assertGoogleMethodConfig } from "./providers/google-preset";
import { AuthProviderRegistry } from "./providers/auth-provider-registry.service";
import { AuthProviderSourceService } from "./auth-provider-source.service";

// Public OIDC fields such as `accessTokenAudience` and `jwksUrl` contain “token/key”
// in their names but are not credentials. Reject explicit secret-bearing names instead.
const SECRET_FIELD = /(^|_)(client[_-]?secret|app[_-]?secret|signing[_-]?secret|jwt[_-]?secret|api[_-]?key|private[_-]?key|password|credential[_-]?ref|access[_-]?token|refresh[_-]?token)($|_)/i;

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
    ) {}

    canExecuteDriver(driverKey: string): boolean {
        return isAuthDriverKey(driverKey) && this.providerRegistry.has(driverKey);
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
        if (!this.providerRegistry.has(dto.driverKey)) {
            throw new BadRequestException(`Auth Driver 未在当前部署注册: ${dto.driverKey}`);
        }
        const methodKind = dto.driverKey === "local-password" ? AuthMethodKind.PASSWORD : dto.methodKind ?? (dto.driverKey === "generic-oidc" ? AuthMethodKind.FEDERATED : null);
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
            publicConfig: normalizeConnectionPublicConfig(dto.driverKey, dto.publicConfig),
            enabled: true,
        });
        let mutation: Awaited<ReturnType<AuthCredentialService["storeForConnection"]>> | undefined;
        const row = dto.runtimeSecret ? await databaseTransaction(this.connections.manager, async manager => {
            mutation = await this.credentials.storeForConnection(manager, null, dto.runtimeSecret, actorId);
            input.credentialRef = mutation.metadata.credentialRef; input.credentialVersion = mutation.metadata.version;
            return manager.getRepository(AuthConnectionEntity).save(input);
        }) : await this.connections.save(input);
        if (mutation) await this.credentials.recordMutation(mutation, actorId);
        await this.operationLogs.createLog({ module: "auth-control", action: "create_connection", description: `创建 Auth Connection ${row.connectionKey}`, userId: actorId, afterData: safeConnection(row) });
        return safeConnection(row);
    }

    async createRealm(dto: CreateAuthRealmDto, actorId?: string): Promise<Record<string, unknown>> {
        const realmKey = dto.realmKey;
        const domain = await this.domains.findOne({ where: { identityDomainId: dto.identityDomainId, enabled: true } });
        if (!domain) throw new NotFoundException("Identity domain not found or disabled");
        const existing = await this.realms.findOne({ where: { realmKey } });
        if (existing) throw new ConflictException("Auth realm key already exists");
        const row = await this.realms.save(this.realms.create({
            realmKey,
            name: dto.name,
            identityDomainId: dto.identityDomainId,
            publicConfig: sanitizeRealmPublicConfig(dto.publicConfig),
            sessionPolicy: null,
            enabled: true,
        }));
        await this.operationLogs.createLog({ module: "auth-control", action: "create_realm", description: `创建 Auth Realm ${row.realmKey}`, userId: actorId, afterData: { realmId: row.realmId, realmKey: row.realmKey } });
        return { realmId: row.realmId, realmKey: row.realmKey, identityDomainId: row.identityDomainId, enabled: row.enabled };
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
        const realm = await this.realms.findOne({ where: { realmKey, enabled: true } });
        const connection = await this.connections.findOne({ where: { connectionId: dto.connectionId, enabled: true } });
        if (!realm || !connection || connection.archivedAt) throw new NotFoundException("Auth realm or connection not found");
        // Test Connections are deliberately absent from the normal console
        // picker, but an isolated E2E harness may bind one explicitly through
        // this super-admin control-plane API. Runtime callers still need the
        // exact Connection key; a test Connection is never a default option.
        const existing = await this.bindings.findOne({ where: { realmId: realm.realmId, connectionId: connection.connectionId } });
        if (existing) throw new ConflictException("Auth connection already bound to realm");
        const enabled = dto.enabled !== false;
        if (!enabled && dto.isDefault) throw new BadRequestException("Disabled binding cannot be default");
        if (enabled) await this.assertPublishable(connection, { bindingConfig: dto.bindingConfig } as AuthRealmConnectionEntity);

        if (dto.isDefault) {
            await this.bindings.update({ realmId: realm.realmId, isDefault: true }, { isDefault: false });
        }
        const row = await this.bindings.save(this.bindings.create({
            realmId: realm.realmId,
            connectionId: connection.connectionId,
            enabled,
            isDefault: dto.isDefault === true,
            displayOrder: dto.displayOrder ?? 0,
            bindingConfig: sanitizePublicConfig(dto.bindingConfig),
        }));
        await this.operationLogs.createLog({ module: "auth-control", action: "bind_connection", description: `绑定 Auth Connection ${connection.connectionKey} 到 ${realm.realmKey}`, userId: actorId, afterData: { realmKey, connectionId: connection.connectionId, isDefault: row.isDefault } });
        return { realmConnectionId: row.realmConnectionId, realmKey, connectionId: connection.connectionId, enabled: row.enabled, isDefault: row.isDefault };
    }

    async updateBinding(realmKey: string, connectionKey: string, dto: UpdateAuthRealmBindingDto, actorId?: string): Promise<Record<string, unknown>> {
        const realm = await this.realms.findOne({ where: { realmKey, enabled: true } });
        const connection = await this.connections.findOne({ where: { connectionKey } });
        if (!realm || !connection) throw new NotFoundException("Auth realm or connection not found");
        const binding = await this.bindings.findOne({ where: { realmId: realm.realmId, connectionId: connection.connectionId } });
        if (!binding) throw new NotFoundException("Auth realm binding not found");
        if (dto.enabled === true && (!connection.enabled || connection.archivedAt)) {
            throw new BadRequestException("Unavailable Connection cannot be enabled for this Realm");
        }
        if (dto.enabled === false && dto.isDefault === true) throw new BadRequestException("Disabled binding cannot be default");
        if (dto.isDefault === true && (dto.enabled === false || (dto.enabled === undefined && !binding.enabled) || !connection.enabled || connection.archivedAt)) {
            throw new BadRequestException("Unavailable Connection cannot be the default");
        }
        if (dto.bindingConfig) {
            if (Object.keys(dto.bindingConfig).some(key => !["displayName", "requireFreshInspection"].includes(key))) throw new BadRequestException("Unknown publication field");
            binding.bindingConfig = { ...binding.bindingConfig, ...dto.bindingConfig };
        }
        if (dto.enabled === true || dto.isDefault === true) await this.assertPublishable(connection, binding);
        if (dto.isDefault === true) await this.bindings.update({ realmId: realm.realmId, isDefault: true }, { isDefault: false });
        if (dto.enabled === false && dto.sessionAction !== "pause") binding.sessionVersion = (binding.sessionVersion || 1) + 1;
        if (dto.enabled !== undefined) binding.enabled = dto.enabled;
        if (dto.displayOrder !== undefined) binding.displayOrder = dto.displayOrder;
        if (dto.isDefault !== undefined) binding.isDefault = dto.isDefault;
        if (!binding.enabled) binding.isDefault = false;
        await this.bindings.save(binding);
        if (dto.enabled === false && dto.sessionAction !== "pause") await this.sessions.revokeByRealmConnection(String(realm.realmId), String(connection.connectionId));
        const result = { realmKey, connectionKey, enabled: binding.enabled, isDefault: binding.isDefault, displayOrder: binding.displayOrder };
        await this.operationLogs.createLog({ module: "auth-control", action: "update_realm_binding", description: `更新 ${realmKey} 的 ${connectionKey} 绑定`, userId: actorId, afterData: result });
        return result;
    }

    async setConnectionStatus(connectionKey: string, enabled: boolean, actorId?: string, sessionAction: "pause" | "revoke" = "revoke"): Promise<Record<string, unknown>> {
        const connection = await this.connections.findOne({ where: { connectionKey } });
        if (!connection) throw new NotFoundException("Auth connection not found");
        if (connection.archivedAt && enabled) throw new BadRequestException("Archived Connection must be restored before it can be enabled");
        if (connection.enabled === enabled && sessionAction !== "revoke") return safeConnection(connection);

        connection.enabled = enabled;
        if (!enabled && sessionAction === "revoke") connection.sessionVersion = (connection.sessionVersion || 1) + 1;
        await this.connections.save(connection);
        if (!enabled && sessionAction === "revoke") {
            // The coarse kill switch revokes sessions, while each Realm binding
            // retains its administrator-selected state for a later re-enable.
            await this.sessions.revokeByConnection(connection.connectionId);
        }
        await this.operationLogs.createLog({
            module: "auth-control",
            action: enabled ? "enable_connection" : "disable_connection",
            description: `${enabled ? "启用" : "停用"} Auth Connection ${connection.connectionKey}`,
            userId: actorId,
            afterData: safeConnection(connection),
        });
        return safeConnection(connection);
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
            const publicConfig = normalizeConnectionPublicConfig(updated.driverKey, dto.publicConfig);
            if (!publicConfig) throw new BadRequestException("公开配置必须是对象");
            if (updated.driverKey !== "local-password") assertKnownDriverPublicConfig(updated.driverKey, publicConfig);
            if (updated.methodKind === AuthMethodKind.GOOGLE) {
                assertGoogleMethodConfig(publicConfig);
                if ((updated.publicConfig?.connection === "google-oauth2") !== (publicConfig.connection === "google-oauth2")) {
                    throw new BadRequestException("Google Connection 的身份来源不能通过编辑配置切换；请创建新的 Connection");
                }
            }
            updated.publicConfig = publicConfig;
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
        await this.operationLogs.createLog({
            module: "auth-control",
            action: "update_connection_configuration",
            description: `更新 Auth Connection 配置 ${saved.connectionKey}`,
            userId: actorId,
            beforeData: before,
            afterData: safeConnection(saved),
        });
        return safeConnection(saved);
    }

    /** Reversible removal: preserve referenced identities/sessions/audit, never hard-delete by default. */
    async archiveConnection(connectionKey: string, actorId?: string): Promise<Record<string, unknown>> {
        const connection = await this.connections.findOne({ where: { connectionKey } });
        if (!connection) throw new NotFoundException("Auth connection not found");
        if (connection.archivedAt) return safeConnection(connection);
        await this.setConnectionStatus(connectionKey, false, actorId);
        await this.bindings.update({ connectionId: connection.connectionId }, { enabled: false, isDefault: false });
        // setConnectionStatus persisted a newer revocation epoch. Update only archival
        // fields so the pre-revocation entity cannot overwrite that epoch or Runtime config.
        await this.connections.update({ connectionId: connection.connectionId }, {
            enabled: false, archivedAt: new Date(), archivedBy: actorId ?? null,
        });
        const saved = await this.connections.findOneOrFail({ where: { connectionId: connection.connectionId } });
        await this.operationLogs.createLog({
            module: "auth-control",
            action: "archive_connection",
            description: `归档 Auth Connection ${saved.connectionKey}`,
            userId: actorId,
            afterData: safeConnection(saved),
        });
        return safeConnection(saved);
    }

    /** Restoring makes the record visible again, but never silently reopens its login path. */
    async restoreConnection(connectionKey: string, actorId?: string): Promise<Record<string, unknown>> {
        const connection = await this.connections.findOne({ where: { connectionKey } });
        if (!connection) throw new NotFoundException("Auth connection not found");
        if (!connection.archivedAt) return safeConnection(connection);
        connection.archivedAt = null;
        connection.archivedBy = null;
        connection.enabled = false;
        const saved = await this.connections.save(connection);
        await this.bindings.update({ connectionId: saved.connectionId }, { enabled: false, isDefault: false });
        await this.operationLogs.createLog({
            module: "auth-control",
            action: "restore_connection",
            description: `恢复 Auth Connection ${saved.connectionKey}（保持停用）`,
            userId: actorId,
            afterData: safeConnection(saved),
        });
        return safeConnection(saved);
    }

    async archivedConnections(): Promise<Record<string, unknown>[]> {
        return (await this.connections.find()).filter((connection) => !!connection.archivedAt).map(safeConnection);
    }

    async testConnections(): Promise<Record<string, unknown>[]> {
        return (await this.connections.find()).filter((connection) => !connection.archivedAt && connection.resourceKind === AuthConnectionResourceKind.TEST).map(safeConnection);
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
            return { ...safeConnection(connection), driverDeployed: this.providerRegistry.has(connection.driverKey), check,
                ...(connection.methodKind === AuthMethodKind.GOOGLE ? { readiness: await this.googleReadiness(connection, realms, bindings, check) } : {}) };
        }));
        const connectionById = new Map(visibleConnections.map((connection, index) => [connection.connectionId, connectionSummaries[index]]));
        return {
            identityDomains: domains.map((domain) => ({ identityDomainId: domain.identityDomainId, domainKey: domain.domainKey, name: domain.name, ownerScope: domain.ownerScope, enabled: domain.enabled, linkPolicy: parseAuthDomainLinkPolicy(domain.linkPolicy) })),
            realms: realms.map((realm) => ({ realmId: realm.realmId, realmKey: realm.realmKey, name: realm.name, identityDomainId: realm.identityDomainId, publicConfig: realm.publicConfig, sessionPolicy: realm.sessionPolicy, enabled: realm.enabled,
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
