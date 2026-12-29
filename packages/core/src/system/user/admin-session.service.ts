import { Inject, Injectable, ServiceUnavailableException, UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";
import { IAtomicCacheService } from "@mosaic-base/cache-contract";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import { randomUUID } from "crypto";
import ms from "ms";
import { ATOMIC_CACHE_SERVICE } from "../cache/cache.constants";
import { AuthConnectionEntity } from "../client-auth/entities/auth-connection.entity";
import { AdminAuthIdentityEntity, AdminAuthIdentityStatus } from "../client-auth/entities/admin-auth-identity.entity";
import { AuthRealmConnectionEntity } from "../client-auth/entities/auth-realm-connection.entity";
import { AuthProviderIntegrationEntity } from "../client-auth/onboarding/auth-provider-integration.entity";

export type AdminSessionPurpose = "normal" | "password-change";
export const ADMIN_TOKEN_TYPE = "admin";
export const ADMIN_TOKEN_AUDIENCE = "admin";
export const ADMIN_EMBED_AUDIENCE_PREFIX = "mosaic-embed:";
export interface AdminTokenPayload {
    id: string;
    credentialVersion: number;
    purpose: AdminSessionPurpose;
    type: "admin";
    aud: string;
    sid?: string;
    parentSid?: string;
    exp?: number;
    mosaicEmbed?: { ownerKey: string; serviceKey: string; scope: string; esmAppRevision?: number };
}

/** 选择验签时必须匹配的 audience；decode 结果只用于选择约束，不能代替验签。 */
export function expectedAdminTokenAudience(payload: AdminTokenPayload | null | undefined): string | null {
    if (!payload || payload.type !== ADMIN_TOKEN_TYPE || typeof payload.aud !== "string") return null;
    if (payload.mosaicEmbed) {
        if (payload.purpose !== "normal" || typeof payload.mosaicEmbed.serviceKey !== "string" || !payload.mosaicEmbed.serviceKey) return null;
        const expected = `${ADMIN_EMBED_AUDIENCE_PREFIX}${payload.mosaicEmbed.serviceKey}`;
        return payload.aud === expected ? expected : null;
    }
    return payload.aud === ADMIN_TOKEN_AUDIENCE ? ADMIN_TOKEN_AUDIENCE : null;
}

export interface AdminSessionRecord {
    userId: string;
    credentialVersion: number;
    purpose: AdminSessionPurpose;
    createdAt: number;
    expiresAt: number;
    /** 会话来源标记(仅记录在服务端会话册,不进 JWT):缺省视为密码登录。 */
    authMethod?: "password" | "sso";
    /** authMethod 为 sso 时的来源 Connection;密码会话不写。 */
    connectionId?: string;
    /** 签发时来源 Connection 的 sessionVersion(撤销纪元)。 */
    connectionSessionVersion?: number;
    /** 预绑定身份行 id(review M5):解绑(REVOKED)即失效,与 C 端吊销等价。 */
    adminIdentityId?: string;
    /** 发布关系相关纪元(review M5,与 ClientSessionService 的 connection/binding/integration 三纪元同构): */
    realmId?: string;
    bindingSessionVersion?: number;
    integrationSessionVersion?: number;
}

/** SSO 完成判定签发会话时声明的来源;credentialVersion 语义与密码会话完全一致。 */
export interface AdminSessionSource {
    authMethod: "sso";
    connectionId: string;
    /** 发布关系所在 Realm(review M5):会话册按该 Realm 的发布关系比对纪元。 */
    realmId: string;
    /** 发起本次登录的预绑定行(建立会话时该行已 LINKED);解绑 REVOKED 即失效(review M5)。 */
    adminIdentityId: string;
}

interface AdminSessionProvenance {
    authMethod: "sso";
    connectionId: string;
    connectionSessionVersion: number;
    realmId: string;
    bindingSessionVersion: number;
    integrationSessionVersion: number;
    adminIdentityId: string;
}
const NAMESPACE = "admin-session";
const SID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** Immutable records: renewal can never recreate a deleted session. */
@Injectable()
export class AdminSessionService {
    constructor(@InjectRepository(AuthConnectionEntity) private readonly authConnections: Repository<AuthConnectionEntity>,
        @Inject(ATOMIC_CACHE_SERVICE) private readonly state: IAtomicCacheService,
        private readonly config: ConfigService, private readonly jwt: JwtService) {}

    async create(userId: string, credentialVersion: number, purpose: AdminSessionPurpose = "normal", recoveryDeadline?: number, source?: AdminSessionSource) {
        const now = Date.now();
        const lifetime = purpose === "password-change" ? 900 : this.seconds("jwt.refreshExpiresIn");
        const expiresAt = Math.floor(Math.min(now + lifetime * 1000, recoveryDeadline ?? Infinity) / 1000) * 1000;
        if (expiresAt <= now) throw new UnauthorizedException("Recovery credential expired");
        const sid = randomUUID();
        // 纪元在签发时刻统一读取(review M5,与 ClientSessionService 的 sourceVersions 同构):
        // 调用方只声明来源三元组,会话册记录连接/发布关系/来源三纪元,read() 比对后失效。
        const provenance = source ? await this.resolveProvenance(userId, source) : {};
        const record: AdminSessionRecord = { userId, credentialVersion, purpose, createdAt: now, expiresAt, ...provenance };
        await this.perform(async () => {
            if (!await this.state.setIfAbsent(NAMESPACE, sid, record, { ttlSeconds: Math.ceil((expiresAt - now) / 1000) }))
                throw new Error("Session allocation failed");
        });
        return this.sign(sid, record);
    }

    /** 读取签发时刻的来源纪元;连接/发布关系/预绑定行缺失或停用一律拒绝签发(fail-closed)。 */
    private async resolveProvenance(userId: string, source: AdminSessionSource): Promise<AdminSessionProvenance> {
        const connection = await this.authConnections.findOne({ where: { connectionId: source.connectionId } });
        if (!connection || connection.archivedAt || !connection.enabled) throw new ServiceUnavailableException("Admin SSO source is unavailable");
        const binding = await this.authConnections.manager.getRepository(AuthRealmConnectionEntity)
            .findOne({ where: { realmId: source.realmId as never, connectionId: source.connectionId as never } });
        if (!binding || !binding.enabled) throw new ServiceUnavailableException("Admin SSO source is unavailable");
        const integration = connection.integrationId
            ? await this.authConnections.manager.getRepository(AuthProviderIntegrationEntity).findOne({ where: { integrationId: connection.integrationId } })
            : null;
        const link = await this.authConnections.manager.getRepository(AdminAuthIdentityEntity)
            .findOne({ where: { adminIdentityId: source.adminIdentityId } });
        if (!link || link.status !== AdminAuthIdentityStatus.LINKED || String(link.userId) !== String(userId)) throw new ServiceUnavailableException("Admin SSO source is unavailable");
        return {
            authMethod: source.authMethod, connectionId: String(connection.connectionId), connectionSessionVersion: connection.sessionVersion || 1,
            realmId: String(source.realmId), bindingSessionVersion: binding.sessionVersion || 1, integrationSessionVersion: integration?.sessionVersion || 1,
            adminIdentityId: String(source.adminIdentityId),
        };
    }

    async read(payload: AdminTokenPayload): Promise<AdminSessionRecord | null> {
        if (!expectedAdminTokenAudience(payload)) return null;
        const sid = payload?.mosaicEmbed ? payload.parentSid : payload?.sid;
        if (typeof sid !== "string" || !SID.test(sid) || typeof payload.id !== "string" || !Number.isSafeInteger(payload.credentialVersion)) return null;
        if (payload.purpose !== "normal" && payload.purpose !== "password-change") return null;
        if (!Number.isSafeInteger(payload.exp)) return null;
        const result = await this.perform(() => this.state.get<AdminSessionRecord>(NAMESPACE, sid));
        if (!result.hit) return null;
        const record = result.value;
        if (!record || record.userId !== payload.id || record.credentialVersion !== payload.credentialVersion || record.purpose !== payload.purpose ||
            !Number.isSafeInteger(record.expiresAt) || record.expiresAt <= Date.now() || payload.exp! * 1000 > record.expiresAt ||
            payload.mosaicEmbed && record.purpose !== "normal") return null;
        // 吊销等价性(任务 5.2 + review M5):SSO 会话额外受来源三纪元 + 预绑定行约束——
        // 连接停用/归档、来源或发布关系 sessionVersion bump、预绑定被解绑(REVOKED)任一
        // 发生即失效,与 C 端 revokeByConnection/revokeByRealmConnection 同构;密码会话不受影响。
        // fail-closed:来源字段缺失或形态不对一律视为失效,不放行。
        if (record.authMethod === "sso") {
            if (typeof record.connectionId !== "string" || !Number.isSafeInteger(record.connectionSessionVersion)
                || typeof record.realmId !== "string" || !Number.isSafeInteger(record.bindingSessionVersion)
                || !Number.isSafeInteger(record.integrationSessionVersion)
                || typeof record.adminIdentityId !== "string" || !record.adminIdentityId) return null;
            const connection = await this.authConnections.findOne({ where: { connectionId: record.connectionId } });
            if (!connection || connection.archivedAt || !connection.enabled || (connection.sessionVersion || 1) !== record.connectionSessionVersion) return null;
            const binding = await this.authConnections.manager.getRepository(AuthRealmConnectionEntity)
                .findOne({ where: { realmId: record.realmId as never, connectionId: record.connectionId as never } });
            if (!binding || !binding.enabled || (binding.sessionVersion || 1) !== record.bindingSessionVersion) return null;
            const integration = connection.integrationId
                ? await this.authConnections.manager.getRepository(AuthProviderIntegrationEntity).findOne({ where: { integrationId: connection.integrationId } })
                : null;
            if ((integration?.sessionVersion || 1) !== record.integrationSessionVersion) return null;
            const link = await this.authConnections.manager.getRepository(AdminAuthIdentityEntity)
                .findOne({ where: { adminIdentityId: record.adminIdentityId } });
            if (!link || link.status !== AdminAuthIdentityStatus.LINKED || String(link.userId) !== record.userId) return null;
        }
        return record;
    }

    async renew(payload: AdminTokenPayload) {
        if (payload.mosaicEmbed || payload.purpose !== "normal") throw new UnauthorizedException();
        const record = await this.read(payload);
        if (!record) throw new UnauthorizedException();
        return this.sign(payload.sid!, record);
    }

    async revoke(sid: string): Promise<void> {
        if (!SID.test(sid)) throw new UnauthorizedException();
        await this.perform(() => this.state.delete(NAMESPACE, sid));
    }

    private sign(sid: string, record: AdminSessionRecord) {
        const remaining = Math.floor((record.expiresAt - Date.now()) / 1000);
        if (remaining < 1) throw new UnauthorizedException();
        const expiresIn = Math.min(remaining, this.seconds("jwt.expiresin"));
        return {
            accessToken: "Bearer " + this.jwt.sign({ id: record.userId, credentialVersion: record.credentialVersion, sid, purpose: record.purpose, type: ADMIN_TOKEN_TYPE }, { expiresIn, audience: ADMIN_TOKEN_AUDIENCE }),
            session: { purpose: record.purpose, expiresAt: record.expiresAt },
        };
    }

    private seconds(key: string): number {
        const value = this.config.get<string | number>(key);
        const seconds = typeof value === "number" ? value : typeof value === "string" ? ms(value) / 1000 : NaN;
        if (!Number.isSafeInteger(seconds) || seconds <= 0) throw new ServiceUnavailableException("Invalid administrator session lifetime");
        return seconds;
    }

    private async perform<T>(operation: () => Promise<T>): Promise<T> {
        try { return await operation(); }
        catch { throw new ServiceUnavailableException("Administrator session state unavailable"); }
    }
}
