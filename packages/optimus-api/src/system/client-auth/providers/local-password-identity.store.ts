import { BadRequestException, Injectable, UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { InjectRepository } from "@nestjs/typeorm";
import * as bcrypt from "bcrypt";
import { LocalPasswordIdentifierKind, LocalPasswordPolicy } from "@mosaic-base/auth-provider-contract";
import { Repository } from "typeorm";
import { AuthStateStoreService } from "../auth-state-store.service";
import { AuthConnectionEntity } from "../entities/auth-connection.entity";
import { AuthExternalIdentityEntity } from "../entities/auth-external-identity.entity";
import { AuthIdentityDomainEntity } from "../entities/auth-identity-domain.entity";
import { AuthLocalCredentialEntity } from "../entities/auth-local-credential.entity";
import { AuthAccountIdentifierEntity } from "../entities/auth-account-identifier.entity";
import { AuthAccountIdentifierKind } from "../entities/auth-account-identifier.types";
import { lookupDigestV1, normalizeIdentifier, readAccountIdentifierLookupKey } from "../account-identifier-value";

export interface VerifiedLocalPasswordIdentity {
    connectionId: string;
    issuer: string;
    subject: string;
    userId: string;
}

const BCRYPT_ROUNDS = 12;
const RATE_LIMIT_WINDOW_SECONDS = 15 * 60;
const RATE_LIMIT_ATTEMPTS = 10;

/**
 * Auth-owned local credential lookup. It deliberately has no dependency on
 * ClientUserService: the legacy business-user fields are migration input only.
 */
@Injectable()
export class LocalPasswordIdentityStore {
    constructor(
        @InjectRepository(AuthAccountIdentifierEntity) private readonly identifiers: Repository<AuthAccountIdentifierEntity>,
        @InjectRepository(AuthLocalCredentialEntity) private readonly credentials: Repository<AuthLocalCredentialEntity>,
        @InjectRepository(AuthExternalIdentityEntity) private readonly identities: Repository<AuthExternalIdentityEntity>,
        @InjectRepository(AuthIdentityDomainEntity) private readonly domains: Repository<AuthIdentityDomainEntity>,
        private readonly state: AuthStateStoreService,
        private readonly config: ConfigService,
    ) {}

    async verify(
        connection: Pick<AuthConnectionEntity, "connectionId">,
        identityDomainId: string,
        realmKey: string,
        clientIp: string | undefined,
        policy: LocalPasswordPolicy,
        input: Record<string, unknown>,
    ): Promise<VerifiedLocalPasswordIdentity> {
        const candidate = parseIdentifier(input, policy);
        const password = requiredPassword(input.password);
        const normalized = normalizeIdentifier(candidate.kind, candidate.value);
        const key = readAccountIdentifierLookupKey(this.config);
        const digest = lookupDigestV1(key, candidate.kind, normalized);
        const rateBuckets = [
            `local-password:identifier:${connection.connectionId}:${identityDomainId}:${digest}`,
            `local-password:realm:${connection.connectionId}:${realmKey}`,
            ...(safeClientIp(clientIp) ? [`local-password:ip:${connection.connectionId}:${realmKey}:${safeClientIp(clientIp)}`] : []),
        ];
        const rates = await Promise.all(rateBuckets.map((bucket) => this.state.incrementRateLimit(bucket, RATE_LIMIT_WINDOW_SECONDS)));
        if (rates.some((rate) => rate > RATE_LIMIT_ATTEMPTS)) throw invalidCredentials();

        const identifier = await this.identifiers.findOne({
            where: {
                identityDomainId,
                identifierKind: candidate.kind as AuthAccountIdentifierKind,
                lookupDigest: digest,
                lookupKeyVersion: 1,
            },
        });
        if (!identifier) throw invalidCredentials();

        const domain = await this.domains.findOne({ where: { identityDomainId, enabled: true } });
        if (!domain) throw invalidCredentials();
        const issuer = localIssuer(domain.domainKey);
        const subject = localSubject(identifier.userId);
        const identity = await this.identities.findOne({
            where: { identityDomainId, connectionId: connection.connectionId, userId: identifier.userId, issuer, subject },
        });
        if (!identity) throw invalidCredentials();
        const credential = await this.credentials.findOne({ where: { externalIdentityId: identity.externalIdentityId } });
        if (!credential || !await bcrypt.compare(password, credential.passwordHash)) throw invalidCredentials();

        await this.upgradeAfterSuccessfulVerification(credential, password);
        return { connectionId: String(connection.connectionId), issuer, subject, userId: String(identifier.userId) };
    }

    private async upgradeAfterSuccessfulVerification(
        credential: AuthLocalCredentialEntity,
        password: string,
    ): Promise<void> {
        // Work-factor changes happen only after the correct Connection's password succeeds.
        const rounds = safeBcryptRounds(credential.passwordHash);
        if (credential.hashVersion < 1 || rounds < BCRYPT_ROUNDS) {
            credential.passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
            credential.hashVersion = 1;
            credential.passwordChangedAt = new Date();
            await this.credentials.save(credential);
        }
    }

}

export function localIssuer(domainKey: string): string {
    if (!/^[a-z][a-z0-9-]{0,63}$/.test(domainKey)) throw new BadRequestException("Local identity domain is invalid");
    return `optimus://local/${domainKey}`;
}

export function localSubject(userId: string): string {
    if (typeof userId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(userId)) {
        throw new BadRequestException("Local identity user is invalid");
    }
    return `client-user:${userId}`;
}

function parseIdentifier(input: Record<string, unknown>, policy: LocalPasswordPolicy): { kind: LocalPasswordIdentifierKind; value: string } {
    const value = typeof input.identifier === "string" ? input.identifier : "";
    const requestedKind = typeof input.identifierKind === "string" ? input.identifierKind : inferIdentifierKind(value);
    if (!policy.loginIdentifiers.includes(requestedKind as LocalPasswordIdentifierKind)) throw invalidCredentials();
    if (requestedKind !== "username" && requestedKind !== "email" && requestedKind !== "phone") throw invalidCredentials();
    return { kind: requestedKind, value };
}

function inferIdentifierKind(value: string): LocalPasswordIdentifierKind {
    if (value.includes("@")) return "email";
    if (/^\+?[0-9\s()\-]+$/.test(value.trim())) return "phone";
    return "username";
}

function requiredPassword(value: unknown): string {
    if (typeof value !== "string" || value.length === 0 || value.length > 1024) throw invalidCredentials();
    return value;
}

function safeBcryptRounds(hash: string): number {
    try { return bcrypt.getRounds(hash); } catch { return 0; }
}

function safeClientIp(value: string | undefined): string | null {
    if (!value || value.length > 45 || !/^[0-9a-fA-F:.]+$/.test(value)) return null;
    return value;
}

function invalidCredentials(): UnauthorizedException {
    // Same message for unknown identifier, disabled account and wrong password.
    return new UnauthorizedException("用户名或密码错误");
}
