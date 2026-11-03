import { databaseTransaction } from "../../shared/database/transaction";
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { InjectRepository } from "@nestjs/typeorm";
import { createHmac, randomInt, randomUUID, timingSafeEqual } from "crypto";
import { EntityManager, In, Repository } from "typeorm";
import { ClientUserEntity } from "../../business/client-user/entities/client-user.entity";
import { UserStatus } from "../../business/client-user/enums/user-status.enum";
import { AuthStateStoreService } from "./auth-state-store.service";
import { CONTACT_VERIFICATION_SENDER, ContactIdentifierKind, ContactVerificationSender } from "./contact-verification.sender";
import { AuthAccountIdentifierEntity } from "./entities/auth-account-identifier.entity";
import { AuthAccountIdentifierKind } from "./entities/auth-account-identifier.types";
import { AuthRealmEntity } from "./entities/auth-realm.entity";
import { AuthIdentifierAuditEntity } from "./entities/auth-identifier-audit.entity";
import { AuthExternalIdentityEntity } from "./entities/auth-external-identity.entity";
import { AuthConnectionEntity } from "./entities/auth-connection.entity";
import { AuthRealmConnectionEntity } from "./entities/auth-realm-connection.entity";
import { decryptIdentifierValue, encryptIdentifierValue, lookupDigestV1, normalizeIdentifier, readAccountIdentifierLookupKey } from "./account-identifier-value";
import { assertNotSsoEnforcedDomain, loadEnforcedLoginDomains } from "./auth-sso-enforcement";
import { authApplicationKeyScalar } from "./auth-application-domain";

const CLAIM_TTL_SECONDS = 5 * 60;
const CLAIMS_PER_WINDOW = 5;

interface IdentifierClaim {
    realmKey: string;
    identityDomainId: string;
    userId: string;
    kind: ContactIdentifierKind;
    lookupDigest: string;
    encryptedValue: string;
    codeDigest: string;
}

/** A pending claim contains a digest and encrypted value; it cannot reserve a login alias. */
@Injectable()
export class AccountIdentifierClaimService {
    constructor(
        @InjectRepository(AuthAccountIdentifierEntity) private readonly identifiers: Repository<AuthAccountIdentifierEntity>,
        @InjectRepository(AuthIdentifierAuditEntity) private readonly audit: Repository<AuthIdentifierAuditEntity>,
        @InjectRepository(AuthRealmEntity) private readonly realms: Repository<AuthRealmEntity>,
        @InjectRepository(ClientUserEntity) private readonly users: Repository<ClientUserEntity>,
        private readonly state: AuthStateStoreService,
        private readonly config: ConfigService,
        @Inject(CONTACT_VERIFICATION_SENDER) private readonly sender: ContactVerificationSender,
        @InjectRepository(AuthConnectionEntity) private readonly connections: Repository<AuthConnectionEntity>,
    ) {}

    /**
     * 平台验证码换绑不属于任何 Connection:命中 enforced 域名的邮箱一律拒绝。
     * enforced 按发起换绑的 Realm 所属应用收敛(identity-application-model):admin-app 的
     * 强制不约束 C 端换绑,反之亦然;缺省按 client-app(fail-closed 不进管理桶)。
     */
    private async assertClaimedEmailAllowed(normalized: string, kind: ContactIdentifierKind, applicationKey: string): Promise<void> {
        if (kind !== "email") return;
        const enforced = await loadEnforcedLoginDomains(this.connections, applicationKey);
        assertNotSsoEnforcedDomain(enforced, normalized, null);
    }

    async begin(userId: string, realmKey: string, kind: ContactIdentifierKind, value: string): Promise<{ claimId: string; expiresInSeconds: number }> {
        if (kind !== "email" && kind !== "phone") throw new BadRequestException("Unsupported identifier kind");
        const realm = await this.realms.findOne({ where: { realmKey, enabled: true } });
        const user = await this.users.findOne({ where: { userId, status: UserStatus.ACTIVE } });
        if (!realm || !user) throw new NotFoundException("Auth account is unavailable");
        const normalized = normalizeIdentifier(kind, value);
        const key = readAccountIdentifierLookupKey(this.config);
        // 策略门禁先于发信通道就绪(review C5 修正):enforced 域名拒绝必须独立于基础设施
        // 状态可见(403 ssoRequired 不被 503 掩盖);策略拒绝不依赖发信能力,顺序不影响安全面。
        await this.assertClaimedEmailAllowed(normalized, kind, authApplicationKeyScalar(realm));
        if (!this.sender.isReady(kind)) throw new ServiceUnavailableException("Contact verification is unavailable");
        const lookupDigest = lookupDigestV1(key, kind, normalized);
        const rateKey = `identifier-claim:${realm.identityDomainId}:${userId}:${lookupDigest}`;
        if (await this.state.incrementRateLimit(rateKey, 15 * 60) > CLAIMS_PER_WINDOW) {
            throw new BadRequestException("Too many verification requests");
        }
        const claimId = randomUUID();
        const code = randomInt(0, 100_000_000).toString().padStart(8, "0");
        const claim: IdentifierClaim = {
            realmKey,
            identityDomainId: String(realm.identityDomainId),
            userId: String(userId),
            kind,
            lookupDigest,
            encryptedValue: encryptIdentifierValue(key, normalized),
            codeDigest: digestCode(key, claimId, code),
        };
        if (!await this.state.putIdentifierClaim(claimId, claim as unknown as Record<string, unknown>, CLAIM_TTL_SECONDS)) {
            throw new ServiceUnavailableException("Verification could not be started");
        }
        try {
            await this.sender.send({ kind, to: normalized, code, expiresInSeconds: CLAIM_TTL_SECONDS });
        } catch (error) {
            await this.state.discardIdentifierClaim(claimId);
            throw error;
        }
        return { claimId, expiresInSeconds: CLAIM_TTL_SECONDS };
    }

    async confirm(userId: string, realmKey: string, claimId: string, code: string, options?: { replaceIdentifierId?: string; authenticatedAt?: Date }): Promise<{ kind: ContactIdentifierKind }> {
        if (!/^[0-9]{8}$/.test(code) || !/^[0-9a-f-]{36}$/.test(claimId)) throw invalidClaim();
        const claim = await this.state.consumeIdentifierClaim<Record<string, unknown>>(claimId) as unknown as IdentifierClaim | null;
        if (!claim || claim.userId !== String(userId) || claim.realmKey !== realmKey ||
            !["email", "phone"].includes(claim.kind) || !/^[0-9a-f]{64}$/.test(claim.lookupDigest) ||
            typeof claim.encryptedValue !== "string" || !claim.encryptedValue.startsWith("v1:")) throw invalidClaim();
        const expected = Buffer.from(claim.codeDigest || "", "hex");
        const actual = Buffer.from(digestCode(readAccountIdentifierLookupKey(this.config), claimId, code), "hex");
        if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) throw invalidClaim();
        const claimRealm = await this.realms.findOne({ where: { realmKey, enabled: true } });
        if (!claimRealm) throw invalidClaim();
        await this.assertClaimedEmailAllowed(decryptIdentifierValue(readAccountIdentifierLookupKey(this.config), claim.encryptedValue), claim.kind as ContactIdentifierKind, authApplicationKeyScalar(claimRealm));

        let oldIdentifier: AuthAccountIdentifierEntity | null = null;
        if (options?.replaceIdentifierId) {
            assertFreshAuth(options.authenticatedAt);
            oldIdentifier = await this.identifiers.findOne({ where: { accountIdentifierId: options.replaceIdentifierId } });
            if (!oldIdentifier || String(oldIdentifier.userId) !== String(userId) ||
                String(oldIdentifier.identityDomainId) !== claim.identityDomainId || oldIdentifier.identifierKind !== claim.kind ||
                oldIdentifier.lookupDigest === claim.lookupDigest) throw new BadRequestException("Identifier replacement is unavailable");
            await this.notifyOldIdentifier(oldIdentifier, "replace");
        }

        for (let attempt = 0; attempt < 3; attempt++) {
            try {
                await databaseTransaction(this.identifiers.manager, async (manager) => {
                    const realm = await manager.getRepository(AuthRealmEntity).findOne({ where: { realmKey, enabled: true } });
                    const user = await manager.getRepository(ClientUserEntity).findOne({ where: { userId, status: UserStatus.ACTIVE } });
                    if (!realm || !user || String(realm.identityDomainId) !== claim.identityDomainId) throw invalidClaim();
                    const repository = manager.getRepository(AuthAccountIdentifierEntity);
                    const where = { identityDomainId: claim.identityDomainId, identifierKind: claim.kind as AuthAccountIdentifierKind, lookupDigest: claim.lookupDigest };
                    const existing = await repository.findOne({ where });
                    if (existing) {
                        if (String(existing.userId) !== String(userId)) throw new ConflictException("Identifier is unavailable");
                    }
                    const audit = manager.getRepository(AuthIdentifierAuditEntity);
                    if (!existing) {
                        await repository.save(repository.create({
                            ...where,
                            userId,
                            lookupKeyVersion: 1,
                            encryptedValue: claim.encryptedValue,
                            proofSource: "platform-contact-verification",
                            proofMethod: `${claim.kind}-code`,
                            verifiedAt: new Date(),
                        }));
                        await audit.save(audit.create({
                            identityDomainId: claim.identityDomainId, identifierKind: claim.kind as AuthAccountIdentifierKind,
                            lookupDigest: claim.lookupDigest, actorUserId: userId, ownerUserId: userId,
                            action: "bound", reason: "contact-code",
                        }));
                    }
                    if (oldIdentifier) {
                        const old = await repository.findOne({ where: { accountIdentifierId: oldIdentifier.accountIdentifierId } });
                        if (!old || String(old.userId) !== String(userId) || String(old.identityDomainId) !== claim.identityDomainId) throw new ConflictException("Identifier replacement is unavailable");
                        await repository.delete({ accountIdentifierId: old.accountIdentifierId });
                        await audit.save(audit.create({
                            identityDomainId: claim.identityDomainId, identifierKind: claim.kind as AuthAccountIdentifierKind,
                            lookupDigest: old.lookupDigest, actorUserId: userId, ownerUserId: userId,
                            action: "replaced", reason: "owner-request",
                        }));
                    }
                });
                return { kind: claim.kind };
            } catch (error) {
                if (isUniqueConstraintError(error)) throw new ConflictException("Identifier is unavailable");
                if (isSqliteBusy(error) && attempt < 2) {
                    await new Promise((resolve) => setTimeout(resolve, 20 * (attempt + 1)));
                    continue;
                }
                throw error;
            }
        }
        throw new ServiceUnavailableException("Identifier binding is temporarily unavailable");
    }

    async listCurrent(userId: string, realmKey: string): Promise<Array<{ id: string; kind: AuthAccountIdentifierKind; maskedValue: string | null }>> {
        const realm = await this.requireRealmUser(userId, realmKey);
        const rows = await this.identifiers.find({ where: { identityDomainId: realm.identityDomainId, userId } });
        const key = readAccountIdentifierLookupKey(this.config);
        return rows.map((row) => ({
            id: String(row.accountIdentifierId), kind: row.identifierKind,
            maskedValue: row.encryptedValue ? maskIdentifier(row.identifierKind, decryptIdentifierValue(key, row.encryptedValue)) : null,
        }));
    }

    async unbind(userId: string, realmKey: string, identifierId: string, authenticatedAt: Date): Promise<{ unbound: true }> {
        assertFreshAuth(authenticatedAt);
        const realm = await this.requireRealmUser(userId, realmKey);
        const old = await this.identifiers.findOne({ where: { accountIdentifierId: identifierId } });
        if (!old || String(old.userId) !== String(userId) || String(old.identityDomainId) !== String(realm.identityDomainId) ||
            ![AuthAccountIdentifierKind.EMAIL, AuthAccountIdentifierKind.PHONE].includes(old.identifierKind)) {
            throw new NotFoundException("Identifier is unavailable");
        }
        if (!await hasAlternateLogin(this.identifiers.manager, userId, String(realm.identityDomainId), identifierId)) {
            throw new ConflictException("At least one login method must remain");
        }
        await this.notifyOldIdentifier(old, "unbind");
        await databaseTransaction(this.identifiers.manager, async (manager) => {
            const repository = manager.getRepository(AuthAccountIdentifierEntity);
            const current = await repository.findOne({ where: { accountIdentifierId: identifierId } });
            if (!current || String(current.userId) !== String(userId) || String(current.identityDomainId) !== String(realm.identityDomainId)) {
                throw new ConflictException("Identifier is unavailable");
            }
            if (!await hasAlternateLogin(manager, userId, String(realm.identityDomainId), identifierId)) {
                throw new ConflictException("At least one login method must remain");
            }
            await repository.delete({ accountIdentifierId: identifierId });
            const audit = manager.getRepository(AuthIdentifierAuditEntity);
            await audit.save(audit.create({
                identityDomainId: String(realm.identityDomainId), identifierKind: current.identifierKind,
                lookupDigest: current.lookupDigest, actorUserId: userId, ownerUserId: userId,
                action: "unbound", reason: "owner-request",
            }));
        });
        return { unbound: true };
    }

    async openDispute(userId: string, realmKey: string, kind: ContactIdentifierKind, value: string): Promise<{ submitted: true }> {
        if (kind !== "email" && kind !== "phone") throw new BadRequestException("Unsupported identifier kind");
        const realm = await this.requireRealmUser(userId, realmKey);
        const digest = lookupDigestV1(readAccountIdentifierLookupKey(this.config), kind, normalizeIdentifier(kind, value));
        if (await this.state.incrementRateLimit(`identifier-dispute:${realm.identityDomainId}:${userId}:${digest}`, 24 * 60 * 60) > 3) {
            throw new BadRequestException("Too many dispute requests");
        }
        const owner = await this.identifiers.findOne({ where: { identityDomainId: realm.identityDomainId, identifierKind: kind as AuthAccountIdentifierKind, lookupDigest: digest } });
        await this.audit.save(this.audit.create({
            identityDomainId: String(realm.identityDomainId), identifierKind: kind as AuthAccountIdentifierKind,
            lookupDigest: digest, actorUserId: userId, ownerUserId: owner?.userId || null,
            action: "dispute_opened", reason: "ownership-dispute",
        }));
        return { submitted: true };
    }

    async listDisputes(): Promise<Array<Record<string, unknown>>> {
        const rows = await this.audit.find({ where: { action: "dispute_opened" }, order: { createdAt: "DESC" }, take: 100 });
        if (!rows.length) return [];
        const reviews = await this.audit.find({ where: { relatedAuditId: In(rows.map((row) => row.identifierAuditId)) } });
        const reviewedById = new Map(reviews.map((review) => [String(review.relatedAuditId), review]));
        return rows.map((row) => ({ id: String(row.identifierAuditId), identityDomainId: String(row.identityDomainId),
            kind: row.identifierKind, lookupDigest: row.lookupDigest, actorUserId: String(row.actorUserId),
            ownerUserId: row.ownerUserId == null ? null : String(row.ownerUserId), createdAt: row.createdAt,
            status: reviewedById.has(String(row.identifierAuditId)) ? "reviewed" : "open",
            decision: reviewedById.get(String(row.identifierAuditId))?.reason || null }));
    }

    async reviewDispute(disputeId: string, adminActorId: string, decision: "no-transfer" | "manual-recovery-required"): Promise<{ reviewed: true }> {
        if (!/^[0-9]+$/.test(disputeId) || !["no-transfer", "manual-recovery-required"].includes(decision) || !adminActorId) {
            throw new BadRequestException("Dispute review request is invalid");
        }
        try {
            await databaseTransaction(this.audit.manager, async (manager) => {
                const repository = manager.getRepository(AuthIdentifierAuditEntity);
                const dispute = await repository.findOne({ where: { identifierAuditId: disputeId, action: "dispute_opened" } });
                if (!dispute) throw new NotFoundException("Dispute not found");
                if (await repository.findOne({ where: { relatedAuditId: disputeId } })) throw new ConflictException("Dispute was already reviewed");
                await repository.save(repository.create({
                    identityDomainId: dispute.identityDomainId, identifierKind: dispute.identifierKind,
                    lookupDigest: dispute.lookupDigest, actorUserId: dispute.actorUserId,
                    ownerUserId: dispute.ownerUserId, action: "dispute_reviewed", reason: decision,
                    relatedAuditId: disputeId, adminActorId,
                }));
            });
        } catch (error) {
            if (isUniqueConstraintError(error)) throw new ConflictException("Dispute was already reviewed");
            throw error;
        }
        return { reviewed: true };
    }

    private async requireRealmUser(userId: string, realmKey: string): Promise<AuthRealmEntity> {
        const [realm, user] = await Promise.all([
            this.realms.findOne({ where: { realmKey, enabled: true } }),
            this.users.findOne({ where: { userId, status: UserStatus.ACTIVE } }),
        ]);
        if (!realm || !user) throw new NotFoundException("Auth account is unavailable");
        return realm;
    }

    private async notifyOldIdentifier(row: AuthAccountIdentifierEntity, action: "unbind" | "replace"): Promise<void> {
        const kind = row.identifierKind;
        if ((kind !== AuthAccountIdentifierKind.EMAIL && kind !== AuthAccountIdentifierKind.PHONE) ||
            !this.sender.isReady(kind) || !this.sender.notify || !row.encryptedValue) {
            throw new ServiceUnavailableException("Account change notification is unavailable");
        }
        const to = decryptIdentifierValue(readAccountIdentifierLookupKey(this.config), row.encryptedValue);
        await this.sender.notify({ kind, to, action });
    }
}

async function hasAlternateLogin(manager: EntityManager, userId: string, identityDomainId: string, excludedIdentifierId: string): Promise<boolean> {
    const aliases = await manager.getRepository(AuthAccountIdentifierEntity).find({ where: { identityDomainId, userId } });
    if (aliases.some((row) => String(row.accountIdentifierId) !== String(excludedIdentifierId))) return true;
    const identities = await manager.getRepository(AuthExternalIdentityEntity).find({ where: { identityDomainId, userId } });
    for (const identity of identities) {
        const connection = await manager.getRepository(AuthConnectionEntity).findOne({ where: { connectionId: identity.connectionId, enabled: true } });
        if (!connection || connection.archivedAt || connection.driverKey === "local-password") continue;
        const bindings = await manager.getRepository(AuthRealmConnectionEntity).find({ where: { connectionId: connection.connectionId, enabled: true } });
        for (const binding of bindings) {
            if (await manager.getRepository(AuthRealmEntity).findOne({ where: { realmId: binding.realmId, identityDomainId, enabled: true } })) return true;
        }
    }
    return false;
}

function assertFreshAuth(value: Date | undefined): void {
    const age = value instanceof Date ? Date.now() - value.getTime() : Number.POSITIVE_INFINITY;
    if (!Number.isFinite(age) || age < -60_000 || age > 5 * 60_000) {
        throw new ForbiddenException("Fresh account authentication is required");
    }
}

function maskIdentifier(kind: AuthAccountIdentifierKind, value: string): string {
    if (kind === AuthAccountIdentifierKind.EMAIL) {
        const [local, domain] = value.split("@");
        return `${local.slice(0, 1)}***@${domain}`;
    }
    if (kind === AuthAccountIdentifierKind.PHONE) return `${value.slice(0, 3)}***${value.slice(-4)}`;
    return `${value.slice(0, 2)}***`;
}

function digestCode(key: Buffer, claimId: string, code: string): string {
    return createHmac("sha256", key).update(`identifier-claim-v1:${claimId}:${code}`).digest("hex");
}

function invalidClaim(): BadRequestException {
    return new BadRequestException("Verification claim is invalid or expired");
}

function isUniqueConstraintError(error: unknown): boolean {
    const code = (error as { driverError?: { code?: string }; code?: string })?.driverError?.code || (error as { code?: string })?.code;
    return code === "ER_DUP_ENTRY" || code === "SQLITE_CONSTRAINT_UNIQUE" || code === "SQLITE_CONSTRAINT_PRIMARYKEY" || code === "23505";
}

function isSqliteBusy(error: unknown): boolean {
    const driverError = (error as { driverError?: { code?: string } })?.driverError;
    return driverError?.code === "SQLITE_BUSY";
}
