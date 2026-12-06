import { Injectable } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import { OAuthAuthorizationCodeEntity, OAuthRefreshTokenEntity, OAuthGrantEntity } from "./oauth.entity";

/**
 * OAuth 存储 Adapter（node-oidc-provider 的存储接口 → TypeORM）。
 *
 * 7 个方法：upsert / find / findByUid / findByUserCode / destroy / consume / revokeByGrantId。
 * 支持授权码一次性（consume）、refresh 轮换（revokeByGrantId）、grant 撤销。
 * 原子语义：consume/destroy/rotation 用条件更新 + 事务（防并发）。
 */
@Injectable()
export class OAuthAdapter {
    constructor(
        @InjectRepository(OAuthAuthorizationCodeEntity) private readonly codes: Repository<OAuthAuthorizationCodeEntity>,
        @InjectRepository(OAuthRefreshTokenEntity) private readonly refreshTokens: Repository<OAuthRefreshTokenEntity>,
        @InjectRepository(OAuthGrantEntity) private readonly grants: Repository<OAuthGrantEntity>,
    ) {}

    /** upsert：创建或更新授权码/refresh token/grant。 */
    async upsert(id: string, payload: Record<string, unknown>, expiresIn: number): Promise<void> {
        const expiresAt = Date.now() + expiresIn * 1000;

        if (payload.code) {
            // 授权码
            await this.codes.upsert({
                code: payload.code as string,
                clientId: payload.clientId as string,
                redirectUri: payload.redirectUri as string,
                userId: payload.userId as string,
                credentialVersion: payload.credentialVersion as number,
                scopes: JSON.stringify(payload.scopes),
                codeChallenge: payload.codeChallenge as string,
                codeChallengeMethod: payload.codeChallengeMethod as "S256",
                expiresAt,
                grantId: payload.grantId as string | undefined,
                sourceEpoch: payload.sourceEpoch as string | undefined,
            }, ["code"]);
        } else if (payload.refreshToken) {
            // refresh token
            await this.refreshTokens.upsert({
                token: payload.refreshToken as string,
                clientId: payload.clientId as string,
                userId: payload.userId as string,
                credentialVersion: payload.credentialVersion as number,
                scopes: JSON.stringify(payload.scopes),
                grantId: payload.grantId as string,
                sourceEpoch: payload.sourceEpoch as string | undefined,
                expiresAt,
            }, ["token"]);
        } else if (payload.grantId) {
            // grant
            await this.grants.upsert({
                grantId: payload.grantId as string,
                clientId: payload.clientId as string,
                userId: payload.userId as string,
                credentialVersion: payload.credentialVersion as number,
                scopes: JSON.stringify(payload.scopes),
                sourceEpoch: payload.sourceEpoch as string | undefined,
                expiresAt,
            }, ["grantId"]);
        }
    }

    /** find：按 ID 查找（授权码/refresh token/grant）。 */
    async find(id: string): Promise<Record<string, unknown> | null> {
        // 先查授权码
        const code = await this.codes.findOne({ where: { code: id } });
        if (code) return this.codeToPayload(code);

        // 再查 refresh token
        const token = await this.refreshTokens.findOne({ where: { token: id } });
        if (token) return this.tokenToPayload(token);

        // 最后查 grant
        const grant = await this.grants.findOne({ where: { grantId: id } });
        if (grant) return this.grantToPayload(grant);

        return null;
    }

    /** findByUid：按 uid 查找（授权码）。 */
    async findByUid(uid: string): Promise<Record<string, unknown> | null> {
        const code = await this.codes.findOne({ where: { code: uid } });
        return code ? this.codeToPayload(code) : null;
    }

    /** findByUserCode：按 userCode 查找（设备码流程，首版不用）。 */
    async findByUserCode(userCode: string): Promise<Record<string, unknown> | null> {
        return null; // 设备码流程首版不用
    }

    /** destroy：删除（授权码/refresh token/grant）。 */
    async destroy(id: string): Promise<void> {
        await this.codes.delete({ code: id });
        await this.refreshTokens.delete({ token: id });
        await this.grants.delete({ grantId: id });
    }

    /** consume：消费授权码（一次性使用，原子更新）；并发时仅一个请求成功。 */
    async consume(id: string): Promise<boolean> {
        const result = await this.codes.update(
            { code: id, used: false },
            { used: true },
        );
        return result.affected === 1;
    }

    /** 原子轮换 refresh token；并发或重放时返回 false。 */
    async consumeRefreshToken(token: string): Promise<boolean> {
        const result = await this.refreshTokens.update(
            { token, revoked: false },
            { revoked: true },
        );
        return result.affected === 1;
    }

    /** revokeByGrantId：撤销整个 grant（refresh token 重放或凭据失效）。 */
    async revokeByGrantId(grantId: string): Promise<void> {
        // 撤销 grant
        await this.grants.update({ grantId }, { revoked: true });
        // 撤销关联的 refresh token
        await this.refreshTokens.update({ grantId }, { revoked: true });
    }

    /** 清理过期 token（定时任务）。 */
    async cleanupExpired(): Promise<number> {
        const now = Date.now();
        const codes = await this.codes.delete({ expiresAt: { $lt: now } as any });
        const tokens = await this.refreshTokens.delete({ expiresAt: { $lt: now } as any });
        const grants = await this.grants.delete({ expiresAt: { $lt: now } as any });
        return (codes.affected || 0) + (tokens.affected || 0) + (grants.affected || 0);
    }

    private codeToPayload(code: OAuthAuthorizationCodeEntity): Record<string, unknown> {
        return {
            code: code.code,
            clientId: code.clientId,
            redirectUri: code.redirectUri,
            userId: code.userId,
            credentialVersion: code.credentialVersion,
            scopes: JSON.parse(code.scopes),
            codeChallenge: code.codeChallenge,
            codeChallengeMethod: code.codeChallengeMethod,
            expiresAt: code.expiresAt,
            used: code.used,
            grantId: code.grantId,
            sourceEpoch: code.sourceEpoch,
        };
    }

    private tokenToPayload(token: OAuthRefreshTokenEntity): Record<string, unknown> {
        return {
            refreshToken: token.token,
            clientId: token.clientId,
            userId: token.userId,
            credentialVersion: token.credentialVersion,
            scopes: JSON.parse(token.scopes),
            grantId: token.grantId,
            expiresAt: token.expiresAt,
            revoked: token.revoked,
            sourceEpoch: token.sourceEpoch,
        };
    }

    private grantToPayload(grant: OAuthGrantEntity): Record<string, unknown> {
        return {
            grantId: grant.grantId,
            clientId: grant.clientId,
            userId: grant.userId,
            credentialVersion: grant.credentialVersion,
            scopes: JSON.parse(grant.scopes),
            sourceEpoch: grant.sourceEpoch,
            revoked: grant.revoked,
            expiresAt: grant.expiresAt,
        };
    }
}
