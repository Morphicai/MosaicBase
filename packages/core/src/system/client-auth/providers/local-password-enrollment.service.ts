import { databaseTransaction } from "../../../shared/database/transaction";
import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { InjectRepository } from "@nestjs/typeorm";
import * as bcrypt from "bcrypt";
import { LocalPasswordIdentifierKind, parseLocalPasswordPolicy } from "@mosaic-base/auth-provider-contract";
import { EntityManager, Repository } from "typeorm";
import { ClientUserEntity } from "../../../business/client-user/entities/client-user.entity";
import { UserStatus } from "../../../business/client-user/enums/user-status.enum";
import { ClientSessionService, ClientSessionTokens } from "../client-session.service";
import { AuthConnectionEntity, AuthConnectionResourceKind } from "../entities/auth-connection.entity";
import { AuthExternalIdentityEntity } from "../entities/auth-external-identity.entity";
import { AuthIdentityDomainEntity } from "../entities/auth-identity-domain.entity";
import { AuthLocalCredentialEntity } from "../entities/auth-local-credential.entity";
import { AuthAccountIdentifierEntity } from "../entities/auth-account-identifier.entity";
import { AuthAccountIdentifierKind } from "../entities/auth-account-identifier.types";
import { AuthIdentifierAuditEntity } from "../entities/auth-identifier-audit.entity";
import { AuthRealmConnectionEntity } from "../entities/auth-realm-connection.entity";
import { AuthRealmEntity } from "../entities/auth-realm.entity";
import { localIssuer, localSubject } from "./local-password-identity.store";
import { lookupDigestV1, normalizeIdentifier, readAccountIdentifierLookupKey } from "../account-identifier-value";

export interface NativePasswordEnrollmentInput {
    username?: string;
    email?: string;
    phone?: string;
    password: string;
    nickname?: string;
}

export interface NativePasswordEnrollmentResult {
    user: ClientUserEntity;
    tokens: ClientSessionTokens;
}

const BCRYPT_ROUNDS = 12;

/** Creates all local-auth records atomically; it has no legacy ClientUser credential reads. */
@Injectable()
export class LocalPasswordEnrollmentService {
    constructor(
        @InjectRepository(AuthConnectionEntity) private readonly connections: Repository<AuthConnectionEntity>,
        @InjectRepository(AuthRealmEntity) private readonly realms: Repository<AuthRealmEntity>,
        @InjectRepository(AuthRealmConnectionEntity) private readonly bindings: Repository<AuthRealmConnectionEntity>,
        @InjectRepository(AuthIdentityDomainEntity) private readonly domains: Repository<AuthIdentityDomainEntity>,
        @InjectRepository(AuthExternalIdentityEntity) private readonly identities: Repository<AuthExternalIdentityEntity>,
        @InjectRepository(AuthAccountIdentifierEntity) private readonly identifiers: Repository<AuthAccountIdentifierEntity>,
        @InjectRepository(AuthLocalCredentialEntity) private readonly credentials: Repository<AuthLocalCredentialEntity>,
        @InjectRepository(ClientUserEntity) private readonly users: Repository<ClientUserEntity>,
        private readonly sessions: ClientSessionService,
        private readonly config: ConfigService,
    ) {}

    async enroll(realmKey: string, connectionKey: string, input: NativePasswordEnrollmentInput): Promise<NativePasswordEnrollmentResult> {
        const realm = await this.realms.findOne({ where: { realmKey, enabled: true } });
        const connection = await this.connections.findOne({ where: { connectionKey, driverKey: "local-password", enabled: true } });
        if (!realm || !connection || connection.archivedAt || connection.resourceKind === AuthConnectionResourceKind.TEST) {
            throw new NotFoundException("用户名密码登录入口不可用");
        }
        const binding = await this.bindings.findOne({ where: { realmId: realm.realmId, connectionId: connection.connectionId, enabled: true } });
        const domain = await this.domains.findOne({ where: { identityDomainId: realm.identityDomainId, enabled: true } });
        if (!binding || !domain) throw new NotFoundException("用户名密码登录入口不可用");
        const policy = parseLocalPasswordPolicy(connection.publicConfig);
        if (!policy.registrationEnabled) throw new BadRequestException("当前登录入口未开放注册");
        if (policy.requireVerifiedIdentifier) throw new BadRequestException("当前登录入口要求联系标识验证，尚未配置可用验证通道");
        assertPassword(input.password, policy.password.minimumLength, policy.password.maximumLength);
        const identifiers = requestedIdentifiers(input, policy.loginIdentifiers);
        if (!identifiers.length) throw new BadRequestException("请提供允许的登录标识");
        if (identifiers.some((identifier) => identifier.kind !== "username")) {
            throw new BadRequestException("邮箱和手机号注册需先完成验证；当前登录入口尚无可用验证通道");
        }
        const lookupKey = readAccountIdentifierLookupKey(this.config);

        const user = await databaseTransaction(this.users.manager, async (manager) => {
            await assertIdentifiersAvailable(manager, realm.identityDomainId, identifiers, lookupKey);
            const userRepo = manager.getRepository(ClientUserEntity);
            const created = await userRepo.save(userRepo.create({
                // Login identifiers and passwords are Auth-owned records. This
                // keeps external and local users equally representable.
                username: null,
                email: null,
                phone: null,
                passwordHash: null,
                nickname: displayName(input, identifiers),
                avatar: null,
                status: UserStatus.ACTIVE,
                registerSource: "local-password",
                registerIp: null,
                lastLoginAt: new Date(),
                lastLoginIp: null,
                extraData: null,
            }));
            const identityRepo = manager.getRepository(AuthExternalIdentityEntity);
            const identity = await identityRepo.save(identityRepo.create({
                identityDomainId: realm.identityDomainId,
                connectionId: connection.connectionId,
                userId: created.userId,
                issuer: localIssuer(domain.domainKey),
                subject: localSubject(String(created.userId)),
                verifiedAt: new Date(),
                lastAuthenticatedAt: new Date(),
                profileSnapshot: null,
            }));
            const identifierRepo = manager.getRepository(AuthAccountIdentifierEntity);
            const auditRepo = manager.getRepository(AuthIdentifierAuditEntity);
            for (const identifier of identifiers) {
                const normalized = normalizeIdentifier(identifier.kind, identifier.value);
                const lookupDigest = lookupDigestV1(lookupKey, identifier.kind, normalized);
                await identifierRepo.save(identifierRepo.create({
                    identityDomainId: realm.identityDomainId,
                    userId: created.userId,
                    identifierKind: identifier.kind as AuthAccountIdentifierKind,
                    lookupDigest,
                    encryptedValue: null,
                    lookupKeyVersion: 1,
                    proofSource: connection.connectionKey,
                    proofMethod: "local-username-enrollment",
                    verifiedAt: new Date(),
                }));
                await auditRepo.save(auditRepo.create({
                    identityDomainId: realm.identityDomainId, identifierKind: identifier.kind as AuthAccountIdentifierKind,
                    lookupDigest, actorUserId: created.userId, ownerUserId: created.userId,
                    action: "bound", reason: "username-enrollment",
                }));
            }
            const credentialRepo = manager.getRepository(AuthLocalCredentialEntity);
            await credentialRepo.save(credentialRepo.create({
                externalIdentityId: identity.externalIdentityId,
                passwordHash: await bcrypt.hash(input.password, BCRYPT_ROUNDS),
                hashVersion: 1,
                passwordChangedAt: new Date(),
                mustChange: false,
            }));
            return created;
        }).catch((error) => {
            if (isUniqueConstraintError(error)) throw new ConflictException("注册信息不可用");
            throw error;
        });
        const tokens = await this.sessions.issueFor(user, realm, String(connection.connectionId), "local-password");
        return { user, tokens };
    }
}

function requestedIdentifiers(input: NativePasswordEnrollmentInput, allowed: LocalPasswordIdentifierKind[]): Array<{ kind: LocalPasswordIdentifierKind; value: string }> {
    const values: Array<{ kind: LocalPasswordIdentifierKind; value: string | undefined }> = [
        { kind: "username", value: input.username },
        { kind: "email", value: input.email },
        { kind: "phone", value: input.phone },
    ];
    return values
        .filter((item): item is { kind: LocalPasswordIdentifierKind; value: string } => typeof item.value === "string" && item.value.trim().length > 0)
        .map((item) => {
            if (!allowed.includes(item.kind)) throw new BadRequestException(`不允许使用 ${item.kind} 注册`);
            return item;
        });
}

function assertPassword(value: string, min: number, max: number): void {
    if (typeof value !== "string" || value.length < min || value.length > max) {
        throw new BadRequestException(`密码长度需为 ${min}-${max} 个字符`);
    }
}

async function assertIdentifiersAvailable(
    manager: EntityManager,
    identityDomainId: string,
    candidates: Array<{ kind: LocalPasswordIdentifierKind; value: string }>,
    key: Buffer,
): Promise<void> {
    const repository = manager.getRepository(AuthAccountIdentifierEntity);
    for (const candidate of candidates) {
        const normalized = normalizeIdentifier(candidate.kind, candidate.value);
        const existing = await repository.findOne({ where: { identityDomainId, identifierKind: candidate.kind as AuthAccountIdentifierKind, lookupDigest: lookupDigestV1(key, candidate.kind, normalized) } });
        if (existing) throw new ConflictException("注册信息不可用");
    }
}

function isUniqueConstraintError(error: unknown): boolean {
    const driverCode = (error as { driverError?: { code?: string } })?.driverError?.code;
    const code = driverCode || (error as { code?: string })?.code;
    return code === "ER_DUP_ENTRY" || code === "SQLITE_CONSTRAINT_UNIQUE" || code === "SQLITE_CONSTRAINT_PRIMARYKEY" || code === "23505";
}

function displayName(input: NativePasswordEnrollmentInput, identifiers: Array<{ kind: LocalPasswordIdentifierKind; value: string }>): string | null {
    if (typeof input.nickname === "string" && input.nickname.trim()) return input.nickname.trim().slice(0, 50);
    const username = identifiers.find((item) => item.kind === "username")?.value;
    if (username) return username.trim().slice(0, 50);
    const email = identifiers.find((item) => item.kind === "email")?.value;
    if (email) return email.split("@")[0].slice(0, 50);
    return identifiers[0]?.value.slice(0, 50) || null;
}
