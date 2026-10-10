import { projectClientProfile, ClientProfileView } from "./client-user-profile";
import { BadRequestException, Injectable } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { JwtService } from "@nestjs/jwt";
import { In, Repository } from "typeorm";
import { ClientUserEntity } from "./entities/client-user.entity";
import { UserStatus } from "./enums/user-status.enum";
import { ClientSessionService, VerifiedClientSession } from "../../system/client-auth/client-session.service";
import { AuthExternalIdentityEntity } from "../../system/client-auth/entities/auth-external-identity.entity";

export type PublicProfileLevel = "basic" | "full";

/** Authentication identifiers are Auth-owned; this service only exposes business-user profiles. */
export const PUBLIC_PROFILE_FIELDS: Record<PublicProfileLevel, readonly (keyof ClientUserEntity)[]> = {
    basic: ["userId", "username", "nickname", "avatar"],
    full: ["userId", "username", "nickname", "avatar", "email", "status", "createdAt"],
};

export type PublicProfile = Partial<Pick<ClientUserEntity, (typeof PUBLIC_PROFILE_FIELDS)["full"][number]>>;


@Injectable()
export class ClientUserService {
    constructor(
        @InjectRepository(ClientUserEntity)
        private readonly userRepository: Repository<ClientUserEntity>,
        @InjectRepository(AuthExternalIdentityEntity)
        private readonly externalIdentities: Repository<AuthExternalIdentityEntity>,
        private readonly jwtService: JwtService,
        private readonly sessionService: ClientSessionService,
    ) {}

    async findById(userId: string): Promise<ClientUserEntity | null> {
        return this.userRepository.findOne({ where: { userId } });
    }

    // ── 管理面（T08）：列表 / 单个查看 / 启停 ─────────────────────────

    /** 分页列表。keyword 匹配 username/nickname/email/phone；status 可选过滤。 */
    async findList(query: { page?: number; size?: number; keyword?: string; status?: string }) {
        const page = Math.max(1, Number(query.page) || 1);
        const size = Math.min(200, Math.max(1, Number(query.size) || 15));
        const qb = this.userRepository.createQueryBuilder("u").orderBy("u.createdAt", "DESC").skip((page - 1) * size).take(size);
        if ([UserStatus.ACTIVE, UserStatus.INACTIVE, UserStatus.BANNED].includes(query.status as UserStatus)) qb.andWhere("u.status = :status", { status: query.status });
        if (query.keyword && query.keyword.trim()) {
            const kw = `%${query.keyword.trim()}%`;
            qb.andWhere("(u.username LIKE :kw OR u.nickname LIKE :kw OR u.email LIKE :kw OR u.phone LIKE :kw)", { kw });
        }
        const [items, total] = await qb.getManyAndCount();
        // 一次拉每个用户最近的外部身份，管理列表区分内部/外部来源
        const identities = items.length
            ? await this.externalIdentities.find({ where: { userId: In(items.map((item) => item.userId)) }, order: { lastAuthenticatedAt: "DESC" } as any })
            : [];
        const identityByUser = new Map<string, AuthExternalIdentityEntity>();
        for (const identity of identities) {
            if (identity.userId && !identityByUser.has(identity.userId)) identityByUser.set(identity.userId, identity);
        }
        return {
            items: items.map((user) => {
                const identity = identityByUser.get(user.userId);
                return { ...projectClientProfile(user, identity?.profileSnapshot || {}), registerSource: user.registerSource, lastLoginAt: user.lastLoginAt,
                    externalIdentity: identity ? { issuer: identity.issuer, connectionId: identity.connectionId } : null };
            }),
            total, page, pageSize: size,
        };
    }

    /** 管理端查看单个用户：资料 + 全部外部身份绑定（不含秘密）。 */
    async findAdminDetail(userId: string) {
        const identities = await this.externalIdentities.find({ where: { userId }, order: { lastAuthenticatedAt: "DESC" } as any });
        const profile = await this.findProfileViewById(userId);
        if (!profile) return null;
        return {
            ...profile,
            registerSource: (await this.findById(userId))?.registerSource || "direct",
            identities: identities.map((identity) => ({ id: identity.externalIdentityId, issuer: identity.issuer, connectionId: identity.connectionId,
                verifiedAt: identity.verifiedAt, lastAuthenticatedAt: identity.lastAuthenticatedAt })),
        };
    }

    /** 启停：停用后 verifyTokenDetails 因 status 非 ACTIVE 拒绝其全部受保护访问。 */
    async updateStatus(userId: string, status: UserStatus): Promise<{ ok: boolean } | null> {
        const user = await this.findById(userId);
        if (!user) return null;
        if (user.status !== status) await this.userRepository.update({ userId }, { status });
        return { ok: true };
    }

    async findPublicProfileById(userId: string, level: PublicProfileLevel): Promise<PublicProfile | null> {
        const fields = PUBLIC_PROFILE_FIELDS[level];
        if (!fields) throw new BadRequestException(`未知的资料档位: ${level}`);
        return this.userRepository.findOne({ where: { userId }, select: [...fields] }) ?? null;
    }

    async findProfileViewById(userId: string): Promise<ClientProfileView | null> {
        const user = await this.findById(userId);
        if (!user) return null;
        const identity = (await this.externalIdentities.find({
            where: { userId },
            order: { lastAuthenticatedAt: "DESC" } as any,
            take: 1,
        }))[0];
        return projectClientProfile(user, identity?.profileSnapshot || {});
    }

    async verifyToken(token: string): Promise<ClientUserEntity | null> {
        return (await this.verifyTokenDetails(token))?.user ?? null;
    }

    /** Every current platform token must resolve to an active Auth session. */
    async verifyTokenDetails(token: string): Promise<VerifiedClientSession | null> {
        try {
            const payload = this.jwtService.verify<{ type?: string; sub?: string; sid?: string; realm?: string; aud?: string }>(token);
            if (payload.type !== "client_user" || !payload.sub || !payload.sid || !payload.realm || !payload.aud) return null;
            const user = await this.findById(payload.sub);
            if (!user || user.status !== UserStatus.ACTIVE) return null;
            return this.sessionService.verify(payload.sid, payload.sub, payload.realm, payload.aud);
        } catch {
            return null;
        }
    }

}

function stringValue(value: unknown): string | null {
    return typeof value === "string" && value.trim() ? value.trim() : null;
}
