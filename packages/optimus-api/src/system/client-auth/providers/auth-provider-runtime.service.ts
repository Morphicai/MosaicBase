import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { randomUUID } from "crypto";
import { AuthProviderBeginResult, AuthProviderConnection, AuthProviderInput, AuthProviderTransaction, parseLocalPasswordPolicy, toNativeCredentialRequestDescriptor } from "@optimus/auth-provider-contract";
import { Repository } from "typeorm";
import { AuthCredentialService } from "../auth-credential.service";
import { AuthStateStoreService } from "../auth-state-store.service";
import { ClientIdentityDirectoryService } from "../client-identity-directory.service";
import { ClientSessionService, ClientSessionTokens } from "../client-session.service";
import { AuthConnectionEntity, AuthConnectionResourceKind } from "../entities/auth-connection.entity";
import { AuthRealmConnectionEntity } from "../entities/auth-realm-connection.entity";
import { AuthRealmEntity } from "../entities/auth-realm.entity";
import { AuthTransactionEntity, AuthTransactionStatus } from "../entities/auth-transaction.entity";
import { AuthProviderRegistry } from "./auth-provider-registry.service";
import { canonicalClientConnectionKey, canonicalClientRealmKey } from "../../../shared/database/auth-bootstrap-definition";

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
    provider: "auth0-oidc" | "supabase" | "username-password" | "other";
    interaction: "redirect" | "credential-request" | "challenge";
    displayName: string;
    credentialRequest?: ReturnType<typeof toNativeCredentialRequestDescriptor>;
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
        const canonicalRealmKey = canonicalClientRealmKey(realmKey);
        const realm = await this.realms.findOne({ where: { realmKey: canonicalRealmKey, enabled: true } });
        if (!realm) throw new NotFoundException("Auth realm not found or disabled");
        const binding = await this.selectBinding(realm.realmId, connectionKey);
        const connection = await this.connections.findOne({ where: { connectionId: binding.connectionId, enabled: true } });
        if (!isRuntimeAvailable(connection)) throw new NotFoundException("Auth connection not found or disabled");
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
            realmKey: canonicalRealmKey,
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

    /** Safe Realm discovery for C-end hosts. It never emits config, secrets or test resources. */
    async methods(realmKey: string): Promise<PublicAuthMethodDescriptor[]> {
        const canonicalRealmKey = canonicalClientRealmKey(realmKey);
        const realm = await this.realms.findOne({ where: { realmKey: canonicalRealmKey, enabled: true } });
        if (!realm) throw new NotFoundException("Auth realm not found or disabled");
        const bindings = await this.bindings.find({ where: { realmId: realm.realmId, enabled: true }, order: { displayOrder: "ASC" } as any });
        const methods: PublicAuthMethodDescriptor[] = [];
        for (const binding of bindings) {
            const connection = await this.connections.findOne({ where: { connectionId: binding.connectionId, enabled: true } });
            if (!isRuntimeAvailable(connection) || connection.resourceKind === AuthConnectionResourceKind.TEST || !this.registry.has(connection.driverKey)) continue;
            const descriptor = publicMethod(connection);
            if (descriptor) methods.push(descriptor);
        }
        return methods;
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
        const realm = await this.realms.findOne({ where: { realmKey: canonicalClientRealmKey(transaction.realmKey), enabled: true } });
        const connection = await this.connections.findOne({ where: { connectionId: transaction.connectionId, enabled: true } });
        if (!realm || !isRuntimeAvailable(connection) || connection.driverKey !== transaction.driverKey) throw new BadRequestException("Auth transaction source is unavailable");
        const driver = this.registry.get(connection.driverKey);
        try {
            const providerConnection = await this.toProviderConnection(connection);
            const accessTokenCompleter = driver.completeAccessToken;
            const identity = input.accessToken && typeof accessTokenCompleter === "function"
                ? await accessTokenCompleter.call(driver, providerConnection, transaction, input)
                : await driver.complete(providerConnection, transaction, input);
            const connectionId = String(connection.connectionId);
            if (identity.connectionId !== connectionId) throw new BadRequestException("Provider returned an unexpected connection");
            const user = await this.directory.resolveOrCreate({
                identityDomainId: realm.identityDomainId,
                connectionId,
                issuer: identity.issuer,
                subject: identity.subject,
                authenticatedAt: identity.authenticatedAt,
                registerSource: connection.driverKey,
                profile: identity.profile,
            });
            const tokens = await this.sessions.issueFor(user, realm, connectionId, connection.driverKey, identity.expiresAt);
            await this.markTransaction(transactionId, AuthTransactionStatus.CONSUMED);
            return { user, tokens, completionRedirectUri: resolveCompletionRedirect(realm) };
        } catch (error) {
            await this.markTransaction(transactionId, AuthTransactionStatus.FAILED);
            throw error;
        }
    }

    private async selectBinding(realmId: string, connectionKey?: string): Promise<AuthRealmConnectionEntity> {
        if (connectionKey) {
            const connection = await this.connections.findOne({ where: { connectionKey: canonicalClientConnectionKey(connectionKey), enabled: true } });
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

    private async markTransaction(transactionId: string, status: AuthTransactionStatus): Promise<void> {
        const row = await this.transactions.findOne({ where: { transactionId } });
        if (!row) return;
        row.status = status;
        row.consumedAt = status === AuthTransactionStatus.CONSUMED ? new Date() : row.consumedAt;
        await this.transactions.save(row);
    }
}

function publicMethod(connection: AuthConnectionEntity): PublicAuthMethodDescriptor | null {
    if (connection.driverKey === "local-password") {
        try {
            return {
                connectionKey: connection.connectionKey,
                provider: "username-password",
                interaction: "credential-request",
                displayName: "用户名密码",
                credentialRequest: toNativeCredentialRequestDescriptor(connection.connectionKey, parseLocalPasswordPolicy(connection.publicConfig || {})),
            };
        } catch {
            // A malformed administrator Policy must fail closed rather than be
            // surfaced as an apparently usable public login method.
            return null;
        }
    }
    if (connection.driverKey === "generic-oidc") {
        return { connectionKey: connection.connectionKey, provider: "auth0-oidc", interaction: "redirect", displayName: "OIDC 登录" };
    }
    if (connection.driverKey === "supabase-jwks") {
        return { connectionKey: connection.connectionKey, provider: "supabase", interaction: "credential-request", displayName: "Supabase" };
    }
    return { connectionKey: connection.connectionKey, provider: "other", interaction: "challenge", displayName: connection.connectionKey };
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
    return !!connection && !connection.archivedAt;
}
