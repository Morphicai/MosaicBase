import { Inject, Injectable, Optional } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import { IAtomicCacheService } from "@mosaic-base/cache-contract";
import { ATOMIC_CACHE_SERVICE } from "../cache/cache.constants";
import { AuthConnectionEntity } from "./entities/auth-connection.entity";
import { AuthRealmConnectionEntity } from "./entities/auth-realm-connection.entity";
import { AuthRealmEntity } from "./entities/auth-realm.entity";
import { AuthProviderIntegrationEntity } from "./onboarding/auth-provider-integration.entity";
import { authApplicationKeyScalar } from "./auth-application-domain";
import { BUILTIN_APPLICATION_KEYS } from "./entities/auth-application.entity";
import { collectLoginDomainClaims, loginDomainOfIdentifier, publishedConnectionIdsFor } from "./auth-login-domains";
import { isPublicTextReference, type TextReference } from "@mosaic-base/site-contract";
import { PublicTextService } from "../i18n/public-text.service";

const NS = "auth-sso-discovery";
const DIRECTORY_KEY = "login-domain-directory";
const DIRECTORY_TTL_SECONDS = 30;

export type LoginDiscoveryResult =
    | { mode: "default" }
    | { mode: "sso"; realmKey: string; connectionKey: string; displayName: string; enforced: boolean };

export type LoginDomainRoute = { realmKey: string; connectionKey: string; displayName: string; enforced: boolean; textReference?: TextReference };

/**
 * 标识符优先登录发现:按邮箱域名把登录路由到企业身份源 Connection。
 * 目录是"启用中、未归档、client 域、已绑定启用 Realm"的 Connection 的内存视图,
 * 域名声明只读 Connection(方式)层自身配置,不与来源合并;短 TTL 缓存,控制面每次
 * 写变更主动失效。目录不可用时应答回落 default(读路径 fail-open 保可用)——服务端
 * 强制 SSO 判定直查库,不受此缓存影响。
 */
@Injectable()
export class AuthSsoDiscoveryService {
    constructor(
        @InjectRepository(AuthConnectionEntity) private readonly connections: Repository<AuthConnectionEntity>,
        @InjectRepository(AuthRealmEntity) private readonly realms: Repository<AuthRealmEntity>,
        @InjectRepository(AuthRealmConnectionEntity) private readonly bindings: Repository<AuthRealmConnectionEntity>,
        @InjectRepository(AuthProviderIntegrationEntity) private readonly integrations: Repository<AuthProviderIntegrationEntity>,
        @Inject(ATOMIC_CACHE_SERVICE) private readonly state: IAtomicCacheService,
        @Optional() private readonly text?: PublicTextService,
    ) {}

    async discover(identifier: unknown, locale?: string): Promise<LoginDiscoveryResult> {
        const domain = loginDomainOfIdentifier(identifier);
        if (!domain) return { mode: "default" };
        try {
            const directory = await this.directory();
            const route = directory.get(domain);
            if (!route) return { mode: "default" };
            const { textReference, ...publicRoute } = route;
            const translated = this.text && textReference ? (await this.text.resolve([textReference], locale).catch(() => []))[0] : null;
            return { mode: "sso", ...publicRoute, displayName: translated?.text ?? publicRoute.displayName };
        } catch {
            // 目录加载或缓存不可用:发现回落默认登录方式,绝不向客户端泄露故障差异。
            return { mode: "default" };
        }
    }

    /** 控制面写入 Connection/绑定后调用,使域名变更即刻参与路由。 */
    async invalidate(): Promise<void> {
        try {
            await this.state.delete(NS, DIRECTORY_KEY);
        } catch {
            // 失效失败只影响至多一个 TTL 周期内的路由一致性,安全语义不受影响。
        }
    }

    private async directory(): Promise<Map<string, LoginDomainRoute>> {
        const cached = await this.state.get<Record<string, LoginDomainRoute>>(NS, DIRECTORY_KEY);
        if (cached.hit) return new Map(Object.entries(cached.value));
        const directory = await this.loadDirectory();
        await this.state.set(NS, DIRECTORY_KEY, Object.fromEntries(directory), { ttlSeconds: DIRECTORY_TTL_SECONDS });
        return directory;
    }

    private async loadDirectory(): Promise<Map<string, LoginDomainRoute>> {
        const [connections, realms, bindings, integrations] = await Promise.all([
            this.connections.find(), this.realms.find(), this.bindings.find(), this.integrations.find(),
        ]);
        const enabledRealms = new Map(realms.filter((realm) => realm.enabled).map((realm) => [String(realm.realmId), realm]));
        const connectionById = new Map(connections.map((connection) => [String(connection.connectionId), connection]));
        // 域名路由只作用于发布给 client-app 的方式(D9/identity-application-model):
        // 经 enabled binding → enabled 且归属 client-app 的 Realm(同值比较,第三应用不入本目录)。
        const clientPublished = publishedConnectionIdsFor(bindings, realms, BUILTIN_APPLICATION_KEYS.client);
        // 来源停用/缺失的派生方式不参与路由(review M4,spec「来源停用时其派生方式不参与路由与强制」):
        // 否则发现目录会把 corp.com 路由到必然失败的入口(begin 解析来源时抛 NotFound),
        // 且 enforced 强制仍生效导致该域名全员锁死。
        const liveIntegrationIds = new Set(integrations.filter((row) => row.enabled).map((row) => String(row.integrationId)));
        const directory = new Map<string, LoginDomainRoute>();
        for (const claim of collectLoginDomainClaims(connections, { liveIntegrationIds })) {
            if (!clientPublished.has(claim.connectionId)) continue;
            const connection = connectionById.get(claim.connectionId)!;
            const route = this.resolveRoute(connection, bindings, enabledRealms, claim.ssoEnforced);
            if (!route) continue;
            for (const domain of claim.loginDomains) {
                if (!directory.has(domain)) directory.set(domain, route);
            }
        }
        return directory;
    }

    /** Realm 解析:只在 client-app 入口中选(默认 binding 优先,其次按 displayOrder、绑定顺序),结果确定。 */
    private resolveRoute(connection: AuthConnectionEntity, bindings: AuthRealmConnectionEntity[], enabledRealms: Map<string, AuthRealmEntity>, enforced: boolean): LoginDomainRoute | null {
        const candidates = bindings
            .filter((binding) => binding.enabled && String(binding.connectionId) === String(connection.connectionId)
                && enabledRealms.has(String(binding.realmId))
                && authApplicationKeyScalar(enabledRealms.get(String(binding.realmId))) === BUILTIN_APPLICATION_KEYS.client)
            .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || (a.displayOrder || 0) - (b.displayOrder || 0) || String(a.realmConnectionId).localeCompare(String(b.realmConnectionId)));
        const binding = candidates[0];
        if (!binding) return null;
        const realm = enabledRealms.get(String(binding.realmId))!;
        const displayName = binding.bindingConfig?.displayName;
        const reference = binding.bindingConfig?.displayNameReference;
        return {
            realmKey: realm.realmKey,
            connectionKey: connection.connectionKey,
            displayName: typeof displayName === "string" && displayName.trim() ? displayName : connection.displayName || connection.connectionKey,
            ...(isPublicTextReference(reference, 100) && { textReference: reference }),
            enforced,
        };
    }
}
