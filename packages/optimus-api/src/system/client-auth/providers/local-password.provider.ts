import { BadRequestException, Injectable } from "@nestjs/common";
import {
    AuthProviderBeginResult,
    AuthProviderConnection,
    AuthProviderDriver,
    AuthProviderInput,
    AuthProviderTransaction,
    parseLocalPasswordPolicy,
    toNativeCredentialRequestDescriptor,
    VerifiedExternalIdentity,
} from "@optimus/auth-provider-contract";
import { LocalPasswordIdentityStore } from "./local-password-identity.store";

/** Platform-owned credential Provider; no Controller or browser supplies its policy. */
@Injectable()
export class LocalPasswordDriver implements AuthProviderDriver {
    readonly driverKey = "local-password";

    constructor(private readonly identities: LocalPasswordIdentityStore) {}

    async begin(connection: AuthProviderConnection, _transaction: AuthProviderTransaction): Promise<AuthProviderBeginResult> {
        const policy = readLocalPasswordPolicy(connection);
        return { kind: "credential-request", challenge: toNativeCredentialRequestDescriptor(connection.connectionKey, policy) };
    }

    async complete(connection: AuthProviderConnection, transaction: AuthProviderTransaction, input: AuthProviderInput): Promise<VerifiedExternalIdentity> {
        if (transaction.expiresAt.getTime() <= Date.now()) throw new BadRequestException("Auth transaction is expired");
        const identityDomainId = typeof transaction.context.identityDomainId === "string" ? transaction.context.identityDomainId : "";
        if (!identityDomainId) throw new BadRequestException("Auth transaction identity domain is missing");
        const clientIp = typeof transaction.context.clientIp === "string" ? transaction.context.clientIp : undefined;
        const result = await this.identities.verify(connection, identityDomainId, transaction.realmKey, clientIp, readLocalPasswordPolicy(connection), input);
        return {
            connectionId: result.connectionId,
            issuer: result.issuer,
            subject: result.subject,
            authenticatedAt: new Date(),
            evidence: { protocol: "local-password", algorithm: "bcrypt" },
        };
    }
}

export function readLocalPasswordPolicy(connection: AuthProviderConnection) {
    try {
        return parseLocalPasswordPolicy(connection.publicConfig);
    } catch {
        throw new BadRequestException("用户名密码 Connection Policy 无效");
    }
}
