import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { InjectRepository } from "@nestjs/typeorm";
import { In, Repository } from "typeorm";
import { createHmac, randomInt, randomUUID } from "crypto";
import { genSalt, hash } from "bcryptjs";
import { AdminInvitationEntity, AdminInvitationStatus } from "./entities/admin-invitation.entity";
import { AdminAuthIdentityEntity, AdminAuthIdentityStatus } from "./entities/admin-auth-identity.entity";
import { AuthApplicationEntity } from "./entities/auth-application.entity";
import { AuthConnectionEntity } from "./entities/auth-connection.entity";
import { AuthRealmConnectionEntity } from "./entities/auth-realm-connection.entity";
import { AuthRealmEntity } from "./entities/auth-realm.entity";
import { authApplicationKeyScalar } from "./auth-application-domain";
import { UserDeleted, UserEntity } from "../user/user.entity";
import { UserStatus } from "../../shared/enums/user.enum";
import { OperationLogService } from "../../shared/services/operation-log.service";
import { AuthStateStoreService } from "./auth-state-store.service";
import { AdminIdentityLinkService } from "./admin-identity-link.service";
import { ADMIN_INVITATION_SENDER, AdminInvitationSender } from "./admin-invitation.sender";
import { CONTACT_VERIFICATION_SENDER, ContactVerificationSender } from "./contact-verification.sender";
import { decryptIdentifierValue, encryptIdentifierValue, lookupDigestV1, normalizeIdentifier, readAccountIdentifierLookupKey } from "./account-identifier-value";
import { databaseTransaction } from "../../shared/database/transaction";
import { generateInvitationToken, hashInvitationToken } from "./admin-invitation-token";
import {
    INVITATION_CODE_SCENE, INVITATION_SCENE, InvitationDeliveryUnconfirmed, NotificationInvitationsService,
} from "../messaging/notification-invitations.service";
import { messageLocale } from "../messaging/notification-render";

const DEFAULT_TTL_HOURS = 24 * 7;
const MAX_TTL_HOURS = 24 * 30;
const VERIFY_CODE_TTL_SECONDS = 10 * 60;
const VERIFY_MAX_ATTEMPTS = 5;
const RESEND_WINDOW_SECONDS = 15 * 60;
const RESEND_MAX_PER_WINDOW = 5;

export interface CreateAdminInvitationInput {
    email: string;
    /** 激活既有管理员账号。与 newAccount 二选一。 */
    targetUserId?: string;
    /** 新建管理员账号档案。 */
    newAccount?: { account: string; fullName?: string };
    /** 指定 SSO 方式(connectionKey);可空=仅本地密码激活。 */
    connectionKey?: string;
    locale?: string;
}

export interface AdminInvitationView {
    invitationId: string;
    email: string;
    status: AdminInvitationStatus;
    expiresAt: Date;
    acceptedAt: Date | null;
    targetUserId: string | null;
    newAccount: { account: string; fullName?: string } | null;
    connectionKey: string | null;
    connectionDisplayName: string | null;
    /** 指定方式当前不可用(停用/归档/泳道发布撤销),接受时降级本地密码路径。 */
    connectionUnavailable: boolean;
    emailVerifiedAt: Date | null;
    deliveryLocale: string | null;
    deliveryUnconfirmed: boolean;
    createdBy: string | null;
    createdAt: Date;
}

export interface AdminInvitationPublicShape {
    maskedEmail: string;
    /** sso=引导外部方式激活;local=本地密码激活。 */
    activationPath: "sso" | "local";
    connectionDisplayName: string | null;
    /** SSO 路径的统一链 begin 参数(仅 activationPath=sso 时返回;与登录页 publicConfig 同级的公开信息)。 */
    begin: { realmKey: string; connectionKey: string; applicationKey: string } | null;
    expiresAt: Date;
    emailVerified: boolean;
}

export interface AdminInvitationClaimResult {
    user: UserEntity;
    invitation: AdminInvitationEntity;
}

/**
 * 管理端邀请制开通服务:邀请生命周期(控制面) + 受邀人公开接受闭环 + SSO 回调认领。
 * 邮箱只做一次性 join key;钉死后的登录只认 (connection, issuer, sub)。
 * token 只存哈希;邮箱 digest 索引 + 密文存储;全程 OperationLog。
 */
@Injectable()
export class AdminInvitationService {
    constructor(
        @InjectRepository(AdminInvitationEntity) private readonly invitations: Repository<AdminInvitationEntity>,
        @InjectRepository(AdminAuthIdentityEntity) private readonly adminIdentities: Repository<AdminAuthIdentityEntity>,
        @InjectRepository(UserEntity) private readonly users: Repository<UserEntity>,
        @InjectRepository(AuthConnectionEntity) private readonly connections: Repository<AuthConnectionEntity>,
        private readonly config: ConfigService,
        private readonly state: AuthStateStoreService,
        private readonly adminIdentityLinks: AdminIdentityLinkService,
        @Inject(ADMIN_INVITATION_SENDER) private readonly invitationSender: AdminInvitationSender,
        @Inject(CONTACT_VERIFICATION_SENDER) private readonly codeSender: ContactVerificationSender,
        private readonly operationLogs: OperationLogService,
        private readonly messaging: NotificationInvitationsService,
    ) {}

    // ── 控制面(超管) ────────────────────────────────────────────────

    async create(input: CreateAdminInvitationInput, actorId: string): Promise<AdminInvitationView> {
        const useMessaging = await this.readyForInvite();
        const deliveryLocale = input.locale === undefined ? null : messageLocale(input.locale);
        let normalized: string;
        try {
            normalized = normalizeIdentifier("email", input.email ?? "");
        } catch {
            throw new BadRequestException("受邀邮箱格式不正确 / Invalid invitation email");
        }
        if (!normalized.includes("@")) throw new BadRequestException("受邀邮箱格式不正确 / Invalid invitation email");
        const key = readAccountIdentifierLookupKey(this.config);
        const emailDigest = lookupDigestV1(key, "email", normalized);

        const hasTarget = !!input.targetUserId;
        const hasNew = !!input.newAccount?.account;
        if (hasTarget === hasNew) throw new BadRequestException("邀请必须指定且仅指定一种目标形态(既有账号或新建账号) / Exactly one of targetUserId or newAccount is required");

        if (hasTarget) {
            // isDeleted 列 select:false,必须显式选中。
            const user = await this.users.findOne({ where: { id: input.targetUserId! }, select: ["id", "status", "isDeleted"] });
            if (!user || user.isDeleted !== UserDeleted.NO || user.status !== UserStatus.NORMAL) {
                throw new BadRequestException("目标账号不存在或不可用，无法邀请 / The target account is missing or unavailable for invitation");
            }
        } else {
            const account = input.newAccount!.account.trim();
            if (account.length < 5 || account.length > 20) throw new BadRequestException("账号名长度须为 5-20 字符 / Account name must be 5-20 characters");
            const existing = await this.users.findOne({ where: { account } });
            if (existing) throw new ConflictException("账号名已被占用，请更换 / The account name is already taken");
        }

        let connection: AuthConnectionEntity | null = null;
        if (input.connectionKey?.trim()) {
            connection = await this.connections.findOne({ where: { connectionKey: input.connectionKey.trim() } });
            if (!connection || connection.archivedAt) throw new NotFoundException("Connection 不存在或已归档 / The auth connection does not exist or is archived");
            const published = await this.adminIdentityLinks.isPublishedToPrebindLane(String(connection.connectionId));
            if (!published) throw new BadRequestException("只能指定已发布到管理端应用(管理完成泳道)的方式 / The method must be published to the admin completion lane");
        }

        const now = new Date();
        const duplicate = await this.invitations.findOne({ where: { emailDigest, status: AdminInvitationStatus.PENDING } });
        if (duplicate && duplicate.expiresAt.getTime() > now.getTime()) {
            throw new ConflictException("该邮箱已有待接受的邀请，可重发或撤销后重建 / A pending invitation already exists for this email");
        }

        const ttlSeconds = this.ttlSeconds();
        const { token, tokenHash } = generateInvitationToken();
        const entity = await this.invitations.save(this.invitations.create({
            emailDigest,
            emailCiphertext: encryptIdentifierValue(key, normalized),
            lookupKeyVersion: 1,
            targetUserId: input.targetUserId ?? null,
            newAccountProfile: hasNew ? { account: input.newAccount!.account.trim(), fullName: input.newAccount!.fullName?.trim() || undefined } : null,
            connectionId: connection ? String(connection.connectionId) : null,
            tokenHash,
            deliveryLocale,
            deliveryUnconfirmed: false,
            status: AdminInvitationStatus.PENDING,
            expiresAt: new Date(now.getTime() + ttlSeconds * 1000),
        }));
        try {
            await this.sendInvite(useMessaging, entity, normalized, token, ttlSeconds);
        } catch (error) {
            await this.recordSendFailure(entity, error);
            await this.operationLogs.createLog({
                module: "auth-control", action: "admin_invitation_delivery_failed",
                description: "邀请邮件投递失败", userId: actorId,
                afterData: { invitationId: String(entity.invitationId), emailDigest },
            });
            if (error instanceof InvitationDeliveryUnconfirmed) throw error;
            throw new ServiceUnavailableException("邀请已创建但邮件投递失败，请在邀请列表重发 / Invitation created but email delivery failed; resend from the invitation list");
        }
        await this.operationLogs.createLog({
            module: "auth-control", action: "admin_invitation_created",
            description: "创建管理端邀请", userId: actorId,
            afterData: { invitationId: String(entity.invitationId), emailDigest, connectionKey: connection?.connectionKey ?? null, targetUserId: input.targetUserId ?? null },
        });
        return this.view(entity, connection);
    }

    async list(): Promise<AdminInvitationView[]> {
        const rows = await this.invitations.find({ order: { createdAt: "DESC" }, take: 200 });
        const connectionIds = [...new Set(rows.map((row) => row.connectionId).filter((value): value is string => !!value))];
        const connections = connectionIds.length
            ? await this.connections.find({ where: connectionIds.map((id) => ({ connectionId: id as never })) })
            : [];
        const byId = new Map(connections.map((connection) => [String(connection.connectionId), connection]));
        const views: AdminInvitationView[] = [];
        for (const row of rows) {
            views.push(await this.view(row, row.connectionId ? byId.get(String(row.connectionId)) ?? null : null));
        }
        return views;
    }

    async revoke(invitationId: string, actorId: string): Promise<AdminInvitationView> {
        const row = await this.requireInvitation(invitationId);
        if (row.status !== AdminInvitationStatus.PENDING && row.status !== AdminInvitationStatus.DELIVERY_FAILED) {
            throw new BadRequestException("仅待接受或投递失败的邀请可撤销 / Only pending or delivery-failed invitations can be revoked");
        }
        const revoked = await this.invitations.update({
            invitationId: row.invitationId, tokenHash: row.tokenHash,
            status: In([AdminInvitationStatus.PENDING, AdminInvitationStatus.DELIVERY_FAILED]),
        }, { status: AdminInvitationStatus.REVOKED });
        if (revoked.affected !== 1) throw new ConflictException("INVITATION_STATE_CHANGED");
        await this.operationLogs.createLog({
            module: "auth-control", action: "admin_invitation_revoked",
            description: "撤销管理端邀请", userId: actorId,
            afterData: { invitationId: String(row.invitationId), emailDigest: row.emailDigest },
        });
        row.status = AdminInvitationStatus.REVOKED;
        return this.view(row, null);
    }

    async resend(invitationId: string, actorId: string): Promise<AdminInvitationView> {
        const useMessaging = await this.readyForInvite();
        const row = await this.requireInvitation(invitationId);
        if (row.status !== AdminInvitationStatus.PENDING && row.status !== AdminInvitationStatus.DELIVERY_FAILED) {
            throw new BadRequestException("仅待接受或投递失败的邀请可重发 / Only pending or delivery-failed invitations can be resent");
        }
        if (this.isExpired(row)) {
            throw new BadRequestException("邀请已过期，请撤销后重建 / The invitation has expired; revoke and recreate it");
        }
        const key = readAccountIdentifierLookupKey(this.config);
        const to = decryptIdentifierValue(key, row.emailCiphertext);
        // 轮换 token:旧链接立即失效,防泄露后不可控。
        const { token, tokenHash } = generateInvitationToken();
        const rotated = await this.invitations.update({
            invitationId: row.invitationId, tokenHash: row.tokenHash, status: row.status,
        }, { tokenHash, status: AdminInvitationStatus.PENDING, emailVerifiedAt: null, deliveryUnconfirmed: false });
        if (rotated.affected !== 1) throw new ConflictException("INVITATION_STATE_CHANGED");
        const current = { ...row, tokenHash, status: AdminInvitationStatus.PENDING, emailVerifiedAt: null, deliveryUnconfirmed: false };
        try {
            await this.sendInvite(useMessaging, current, to, token, Math.max(0, Math.floor((row.expiresAt.getTime() - Date.now()) / 1000)));
        } catch (error) {
            await this.recordSendFailure(current, error);
            if (error instanceof InvitationDeliveryUnconfirmed) throw error;
            throw new ServiceUnavailableException("邮件投递失败，请稍后重试 / Email delivery failed; try again later");
        }
        await this.operationLogs.createLog({
            module: "auth-control", action: "admin_invitation_resent",
            description: "重发管理端邀请(token 已轮换)", userId: actorId,
            afterData: { invitationId: String(row.invitationId), emailDigest: row.emailDigest },
        });
        return this.view(await this.requireInvitation(invitationId), null);
    }

    async deliveryMode() {
        return { ...await this.messaging.current(), legacyReady: this.invitationSender.isInvitationReady() && this.codeSender.isReady("email") };
    }

    changeDeliveryMode(input: unknown, actorId: string) {
        return this.messaging.change(input, actorId, this.invitationSender.isInvitationReady() && this.codeSender.isReady("email"));
    }

    // ── 受邀人公开接受闭环 ────────────────────────────────────────────

    async getPublicShape(token: string): Promise<AdminInvitationPublicShape> {
        const row = await this.requireAcceptable(token);
        const key = readAccountIdentifierLookupKey(this.config);
        const email = decryptIdentifierValue(key, row.emailCiphertext);
        const connection = row.connectionId ? await this.connections.findOne({ where: { connectionId: row.connectionId as never } }) : null;
        const ssoAvailable = !!connection && !connection.archivedAt
            && await this.adminIdentityLinks.isPublishedToPrebindLane(String(connection.connectionId));
        return {
            maskedEmail: maskEmail(email),
            activationPath: ssoAvailable ? "sso" : "local",
            connectionDisplayName: ssoAvailable && connection ? String((connection.publicConfig as Record<string, unknown> | null)?.displayName ?? connection.connectionKey) : null,
            begin: ssoAvailable && connection ? await this.beginParams(String(connection.connectionId), connection.connectionKey) : null,
            expiresAt: row.expiresAt,
            emailVerified: !!row.emailVerifiedAt,
        };
    }

    async beginVerify(token: string): Promise<{ expiresInSeconds: number }> {
        const row = await this.requireAcceptable(token);
        if (row.emailVerifiedAt) return { expiresInSeconds: VERIFY_CODE_TTL_SECONDS };
        const useMessaging = (await this.messaging.current()).mode === "message-center";
        if (useMessaging) await this.messaging.ready(INVITATION_CODE_SCENE);
        else if (!this.codeSender.isReady("email")) throw new ServiceUnavailableException("Contact verification is unavailable");
        const rateKey = `admin-invitation-verify:${row.tokenHash}`;
        if (await this.state.incrementRateLimit(rateKey, RESEND_WINDOW_SECONDS) > RESEND_MAX_PER_WINDOW) {
            throw new BadRequestException("Too many verification requests");
        }
        const key = readAccountIdentifierLookupKey(this.config);
        const email = decryptIdentifierValue(key, row.emailCiphertext);
        const code = randomInt(0, 100_000_000).toString().padStart(8, "0");
        const stored = await this.state.putChallenge(`admin-invitation:${row.tokenHash}`, {
            codeDigest: digestInvitationCode(key, row.tokenHash, code),
            attempts: 0,
        }, VERIFY_CODE_TTL_SECONDS);
        if (!stored) throw new ServiceUnavailableException("Verification could not be started");
        try {
            if (useMessaging) await this.messaging.deliver(INVITATION_CODE_SCENE, randomUUID(), email, row.deliveryLocale, code);
            else await this.codeSender.send({ kind: "email", to: email, code, expiresInSeconds: VERIFY_CODE_TTL_SECONDS });
        } catch (error) {
            await this.state.discardChallenge(`admin-invitation:${row.tokenHash}`);
            throw error;
        }
        return { expiresInSeconds: VERIFY_CODE_TTL_SECONDS };
    }

    async confirmVerify(token: string, code: string): Promise<{ verified: true }> {
        const row = await this.requireAcceptable(token);
        if (row.emailVerifiedAt) return { verified: true };
        const challenge = await this.state.getChallenge<{ codeDigest?: string; attempts?: number }>(`admin-invitation:${row.tokenHash}`);
        if (!challenge?.codeDigest) throw new BadRequestException("Verification code is invalid or expired");
        const attempts = (challenge.attempts ?? 0) + 1;
        if (attempts > VERIFY_MAX_ATTEMPTS) {
            await this.state.discardChallenge(`admin-invitation:${row.tokenHash}`);
            throw new BadRequestException("Verification code is invalid or expired");
        }
        const key = readAccountIdentifierLookupKey(this.config);
        if (digestInvitationCode(key, row.tokenHash, code ?? "") !== challenge.codeDigest) {
            await this.state.setChallenge(`admin-invitation:${row.tokenHash}`, { ...challenge, attempts }, VERIFY_CODE_TTL_SECONDS);
            throw new BadRequestException("Verification code is invalid or expired");
        }
        await this.state.discardChallenge(`admin-invitation:${row.tokenHash}`);
        const confirmed = await this.invitations.update({
            invitationId: row.invitationId, tokenHash: row.tokenHash, status: AdminInvitationStatus.PENDING,
        }, { emailVerifiedAt: new Date() });
        if (confirmed.affected !== 1) throw new ConflictException("INVITATION_STATE_CHANGED");
        return { verified: true };
    }

    /** 本地密码激活(降级路径):邮箱验证凭据 + 密码策略;事务内建号/改密 + 接受邀请。 */
    async activateLocal(token: string, password: string, sourceIp?: string): Promise<{ account: string }> {
        const row = await this.requireAcceptable(token);
        if (!row.emailVerifiedAt) throw new ForbiddenException("请先完成受邀邮箱验证 / Verify the invited email first");
        if (typeof password !== "string" || password.length < 6) throw new BadRequestException("密码至少6个字符 / Password must be at least 6 characters");
        const key = readAccountIdentifierLookupKey(this.config);
        const email = decryptIdentifierValue(key, row.emailCiphertext);
        const result = await databaseTransaction(this.invitations.manager, async (manager) => {
            const invitation = await manager.getRepository(AdminInvitationEntity).findOne({ where: { invitationId: row.invitationId } });
            if (!invitation || invitation.tokenHash !== row.tokenHash || invitation.status !== AdminInvitationStatus.PENDING ||
                this.isExpired(invitation) || !invitation.emailVerifiedAt) {
                throw new BadRequestException("邀请链接无效或已失效 / The invitation link is invalid or expired");
            }
            const salt = await genSalt();
            const hashedPassword = await hash(password, salt);
            let user: UserEntity;
            if (invitation.targetUserId) {
                const target = await manager.getRepository(UserEntity).findOne({ where: { id: invitation.targetUserId }, select: ["id", "status", "isDeleted", "credentialVersion", "account"] });
                if (!target || target.isDeleted !== UserDeleted.NO || target.status !== UserStatus.NORMAL) {
                    throw new BadRequestException("目标账号不存在或不可用 / The target account is unavailable");
                }
                await manager.getRepository(UserEntity).update({ id: target.id }, {
                    password: hashedPassword, salt,
                    credentialVersion: (target.credentialVersion ?? 0) + 1,
                    mustChangePassword: false,
                });
                user = target;
            } else {
                const profile = invitation.newAccountProfile;
                if (!profile?.account) throw new BadRequestException("邀请缺少新建账号档案 / The invitation lacks the new-account profile");
                const conflict = await manager.getRepository(UserEntity).findOne({ where: { account: profile.account } });
                if (conflict) throw new ConflictException("账号名已被占用 / The account name is already taken");
                user = await manager.getRepository(UserEntity).save(manager.getRepository(UserEntity).create({
                    account: profile.account,
                    fullName: profile.fullName ?? "",
                    email,
                    password: hashedPassword,
                    salt,
                    status: UserStatus.NORMAL,
                    isDeleted: UserDeleted.NO,
                })) as unknown as UserEntity;
            }
            const accepted = await manager.getRepository(AdminInvitationEntity).update({
                invitationId: invitation.invitationId, tokenHash: invitation.tokenHash, status: AdminInvitationStatus.PENDING,
            }, {
                status: AdminInvitationStatus.ACCEPTED, acceptedAt: new Date(),
            });
            if (accepted.affected !== 1) throw new ConflictException("INVITATION_STATE_CHANGED");
            return user;
        });
        await this.operationLogs.createLog({
            module: "auth-control", action: "admin_invitation_accepted_local",
            description: "邀请经本地密码激活完成", userId: String(result.id),
            afterData: { invitationId: String(row.invitationId), emailDigest: row.emailDigest, sourceIp: sourceIp ?? null },
        });
        return { account: result.account };
    }

    /**
     * SSO 回调认领(D4):预绑定查行 miss 后,以 IdP 已验证邮箱为 join key 认领待接受邀请。
     * 严格邮箱匹配(规范化 digest 比较) + 邀请已完成邮箱验证码验证 + 方式仍在管理完成泳道。
     * 命中则在事务内钉死 (connection, issuer, subject) 并(按需)新建账号;不命中返回 null,
     * 由调用方走既有「未绑定拒绝 / 首次登录绑定」路径。
     */
    async claimByEmailProof(params: {
        connectionId: string;
        connectionKey: string;
        issuer: string;
        subject: string;
        verifiedEmail: string | null;
        sourceIp?: string;
    }): Promise<AdminInvitationClaimResult | null> {
        if (!params.verifiedEmail) return null;
        const key = readAccountIdentifierLookupKey(this.config);
        const normalized = normalizeIdentifier("email", params.verifiedEmail);
        const emailDigest = lookupDigestV1(key, "email", normalized);
        const candidates = await this.invitations.find({ where: { emailDigest, status: AdminInvitationStatus.PENDING } });
        const now = Date.now();
        const row = candidates.find((candidate) =>
            !this.isExpired(candidate, now)
            && !!candidate.emailVerifiedAt
            && (candidate.connectionId === null || String(candidate.connectionId) === String(params.connectionId)));
        if (!row) {
            // 严格匹配拒绝(spec):该方式下存在待接受邀请但邮箱不匹配/未验证时留审计(只记 digest,不记明文)。
            const pendingForConnection = await this.invitations.count({ where: { connectionId: params.connectionId as never, status: AdminInvitationStatus.PENDING } });
            const pendingAny = pendingForConnection > 0 ? pendingForConnection : await this.invitations.count({ where: { status: AdminInvitationStatus.PENDING } });
            if (pendingAny > 0) {
                await this.operationLogs.createLog({
                    module: "auth-control", action: "admin_invitation_claim_mismatch",
                    description: `邀请认领拒绝:SSO 邮箱与邀请邮箱不一致 (${params.connectionKey})`,
                    userId: null,
                    afterData: { connectionKey: params.connectionKey, issuer: params.issuer, claimantEmailDigest: emailDigest, sourceIp: params.sourceIp ?? null },
                });
            }
            return null;
        }
        if (row.connectionId && !(await this.adminIdentityLinks.isPublishedToPrebindLane(String(row.connectionId)))) return null;
        return databaseTransaction(this.invitations.manager, async (manager) => {
            // 行内复核:并发下状态可能已变化;占用检查放事务内靠唯一键兜底。
            const invitation = await manager.getRepository(AdminInvitationEntity).findOne({ where: { invitationId: row.invitationId } });
            if (!invitation || invitation.tokenHash !== row.tokenHash || invitation.status !== AdminInvitationStatus.PENDING ||
                this.isExpired(invitation) || !invitation.emailVerifiedAt) return null;
            let user: UserEntity;
            if (invitation.targetUserId) {
                const target = await manager.getRepository(UserEntity).findOne({ where: { id: invitation.targetUserId }, select: ["id", "status", "isDeleted", "credentialVersion"] });
                if (!target || target.isDeleted !== UserDeleted.NO || target.status !== UserStatus.NORMAL) {
                    throw new ForbiddenException("邀请目标账号不可用 / The invitation target account is unavailable");
                }
                user = target;
            } else {
                const profile = invitation.newAccountProfile;
                if (!profile?.account) throw new BadRequestException("邀请缺少新建账号档案 / The invitation lacks the new-account profile");
                const conflict = await manager.getRepository(UserEntity).findOne({ where: { account: profile.account } });
                if (conflict) throw new ConflictException("账号名已被占用 / The account name is already taken");
                const salt = await genSalt();
                // SSO 路径无本地密码:写入不可用的随机哈希占位(密码登录不可用,直至管理员重置)。
                user = await manager.getRepository(UserEntity).save(manager.getRepository(UserEntity).create({
                    account: profile.account,
                    fullName: profile.fullName ?? "",
                    email: normalized,
                    password: await hash(randomInt(0, 1_000_000_000).toString() + ":" + Date.now(), salt),
                    salt,
                    status: UserStatus.NORMAL,
                    isDeleted: UserDeleted.NO,
                })) as unknown as UserEntity;
            }
            const link = manager.getRepository(AdminAuthIdentityEntity).create({
                userId: String(user.id),
                connectionId: params.connectionId,
                issuer: params.issuer,
                subject: params.subject,
                status: AdminAuthIdentityStatus.LINKED,
                verifiedAt: new Date(),
                createdBy: invitation.createdBy,
            });
            await manager.getRepository(AdminAuthIdentityEntity).save(link);
            const accepted = await manager.getRepository(AdminInvitationEntity).update({
                invitationId: invitation.invitationId, tokenHash: invitation.tokenHash, status: AdminInvitationStatus.PENDING,
            }, {
                status: AdminInvitationStatus.ACCEPTED, acceptedAt: new Date(),
            });
            if (accepted.affected !== 1) throw new ConflictException("INVITATION_STATE_CHANGED");
            await this.operationLogs.createLog({
                module: "auth-control", action: "admin_invitation_accepted_sso",
                description: `邀请经 SSO 钉死完成 (${params.connectionKey})`,
                userId: String(user.id),
                afterData: { invitationId: String(invitation.invitationId), emailDigest, connectionKey: params.connectionKey, issuer: params.issuer, sourceIp: params.sourceIp ?? null },
            });
            return { user, invitation };
        });
    }

    // ── 内部 ────────────────────────────────────────────────────────

    private async readyForInvite(): Promise<boolean> {
        const useMessaging = (await this.messaging.current()).mode === "message-center";
        if (useMessaging) await this.messaging.ready(INVITATION_SCENE);
        else if (!this.invitationSender.isInvitationReady()) {
            throw new ServiceUnavailableException("邮件发送通道未配置，无法投递邀请 / Invitation delivery is unavailable: email channel is not configured");
        }
        return useMessaging;
    }

    private async sendInvite(useMessaging: boolean, row: AdminInvitationEntity, to: string, token: string, ttlSeconds: number) {
        const acceptUrl = this.acceptUrl(token);
        if (useMessaging) await this.messaging.deliver(INVITATION_SCENE, row.tokenHash, to, row.deliveryLocale, acceptUrl);
        else await this.invitationSender.sendInvitation({ to, acceptUrl, expiresInSeconds: ttlSeconds, siteName: this.config.get<string>("SITE_NAME") });
    }

    private async recordSendFailure(row: AdminInvitationEntity, error: unknown) {
        await this.invitations.update({ invitationId: row.invitationId, tokenHash: row.tokenHash, status: AdminInvitationStatus.PENDING }, {
            status: AdminInvitationStatus.DELIVERY_FAILED, deliveryUnconfirmed: error instanceof InvitationDeliveryUnconfirmed,
        });
    }

    private async requireInvitation(invitationId: string): Promise<AdminInvitationEntity> {
        const row = await this.invitations.findOne({ where: { invitationId: invitationId as never } });
        if (!row) throw new NotFoundException("邀请不存在 / The invitation does not exist");
        return row;
    }

    /** 公开接受路径的统一入口:四种失效形态(不存在/过期/撤销/已使用)返回同一文案,防枚举。 */
    private async requireAcceptable(token: string): Promise<AdminInvitationEntity> {
        const fail = () => new NotFoundException("邀请链接无效或已失效 / The invitation link is invalid or expired");
        if (typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw fail();
        const row = await this.invitations.findOne({ where: { tokenHash: hashInvitationToken(token) } });
        if (!row || row.status !== AdminInvitationStatus.PENDING || this.isExpired(row)) throw fail();
        return row;
    }

    private isExpired(row: AdminInvitationEntity, now = Date.now()): boolean {
        return row.expiresAt.getTime() <= now;
    }

    /** 受邀人 SSO 激活入口:找出该方式所属管理完成泳道的第一个可用入口(D11 同口径,但返回 realm)。 */
    private async beginParams(connectionId: string, connectionKey: string): Promise<{ realmKey: string; connectionKey: string; applicationKey: string } | null> {
        const bindings = await this.connections.manager.getRepository(AuthRealmConnectionEntity)
            .find({ where: { connectionId: connectionId as never, enabled: true } });
        if (!bindings.length) return null;
        const realms = await this.connections.manager.getRepository(AuthRealmEntity)
            .find({ where: { realmId: In(bindings.map((binding) => binding.realmId)) as never, enabled: true } });
        if (!realms.length) return null;
        const applications = await this.connections.manager.getRepository(AuthApplicationEntity)
            .find({ where: { applicationKey: In(realms.map((realm) => authApplicationKeyScalar(realm))) as never, enabled: true } });
        const adminKeys = new Set(applications.filter((application) => application.completionPolicyRef === "admin-prebind").map((application) => application.applicationKey));
        const realm = realms.find((item) => adminKeys.has(authApplicationKeyScalar(item)));
        if (!realm) return null;
        return { realmKey: realm.realmKey, connectionKey, applicationKey: authApplicationKeyScalar(realm) };
    }

    private ttlSeconds(): number {
        const raw = Number(this.config.get<string>("ADMIN_INVITATION_TTL_HOURS") ?? "");
        const hours = Number.isFinite(raw) && raw > 0 ? Math.min(raw, MAX_TTL_HOURS) : DEFAULT_TTL_HOURS;
        return hours * 3600;
    }

    private acceptUrl(token: string): string {
        const base = (this.config.get<string>("SITE_DOMAIN") || "http://localhost:8090").replace(/\/+$/, "");
        return `${base}/invite/${token}`;
    }

    private async view(row: AdminInvitationEntity, connection: AuthConnectionEntity | null): Promise<AdminInvitationView> {
        const key = readAccountIdentifierLookupKey(this.config);
        let email = "";
        try { email = decryptIdentifierValue(key, row.emailCiphertext); } catch { email = "(undecryptable)"; }
        const connectionUnavailable = !!row.connectionId
            && (!connection || !!connection.archivedAt || !(await this.adminIdentityLinks.isPublishedToPrebindLane(String(row.connectionId))));
        return {
            invitationId: String(row.invitationId),
            email,
            status: this.isExpired(row) && row.status === AdminInvitationStatus.PENDING ? AdminInvitationStatus.EXPIRED : row.status,
            expiresAt: row.expiresAt,
            acceptedAt: row.acceptedAt,
            targetUserId: row.targetUserId ? String(row.targetUserId) : null,
            newAccount: row.newAccountProfile ?? null,
            connectionKey: connection?.connectionKey ?? null,
            connectionDisplayName: connection ? String((connection.publicConfig as Record<string, unknown> | null)?.displayName ?? connection.connectionKey) : null,
            connectionUnavailable,
            emailVerifiedAt: row.emailVerifiedAt,
            deliveryLocale: row.deliveryLocale ?? null,
            deliveryUnconfirmed: row.deliveryUnconfirmed === true,
            createdBy: row.createdBy,
            createdAt: row.createdAt,
        };
    }
}

function digestInvitationCode(key: Buffer, tokenHash: string, code: string): string {
    return createHmac("sha256", key).update(`admin-invitation-v1:${tokenHash}:${code}`).digest("hex");
}

function maskEmail(value: string): string {
    const [local, domain] = value.split("@");
    return `${(local ?? "").slice(0, 1)}***@${domain ?? ""}`;
}
