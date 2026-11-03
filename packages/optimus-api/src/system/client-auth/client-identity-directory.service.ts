import { databaseTransaction } from "../../shared/database/transaction";
import { AuthAccountSecurityService } from "./auth-account-security.service";
import { AuthProviderIntegrationEntity } from "./onboarding/auth-provider-integration.entity";
import { ConflictException, Inject, forwardRef, Injectable, NotFoundException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { InjectRepository } from "@nestjs/typeorm";
import { EntityManager, Repository } from "typeorm";
import { VerifiedExternalIdentity, providerAccountIssuer } from "@mosaic-base/auth-provider-contract";
import { ClientUserEntity } from "../../business/client-user/entities/client-user.entity";
import { UserStatus } from "../../business/client-user/enums/user-status.enum";
import { AuthConnectionEntity } from "./entities/auth-connection.entity";
import { AuthCanonicalIdentityEntity } from "./entities/auth-canonical-identity.entity";
import { AuthExternalIdentityEntity } from "./entities/auth-external-identity.entity";
import { AuthIdentityDomainEntity } from "./entities/auth-identity-domain.entity";
import { AuthAccountIdentifierEntity } from "./entities/auth-account-identifier.entity";
import { AuthAccountIdentifierKind } from "./entities/auth-account-identifier.types";
import { AuthLocalCredentialEntity } from "./entities/auth-local-credential.entity";
import { AuthIdentifierAuditEntity } from "./entities/auth-identifier-audit.entity";
import { decryptIdentifierValue, encryptIdentifierValue, lookupDigestV1, normalizeIdentifier, readAccountIdentifierLookupKey } from "./account-identifier-value";
import { AuthDomainLinkPolicy, parseAuthDomainLinkPolicy } from "./auth-domain-link-policy";
import { linkRequired } from "./auth-link-error";
import { assertNotSsoEnforcedDomain, loadEnforcedLoginDomains } from "./auth-sso-enforcement";
import { BUILTIN_APPLICATION_KEYS } from "./entities/auth-application.entity";

/**
 * Provider Runtime 完成密码学/上游验证后才能构造这个值。
 * 该服务没有 Controller，刻意不接受来自浏览器的 raw issuer/subject 请求。
 */
export interface VerifiedClientIdentity {
    identityDomainId: string;
    connectionId: string;
    /** 登录事务所属应用(原始 key);enforced 判定按此应用收敛——跨应用强制互不约束。 */
    applicationKey?: string;
    issuer: string;
    subject: string;
    authenticatedAt: Date;
    registerSource: string;
    canonicalIdentity?: VerifiedExternalIdentity["canonicalIdentity"];
    /** Platform-admitted account anchor, never copied from an arbitrary supplier payload. */
    providerAccountIdentity?: { issuer: string; subject: string; proof: "provider-account" };
    autoLinkEligible?: boolean;
    accountSecurity?: { version: string };
    verifiedEmail?: VerifiedExternalIdentity["verifiedEmail"];
    verifiedPhone?: VerifiedExternalIdentity["verifiedPhone"];
    profile?: Record<string, unknown>;
}

const PROFILE_FIELDS = ["email", "emailVerified", "phone", "phoneVerified", "nickname", "avatar", "username", "displayName"] as const;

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
        private readonly config: ConfigService,
        @Inject(forwardRef(() => AuthAccountSecurityService)) private readonly accountSecurity: AuthAccountSecurityService,
    ) {}

    /** 已存在身份返回其内部用户；首次身份创建一个不带 email/phone 登录主键的 ClientUser。 */
    async resolveOrCreate(identity: VerifiedClientIdentity): Promise<ClientUserEntity> {
        this.assertIdentity(identity);
        try {
            return await this.resolveOrCreateOnce(identity);
        } catch (error) {
            if (!isUniqueConstraintError(error)) throw error;
            // A concurrent first login may have won either unique identity key.
            return this.resolveOrCreateOnce(identity);
        }
    }

    private async resolveOrCreateOnce(identity: VerifiedClientIdentity): Promise<ClientUserEntity> {
        return databaseTransaction(this.identities.manager, async (manager) => {
            const domain = await this.assertEnabledSource(manager, identity);
            const policy = parseAuthDomainLinkPolicy(domain.linkPolicy);
            const email = trustedEmailCandidate(identity, policy, this.config);
            const phone = trustedPhoneCandidate(identity, policy, this.config);
            const identityRepo = manager.getRepository(AuthExternalIdentityEntity);
            const found = await identityRepo.findOne({
                where: identityKey(identity),
                relations: ["user"],
            });
            if (found) {
                // 强制 SSO 判定先于任何写:被拒时事务回滚不留半持久化痕迹。
                await this.assertAccountSsoPolicy(manager, identity, String(found.user.userId), email?.normalized ?? null);
                await ensureCanonicalIdentity(manager, identity, found.user);
                found.lastAuthenticatedAt = identity.authenticatedAt;
                found.profileSnapshot = { ...profileSnapshot(identity.profile), authLinkingEligible: identity.autoLinkEligible === true, ...(identity.accountSecurity ? { authAccountSecurity: identity.accountSecurity } : {}) };
                await identityRepo.save(found);
                if (hydrateDisplayProfile(found.user, identity.profile)) {
                    await manager.getRepository(ClientUserEntity).save(found.user);
                }
                if (email) await bindContactIfUnclaimed(manager, identity, found.user, email);
                if (phone) await bindContactIfUnclaimed(manager, identity, found.user, phone);
                return found.user;
            }

            const matches = await Promise.all(identityAnchors(identity).map(anchor =>
                manager.getRepository(AuthCanonicalIdentityEntity).findOne({ where: canonicalKey(identity, anchor), relations: ["user"] })));
            const existing = matches.filter((value): value is AuthCanonicalIdentityEntity => !!value);
            if (new Set(existing.map(value => String(value.userId))).size > 1) throw new ConflictException("Identity anchors conflict");
            const canonical = existing[0] || null;
            if (canonical && (!canonical.user || canonical.user.status !== UserStatus.ACTIVE)) {
                throw new ConflictException("Canonical identity owner is unavailable");
            }
            const candidate = email ? await manager.getRepository(AuthAccountIdentifierEntity).findOne({
                where: { identityDomainId: identity.identityDomainId, identifierKind: AuthAccountIdentifierKind.EMAIL, lookupDigest: email.digest },
                relations: ["user"],
            }) : null;
            const phoneCandidate = phone ? await manager.getRepository(AuthAccountIdentifierEntity).findOne({
                where: { identityDomainId: identity.identityDomainId, identifierKind: AuthAccountIdentifierKind.PHONE, lookupDigest: phone.digest },
                relations: ["user"],
            }) : null;
            if (!canonical && candidate && (!candidate.user || candidate.user.status !== UserStatus.ACTIVE)) {
                throw new ConflictException("Identifier owner is unavailable");
            }
            if (!canonical && phoneCandidate) {
                if (!phoneCandidate.user || phoneCandidate.user.status !== UserStatus.ACTIVE) throw new ConflictException("Identifier owner is unavailable");
                if (candidate && String(candidate.userId) !== String(phoneCandidate.userId)) throw new ConflictException("Identifier candidates conflict");
                // A current SMS proof cannot establish that a recycled number still belongs
                // to the old account holder. Require its independent credential.
                throw linkRequired();
            }
            let candidateUser: ClientUserEntity | null = null;
            if (!canonical && candidate) {
                // 强制 SSO 优先于账号关联:企业邮箱经非强制 Connection 命中已绑定账号时,
                // 直接 ssoRequired,而不是先挂起关联再在绑定阶段拒绝。
                await this.assertAccountSsoPolicy(manager, identity, String(candidate.user.userId), email?.normalized ?? null);
                if (!email || !policy.autoLinkEmailSources.includes(email.proof.source) ||
                    !policy.autoLinkEmailSources.includes(candidate.proofSource) ||
                    !await canAutoLinkTo(manager, candidate.user, identity.identityDomainId, this.accountSecurity)) {
                    throw linkRequired();
                }
                candidateUser = candidate.user;
            }
            if (!canonical && !identityAnchors(identity).length && !candidate && !email && !phone && typeof identity.profile?.email === "string" &&
                policy.unverifiedEmailAction === "pending") throw linkRequired();
            const user = canonical?.user || candidateUser || await manager.getRepository(ClientUserEntity).save(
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
                profileSnapshot: { ...profileSnapshot(identity.profile), authLinkingEligible: identity.autoLinkEligible === true, ...(identity.accountSecurity ? { authAccountSecurity: identity.accountSecurity } : {}) },
            }));
            await ensureCanonicalIdentity(manager, identity, user);
            await this.assertAccountSsoPolicy(manager, identity, String(user.userId), email?.normalized ?? null);
            if (email) await bindContactIfUnclaimed(manager, identity, user, email);
            if (phone) await bindContactIfUnclaimed(manager, identity, user, phone);
            return user;
        });
    }

    /**
     * 当前会话已确认的 user 与新完成验证的身份同时存在时才调用。
     * 不允许用 email 或昵称推断“应该合并”，也不允许将别人已绑定的身份抢走。
     */
    async linkVerifiedIdentity(currentUserId: string, identity: VerifiedClientIdentity): Promise<AuthExternalIdentityEntity> {
        this.assertIdentity(identity);
        return databaseTransaction(this.identities.manager, async (manager) => {
            const user = await manager.getRepository(ClientUserEntity).findOne({ where: { userId: currentUserId } });
            if (!user || user.status !== UserStatus.ACTIVE) throw new NotFoundException("Current client user not found");
            const domain = await this.assertEnabledSource(manager, identity);
            const policy = parseAuthDomainLinkPolicy(domain.linkPolicy);
            const email = trustedEmailCandidate(identity, policy, this.config);
            const phone = trustedPhoneCandidate(identity, policy, this.config);
            for (const contact of [email, phone].filter((item): item is ContactCandidate => !!item)) {
                const owner = await manager.getRepository(AuthAccountIdentifierEntity).findOne({ where: {
                    identityDomainId: identity.identityDomainId, identifierKind: contact.kind, lookupDigest: contact.digest,
                } });
                if (owner && String(owner.userId) !== String(currentUserId)) throw new ConflictException("Identifier is unavailable");
            }
            await this.assertAccountSsoPolicy(manager, identity, String(currentUserId), email?.normalized ?? null);

            const identityRepo = manager.getRepository(AuthExternalIdentityEntity);
            const found = await identityRepo.findOne({ where: identityKey(identity) });
            if (found?.userId && found.userId !== currentUserId) {
                throw new ConflictException("External identity is already bound to another client user");
            }
            if (found) {
                await ensureCanonicalIdentity(manager, identity, user);
                found.lastAuthenticatedAt = identity.authenticatedAt;
                found.profileSnapshot = { ...profileSnapshot(identity.profile), authLinkingEligible: identity.autoLinkEligible === true, ...(identity.accountSecurity ? { authAccountSecurity: identity.accountSecurity } : {}) };
                if (email) await bindContactIfUnclaimed(manager, identity, user, email);
                if (phone) await bindContactIfUnclaimed(manager, identity, user, phone);
                return identityRepo.save(found);
            }
            await ensureCanonicalIdentity(manager, identity, user);
            const linked = await identityRepo.save(identityRepo.create({
                ...identityKey(identity),
                userId: currentUserId,
                verifiedAt: identity.authenticatedAt,
                lastAuthenticatedAt: identity.authenticatedAt,
                profileSnapshot: { ...profileSnapshot(identity.profile), authLinkingEligible: identity.autoLinkEligible === true, ...(identity.accountSecurity ? { authAccountSecurity: identity.accountSecurity } : {}) },
            }));
            if (email) await bindContactIfUnclaimed(manager, identity, user, email);
            if (phone) await bindContactIfUnclaimed(manager, identity, user, phone);
            return linked;
        });
    }

    /**
     * 租户级强制 SSO:账号既有已验证邮箱或本次待绑邮箱命中某 client 域 Connection
     * 声明的 enforced 域名时,仅该 Connection 可建立会话或完成绑定;直查库判定,
     * 不读发现缓存——任何客户端提交的路由结论都不可伪造。
     */
    private async assertAccountSsoPolicy(manager: EntityManager, identity: VerifiedClientIdentity, userId: string, emailCandidate: string | null): Promise<void> {
        // enforced 按登录所属应用收敛(identity-application-model):admin-app 的强制不约束
        // C 端账号,反之亦然;第三应用各自成桶。缺省按 client-app(fail-closed 不进管理桶)。
        const enforced = await loadEnforcedLoginDomains(manager, identity.applicationKey ?? BUILTIN_APPLICATION_KEYS.client);
        if (!enforced.size) return;
        assertNotSsoEnforcedDomain(enforced, emailCandidate, identity.connectionId);
        const rows = await manager.getRepository(AuthAccountIdentifierEntity).find({
            where: { userId, identifierKind: AuthAccountIdentifierKind.EMAIL },
        });
        if (!rows.length) return;
        const key = readAccountIdentifierLookupKey(this.config);
        for (const row of rows) {
            let value: string | null = null;
            try {
                value = row.encryptedValue ? decryptIdentifierValue(key, row.encryptedValue) : null;
            } catch {
                // 解密失败的历史行不参与判定(认定仍由当前登录路径重新建立)。
                value = null;
            }
            assertNotSsoEnforcedDomain(enforced, value, identity.connectionId);
        }
    }

    private async assertEnabledSource(manager: EntityManager, identity: VerifiedClientIdentity): Promise<AuthIdentityDomainEntity> {
        const [domain, connection] = await Promise.all([
            manager.getRepository(AuthIdentityDomainEntity).findOne({ where: { identityDomainId: identity.identityDomainId, enabled: true } }),
            manager.getRepository(AuthConnectionEntity).findOne({ where: { connectionId: identity.connectionId, enabled: true } }),
        ]);
        if (!domain) throw new NotFoundException("Identity domain is unavailable");
        if (!connection || connection.archivedAt) throw new NotFoundException("Auth connection is unavailable");
        const configuredIssuer = connection.publicConfig?.issuer || (connection.integrationId && identity.providerAccountIdentity
            ? (await manager.getRepository(AuthProviderIntegrationEntity).findOne({ where: { integrationId: connection.integrationId } }))?.publicConfig?.issuer : undefined);
        if (identity.providerAccountIdentity && (
            !connection.integrationId || identity.providerAccountIdentity.issuer !== providerAccountIssuer(String(connection.integrationId), identity.identityDomainId) ||
            identity.providerAccountIdentity.subject !== identity.subject || identity.registerSource !== connection.driverKey ||
            typeof configuredIssuer !== "string" ||
            configuredIssuer.replace(/\/+$/, "") !== identity.issuer.replace(/\/+$/, "")
        )) throw new ConflictException("Provider account namespace is invalid");
        return domain;
    }

    private assertIdentity(identity: VerifiedClientIdentity): void {
        if (!identity.identityDomainId || !identity.connectionId || !identity.issuer || !identity.subject || !identity.authenticatedAt || !identity.registerSource) {
            throw new ConflictException("Verified identity is incomplete");
        }
        if (identity.issuer.length > 191 || identity.subject.length > 191) {
            throw new ConflictException("Verified identity exceeds supported identifier length");
        }
        if (identity.canonicalIdentity && (
            typeof identity.canonicalIdentity.issuer !== "string" || !identity.canonicalIdentity.issuer.startsWith("https://") || identity.canonicalIdentity.issuer.length > 191 ||
            !identity.canonicalIdentity.subject || identity.canonicalIdentity.subject.length > 191 ||
            !/^[a-z][a-z0-9-]{0,99}$/.test(identity.canonicalIdentity.proof)
        )) throw new ConflictException("Canonical identity proof is invalid");
        if (identity.providerAccountIdentity && (
            identity.providerAccountIdentity.proof !== "provider-account" ||
            !identity.providerAccountIdentity.subject || identity.providerAccountIdentity.subject.length > 191 ||
            !identity.providerAccountIdentity.issuer || identity.providerAccountIdentity.issuer.length > 191
        )) throw new ConflictException("Provider account proof is invalid");
        if (identity.verifiedEmail && (
            typeof identity.verifiedEmail.value !== "string" || !identity.verifiedEmail.value ||
            typeof identity.verifiedEmail.source !== "string" || !identity.verifiedEmail.source ||
            typeof identity.verifiedEmail.upstreamIssuer !== "string" || !identity.verifiedEmail.upstreamIssuer ||
            typeof identity.verifiedEmail.upstreamSubject !== "string" || !identity.verifiedEmail.upstreamSubject ||
            !(identity.verifiedEmail.observedAt instanceof Date) ||
            identity.verifiedEmail.observedAt.getTime() > Date.now() + 60_000 ||
            Math.abs(identity.verifiedEmail.observedAt.getTime() - identity.authenticatedAt.getTime()) > 60_000
        )) throw new ConflictException("Verified email proof is invalid");
        if (identity.verifiedPhone && (
            typeof identity.verifiedPhone.value !== "string" || !identity.verifiedPhone.value ||
            typeof identity.verifiedPhone.source !== "string" || !identity.verifiedPhone.source ||
            typeof identity.verifiedPhone.upstreamIssuer !== "string" || !identity.verifiedPhone.upstreamIssuer ||
            typeof identity.verifiedPhone.upstreamSubject !== "string" || !identity.verifiedPhone.upstreamSubject ||
            !(identity.verifiedPhone.observedAt instanceof Date) ||
            identity.verifiedPhone.observedAt.getTime() > Date.now() + 60_000 ||
            Math.abs(identity.verifiedPhone.observedAt.getTime() - identity.authenticatedAt.getTime()) > 60_000
        )) throw new ConflictException("Verified phone proof is invalid");
    }
}

interface ContactCandidate {
    kind: AuthAccountIdentifierKind.EMAIL | AuthAccountIdentifierKind.PHONE;
    normalized: string;
    digest: string;
    key: Buffer;
    proof: NonNullable<VerifiedClientIdentity["verifiedEmail"]> | NonNullable<VerifiedClientIdentity["verifiedPhone"]>;
}

function trustedEmailCandidate(identity: VerifiedClientIdentity, policy: AuthDomainLinkPolicy, config: ConfigService): ContactCandidate | null {
    const proof = identity.verifiedEmail;
    if (!proof || !policy.trustedEmailSources.includes(proof.source)) return null;
    const normalized = normalizeIdentifier("email", proof.value);
    const key = readAccountIdentifierLookupKey(config);
    return { kind: AuthAccountIdentifierKind.EMAIL, normalized, digest: lookupDigestV1(key, "email", normalized), key, proof };
}

function trustedPhoneCandidate(identity: VerifiedClientIdentity, policy: AuthDomainLinkPolicy, config: ConfigService): ContactCandidate | null {
    const proof = identity.verifiedPhone;
    if (!proof || !policy.trustedPhoneSources.includes(proof.source)) return null;
    const normalized = normalizeIdentifier("phone", proof.value);
    const key = readAccountIdentifierLookupKey(config);
    return { kind: AuthAccountIdentifierKind.PHONE, normalized, digest: lookupDigestV1(key, "phone", normalized), key, proof };
}

async function bindContactIfUnclaimed(manager: EntityManager, identity: VerifiedClientIdentity, user: ClientUserEntity, contact: ContactCandidate): Promise<void> {
    const repository = manager.getRepository(AuthAccountIdentifierEntity);
    const where = { identityDomainId: identity.identityDomainId, identifierKind: contact.kind, lookupDigest: contact.digest };
    const existing = await repository.findOne({ where });
    if (existing) return; // Changed upstream contact data never moves another account's alias.
    await repository.save(repository.create({
        ...where, userId: user.userId, lookupKeyVersion: 1,
        encryptedValue: encryptIdentifierValue(contact.key, contact.normalized),
        proofSource: contact.proof.source, proofMethod: contact.proof.method,
        verifiedAt: contact.proof.observedAt,
    }));
    const audit = manager.getRepository(AuthIdentifierAuditEntity);
    await audit.save(audit.create({
        identityDomainId: identity.identityDomainId, identifierKind: contact.kind,
        lookupDigest: contact.digest, actorUserId: user.userId, ownerUserId: user.userId,
        action: "bound", reason: "provider-proof",
    }));
}

async function canAutoLinkTo(manager: EntityManager, user: ClientUserEntity, identityDomainId: string, security: AuthAccountSecurityService): Promise<boolean> {
    const identities = await manager.getRepository(AuthExternalIdentityEntity).find({ where: { identityDomainId, userId: user.userId } });
    if (!identities.length) return false;
    for (const existing of identities) {
        const credential = await manager.getRepository(AuthLocalCredentialEntity).findOne({ where: { externalIdentityId: existing.externalIdentityId } });
        if (credential) return false;
        const connection = await manager.getRepository(AuthConnectionEntity).findOne({ where: { connectionId: existing.connectionId } });
        if (!connection || connection.driverKey === "local-password" || existing.profileSnapshot?.authLinkingEligible !== true) return false;
        if (existing.profileSnapshot?.authAccountSecurity && !await security.verify(connection, { subject: existing.subject, version: String((existing.profileSnapshot.authAccountSecurity as any).version) }, true)) return false;
    }
    return true;
}

type IdentityAnchor = NonNullable<VerifiedClientIdentity["canonicalIdentity"]> | NonNullable<VerifiedClientIdentity["providerAccountIdentity"]>;
function identityAnchors(identity: VerifiedClientIdentity): IdentityAnchor[] {
    return [identity.canonicalIdentity, identity.providerAccountIdentity].filter((item): item is IdentityAnchor => !!item);
}
function canonicalKey(identity: VerifiedClientIdentity, anchor: IdentityAnchor): Pick<AuthCanonicalIdentityEntity, "identityDomainId" | "canonicalIssuer" | "canonicalSubject"> {
    return { identityDomainId: identity.identityDomainId, canonicalIssuer: anchor.issuer, canonicalSubject: anchor.subject };
}
async function ensureCanonicalIdentity(manager: EntityManager, identity: VerifiedClientIdentity, user: ClientUserEntity): Promise<void> {
    const repository = manager.getRepository(AuthCanonicalIdentityEntity);
    for (const anchor of identityAnchors(identity)) {
        const key = canonicalKey(identity, anchor);
        const existing = await repository.findOne({ where: key });
        if (existing) {
            if (String(existing.userId) !== String(user.userId)) throw new ConflictException("Canonical identity is bound to another client user");
            continue;
        }
        await repository.save(repository.create({ ...key, userId: user.userId, proofSource: anchor.proof, verifiedAt: identity.authenticatedAt }));
    }
}

function isUniqueConstraintError(error: unknown): boolean {
    const code = (error as { driverError?: { code?: string }; code?: string })?.driverError?.code || (error as { code?: string })?.code;
    return code === "ER_DUP_ENTRY" || code === "SQLITE_CONSTRAINT_UNIQUE" || code === "SQLITE_CONSTRAINT_PRIMARYKEY" || code === "23505";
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
        .filter((field) => typeof profile[field] === "string" || (["emailVerified", "phoneVerified"].includes(field) && typeof profile[field] === "boolean"))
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
