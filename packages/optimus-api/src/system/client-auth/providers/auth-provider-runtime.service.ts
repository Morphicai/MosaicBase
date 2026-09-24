import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { randomUUID } from "crypto";
import { AuthProviderConnection, AuthProviderInput, AuthProviderTransaction } from "@optimus/auth-provider-contract";
import { Repository } from "typeorm";
import { AuthCredentialService } from "../auth-credential.service";
import { AuthStateStoreService } from "../auth-state-store.service";
import { ClientIdentityDirectoryService } from "../client-identity-directory.service";
import { ClientSessionService, ClientSessionTokens } from "../client-session.service";
import { AuthConnectionEntity } from "../entities/auth-connection.entity";
import { AuthRealmConnectionEntity } from "../entities/auth-realm-connection.entity";
import { AuthRealmEntity } from "../entities/auth-realm.entity";
import { AuthTransactionEntity, AuthTransactionStatus } from "../entities/auth-transaction.entity";
import { AuthProviderRegistry } from "./auth-provider-registry.service";

export interface ProviderBeginResponse {
    transactionId: string;
    expiresAt: Date;
    kind: "redirect" | "challenge" | "credential-request";
    authorizationUrl?: string;
    challenge?: Record<string, unknown>;
}

export interface ProviderCompleteResponse {
    user: unknown;
    tokens: ClientSessionTokens;
    completionRedirectUri: string;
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
        if (!connection) throw new NotFoundException("Auth connection not found or disabled");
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
            context: {},
        };
        const result = await driver.begin(await this.toProviderConnection(connection), transaction);
        transaction.context = result.transactionContext || {};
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

    async completeByProviderState(state: string, input: AuthProviderInput): Promise<ProviderCompleteResponse> {
        const transactionId = await this.state.consumeProviderState(state);
        if (!transactionId) throw new BadRequestException("Auth callback state is missing, expired or already consumed");
        return this.complete(transactionId, { ...input, state });
    }

    async complete(transactionId: string, input: AuthProviderInput): Promise<ProviderCompleteResponse> {
        const raw = await this.state.consumeTransaction<Record<string, unknown>>(transactionId);
        if (!raw) throw new BadRequestException("Auth transaction is missing, expired or already consumed");
        const transaction = deserializeTransaction(raw);
        const providerState = stringValue(transaction.context.state);
        if (providerState) await this.state.discardProviderState(providerState);
        if (transaction.expiresAt.getTime() <= Date.now()) {
            await this.markTransaction(transactionId, AuthTransactionStatus.EXPIRED);
            throw new BadRequestException("Auth transaction is expired");
        }
        const realm = await this.realms.findOne({ where: { realmKey: transaction.realmKey, enabled: true } });
        const connection = await this.connections.findOne({ where: { connectionId: transaction.connectionId, enabled: true } });
        if (!realm || !connection || connection.driverKey !== transaction.driverKey) throw new BadRequestException("Auth transaction source is unavailable");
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
            const connection = await this.connections.findOne({ where: { connectionKey, enabled: true } });
            if (!connection) throw new NotFoundException("Auth connection not found or disabled");
            const binding = await this.bindings.findOne({ where: { realmId, connectionId: connection.connectionId, enabled: true } });
            if (!binding) throw new BadRequestException("Auth connection is not enabled for this realm");
            return binding;
        }
        const bindings = await this.bindings.find({ where: { realmId, enabled: true }, order: { displayOrder: "ASC" } as any });
        if (bindings.length !== 1 && !bindings.some((binding) => binding.isDefault)) throw new BadRequestException("Auth realm requires an explicit connection");
        return bindings.find((binding) => binding.isDefault) || bindings[0];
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
