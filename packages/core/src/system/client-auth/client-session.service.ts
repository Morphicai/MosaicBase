import { AuthAccountSecurityService, ProviderAccountSecurity } from "./auth-account-security.service";
import { projectClientProfile } from "../../business/client-user/client-user-profile";
import { AuthExternalIdentityEntity } from "./entities/auth-external-identity.entity";
import { AuthProviderIntegrationEntity } from "./onboarding/auth-provider-integration.entity";
import { ForbiddenException, Inject, forwardRef, Injectable, NotFoundException, UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { JwtService, JwtSignOptions } from "@nestjs/jwt";
import { InjectRepository } from "@nestjs/typeorm";
import { randomUUID } from "crypto";
import { Repository } from "typeorm";
import { ClientUserEntity } from "../../business/client-user/entities/client-user.entity";
import { AuthConnectionEntity } from "./entities/auth-connection.entity";
import { AuthIdentityDomainEntity } from "./entities/auth-identity-domain.entity";
import { AuthRealmConnectionEntity } from "./entities/auth-realm-connection.entity";
import { AuthRealmEntity } from "./entities/auth-realm.entity";
import { AuthSessionEntity, AuthSessionStatus } from "./entities/auth-session.entity";
import { AuthStateStoreService } from "./auth-state-store.service";
import { DEFAULT_CLIENT_AUTH_REALM_KEY } from "../../shared/database/auth-bootstrap-definition";

export interface ClientSessionTokens {
    accessToken: string;
    refreshToken: string;
    expiresIn: number;
    sessionId: string;
    centerId?: string;
}

export interface VerifiedOidcActor {
    issuer: string;
    subject: string;
}

export interface VerifiedOidcActorReceipt extends VerifiedOidcActor {
    realmKey: string;
    connectionKey: string;
    expiresAt: string;
}

function readVerifiedOidcActor(value: unknown): VerifiedOidcActor | undefined {
    if (!value || typeof value !== "object") return undefined;
    const { issuer, subject } = value as Partial<VerifiedOidcActor>;
    if (typeof issuer !== "string" || !issuer || typeof subject !== "string" || !subject) return undefined;
    return { issuer, subject };
}

export interface VerifiedClientSession {
    user: ClientUserEntity;
    sid: string;
    realm: string;
    identityDomainId: string;
    identityDomainKey: string;
    connectionId: string;
    authMethod: string;
    authStrength: 1;
    authenticatedAt: Date;
    audience: string;
}

const DEFAULT_ACCESS_SECONDS = 2 * 60 * 60;
const DEFAULT_REFRESH_SECONDS = 7 * 24 * 60 * 60;

@Injectable()
export class ClientSessionService {
    private readonly issuer: string;

    constructor(
        @InjectRepository(AuthSessionEntity)
        private readonly sessions: Repository<AuthSessionEntity>,
        @InjectRepository(AuthRealmEntity)
        private readonly realms: Repository<AuthRealmEntity>,
        @InjectRepository(AuthRealmConnectionEntity)
        private readonly bindings: Repository<AuthRealmConnectionEntity>,
        @InjectRepository(AuthIdentityDomainEntity)
        private readonly domains: Repository<AuthIdentityDomainEntity>,
        @InjectRepository(AuthConnectionEntity)
        private readonly connections: Repository<AuthConnectionEntity>,
        private readonly jwt: JwtService,
        private readonly config: ConfigService,
        private readonly state: AuthStateStoreService,
        @Inject(forwardRef(() => AuthAccountSecurityService)) private readonly accountSecurity: AuthAccountSecurityService,
    ) {
        this.issuer = config.get<string>("CLIENT_SESSION_ISSUER", "mosaic-auth");
    }

    async issue(user: ClientUserEntity, authMethod = "local-password", realmKey = DEFAULT_CLIENT_AUTH_REALM_KEY): Promise<ClientSessionTokens> {
        const realm = await this.findEnabledRealm(realmKey);
        if (!realm) throw new NotFoundException(`Auth realm unavailable: ${realmKey}`);
        const binding = await this.bindings.findOne({
            where: { realmId: realm.realmId, enabled: true, isDefault: true },
        });
        if (!binding) throw new NotFoundException(`Auth realm has no default connection: ${realmKey}`);
        return this.issueFor(user, realm, binding.connectionId, authMethod);
    }

    /** Same safe display projection as /client-user/me; snapshots are not identity proofs. */
    async publicProfile(user: ClientUserEntity) {
        const identity = await this.sessions.manager.getRepository(AuthExternalIdentityEntity).findOne({ where: { userId: user.userId }, order: { lastAuthenticatedAt: "DESC" } });
        return projectClientProfile(user, identity?.profileSnapshot || {});
    }

    /** Native password sessions use their explicitly selected Connection. */
    async issueForConnectionKey(user: ClientUserEntity, authMethod: string, realmKey: string, connectionKey: string): Promise<ClientSessionTokens> {
        const { realm, connection } = await this.requireEnabledConnection(realmKey, connectionKey);
        return this.issueFor(user, realm, connection.connectionId, authMethod);
    }

    async requireEnabledConnection(realmKey: string, connectionKey: string): Promise<{ realm: AuthRealmEntity; connection: AuthConnectionEntity }> {
        const realm = await this.findEnabledRealm(realmKey);
        const connection = await this.connections.findOne({ where: { connectionKey, enabled: true } });
        if (!realm || !connection || connection.archivedAt) {
            throw new ForbiddenException("用户名密码登录未启用");
        }
        const binding = await this.bindings.findOne({ where: { realmId: realm.realmId, connectionId: connection.connectionId, enabled: true } });
        if (!binding) throw new ForbiddenException("用户名密码登录未启用");
        return { realm, connection };
    }

    async issueFor(user: ClientUserEntity, realm: AuthRealmEntity, connectionId: string, authMethod: string, providerLeaseExpiresAt?: Date, authenticatedAt?: Date, refreshVersions?: { connection: number; binding: number; integration: number }, providerSecurity?: ProviderAccountSecurity, existingCenter?: string | null, oidcActor?: VerifiedOidcActor): Promise<ClientSessionTokens> {
        const domain = await this.domains.findOne({ where: { identityDomainId: realm.identityDomainId, enabled: true } });
        const connection = await this.connections.findOne({ where: { connectionId } });
        const binding = await this.bindings.findOne({ where: { realmId: realm.realmId, connectionId } });
        const integration = connection?.integrationId ? await this.connections.manager.getRepository(AuthProviderIntegrationEntity).findOne({ where: { integrationId: connection.integrationId } }) : null;
        const versions = { connection: connection?.sessionVersion || 1, binding: binding?.sessionVersion || 1, integration: integration?.sessionVersion || 1 };
        if (!domain || !connection || !binding || connection.archivedAt ||
            !refreshVersions && (!connection.enabled || !binding.enabled || connection.integrationId && !integration?.enabled) ||
            refreshVersions && Object.keys(versions).some(key => refreshVersions[key] !== versions[key])) throw new NotFoundException("Auth session source unavailable");

        const configuredAccessSeconds = readDuration(this.config.get("CLIENT_USER_JWT_EXPIRES_IN"), DEFAULT_ACCESS_SECONDS);
        const configuredRefreshSeconds = readDuration(this.config.get("CLIENT_USER_REFRESH_EXPIRES_IN"), DEFAULT_REFRESH_SECONDS);
        const providerRemainingSeconds = providerLeaseExpiresAt
            ? Math.floor((providerLeaseExpiresAt.getTime() - Date.now()) / 1000)
            : undefined;
        if (providerRemainingSeconds !== undefined && providerRemainingSeconds <= 0) {
            throw new UnauthorizedException("External provider session has expired");
        }
        const accessSeconds = Math.max(1, Math.min(configuredAccessSeconds, providerRemainingSeconds ?? configuredAccessSeconds));
        const refreshSeconds = Math.max(1, Math.min(configuredRefreshSeconds, providerRemainingSeconds ?? configuredRefreshSeconds));
        if (!await this.accountSecurity.verify(connection, providerSecurity)) throw new UnauthorizedException("Provider account security changed");
        const sid = randomUUID();
        const now = new Date();
        const expiresAt = new Date(now.getTime() + refreshSeconds * 1000);
        const verifiedOidcActor = connection.driverKey === "generic-oidc" && authMethod === "generic-oidc"
            ? readVerifiedOidcActor(oidcActor)
            : undefined;

        await this.sessions.save(this.sessions.create({
            sid,
            identityDomainId: domain.identityDomainId,
            realmId: realm.realmId,
            connectionId,
            userId: user.userId,
            authMethod,
            authenticatedAt: authenticatedAt || now,
            expiresAt,
            revokedAt: null,
            status: AuthSessionStatus.ACTIVE,
            metadata: {
                sourceVersions: refreshVersions || versions,
                providerLeaseExpiresAt: providerLeaseExpiresAt?.toISOString() || null,
                ...(providerSecurity ? { accountSecurity: providerSecurity } : {}),
                ...(verifiedOidcActor ? { verifiedOidcActor } : {}),
            },
        }));

        const claims = { sub: user.userId, username: user.username, type: "client_user", realm: realm.realmKey, sid };
        const accessToken = this.jwt.sign(claims, this.signOptions(accessSeconds, "client"));
        const refreshToken = this.jwt.sign({ ...claims, token_use: "refresh" }, this.signOptions(refreshSeconds, "refresh"));
        const tokens: ClientSessionTokens = { accessToken, refreshToken, expiresIn: accessSeconds, sessionId: sid };
        // Only fresh authentication can establish a center session. Never upgrade a legacy refresh cookie.
        if (this.siteLoginEnabled() && (!refreshVersions || existingCenter)) {
            const centerId = existingCenter || randomUUID();
            if (await this.state.isSessionRevoked("center:" + centerId)) throw new UnauthorizedException();
            await this.state.updateTransaction("center:" + centerId, { sid, userId: user.userId, realmKey: realm.realmKey }, refreshSeconds);
            await this.state.updateTransaction("center-sid:" + sid, { centerId }, refreshSeconds);
            if (await this.state.isSessionRevoked("center:" + centerId)) {
                await this.revoke(sid);
                throw new UnauthorizedException();
            }
            tokens.centerId = centerId;
        }
        return tokens;
    }

    siteLoginEnabled() {
        return !!process.env.MOSAIC_PORTAL_ROUTING_SECRET && process.env.MOSAIC_PORTAL_PUBLIC_URL?.startsWith("https://") &&
            !this.config.get("COOKIE_DOMAIN");
    }

    async centerSession(id?: string) {
        if (!this.siteLoginEnabled() || !id || !/^[a-f0-9-]{36}$/.test(id) || await this.state.isSessionRevoked("center:" + id)) return null;
        const row = await this.state.getTransaction<{ sid: string; userId: string; realmKey: string }>("center:" + id);
        return row && this.verifyStrict(row.sid, row.userId, row.realmKey, "client");
    }

    async revokeCenter(id: string) {
        if (!this.siteLoginEnabled() || !/^[a-f0-9-]{36}$/.test(id)) return;
        // Rotation may have revoked the old SID without publishing its successor yet.
        // Block the entire chain first, even if there is temporarily no active SID.
        const ttl = readDuration(this.config.get("CLIENT_USER_REFRESH_EXPIRES_IN"), DEFAULT_REFRESH_SECONDS);
        await this.state.revokeSession("center:" + id, Math.max(ttl, DEFAULT_REFRESH_SECONDS));
        const current = await this.state.getTransaction<{ sid: string }>("center:" + id);
        if (current) await this.revoke(current.sid);
    }

    /** Rotate only a valid, active refresh session and preserve its Realm/Connection. */
    async rotateRefreshToken(refreshToken: string): Promise<ClientSessionTokens | null> {
        try {
            const payload = this.jwt.verify<{ sub?: string; sid?: string; realm?: string; token_use?: string }>(refreshToken, {
                issuer: this.issuer,
                audience: "refresh",
            });
            if (payload.token_use !== "refresh" || !payload.sub || !payload.sid || !payload.realm) return null;
            const active = await this.verify(payload.sid, payload.sub, payload.realm, "client");
            if (!active) return null;
            const session = await this.sessions.findOne({ where: { sid: payload.sid, userId: payload.sub, status: AuthSessionStatus.ACTIVE } });
            if (!session) return null;
            const realm = await this.realms.findOne({ where: { realmId: session.realmId, realmKey: payload.realm, enabled: true } });
            const binding = await this.bindings.findOne({ where: { realmId: session.realmId, connectionId: session.connectionId } });
            if (!realm || !binding) return null;
            const previous = this.siteLoginEnabled() ?
                await this.state.getTransaction<{ centerId: string }>("center-sid:" + payload.sid) : null;
            if (previous && (!await this.state.claimTransaction("rotate:" + payload.sid, 300) ||
                await this.state.isSessionRevoked("center:" + previous.centerId))) return null;
            await this.revoke(payload.sid);
            const lease = typeof session.metadata?.providerLeaseExpiresAt === "string" ? new Date(session.metadata.providerLeaseExpiresAt) : undefined;
            return await this.issueFor(
                active.user,
                realm,
                session.connectionId,
                session.authMethod,
                lease,
                session.authenticatedAt,
                session.metadata.sourceVersions as any,
                session.metadata.accountSecurity as any,
                previous?.centerId,
                readVerifiedOidcActor(session.metadata.verifiedOidcActor),
            );
        } catch {
            return null;
        }
    }

    async verify(sid: string, userId: string, realmKey: string, audience: string): Promise<VerifiedClientSession | null> {
        try {
            return await this.verifyStrict(sid, userId, realmKey, audience);
        } catch {
            // 状态存储不可用时认证必须 fail-closed。
            return null;
        }
    }

    /** Public session reads preserve infrastructure errors so callers never confuse outage with sign-out. */
    async verifyAccessToken(token: string): Promise<VerifiedClientSession | null> {
        let payload: { type?: string; sub?: string; sid?: string; realm?: string };
        try { payload = this.jwt.verify(token, { issuer: this.issuer, audience: "client" }); }
        catch { return null; }
        if (payload.type !== "client_user" || !payload.sub || !payload.sid || !payload.realm) return null;
        return this.verifyStrict(payload.sid, payload.sub, payload.realm, "client");
    }

    async readVerifiedOidcActor(
        token: string,
        expected: { realmKey: string; connectionKey: string; issuer: string },
    ): Promise<VerifiedOidcActorReceipt | null> {
        const verified = await this.verifyAccessToken(token);
        if (!verified || verified.realm !== expected.realmKey || verified.authMethod !== "generic-oidc") return null;
        const connection = await this.connections.findOne({ where: {
            connectionId: verified.connectionId,
            connectionKey: expected.connectionKey,
            enabled: true,
        } });
        if (!connection || connection.archivedAt || connection.driverKey !== "generic-oidc") return null;
        const session = await this.sessions.findOne({ where: {
            sid: verified.sid,
            userId: verified.user.userId,
            connectionId: verified.connectionId,
            status: AuthSessionStatus.ACTIVE,
        } });
        if (!session || session.authMethod !== "generic-oidc") return null;
        const binding = await this.bindings.findOne({ where: {
            realmId: session.realmId,
            connectionId: session.connectionId,
            enabled: true,
        } });
        const actor = readVerifiedOidcActor(session.metadata?.verifiedOidcActor);
        const claims = this.jwt.decode(token) as { exp?: number } | null;
        const lease = typeof session.metadata?.providerLeaseExpiresAt === "string"
            ? Date.parse(session.metadata.providerLeaseExpiresAt)
            : Number.POSITIVE_INFINITY;
        const expires = Math.min(session.expiresAt.getTime(), lease, Number(claims?.exp) * 1000, Date.now() + 30_000);
        if (!binding || actor?.issuer !== expected.issuer || !Number.isFinite(expires) || expires <= Date.now()) return null;
        return {
            ...actor,
            realmKey: verified.realm,
            connectionKey: connection.connectionKey,
            expiresAt: new Date(expires).toISOString(),
        };
    }

    async revokeRefreshToken(refreshToken: string): Promise<void> {
        let payload: { type?: string; sid?: string; token_use?: string };
        try { payload = this.jwt.verify(refreshToken, { issuer: this.issuer, audience: "refresh" }); }
        catch { return; }
        if (payload.type === "client_user" && payload.token_use === "refresh" && payload.sid) await this.revoke(payload.sid);
    }

    private async verifyStrict(sid: string, userId: string, realmKey: string, audience: string): Promise<VerifiedClientSession | null> {
        if (await this.state.isSessionRevoked(sid)) return null;
        if (this.siteLoginEnabled()) {
            const parent = await this.state.getTransaction<{ centerId: string }>("center-sid:" + sid);
            if (parent && await this.state.isSessionRevoked("center:" + parent.centerId)) return null;
        }
        const session = await this.sessions.findOne({ where: { sid, userId, status: AuthSessionStatus.ACTIVE } });
        if (!session || session.expiresAt.getTime() <= Date.now()) return null;
        const realm = await this.realms.findOne({ where: { realmId: session.realmId, realmKey, enabled: true } });
        if (!realm || audience !== "client" || String(realm.identityDomainId) !== String(session.identityDomainId)) return null;
        const domain = await this.domains.findOne({ where: { identityDomainId: session.identityDomainId, enabled: true } });
        if (!domain) return null;
        const binding = await this.bindings.findOne({ where: { realmId: session.realmId, connectionId: session.connectionId } });
        if (!binding) return null;
        const connection = await this.connections.findOne({ where: { connectionId: session.connectionId } });
        if (!connection || connection.archivedAt) return null;
        const integration = connection.integrationId ? await this.connections.manager.getRepository(AuthProviderIntegrationEntity).findOne({ where: { integrationId: connection.integrationId } }) : null;
        if (connection.integrationId && !integration) return null;
        const expected = session.metadata?.sourceVersions as { connection?: number; binding?: number; integration?: number };
        if (!expected || expected.connection !== (connection.sessionVersion || 1) || expected.binding !== (binding.sessionVersion || 1) ||
            expected.integration !== (integration?.sessionVersion || 1)) return null;
        const lease = session.metadata?.providerLeaseExpiresAt;
        if (typeof lease === "string" && (!Number.isFinite(Date.parse(lease)) || Date.parse(lease) <= Date.now())) return null;
        if (!await this.accountSecurity.verify(connection, session.metadata?.accountSecurity as any)) { await this.revoke(sid); return null; }
        const user = await this.sessions.manager.getRepository(ClientUserEntity).findOne({ where: { userId } });
        if (!user || user.status !== "active") return null;
        // Current login methods are single-factor. A future step-up flow must
        // persist verified additional evidence before returning strength 2.
        return {
            user, sid, realm: realm.realmKey,
            identityDomainId: String(domain.identityDomainId), identityDomainKey: domain.domainKey,
            connectionId: String(connection.connectionId),
            authMethod: session.authMethod, authStrength: 1, authenticatedAt: session.authenticatedAt, audience,
        };
    }

    async revoke(sid: string): Promise<void> {
        const session = await this.sessions.findOne({ where: { sid } });
        if (!session) return;
        session.status = AuthSessionStatus.REVOKED;
        session.revokedAt = new Date();
        await this.sessions.save(session);
        const ttl = Math.max(1, Math.ceil((session.expiresAt.getTime() - Date.now()) / 1000));
        await this.state.revokeSession(sid, ttl);
    }

    async revokeByConnection(connectionId: string): Promise<void> {
        const sessions = await this.sessions.find({ where: { connectionId, status: AuthSessionStatus.ACTIVE } });
        for (const session of sessions) await this.revoke(session.sid);
    }

    async revokeByRealmConnection(realmId: string, connectionId: string, beforeVersion?: number): Promise<void> {
        const sessions = await this.sessions.find({ where: { realmId, connectionId, status: AuthSessionStatus.ACTIVE } });
        for (const session of sessions) {
            const sourceVersions = session.metadata?.sourceVersions as { binding?: number } | undefined;
            if (beforeVersion === undefined || (sourceVersions?.binding || 0) < beforeVersion) await this.revoke(session.sid);
        }
    }

    private async findEnabledRealm(realmKey: string): Promise<AuthRealmEntity | null> {
        return this.realms.findOne({ where: { realmKey, enabled: true } });
    }

    private signOptions(expiresIn: number, audience: string): JwtSignOptions {
        return { expiresIn, issuer: this.issuer, audience };
    }
}

function readDuration(value: unknown, fallback: number): number {
    if (typeof value === "number" && Number.isFinite(value) && value > 0) return value;
    if (typeof value !== "string") return fallback;
    const match = /^(\d+)\s*(s|m|h|d)$/.exec(value.trim());
    if (!match) return fallback;
    const amount = Number(match[1]);
    const unit = { s: 1, m: 60, h: 3600, d: 86400 }[match[2] as "s" | "m" | "h" | "d"];
    return amount * unit;
}
