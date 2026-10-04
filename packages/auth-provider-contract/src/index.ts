import { assertNoSensitiveIdentityOutput } from "./identity-output";
export * from "./settings";
export * from "./login-modes";
export { assertNoSensitiveIdentityOutput } from "./identity-output";

export type AuthProviderInput = Record<string, unknown>;

export interface AuthProviderConnection {
    connectionId: string;
    connectionKey: string;
    driverKey: string;
    publicConfig: Record<string, unknown>;
    integrationId?: string;
    configFingerprint?: string;
    /** Resolved only inside auth-service; never returned to callers. */
    secrets?: Record<string, string>;
}

export interface AuthProviderTransaction {
    transactionId: string;
    realmKey: string;
    connectionId: string;
    driverKey: string;
    createdAt: Date;
    expiresAt: Date;
    /** Driver-specific opaque state. Do not put raw credentials here. */
    context: Record<string, unknown>;
}

export interface AuthProviderBeginResult {
    mode: "redirect" | "custom-ui" | "form";
    authorizationUrl?: string;
    ui?: import("./login-modes").AuthCustomUiDescriptor;
    form?: import('./form-schema').AuthFormSchema;
    challenge?: import('./form-schema').AuthChallengeSchema;
    credentialRequest?: NativeCredentialRequestDescriptor;
    transactionContext?: Record<string, unknown>;
}

export interface VerifiedExternalIdentity {
    connectionId: string;
    issuer: string;
    subject: string;
    authenticatedAt: Date;
    /** Acceptance expiry; caps a durable Session only when the path explicitly requires a provider lease. */
    expiresAt?: Date;
    accountSecurity?: { version: string };
    /** Verified by the deployed adapter; password-bearing accounts must remain false. */
    autoLinkEligible?: boolean;
    evidence: {
        protocol: string;
        algorithm?: string;
        accessTokenType?: string;
    };
    /** Only a reviewed adapter may report the original, cryptographically verified upstream subject. */
    canonicalIdentity?: {
        issuer: string;
        subject: string;
        proof: string;
    };
    /** A reviewed Adapter's evidence from this authentication, separate from display profile. */
    verifiedEmail?: {
        value: string;
        source: string;
        upstreamIssuer: string;
        upstreamSubject: string;
        observedAt: Date;
        method: string;
        evidenceRef: string;
    };
    /** Only an independently reviewed current phone-control proof may populate this. */
    verifiedPhone?: {
        value: string;
        source: string;
        upstreamIssuer: string;
        upstreamSubject: string;
        observedAt: Date;
        method: string;
        evidenceRef: string;
    };
    profile?: Record<string, unknown>;
}

export interface AuthProviderDriver {
    readonly driverKey: string;
    identityEvidenceSources?(connection: AuthProviderConnection): { email?: readonly string[]; phone?: readonly string[] };
    supportsAccountSecurity?(connection: AuthProviderConnection): boolean;
    validateIdentityEvidence?(connection: AuthProviderConnection, transaction: AuthProviderTransaction, identity: VerifiedExternalIdentity): Promise<void> | void;
    readAccountSecurityState?(connection: AuthProviderConnection, subject: string): Promise<{ version: string }>;
    begin(connection: AuthProviderConnection, transaction: AuthProviderTransaction): Promise<AuthProviderBeginResult>;
    complete?(
        connection: AuthProviderConnection,
        transaction: AuthProviderTransaction,
        input: AuthProviderInput,
    ): Promise<VerifiedExternalIdentity>;
    invoke?(connection: AuthProviderConnection, transaction: AuthProviderTransaction, action: string, values: AuthProviderInput): Promise<import("./login-modes").AuthAdapterActionResult>;
    register?(connection: AuthProviderConnection, transaction: AuthProviderTransaction, input: AuthProviderInput): Promise<VerifiedExternalIdentity | ProviderVerificationRequired>;
    /** Read upstream progress only. complete must independently verify the final identity. */
    getChallengeStatus?(connection: AuthProviderConnection, transaction: AuthProviderTransaction): Promise<import('./form-schema').AuthChallengeSchema>;
    /** Optional strict-audience SPA access-token exchange (Auth0 and compatible OIDC). */
    completeAccessToken?(
        connection: AuthProviderConnection,
        transaction: AuthProviderTransaction,
        input: AuthProviderInput,
    ): Promise<VerifiedExternalIdentity>;
}

export interface ProviderVerificationRequired {
    verificationRequired: true;
    provider: string;
    message?: string;
}

export function assertProviderDriver(driver: AuthProviderDriver): void {
    for (const name of ['identityEvidenceSources','validateIdentityEvidence','readAccountSecurityState','supportsAccountSecurity'] as const) if (driver[name] !== undefined && typeof driver[name] !== 'function') throw new Error('Invalid Provider capability: ' + name);

    if (!driver || typeof driver.driverKey !== "string" || !/^[a-z][a-z0-9-]{0,63}$/.test(driver.driverKey)) {
        throw new Error(`Invalid Auth Provider driver key: ${String(driver?.driverKey)}`);
    }
    if (typeof driver.begin !== "function" || typeof driver.complete !== "function" && typeof driver.invoke !== "function") {
        throw new Error(`Auth Provider driver ${driver.driverKey} must implement begin and complete or invoke`);
    }
}

/**
 * Small framework-neutral conformance helper for first/third-party Drivers.
 * The callback supplies deterministic fixtures and the helper enforces the
 * invariant that successful output never contains a platform token.
 */
export async function runProviderConformanceSuite(
    driver: AuthProviderDriver,
    fixture: {
        connection: AuthProviderConnection;
        transaction: AuthProviderTransaction;
        successInput: AuthProviderInput;
        expiredInput?: AuthProviderInput;
        replayInput?: AuthProviderInput;
    },
): Promise<void> {
    assertProviderDriver(driver);
    if (!driver.complete) throw new Error("Credential conformance requires complete");
    const result = await driver.complete(fixture.connection, fixture.transaction, fixture.successInput);
    if (!result.connectionId || !result.issuer || !result.subject || !result.authenticatedAt) {
        throw new Error("Provider result is not a complete VerifiedExternalIdentity");
    }
    assertNoSensitiveIdentityOutput(result);
    if (fixture.expiredInput) {
        const expiredInput = fixture.expiredInput;
        await expectRejected(() => driver.complete!(fixture.connection, { ...fixture.transaction, expiresAt: new Date(0) }, expiredInput));
    }
    if (fixture.replayInput) {
        const replayInput = fixture.replayInput;
        await expectRejected(() => driver.complete!(fixture.connection, fixture.transaction, replayInput));
    }
}

export * from "./onboarding";
export * from "./native-password";
export * from "./service-protocol";
export * from "./extension";
export * from "./inspection";
export * from "./method-identity";
export * from "./form-schema";

async function expectRejected(fn: () => Promise<unknown>): Promise<void> {
    try {
        await fn();
    } catch {
        return;
    }
    throw new Error("Provider conformance fixture was accepted but should have been rejected");
}

import type { NativeCredentialRequestDescriptor } from "./native-password";
