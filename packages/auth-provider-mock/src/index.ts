import {
    AuthProviderBeginResult,
    AuthProviderConnection,
    AuthProviderDriver,
    AuthProviderInput,
    AuthProviderTransaction,
    VerifiedExternalIdentity,
} from "@mosaic-base/auth-provider-contract";

/** A compile-time example for extension authors. It imports no auth-service internals. */
export class MockIdentityProvider implements AuthProviderDriver {
    readonly driverKey = "mock-identity";

    async begin(_connection: AuthProviderConnection, _transaction: AuthProviderTransaction): Promise<AuthProviderBeginResult> {
        return { mode: "form", form: { version: 1, fields: [{ id: "subject", type: "text", label: "Mock subject", required: true }] } };
    }

    async complete(connection: AuthProviderConnection, transaction: AuthProviderTransaction, input: AuthProviderInput): Promise<VerifiedExternalIdentity> {
        if (transaction.expiresAt.getTime() <= Date.now()) throw new Error("Auth transaction is expired");
        const subject = typeof input.subject === "string" ? input.subject : "";
        if (!subject) throw new Error("mock subject is required");
        return {
            connectionId: connection.connectionId,
            issuer: "https://mock.optimus.invalid",
            subject,
            authenticatedAt: new Date(),
            evidence: { protocol: "mock" },
        };
    }
}
