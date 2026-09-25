import { BadRequestException, Injectable, InternalServerErrorException, UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { InjectRepository } from "@nestjs/typeorm";
import { createHash, createHmac } from "crypto";
import * as bcrypt from "bcrypt";
import { LocalPasswordIdentifierKind, LocalPasswordPolicy } from "@optimus/auth-provider-contract";
import { Repository } from "typeorm";
import { AuthStateStoreService } from "../auth-state-store.service";
import { AuthConnectionEntity } from "../entities/auth-connection.entity";
import { AuthExternalIdentityEntity } from "../entities/auth-external-identity.entity";
import { AuthIdentityDomainEntity } from "../entities/auth-identity-domain.entity";
import { AuthLocalCredentialEntity } from "../entities/auth-local-credential.entity";
import { AuthLocalIdentifierEntity } from "../entities/auth-local-identifier.entity";
import { AuthLocalIdentifierKind } from "../entities/auth-local-identifier.types";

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
        @InjectRepository(AuthLocalIdentifierEntity) private readonly identifiers: Repository<AuthLocalIdentifierEntity>,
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
        const key = readLocalIdentifierLookupKey(this.config);
        const digest = lookupDigestV1(key, candidate.kind, normalized);
        const rateBuckets = [
            `local-password:identifier:${connection.connectionId}:${identityDomainId}:${digest}`,
            `local-password:realm:${connection.connectionId}:${realmKey}`,
            ...(safeClientIp(clientIp) ? [`local-password:ip:${connection.connectionId}:${realmKey}:${safeClientIp(clientIp)}`] : []),
        ];
        const rates = await Promise.all(rateBuckets.map((bucket) => this.state.incrementRateLimit(bucket, RATE_LIMIT_WINDOW_SECONDS)));
        if (rates.some((rate) => rate > RATE_LIMIT_ATTEMPTS)) throw invalidCredentials();

        let identifier = await this.identifiers.findOne({
            where: {
                identityDomainId,
                connectionId: connection.connectionId,
                identifierKind: candidate.kind as AuthLocalIdentifierKind,
                lookupDigest: digest,
                lookupKeyVersion: 1,
                enabled: true,
            },
        });
        if (!identifier) {
            // A static migration cannot obtain the runtime key; imported records
            // are v0 only until the first successful local authentication upgrades them.
            identifier = await this.identifiers.findOne({
                where: {
                    identityDomainId,
                    connectionId: connection.connectionId,
                    identifierKind: candidate.kind as AuthLocalIdentifierKind,
                    lookupDigest: lookupDigestV0(candidate.kind, normalized),
                    lookupKeyVersion: 0,
                    enabled: true,
                },
            });
        }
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

        await this.upgradeAfterSuccessfulVerification(identifier, credential, candidate.kind, normalized, password, key);
        return { connectionId: String(connection.connectionId), issuer, subject, userId: String(identifier.userId) };
    }

    private async upgradeAfterSuccessfulVerification(
        identifier: AuthLocalIdentifierEntity,
        credential: AuthLocalCredentialEntity,
        kind: LocalPasswordIdentifierKind,
        normalized: string,
        password: string,
        key: Buffer,
    ): Promise<void> {
        if (identifier.lookupKeyVersion === 0) {
            identifier.lookupDigest = lookupDigestV1(key, kind, normalized);
            identifier.lookupKeyVersion = 1;
            await this.identifiers.save(identifier);
        }
        // Imported bcrypt hashes remain valid, but a successful login is the
        // safe point to move them to the platform-selected work factor.
        const rounds = safeBcryptRounds(credential.passwordHash);
        if (credential.hashVersion < 1 || rounds < BCRYPT_ROUNDS) {
            credential.passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
            credential.hashVersion = 1;
            credential.passwordChangedAt = new Date();
            await this.credentials.save(credential);
        }
    }

}

export function readLocalIdentifierLookupKey(config: ConfigService): Buffer {
    const supplied = config.get<string>("AUTH_IDENTIFIER_LOOKUP_KEY") || process.env.AUTH_IDENTIFIER_LOOKUP_KEY;
    if (supplied) {
        const value = Buffer.from(supplied, "base64");
        if (value.length === 32) return value;
        throw new InternalServerErrorException("AUTH_IDENTIFIER_LOOKUP_KEY must be a base64-encoded 32-byte key");
    }
    if (config.get<string>("NODE_ENV") === "production" || process.env.NODE_ENV === "production") {
        throw new InternalServerErrorException("AUTH_IDENTIFIER_LOOKUP_KEY is required for local-password authentication in production");
    }
    // Stable local-only fallback keeps SQLite developer sessions usable across
    // restarts. Production never reaches it.
    return createHash("sha256").update(`optimus-dev-local-identifier:${config.get<string>("CLIENT_USER_JWT_SECRET", "default-client-jwt-secret")}`).digest();
}

export function localIssuer(domainKey: string): string {
    if (!/^[a-z][a-z0-9-]{0,63}$/.test(domainKey)) throw new BadRequestException("Local identity domain is invalid");
    return `optimus://local/${domainKey}`;
}

export function localSubject(userId: string): string {
    if (!/^[0-9]+$/.test(String(userId))) throw new BadRequestException("Local identity user is invalid");
    return `client-user:${userId}`;
}

export function normalizeIdentifier(kind: LocalPasswordIdentifierKind, input: string): string {
    const value = input.trim();
    if (!value) throw invalidCredentials();
    if (kind === "email") {
        const email = value.toLowerCase();
        if (email.length > 191 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw invalidCredentials();
        return email;
    }
    if (kind === "phone") {
        const phone = value.replace(/[\s()\-]/g, "");
        if (phone.length < 7 || phone.length > 32 || !/^\+?[0-9]+$/.test(phone)) throw invalidCredentials();
        return phone;
    }
    const username = value.toLowerCase();
    if (username.length < 3 || username.length > 50 || !/^[a-z0-9_]+$/.test(username)) throw invalidCredentials();
    return username;
}

export function lookupDigestV1(key: Buffer, kind: LocalPasswordIdentifierKind, normalized: string): string {
    return createHmac("sha256", key).update(`optimus-local-identifier-v1:${kind}:${normalized}`).digest("hex");
}

export function lookupDigestV0(kind: LocalPasswordIdentifierKind, normalized: string): string {
    return createHash("sha256").update(`optimus-local-identifier-v0:${kind}:${normalized}`).digest("hex");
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
