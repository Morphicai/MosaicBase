import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, ServiceUnavailableException, forwardRef } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import { createHash, randomBytes } from "crypto";
import type { VerifiedExternalIdentity } from "@mosaic-base/auth-provider-contract";
import { AuthStateStoreService } from "./auth-state-store.service";
import { AdminAuthIdentityEntity, AdminAuthIdentityStatus } from "./entities/admin-auth-identity.entity";
import { AuthConnectionEntity } from "./entities/auth-connection.entity";
import { AuthIdentityDomainEntity } from "./entities/auth-identity-domain.entity";
import { AuthRealmEntity } from "./entities/auth-realm.entity";
import { parseAuthDomainLinkPolicy } from "./auth-domain-link-policy";
import { AdminInvitationService } from "./admin-invitation.service";
import { resolveCompletionRedirect } from "./providers/auth-provider-runtime.service";
import { AdminSessionService } from "../user/admin-session.service";
import { UserDeleted } from "../user/user.entity";
import { UserEntity } from "../user/user.entity";
import { UserStatus } from "../../shared/enums/user.enum";
import { OperationLogService } from "../../shared/services/operation-log.service";

const TICKET_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export interface AdminSsoSessionHandoff {
    /** 管理端控制台完成地址,已附带一次性 sso_ticket 查询参数。 */
    redirectUri: string;
}

/**
 * 管理域完成处理器(隔离关卡④):admin 域事务的链接判定 → 管理会话 → 一次性交接票据。
 * 只有事务记录声明 admin 域时才可到达;C 端 Realm 永远到不了这里。
 * 会话签发复用 AdminSessionService(credentialVersion 语义不变),票据供管理端
 * BFF 一次性换取 accessToken 后写入自己的 HttpOnly 会话 Cookie。
 */
@Injectable()
export class AdminSsoCompletionService {
    private readonly ticketTtlSeconds = 60;
    private readonly pendingLinkTtlSeconds = 600;

    constructor(
        @InjectRepository(AdminAuthIdentityEntity) private readonly adminIdentities: Repository<AdminAuthIdentityEntity>,
        @InjectRepository(UserEntity) private readonly users: Repository<UserEntity>,
        @InjectRepository(AuthIdentityDomainEntity) private readonly identityDomains: Repository<AuthIdentityDomainEntity>,
        private readonly state: AuthStateStoreService,
        @Inject(forwardRef(() => AdminSessionService)) private readonly adminSessions: AdminSessionService,
        private readonly adminInvitations: AdminInvitationService,
        private readonly operationLogs: OperationLogService,
    ) {}

    async establishSession(connection: AuthConnectionEntity, realm: AuthRealmEntity, identity: VerifiedExternalIdentity, sourceIp?: string): Promise<AdminSsoSessionHandoff> {
        // 链接判定(预授权红线):命中已绑定记录才放行,绝不自动注册管理员。
        let link = await this.adminIdentities.findOne({ where: { connectionId: connection.connectionId, issuer: identity.issuer, subject: identity.subject } });
        if (!link) {
            // 邀请制认领(变更 invitation-based-account-onboarding,设计 D4):预绑定 miss 后,
            // 以 IdP 已验证邮箱为 join key 认领待接受邀请并原子钉死 sub;不命中走既有拒绝路径。
            link = await this.tryInvitationClaim(connection, realm, identity, sourceIp);
        }
        if (link && link.status === AdminAuthIdentityStatus.PENDING) {
            // 预绑定首次命中:身份源验证成功即视为确认绑定(设计 D2),不改变预授权语义。
            await this.adminIdentities.update({ adminIdentityId: link.adminIdentityId }, { status: AdminAuthIdentityStatus.LINKED, verifiedAt: new Date() });
            link.status = AdminAuthIdentityStatus.LINKED;
            await this.operationLogs.createLog({
                module: "auth-control", action: "admin_sso_link_verified",
                description: `预绑定管理员身份首次经 SSO 确认 (${connection.connectionKey})`,
                userId: String(link.userId), afterData: { connectionKey: connection.connectionKey, adminIdentityId: String(link.adminIdentityId), issuer: identity.issuer },
            });
        }
        if (!link || link.status !== AdminAuthIdentityStatus.LINKED) {
            // REVOKED 行不进首登绑定:解除链接是超管决定,不能被本人自行复活。
            if (!link && adminFirstLoginLinkEnabled(realm)) {
                // 首次登录绑定(管理域级可选,默认关闭,设计 D2):进入 pending link,
                // 不建会话;由管理员的密码再认证在 completeLink 完成绑定。
                const configured = realm.publicConfig?.completionRedirectUri;
                if (typeof configured !== "string" || !configured.trim()) {
                    throw new BadRequestException("管理域 Realm 必须配置 completionRedirectUri 指向管理端控制台 / The admin realm must configure completionRedirectUri");
                }
                const linkToken = randomBytes(32).toString("base64url");
                const stored = await this.state.putCompletion(secretDigest(linkToken), {
                    kind: "admin-sso-link",
                    connectionId: String(connection.connectionId),
                    issuer: identity.issuer,
                    subject: identity.subject,
                }, this.pendingLinkTtlSeconds);
                if (!stored) throw new ServiceUnavailableException("Admin first-login link could not be prepared");
                await this.operationLogs.createLog({
                    module: "auth-control", action: "admin_sso_link_pending",
                    description: `未绑定身份进入首次登录绑定等待 (${connection.connectionKey})`,
                    userId: null, afterData: { connectionKey: connection.connectionKey, issuer: identity.issuer, subject: identity.subject, sourceIp: sourceIp ?? null },
                });
                return { redirectUri: appendQuery(resolveCompletionRedirect(realm), "admin_sso_link", linkToken) };
            }
            await this.operationLogs.createLog({
                module: "auth-control", action: "admin_sso_denied",
                description: `管理端 SSO 身份未绑定即尝试登录 (${connection.connectionKey})`,
                userId: null, afterData: { connectionKey: connection.connectionKey, issuer: identity.issuer, subject: identity.subject, sourceIp: sourceIp ?? null },
            });
            throw new ForbiddenException("该身份未绑定管理员账号，请联系超级管理员 / This identity is not linked to an administrator account");
        }
        // isDeleted/credentialVersion 列标记 select:false,必须显式选中,否则守卫永远读到 undefined。
        const user = await this.users.findOne({ where: { id: link.userId }, select: ["id", "status", "isDeleted", "credentialVersion"] });
        if (!user || user.isDeleted !== UserDeleted.NO || user.status !== UserStatus.NORMAL) {
            throw new ForbiddenException("管理员账号不可用 / The linked administrator account is unavailable");
        }
        // mustChangePassword 属于密码凭据的恢复流程;SSO 已由身份源+预绑定证明所有权,签发普通会话。
        // completionRedirectUri 先行校验(review 修复):配置缺失时不得签发会话、不得落票据负载、
        // 不得写成功审计——否则失败路径留下孤儿会话 + 60 秒存活的 accessToken + 假成功审计。
        const configured = realm.publicConfig?.completionRedirectUri;
        if (typeof configured !== "string" || !configured.trim()) {
            throw new BadRequestException("管理域 Realm 必须配置 completionRedirectUri 指向管理端控制台 / The admin realm must configure completionRedirectUri");
        }
        // 会话来源记入会话册(review M5):来源纪元(连接/发布关系/来源)与预绑定行都随会话
        // 比对——解绑(REVOKED)、解发布、来源 sessionVersion bump 任一发生即失效,与 C 端吊销同构。
        const issued = await this.adminSessions.create(String(user.id), user.credentialVersion, "normal", undefined, {
            authMethod: "sso", connectionId: String(connection.connectionId), realmId: String(realm.realmId), adminIdentityId: String(link.adminIdentityId),
        });
        const ticket = randomBytes(32).toString("base64url");
        const stored = await this.state.putCompletion(secretDigest(ticket), {
            kind: "admin-sso",
            accessToken: issued.accessToken,
            purpose: issued.session.purpose,
            expiresAt: issued.session.expiresAt,
        }, this.ticketTtlSeconds);
        if (!stored) throw new ServiceUnavailableException("Admin session handoff could not be prepared");
        await this.adminIdentities.update({ adminIdentityId: link.adminIdentityId }, { lastAuthenticatedAt: new Date(), status: AdminAuthIdentityStatus.LINKED });
        await this.operationLogs.createLog({
            module: "auth-control", action: "admin_sso_login",
            description: `管理员经 SSO 登录 (${connection.connectionKey})`,
            userId: String(user.id), afterData: { connectionKey: connection.connectionKey, adminIdentityId: String(link.adminIdentityId), sourceIp: sourceIp ?? null },
        });
        return { redirectUri: appendQuery(resolveCompletionRedirect(realm), "admin_sso_ticket", ticket) };
    }

    /**
     * 邀请制认领(设计 D3/D4):IdP 邮箱证明可信(proof 存在 + 来源在身份域 trustedEmailSources
     * 白名单)时交给邀请服务按邮箱 digest 认领;返回新建的 LINKED 预绑定行或 null(不命中)。
     */
    private async tryInvitationClaim(connection: AuthConnectionEntity, realm: AuthRealmEntity, identity: VerifiedExternalIdentity, sourceIp?: string): Promise<AdminAuthIdentityEntity | null> {
        const proof = identity.verifiedEmail;
        if (!proof?.value) return null;
        let trusted = true;
        try {
            const domain = await this.identityDomains.findOne({ where: { identityDomainId: realm.identityDomainId as never } });
            const policy = parseAuthDomainLinkPolicy(domain?.linkPolicy ?? null);
            trusted = policy.trustedEmailSources.includes(proof.source);
        } catch {
            trusted = false;
        }
        if (!trusted) {
            await this.operationLogs.createLog({
                module: "auth-control", action: "admin_invitation_claim_untrusted",
                description: `邀请认领拒绝:邮箱证明来源不可信 (${connection.connectionKey})`,
                userId: null, afterData: { connectionKey: connection.connectionKey, issuer: identity.issuer, source: proof.source, sourceIp: sourceIp ?? null },
            });
            return null;
        }
        const claimed = await this.adminInvitations.claimByEmailProof({
            connectionId: String(connection.connectionId), connectionKey: connection.connectionKey,
            issuer: identity.issuer, subject: identity.subject, verifiedEmail: proof.value, sourceIp,
        });
        if (!claimed) return null;
        return this.adminIdentities.findOne({ where: { connectionId: connection.connectionId, issuer: identity.issuer, subject: identity.subject } });
    }

    /** 一次性票据换管理会话令牌;仅供管理端 BFF 服务端调用,票据 60 秒内有效且只能消费一次。 */
    async exchangeTicket(ticket: unknown): Promise<{ accessToken: string; session: { purpose: string; expiresAt: number } }> {
        if (typeof ticket !== "string" || !TICKET_PATTERN.test(ticket)) throw new BadRequestException("Admin SSO ticket is invalid or expired");
        const payload = await this.state.consumeCompletion<Record<string, unknown>>(secretDigest(ticket));
        if (!payload || payload.kind !== "admin-sso" || typeof payload.accessToken !== "string"
            || (payload.purpose !== "normal" && payload.purpose !== "password-change") || !Number.isSafeInteger(payload.expiresAt)) {
            throw new BadRequestException("Admin SSO ticket is invalid or expired");
        }
        return { accessToken: payload.accessToken, session: { purpose: payload.purpose as string, expiresAt: payload.expiresAt as number } };
    }

    /**
     * 首次登录绑定完成(设计 D2,管理域级可选,默认关闭):调用方必须持有效管理会话
     * (管理端 BFF 在登录页要求密码再认证后转发),令牌 10 分钟内一次性消费。
     * 外部身份所有权由 SSO 验证证明,账号所有权由密码证明,两者齐备才写 LINKED。
     */
    async completeLink(linkToken: unknown, userId: string, sourceIp?: string, session?: { authMethod?: "password" | "sso" } | null): Promise<{ linked: boolean }> {
        // 账号所有权由密码证明(设计 D2 红线,review 修复):SSO 会话不得完成绑定——否则任何
        // 存活的 SSO 会话都能把外部身份绑到会话所属账号。会话来源由服务端会话册读出,
        // 不接受请求体声明;fail-closed:会话不可读或非密码来源一律拒绝。
        if (!session || session.authMethod === "sso") {
            throw new ForbiddenException("绑定外部身份需要密码登录的管理会话 / Binding an external identity requires a password-authenticated admin session");
        }
        if (typeof linkToken !== "string" || !TICKET_PATTERN.test(linkToken)) throw new BadRequestException("Admin SSO link token is invalid or expired");
        const payload = await this.state.consumeCompletion<Record<string, unknown>>(secretDigest(linkToken));
        if (!payload || payload.kind !== "admin-sso-link" || typeof payload.connectionId !== "string"
            || typeof payload.issuer !== "string" || typeof payload.subject !== "string") {
            throw new BadRequestException("Admin SSO link token is invalid or expired");
        }
        // isDeleted 列标记 select:false,必须显式选中,否则守卫永远读到 undefined。
        const user = await this.users.findOne({ where: { id: userId }, select: ["id", "status", "isDeleted"] });
        if (!user || user.isDeleted !== UserDeleted.NO || user.status !== UserStatus.NORMAL) {
            throw new ForbiddenException("管理员账号不可用 / The administrator account is unavailable");
        }
        const existing = await this.adminIdentities.findOne({ where: { connectionId: payload.connectionId, issuer: payload.issuer, subject: payload.subject } });
        if (existing && existing.status !== AdminAuthIdentityStatus.REVOKED) {
            if (String(existing.userId) !== String(user.id)) {
                throw new ConflictException("该身份源标识已绑定其他管理员账号 / This provider identity is already linked to another administrator account");
            }
            await this.adminIdentities.update({ adminIdentityId: existing.adminIdentityId }, { status: AdminAuthIdentityStatus.LINKED, verifiedAt: new Date() });
        } else if (existing) {
            throw new ForbiddenException("该身份源标识已被解除链接，需超级管理员重新预绑定 / This identity was unlinked and must be re-registered by a super administrator");
        } else {
            await this.adminIdentities.save(this.adminIdentities.create({
                userId: String(user.id), connectionId: payload.connectionId,
                issuer: payload.issuer, subject: payload.subject,
                status: AdminAuthIdentityStatus.LINKED, verifiedAt: new Date(), createdBy: String(user.id),
            }));
        }
        await this.operationLogs.createLog({
            module: "auth-control", action: "admin_sso_first_login_linked",
            description: "首次登录绑定完成(密码再认证)",
            userId: String(user.id),
            afterData: { issuer: payload.issuer, subject: payload.subject, connectionId: payload.connectionId, sourceIp: sourceIp ?? null },
        });
        return { linked: true };
    }
}

/** 管理域 Realm 是否显式开启首次登录绑定;缺省或形态不对一律视为关闭(fail-closed)。 */
function adminFirstLoginLinkEnabled(realm: AuthRealmEntity): boolean {
    const flag = (realm.publicConfig as Record<string, unknown> | null | undefined)?.firstLoginLink;
    return !!flag && typeof flag === "object" && (flag as Record<string, unknown>).enabled === true;
}

function secretDigest(value: string): string { return createHash("sha256").update(value).digest("hex"); }

function appendQuery(uri: string, key: string, value: string): string {
    const relative = uri.startsWith("/") && !uri.startsWith("//");
    const url = new URL(uri, "http://local.invalid");
    url.searchParams.set(key, value);
    return relative ? `${url.pathname}${url.search}${url.hash}` : url.toString();
}
