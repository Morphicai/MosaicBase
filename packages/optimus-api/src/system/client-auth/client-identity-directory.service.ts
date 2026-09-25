import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { EntityManager, Repository } from "typeorm";
import { ClientUserEntity } from "../../business/client-user/entities/client-user.entity";
import { UserStatus } from "../../business/client-user/enums/user-status.enum";
import { AuthConnectionEntity } from "./entities/auth-connection.entity";
import { AuthExternalIdentityEntity } from "./entities/auth-external-identity.entity";
import { AuthIdentityDomainEntity } from "./entities/auth-identity-domain.entity";

/**
 * Provider Runtime 完成密码学/上游验证后才能构造这个值。
 * 该服务没有 Controller，刻意不接受来自浏览器的 raw issuer/subject 请求。
 */
export interface VerifiedClientIdentity {
    identityDomainId: string;
    connectionId: string;
    issuer: string;
    subject: string;
    authenticatedAt: Date;
    registerSource: string;
    profile?: Record<string, unknown>;
}

const PROFILE_FIELDS = ["email", "emailVerified", "nickname", "avatar", "username", "displayName"] as const;

@Injectable()
export class ClientIdentityDirectoryService {
    constructor(
        @InjectRepository(AuthExternalIdentityEntity)
        private readonly identities: Repository<AuthExternalIdentityEntity>,
        @InjectRepository(AuthIdentityDomainEntity)
        private readonly domains: Repository<AuthIdentityDomainEntity>,
        @InjectRepository(AuthConnectionEntity)
        private readonly connections: Repository<AuthConnectionEntity>,
        @InjectRepository(ClientUserEntity)
        private readonly users: Repository<ClientUserEntity>,
    ) {}

    /** 已存在身份返回其内部用户；首次身份创建一个不带 email/phone 登录主键的 ClientUser。 */
    async resolveOrCreate(identity: VerifiedClientIdentity): Promise<ClientUserEntity> {
        this.assertIdentity(identity);
        return this.identities.manager.transaction(async (manager) => {
            const identityRepo = manager.getRepository(AuthExternalIdentityEntity);
            const found = await identityRepo.findOne({
                where: identityKey(identity),
                relations: ["user"],
            });
            if (found) {
                found.lastAuthenticatedAt = identity.authenticatedAt;
                found.profileSnapshot = profileSnapshot(identity.profile);
                await identityRepo.save(found);
                if (hydrateDisplayProfile(found.user, identity.profile)) {
                    await manager.getRepository(ClientUserEntity).save(found.user);
                }
                return found.user;
            }

            await this.assertEnabledSource(manager, identity);
            const user = await manager.getRepository(ClientUserEntity).save(
                manager.getRepository(ClientUserEntity).create({
                    // email/phone 不从外部 profile 写到旧全局唯一列；它们只在 profileSnapshot
                    // 里用于展示，未来 Identity Domain 才不会被遗留全局约束卡住。
                    username: null,
                    email: null,
                    phone: null,
                    passwordHash: null,
                    nickname: displayName(identity.profile),
                    avatar: stringValue(identity.profile?.avatar),
                    status: UserStatus.ACTIVE,
                    registerSource: identity.registerSource,
                    registerIp: null,
                    lastLoginAt: identity.authenticatedAt,
                    lastLoginIp: null,
                    extraData: null,
                }),
            );
            await identityRepo.save(identityRepo.create({
                ...identityKey(identity),
                userId: user.userId,
                verifiedAt: identity.authenticatedAt,
                lastAuthenticatedAt: identity.authenticatedAt,
                profileSnapshot: profileSnapshot(identity.profile),
            }));
            return user;
        });
    }

    /**
     * 当前会话已确认的 user 与新完成验证的身份同时存在时才调用。
     * 不允许用 email 或昵称推断“应该合并”，也不允许将别人已绑定的身份抢走。
     */
    async linkVerifiedIdentity(currentUserId: string, identity: VerifiedClientIdentity): Promise<AuthExternalIdentityEntity> {
        this.assertIdentity(identity);
        return this.identities.manager.transaction(async (manager) => {
            const user = await manager.getRepository(ClientUserEntity).findOne({ where: { userId: currentUserId } });
            if (!user || user.status !== UserStatus.ACTIVE) throw new NotFoundException("Current client user not found");
            await this.assertEnabledSource(manager, identity);

            const identityRepo = manager.getRepository(AuthExternalIdentityEntity);
            const found = await identityRepo.findOne({ where: identityKey(identity) });
            if (found?.userId && found.userId !== currentUserId) {
                throw new ConflictException("External identity is already bound to another client user");
            }
            if (found) {
                found.lastAuthenticatedAt = identity.authenticatedAt;
                found.profileSnapshot = profileSnapshot(identity.profile);
                return identityRepo.save(found);
            }
            return identityRepo.save(identityRepo.create({
                ...identityKey(identity),
                userId: currentUserId,
                verifiedAt: identity.authenticatedAt,
                lastAuthenticatedAt: identity.authenticatedAt,
                profileSnapshot: profileSnapshot(identity.profile),
            }));
        });
    }

    private async assertEnabledSource(manager: EntityManager, identity: VerifiedClientIdentity): Promise<void> {
        const [domain, connection] = await Promise.all([
            manager.getRepository(AuthIdentityDomainEntity).findOne({ where: { identityDomainId: identity.identityDomainId, enabled: true } }),
            manager.getRepository(AuthConnectionEntity).findOne({ where: { connectionId: identity.connectionId, enabled: true } }),
        ]);
        if (!domain) throw new NotFoundException("Identity domain is unavailable");
        if (!connection) throw new NotFoundException("Auth connection is unavailable");
    }

    private assertIdentity(identity: VerifiedClientIdentity): void {
        if (!identity.identityDomainId || !identity.connectionId || !identity.issuer || !identity.subject || !identity.authenticatedAt || !identity.registerSource) {
            throw new ConflictException("Verified identity is incomplete");
        }
        if (identity.issuer.length > 191 || identity.subject.length > 191) {
            throw new ConflictException("Verified identity exceeds supported identifier length");
        }
    }
}

function identityKey(identity: VerifiedClientIdentity): Pick<AuthExternalIdentityEntity, "identityDomainId" | "connectionId" | "issuer" | "subject"> {
    return {
        identityDomainId: identity.identityDomainId,
        connectionId: identity.connectionId,
        issuer: identity.issuer,
        subject: identity.subject,
    };
}

function profileSnapshot(profile: Record<string, unknown> | undefined): Record<string, unknown> | null {
    if (!profile) return null;
    const safe = Object.fromEntries(PROFILE_FIELDS
        .filter((field) => typeof profile[field] === "string" || (field === "emailVerified" && typeof profile[field] === "boolean"))
        .map((field) => [field, profile[field]]));
    return Object.keys(safe).length ? safe : null;
}

function displayName(profile: Record<string, unknown> | undefined): string | null {
    return stringValue(profile?.displayName) || stringValue(profile?.nickname) || stringValue(profile?.username);
}

function hydrateDisplayProfile(user: ClientUserEntity, profile: Record<string, unknown> | undefined): boolean {
    let changed = false;
    if (!user.nickname) {
        const value = displayName(profile);
        if (value) { user.nickname = value; changed = true; }
    }
    if (!user.avatar) {
        const value = stringValue(profile?.avatar);
        if (value) { user.avatar = value; changed = true; }
    }
    return changed;
}

function stringValue(value: unknown): string | null {
    return typeof value === "string" && value.trim() ? value.trim() : null;
}
