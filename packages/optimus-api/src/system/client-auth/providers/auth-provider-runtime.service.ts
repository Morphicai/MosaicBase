import { BadRequestException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { createHash, randomUUID } from "crypto";
import { AuthProviderBeginResult, AuthProviderConnection, AuthProviderInput, AuthProviderTransaction, parseLocalPasswordPolicy, toNativeCredentialRequestDescriptor } from "@optimus/auth-provider-contract";
import { Repository } from "typeorm";
import { AuthCredentialService } from "../auth-credential.service";
import { AuthStateStoreService } from "../auth-state-store.service";
import { ClientIdentityDirectoryService, VerifiedClientIdentity } from "../client-identity-directory.service";
import { isLinkRequired, linkRequired, pendingLinkId } from "../auth-link-error";
import { ClientSessionService, ClientSessionTokens } from "../client-session.service";
import { AuthConnectionEntity, AuthConnectionResourceKind, AuthMethodKind } from "../entities/auth-connection.entity";
import { AuthRealmConnectionEntity } from "../entities/auth-realm-connection.entity";
import { AuthRealmEntity } from "../entities/auth-realm.entity";
import { AuthTransactionEntity, AuthTransactionStatus } from "../entities/auth-transaction.entity";
import { AuthProviderRegistry } from "./auth-provider-registry.service";
import { assertGoogleMethodConfig, auth0GoogleSubject, GOOGLE_ISSUER } from "./google-preset";
import { availableLocalPasswordPolicy } from "./local-password.provider";
import { normalizeIssuer } from "./jwt-verifier";

export interface ProviderBeginResponse {
    transactionId: string;
    expiresAt: Date;
    kind: "redirect" | "challenge" | "credential-request";
    authorizationUrl?: string;
    challenge?: AuthProviderBeginResult["challenge"];
}

export interface ProviderCompleteResponse {
    user: unknown;
    tokens: ClientSessionTokens;
    completionRedirectUri: string;
}

export interface PublicAuthMethodDescriptor {
    connectionKey: string;
    kind: AuthMethodKind;
    displayOrder: number;
    interaction: "redirect" | "credential-request";
    displayName: string;
    credentialRequest?: ReturnType<typeof toNativeCredentialRequestDescriptor>;
}

export interface PendingLinkSession {
    userId: string;
    identityDomainId: string;
    connectionId: string;
    authenticatedAt: Date;
}

@Injectable()
export class AuthProviderRuntimeService {
    private readonly transactionTtlSeconds = 10 * 60;

    constructor(
        @InjectRepository(AuthConnectionEntity) private readonly connections: Repository<AuthConnectionEntity>,
        @InjectRepository(AuthRealmEntity) private readonly realms: Repository<AuthRealmEntity>,
        @InjectRepository(AuthRealmConnectionEntity) private readonly bindings: Repository<AuthRealmConnectionEntity>,
        @InjectRepository(AuthTransactionEntity) private readonly transactions: Repository<AuthTransactionEntity>,
        private readonly registry: AuthProviderRegistry,
        private readonly state: AuthStateStoreService,
        private readonly credentials: AuthCredentialService,
        private readonly directory: ClientIdentityDirectoryService,
        private readonly sessions: ClientSessionService,
    ) {}

    async begin(realmKey: string, connectionKey?: string): Promise<ProviderBeginResponse> {
        const realm = await this.realms.findOne({ where: { realmKey, enabled: true } });
        if (!realm) throw new NotFoundException("Auth realm not found or disabled");
        const binding = await this.selectBinding(realm.realmId, connectionKey);
        const connection = await this.connections.findOne({ where: { connectionId: binding.connectionId, enabled: true } });
        if (!isRuntimeAvailable(connection)) throw new NotFoundException("Auth connection not found or disabled");
        if (connection.methodKind === AuthMethodKind.GOOGLE) await this.requireGoogleReady(connection);
        // TypeORM's SQLite driver returns generated IDs as numbers while the
        // MySQL bigint path and the Provider contract use strings. Normalize at
        // the runtime boundary before serializing a transaction into Cache.
        const connectionId = String(connection.connectionId);
        const driver = this.registry.get(connection.driverKey);
        const now = new Date();
        const expiresAt = new Date(now.getTime() + this.transactionTtlSeconds * 1000);
        const transactionId = randomUUID();
        const transaction: AuthProviderTransaction = {
            transactionId,
            realmKey,
            connectionId,
            driverKey: connection.driverKey,
            createdAt: now,
            expiresAt,
            // Drivers must receive the user-directory scope without looking up a
            // Realm by untrusted browser input. OIDC may add state/nonce/PKCE;
            // merge rather than overwrite this invariant below.
            context: { identityDomainId: String(realm.identityDomainId) },
        };
        const result = await driver.begin(await this.toProviderConnection(connection), transaction);
        transaction.context = { ...transaction.context, ...(result.transactionContext || {}) };
        const stored = await this.state.putTransaction(transactionId, serializeTransaction(transaction), this.transactionTtlSeconds);
        if (!stored) throw new BadRequestException("Auth transaction already exists");
        const providerState = stringValue(transaction.context.state);
        if (providerState && !await this.state.putProviderState(providerState, transactionId, this.transactionTtlSeconds)) {
            await this.state.discardTransaction(transactionId);
            throw new BadRequestException("Auth provider state already exists");
        }
        try {
            await this.transactions.save(this.transactions.create({
                transactionId,
                realmId: realm.realmId,
                connectionId,
                flowType: result.kind,
                expiresAt,
                consumedAt: null,
                status: AuthTransactionStatus.PENDING,
                metadata: { driverKey: connection.driverKey, connectionKey: connection.connectionKey },
            }));
        } catch (error) {
            await this.state.discardTransaction(transactionId);
            if (providerState) await this.state.discardProviderState(providerState);
            throw error;
        }
        return { transactionId, expiresAt, kind: result.kind, authorizationUrl: result.authorizationUrl, challenge: result.challenge };
    }

    async publicConfig(realmKey: string): Promise<{ realmKey: string; name: string; version: string; methods: PublicAuthMethodDescriptor[] }> {
        const discovered = await this.discoverMethods(realmKey);
        const methods = discovered.methods;
        return {
            realmKey: discovered.realm.realmKey,
            name: discovered.realm.name,
            version: createHash("sha256").update(JSON.stringify({ name: discovered.realm.name, methods })).digest("hex").slice(0, 16),
            methods,
        };
    }

    private async discoverMethods(realmKey: string): Promise<{ realm: AuthRealmEntity; methods: PublicAuthMethodDescriptor[] }> {
        const realm = await this.realms.findOne({ where: { realmKey, enabled: true } });
        if (!realm) throw new NotFoundException("Auth realm not found or disabled");
        const bindings = await this.bindings.find({ where: { realmId: realm.realmId, enabled: true }, order: { displayOrder: "ASC" } as any });
        const methods: PublicAuthMethodDescriptor[] = [];
        for (const binding of bindings) {
            if (!binding.enabled) continue;
            const connection = await this.connections.findOne({ where: { connectionId: binding.connectionId, enabled: true } });
            if (!isRuntimeAvailable(connection) || connection.resourceKind === AuthConnectionResourceKind.TEST || !this.registry.has(connection.driverKey)) continue;
            if (connection.methodKind === AuthMethodKind.GOOGLE && !await this.googleReady(connection)) continue;
            const descriptor = publicMethod(connection, binding.displayOrder);
            if (descriptor) methods.push(descriptor);
        }
        return { realm, methods };
    }

    async completeByProviderState(state: string, input: AuthProviderInput): Promise<ProviderCompleteResponse> {
        const transactionId = await this.state.consumeProviderState(state);
        if (!transactionId) throw new BadRequestException("Auth callback state is missing, expired or already consumed");
        return this.complete(transactionId, { ...input, state });
    }

    async complete(transactionId: string, input: AuthProviderInput, sourceIp?: string): Promise<ProviderCompleteResponse> {
        const raw = await this.state.consumeTransaction<Record<string, unknown>>(transactionId);
        if (!raw) throw new BadRequestException("Auth transaction is missing, expired or already consumed");
        const transaction = deserializeTransaction(raw);
        // Request metadata is server-owned. It is never accepted from the body
        // and expires with the consumed transaction instead of becoming audit data.
        if (sourceIp) transaction.context.clientIp = sourceIp;
        const providerState = stringValue(transaction.context.state);
        if (providerState) await this.state.discardProviderState(providerState);
        if (transaction.expiresAt.getTime() <= Date.now()) {
            await this.markTransaction(transactionId, AuthTransactionStatus.EXPIRED);
            throw new BadRequestException("Auth transaction is expired");
        }
        const realm = await this.realms.findOne({ where: { realmKey: transaction.realmKey, enabled: true } });
        const connection = await this.connections.findOne({ where: { connectionId: transaction.connectionId, enabled: true } });
        if (!realm || !isRuntimeAvailable(connection) || connection.driverKey !== transaction.driverKey) throw new BadRequestException("Auth transaction source is unavailable");
        const binding = await this.bindings.findOne({ where: { realmId: realm.realmId, connectionId: connection.connectionId, enabled: true } });
        if (!binding) throw new BadRequestException("Auth transaction Connection is no longer bound");
        if (connection.methodKind === AuthMethodKind.GOOGLE) await this.requireGoogleReady(connection);
        const driver = this.registry.get(connection.driverKey);
        try {
            const providerConnection = await this.toProviderConnection(connection);
            const accessTokenCompleter = driver.completeAccessToken;
            const identity = input.accessToken && typeof accessTokenCompleter === "function"
                ? await accessTokenCompleter.call(driver, providerConnection, transaction, input)
                : await driver.complete(providerConnection, transaction, input);
            const connectionId = String(connection.connectionId);
            if (identity.connectionId !== connectionId) throw new BadRequestException("Provider returned an unexpected connection");
            const auth0Subject = connection.publicConfig?.connection === "google-oauth2" && typeof connection.publicConfig?.issuer === "string" &&
                identity.issuer === normalizeIssuer(connection.publicConfig.issuer) ? auth0GoogleSubject(identity.subject) : null;
            if (identity.canonicalIdentity && !(
                connection.driverKey === "generic-oidc" && connection.methodKind === AuthMethodKind.GOOGLE &&
                identity.canonicalIdentity.issuer === GOOGLE_ISSUER && (
                    identity.issuer === GOOGLE_ISSUER && identity.canonicalIdentity.subject === identity.subject && identity.canonicalIdentity.proof === "google-id-token" ||
                    auth0Subject && identity.canonicalIdentity.subject === auth0Subject && identity.canonicalIdentity.proof === "trusted-upstream-google"
                )
            )) throw new BadRequestException("Provider returned an untrusted canonical identity");
            if (identity.verifiedEmail && !(
                connection.driverKey === "generic-oidc" && connection.methodKind === AuthMethodKind.GOOGLE &&
                identity.verifiedEmail.value === identity.profile?.email && identity.profile?.emailVerified === true &&
                identity.verifiedEmail.upstreamIssuer === identity.issuer && identity.verifiedEmail.upstreamSubject === identity.subject && (
                    identity.issuer === GOOGLE_ISSUER && identity.verifiedEmail.source === "google-id-token" &&
                    identity.verifiedEmail.method === "oidc-email-verified" && identity.verifiedEmail.evidenceRef === "verified-google-id-token" &&
                    identity.canonicalIdentity?.subject === identity.subject ||
                    auth0Subject && identity.verifiedEmail.source === "auth0-google-social" &&
                    identity.verifiedEmail.method === "auth0-social-email-verified" && identity.verifiedEmail.evidenceRef === "verified-auth0-id-token" &&
                    identity.canonicalIdentity?.subject === auth0Subject
                )
            )) throw new BadRequestException("Provider returned an untrusted email proof");
            if (identity.verifiedPhone) throw new BadRequestException("Provider returned an untrusted phone proof");
            const verifiedIdentity: VerifiedClientIdentity = {
                identityDomainId: realm.identityDomainId,
                connectionId,
                issuer: identity.issuer,
                subject: identity.subject,
                authenticatedAt: identity.authenticatedAt,
                registerSource: connection.driverKey,
                canonicalIdentity: identity.canonicalIdentity,
                verifiedEmail: identity.verifiedEmail,
                verifiedPhone: identity.verifiedPhone,
                profile: identity.profile,
            };
            let user: Awaited<ReturnType<ClientIdentityDirectoryService["resolveOrCreate"]>>;
            try {
                user = await this.directory.resolveOrCreate(verifiedIdentity);
            } catch (error) {
                if (!isLinkRequired(error)) throw error;
                const linkId = randomUUID();
                const remaining = identity.expiresAt ? Math.floor((identity.expiresAt.getTime() - Date.now()) / 1000) : 300;
                if (remaining < 1) throw new BadRequestException("Provider proof has expired");
                const stored = await this.state.putPendingLink(linkId, serializePendingLink(verifiedIdentity), Math.min(300, remaining));
                if (!stored) throw new ServiceUnavailableException("Account linking could not be started");
                throw linkRequired(linkId, resolveCompletionRedirect(realm));
            }
            const tokens = await this.sessions.issueFor(user, realm, connectionId, connection.driverKey, identity.expiresAt);
            await this.markTransaction(transactionId, AuthTransactionStatus.CONSUMED);
            return { user, tokens, completionRedirectUri: resolveCompletionRedirect(realm) };
        } catch (error) {
            await this.markTransaction(transactionId, pendingLinkId(error) ? AuthTransactionStatus.CONSUMED : AuthTransactionStatus.FAILED);
            throw error;
        }
    }

    async hasPendingLink(linkId: string): Promise<boolean> {
        if (!/^[0-9a-f-]{36}$/.test(linkId)) return false;
        return !!await this.state.getPendingLink(linkId);
    }

    async completePendingLink(linkId: string, session: PendingLinkSession): Promise<{ linked: true; userId: string }> {
        if (!/^[0-9a-f-]{36}$/.test(linkId)) throw new BadRequestException("Account link is missing or expired");
        const raw = await this.state.getPendingLink<Record<string, unknown>>(linkId);
        const pending = parsePendingLink(raw);
        if (!pending || String(session.identityDomainId) !== pending.identity.identityDomainId ||
            !(session.authenticatedAt instanceof Date) || session.authenticatedAt.getTime() <= pending.createdAt.getTime()) {
            throw new ForbiddenException("Fresh independent account authentication is required");
        }
        const oldConnection = await this.connections.findOne({ where: { connectionId: session.connectionId, enabled: true } });
        if (!isRuntimeAvailable(oldConnection) || ![AuthMethodKind.GOOGLE, AuthMethodKind.PASSWORD].includes(oldConnection.methodKind as AuthMethodKind)) {
            throw new ForbiddenException("Independent account authentication is required");
        }
        const consumed = await this.state.consumePendingLink<Record<string, unknown>>(linkId);
        if (!consumed) throw new BadRequestException("Account link is missing or expired");
        await this.directory.linkVerifiedIdentity(session.userId, pending.identity);
        return { linked: true, userId: session.userId };
    }

    private async selectBinding(realmId: string, connectionKey?: string): Promise<AuthRealmConnectionEntity> {
        if (connectionKey) {
            const connection = await this.connections.findOne({ where: { connectionKey, enabled: true } });
            if (!isRuntimeAvailable(connection)) throw new NotFoundException("Auth connection not found or disabled");
            const binding = await this.bindings.findOne({ where: { realmId, connectionId: connection.connectionId, enabled: true } });
            if (!binding) throw new BadRequestException("Auth connection is not enabled for this realm");
            return binding;
        }
        const bindings = await this.bindings.find({ where: { realmId, enabled: true }, order: { displayOrder: "ASC" } as any });
        // A host that asks for the default login entry must never be routed to
        // test-only resources. Those are reachable only through an explicit
        // Connection key supplied by the isolated test host.
        const selectable = (await Promise.all(bindings.map(async (binding) => {
            const connection = await this.connections.findOne({ where: { connectionId: binding.connectionId, enabled: true } });
            return isRuntimeAvailable(connection) && connection.resourceKind !== AuthConnectionResourceKind.TEST ? binding : null;
        }))).filter((binding): binding is AuthRealmConnectionEntity => !!binding);
        if (selectable.length === 0) throw new NotFoundException("Auth realm has no enabled standard connection");
        if (selectable.length !== 1 && !selectable.some((binding) => binding.isDefault)) throw new BadRequestException("Auth realm requires an explicit connection");
        return selectable.find((binding) => binding.isDefault) || selectable[0];
    }

    private async toProviderConnection(row: AuthConnectionEntity): Promise<AuthProviderConnection> {
        return {
            connectionId: String(row.connectionId),
            connectionKey: row.connectionKey,
            driverKey: row.driverKey,
            publicConfig: row.publicConfig || {},
            secrets: row.credentialRef ? await this.credentials.resolve(row.credentialRef) : undefined,
        };
    }

    private async googleReady(row: AuthConnectionEntity): Promise<boolean> {
        try { await this.requireGoogleReady(row); return true; }
        catch (error) {
            if (error instanceof BadRequestException || error instanceof NotFoundException) return false;
            throw error;
        }
    }

    private async requireGoogleReady(row: AuthConnectionEntity): Promise<void> {
        if (row.driverKey !== "generic-oidc" || !this.registry.has(row.driverKey) || !row.credentialRef) throw new BadRequestException("Google Connection is not ready");
        assertGoogleMethodConfig(row.publicConfig);
        const secret = await this.credentials.resolve(row.credentialRef);
        if (typeof secret.clientSecret !== "string" || !secret.clientSecret) throw new BadRequestException("Google Client Secret is unavailable");
    }

    private async markTransaction(transactionId: string, status: AuthTransactionStatus): Promise<void> {
        const row = await this.transactions.findOne({ where: { transactionId } });
        if (!row) return;
        row.status = status;
        row.consumedAt = status === AuthTransactionStatus.CONSUMED ? new Date() : row.consumedAt;
        await this.transactions.save(row);
    }
}

function publicMethod(connection: AuthConnectionEntity, displayOrder: number): PublicAuthMethodDescriptor | null {
    if (connection.driverKey === "local-password" && connection.methodKind === AuthMethodKind.PASSWORD) {
        try {
            const policy = availableLocalPasswordPolicy(parseLocalPasswordPolicy(connection.publicConfig || {}));
            if (!policy) return null;
            return {
                connectionKey: connection.connectionKey,
                kind: AuthMethodKind.PASSWORD,
                displayOrder,
                interaction: "credential-request",
                displayName: "用户名密码",
                credentialRequest: toNativeCredentialRequestDescriptor(connection.connectionKey, policy),
            };
        } catch {
            // A malformed administrator Policy must fail closed rather than be
            // surfaced as an apparently usable public login method.
            return null;
        }
    }
    if (connection.driverKey === "generic-oidc" && connection.methodKind === AuthMethodKind.GOOGLE) {
        return { connectionKey: connection.connectionKey, kind: AuthMethodKind.GOOGLE, displayOrder, interaction: "redirect", displayName: "Google" };
    }
    return null;
}

function serializePendingLink(identity: VerifiedClientIdentity): Record<string, unknown> {
    return {
        createdAt: new Date().toISOString(),
        identity: {
            identityDomainId: String(identity.identityDomainId), connectionId: String(identity.connectionId),
            issuer: identity.issuer, subject: identity.subject,
            authenticatedAt: identity.authenticatedAt.toISOString(), registerSource: identity.registerSource,
            canonicalIdentity: identity.canonicalIdentity,
            verifiedEmail: identity.verifiedEmail ? {
                ...identity.verifiedEmail, observedAt: identity.verifiedEmail.observedAt.toISOString(),
            } : undefined,
        },
    };
}

function parsePendingLink(raw: Record<string, unknown> | null): { createdAt: Date; identity: VerifiedClientIdentity } | null {
    if (!raw || typeof raw.createdAt !== "string" || !raw.identity || typeof raw.identity !== "object") return null;
    const value = raw.identity as Record<string, unknown>;
    if (!["identityDomainId", "connectionId", "issuer", "subject", "authenticatedAt", "registerSource"].every((key) => typeof value[key] === "string" && value[key])) return null;
    const createdAt = new Date(raw.createdAt);
    const authenticatedAt = new Date(value.authenticatedAt as string);
    if (!Number.isFinite(createdAt.getTime()) || !Number.isFinite(authenticatedAt.getTime())) return null;
    const email = value.verifiedEmail && typeof value.verifiedEmail === "object" ? value.verifiedEmail as Record<string, unknown> : null;
    const observedAt = email && typeof email.observedAt === "string" ? new Date(email.observedAt) : null;
    if (email && (!observedAt || !Number.isFinite(observedAt.getTime()))) return null;
    return {
        createdAt,
        identity: {
            identityDomainId: value.identityDomainId as string,
            connectionId: value.connectionId as string,
            issuer: value.issuer as string,
            subject: value.subject as string,
            authenticatedAt,
            registerSource: value.registerSource as string,
            canonicalIdentity: value.canonicalIdentity as VerifiedClientIdentity["canonicalIdentity"],
            verifiedEmail: email ? { ...email, observedAt } as NonNullable<VerifiedClientIdentity["verifiedEmail"]> : undefined,
        },
    };
}

function serializeTransaction(transaction: AuthProviderTransaction): Record<string, unknown> {
    return { ...transaction, createdAt: transaction.createdAt.toISOString(), expiresAt: transaction.expiresAt.toISOString() };
}

function deserializeTransaction(value: Record<string, unknown>): AuthProviderTransaction {
    if (typeof value.transactionId !== "string" || typeof value.realmKey !== "string" || typeof value.connectionId !== "string" || typeof value.driverKey !== "string" || typeof value.createdAt !== "string" || typeof value.expiresAt !== "string") throw new BadRequestException("Auth transaction state is invalid");
    return { transactionId: value.transactionId, realmKey: value.realmKey, connectionId: value.connectionId, driverKey: value.driverKey, createdAt: new Date(value.createdAt), expiresAt: new Date(value.expiresAt), context: (value.context && typeof value.context === "object" ? value.context : {}) as Record<string, unknown> };
}

function resolveCompletionRedirect(realm: AuthRealmEntity): string {
    const configured = realm.publicConfig?.completionRedirectUri;
    if (configured === undefined) return "/";
    if (typeof configured !== "string" || configured.length === 0 || configured.length > 2048) {
        throw new BadRequestException("Auth realm completionRedirectUri is invalid");
    }
    // Relative paths are same-origin and cannot become an open redirect. Absolute URLs are
    // admin-owned configuration, and must be HTTPS except for explicit local development.
    if (configured.startsWith("/") && !configured.startsWith("//")) return configured;
    let url: URL;
    try { url = new URL(configured); } catch { throw new BadRequestException("Auth realm completionRedirectUri is invalid"); }
    if (url.protocol !== "https:" && !(process.env.NODE_ENV !== "production" && url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))) {
        throw new BadRequestException("Auth realm completionRedirectUri must use HTTPS");
    }
    return url.toString();
}

function stringValue(value: unknown): string | undefined {
    return typeof value === "string" && value.length > 0 ? value : undefined;
}

/** Archived records may remain referentially intact but can never authenticate. */
function isRuntimeAvailable(connection: AuthConnectionEntity | null): connection is AuthConnectionEntity {
    return !!connection && connection.enabled === true && !connection.archivedAt;
}
