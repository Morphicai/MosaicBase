import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import { OperationLogService } from "../../shared/services/operation-log.service";
import { AuthConnectionEntity } from "./entities/auth-connection.entity";
import { AuthIdentityDomainEntity } from "./entities/auth-identity-domain.entity";
import { AuthRealmConnectionEntity } from "./entities/auth-realm-connection.entity";
import { AuthRealmEntity } from "./entities/auth-realm.entity";
import { ClientSessionService } from "./client-session.service";
import { ServiceRegistryEntity } from "../service-ops/service-registry.entity";
import { readRemoteConfig } from "./providers/remote-provider";
import { allowedAuthDriverKeys, isAuthDriverKey } from "./auth-control.constants";
import { CreateAuthConnectionDto, CreateAuthRealmDto, BindAuthConnectionDto, UpdateAuthRealmDto } from "./dto/auth-control.dto";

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
    ) {}

    async createConnection(dto: CreateAuthConnectionDto, actorId?: string): Promise<Record<string, unknown>> {
        if (!isAuthDriverKey(dto.driverKey)) {
            throw new BadRequestException(`未允许的 Auth Driver: ${dto.driverKey}; 当前允许值: ${allowedAuthDriverKeys().join(", ")}`);
        }
        if (dto.driverKey === "remote-provider") {
            const remote = readRemoteConfig(dto.publicConfig || {});
            const service = await this.serviceRegistry.findOne({ where: { key: remote.remoteService, enabled: true } });
            if (!service || !Array.isArray(service.grants) || !service.grants.includes("identity:assert")) {
                throw new BadRequestException("Remote Provider service must be registered with identity:assert before creating the Connection");
            }
        }
        const existing = await this.connections.findOne({ where: { connectionKey: dto.connectionKey } });
        if (existing) throw new ConflictException("Auth connection key already exists");
        const row = await this.connections.save(this.connections.create({
            connectionKey: dto.connectionKey,
            driverKey: dto.driverKey,
            ownerScope: "system",
            credentialRef: dto.credentialRef ?? null,
            credentialVersion: 1,
            publicConfig: sanitizePublicConfig(dto.publicConfig),
            enabled: true,
        }));
        await this.operationLogs.createLog({ module: "auth-control", action: "create_connection", description: `创建 Auth Connection ${row.connectionKey}`, userId: actorId, afterData: safeConnection(row) });
        return safeConnection(row);
    }

    async createRealm(dto: CreateAuthRealmDto, actorId?: string): Promise<Record<string, unknown>> {
        const domain = await this.domains.findOne({ where: { identityDomainId: dto.identityDomainId, enabled: true } });
        if (!domain) throw new NotFoundException("Identity domain not found or disabled");
        const existing = await this.realms.findOne({ where: { realmKey: dto.realmKey } });
        if (existing) throw new ConflictException("Auth realm key already exists");
        const row = await this.realms.save(this.realms.create({
            realmKey: dto.realmKey,
            name: dto.name,
            identityDomainId: dto.identityDomainId,
            publicConfig: sanitizePublicConfig(dto.publicConfig),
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
        if (publicConfig) realm.publicConfig = { ...(realm.publicConfig || {}), ...publicConfig };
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
        if (!realm || !connection) throw new NotFoundException("Auth realm or connection not found");
        const existing = await this.bindings.findOne({ where: { realmId: realm.realmId, connectionId: connection.connectionId } });
        if (existing) throw new ConflictException("Auth connection already bound to realm");

        if (dto.isDefault) {
            await this.bindings.update({ realmId: realm.realmId, isDefault: true }, { isDefault: false });
        }
        const row = await this.bindings.save(this.bindings.create({
            realmId: realm.realmId,
            connectionId: connection.connectionId,
            enabled: true,
            isDefault: dto.isDefault === true,
            displayOrder: 0,
            bindingConfig: sanitizePublicConfig(dto.bindingConfig),
        }));
        await this.operationLogs.createLog({ module: "auth-control", action: "bind_connection", description: `绑定 Auth Connection ${connection.connectionKey} 到 ${realm.realmKey}`, userId: actorId, afterData: { realmKey, connectionId: connection.connectionId, isDefault: row.isDefault } });
        return { realmConnectionId: row.realmConnectionId, realmKey, connectionId: connection.connectionId, isDefault: row.isDefault };
    }

    async setConnectionStatus(connectionKey: string, enabled: boolean, actorId?: string): Promise<Record<string, unknown>> {
        const connection = await this.connections.findOne({ where: { connectionKey } });
        if (!connection) throw new NotFoundException("Auth connection not found");
        if (connection.enabled === enabled) {
            // Upgrade recovery: older versions could leave a Connection enabled
            // while all of its bindings stayed disabled. Repeating "enable" is
            // intentionally idempotent and heals that unreachable state.
            if (enabled) await this.bindings.update({ connectionId: connection.connectionId }, { enabled: true });
            return safeConnection(connection);
        }

        connection.enabled = enabled;
        await this.connections.save(connection);
        if (!enabled) {
            // 从入口清单移除后再批量撤销；validate path 也会直接检查 Connection 状态，
            // 因此即使状态存储暂时不可用，旧 token 仍 fail-closed。
            await this.bindings.update({ connectionId: connection.connectionId }, { enabled: false });
            await this.sessions.revokeByConnection(connection.connectionId);
        } else {
            // Connection status is the administrator's coarse kill switch. Its
            // companion enable action must restore the same bound login paths;
            // otherwise an apparently enabled Connection remains permanently
            // unreachable until an unsupported manual database repair.
            await this.bindings.update({ connectionId: connection.connectionId }, { enabled: true });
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

    async summary(): Promise<Record<string, unknown>> {
        const [domains, realms, connections, bindings] = await Promise.all([
            this.domains.find(),
            this.realms.find(),
            this.connections.find(),
            this.bindings.find(),
        ]);
        const connectionById = new Map(connections.map((connection) => [connection.connectionId, safeConnection(connection)]));
        return {
            identityDomains: domains.map((domain) => ({ identityDomainId: domain.identityDomainId, domainKey: domain.domainKey, name: domain.name, ownerScope: domain.ownerScope, enabled: domain.enabled })),
            realms: realms.map((realm) => ({ realmId: realm.realmId, realmKey: realm.realmKey, name: realm.name, identityDomainId: realm.identityDomainId, publicConfig: realm.publicConfig, sessionPolicy: realm.sessionPolicy, enabled: realm.enabled })),
            connections: connections.map(safeConnection),
            bindings: bindings.map((binding) => ({ realmConnectionId: binding.realmConnectionId, realmId: binding.realmId, connectionId: binding.connectionId, enabled: binding.enabled, isDefault: binding.isDefault, displayOrder: binding.displayOrder, bindingConfig: binding.bindingConfig, connection: connectionById.get(binding.connectionId) })),
        };
    }

    readiness(): Record<string, unknown> {
        const databaseProvider = process.env.DATABASE_PROVIDER || (process.env.DATABASE_HOST ? "mysql" : "sqlite");
        const cacheProvider = process.env.CACHE_PROVIDER || "memory";
        const production = process.env.NODE_ENV === "production";
        const developmentOnly = databaseProvider === "sqlite" || cacheProvider === "memory";
        return {
            databaseProvider,
            cacheProvider,
            mode: developmentOnly ? "single-process-development" : "shared-infrastructure",
            productionReady: !production || (!developmentOnly && cacheProvider !== "memory"),
            message: developmentOnly
                ? "SQLite + Memory 仅支持单进程本地业务验证；多实例或生产必须使用共享数据库与原子缓存。"
                : "当前环境具备共享 Auth 数据与原子状态能力。",
        };
    }
}

function sanitizePublicConfig(input: Record<string, unknown> | undefined): Record<string, unknown> | null {
    if (!input) return null;
    assertNoSecretPublicConfig(input);
    return input;
}

function assertNoSecretPublicConfig(input: Record<string, unknown>, path = ""): void {
    for (const [key, value] of Object.entries(input)) {
        const currentPath = path ? `${path}.${key}` : key;
        if (SECRET_FIELD.test(key)) throw new BadRequestException(`敏感配置必须通过 credentialRef 写入: ${currentPath}`);
        if (value && typeof value === "object" && !Array.isArray(value)) assertNoSecretPublicConfig(value as Record<string, unknown>, currentPath);
    }
}

function safeConnection(row: AuthConnectionEntity): Record<string, unknown> {
    return {
        connectionId: row.connectionId,
        connectionKey: row.connectionKey,
        driverKey: row.driverKey,
        ownerScope: row.ownerScope,
        credentialRef: row.credentialRef,
        credentialVersion: row.credentialVersion,
        publicConfig: row.publicConfig,
        enabled: row.enabled,
    };
}
