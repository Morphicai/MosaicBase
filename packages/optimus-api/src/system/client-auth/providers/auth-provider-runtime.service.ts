import { supabaseGoogleConfig } from "./supabase-google.provider";
import { betterAuthMethodConfig } from './better-auth-oidc.provider';
import { AuthProviderSourceService } from "../auth-provider-source.service";
import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "crypto";
import { AuthProviderBeginResult, AuthProviderConnection, AuthProviderInput, AuthProviderTransaction, NativeCredentialRequestDescriptor, AuthFormSchema, AuthChallengeSchema, ProviderVerificationRequired, assertAuthLoginMode, assertCustomUiDescriptor, assertAdapterInput, assertAdapterPublicData, serializeProviderIdentity, parseProviderIdentity, assertAuthChallengeSchema, assertAuthFormSchema, assertAuthFormValues, providerAccountIssuer, assertNoSensitiveIdentityOutput } from "@optimus/auth-provider-contract";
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
import { normalizeIssuer } from "./jwt-verifier";

export interface ProviderBeginResponse {
    transactionId: string;
    expiresAt: Date;
    mode: "redirect" | "custom-ui" | "form";
    authorizationUrl?: string;
    ui?: import("@optimus/auth-provider-contract").AuthCustomUiDescriptor;
    transactionToken?: string;
    form?: AuthFormSchema;
    challenge?: AuthChallengeSchema;
    credentialRequest?: NativeCredentialRequestDescriptor;
}

export interface ProviderCompleteResponse {
    user: Awaited<ReturnType<ClientIdentityDirectoryService["resolveOrCreate"]>> | null;
    tokens: ClientSessionTokens | null;
    completionRedirectUri: string;
    verificationRequired?: boolean;
    trialOnly?: boolean;
}

export interface PublicAuthMethodDescriptor {
    connectionKey: string;
    kind: string;
    slug: string;
    name: string;
    icon: string;
    displayOrder: number;
    ui?: import("@optimus/auth-provider-contract").AuthCustomUiDescriptor;
    mode: "redirect" | "form" | "custom-ui";
    form?: AuthFormSchema;
    challenge?: AuthChallengeSchema;
    credentialRequest?: NativeCredentialRequestDescriptor;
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
        private readonly sources: AuthProviderSourceService,
    ) {}

    async begin(realmKey: string, connectionKey?: string, operation = "signIn"): Promise<ProviderBeginResponse> {
        return this.start(realmKey, connectionKey, false, operation);
    }
    async beginTrial(realmKey: string, connectionKey: string): Promise<ProviderBeginResponse> {
        if (!connectionKey) throw new BadRequestException("Trial requires an explicit connection");
        return this.start(realmKey, connectionKey, true);
    }
    private async start(realmKey: string, connectionKey: string | undefined, trialOnly: boolean, operation = "signIn"): Promise<ProviderBeginResponse> {
        if (!["signIn", "signUp", "resetPassword"].includes(operation)) throw new BadRequestException("Unsupported auth operation");
        const realm = await this.realms.findOne({ where: { realmKey, enabled: true } });
        if (!realm) throw new NotFoundException("Auth realm not found or disabled");
        const selected = trialOnly ? await this.connections.findOne({ where: { connectionKey } }) : null;
        const binding = trialOnly && selected ? await this.bindings.findOne({ where: { realmId: realm.realmId, connectionId: selected.connectionId } })
            : await this.selectBinding(realm.realmId, connectionKey);
        if (!binding) throw new NotFoundException("Trial connection must belong to the selected Realm");
        const connection = await this.connections.findOne({ where: { connectionId: binding.connectionId, enabled: true } });
        if (!isRuntimeAvailable(connection)) throw new NotFoundException("Auth connection not found or disabled");
        const providerConnection = await this.sources.resolve(connection, { trialOnly, binding });
        const publicMethod = connection.methodKind ? await this.sources.describePublicMethod(connection, providerConnection) : null;
        if (!trialOnly && connection.methodKind && !publicMethod) throw new BadRequestException('Method has no executable public descriptor');
        if (connection.methodKind === AuthMethodKind.GOOGLE) await this.requireGoogleReady(connection);
        // TypeORM's SQLite driver returns generated IDs as numbers while the
        // MySQL bigint path and the Provider contract use strings. Normalize at
        // the runtime boundary before serializing a transaction into Cache.
        const connectionId = String(connection.connectionId);
        const driver = this.registry.get(connection.driverKey);
        if (operation !== 'signIn' && (!publicMethod?.form?.operations?.includes(operation as 'signUp' | 'resetPassword') || operation !== 'signUp' || !(driver.register || driver.invoke && publicMethod.form?.actions))) {
            throw new BadRequestException("Auth operation is not supported by this method");
        }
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
            context: { identityDomainId: String(realm.identityDomainId), configFingerprint: providerConnection.configFingerprint, bindingSessionVersion: binding.sessionVersion || 1, trialOnly, operation,
                allowedOperations: publicMethod?.form?.operations || ['signIn'] },
        };
        const result = await driver.begin(providerConnection, transaction);
        assertAuthLoginMode(result.mode);
        if (publicMethod && result.mode !== publicMethod.mode) throw new BadRequestException("Driver login mode differs from the published method");
        const ui = result.ui || publicMethod?.ui;
        if (result.mode === "custom-ui") {
            assertCustomUiDescriptor(ui);
            if (!driver.invoke) throw new BadRequestException("Custom UI requires a deployed adapter action handler");
            if (publicMethod?.ui && ui.componentKey !== publicMethod.ui.componentKey) throw new BadRequestException("Driver login component differs from the published method");
        } else {
            if (result.ui) throw new BadRequestException("Login component is only allowed for custom-ui mode");
            if (!driver.complete && !(result.mode === "form" && driver.invoke && (result.form || publicMethod?.form)?.actions)) throw new BadRequestException("Login method requires a completion handler");
        }
        const transactionToken = randomBytes(32).toString("base64url");
        transaction.context.mode = result.mode;
        transaction.context.ownerDigest = secretDigest(transactionToken);
        transaction.context = { ...(result.transactionContext || {}), ...transaction.context };
        const form = result.form || result.challenge?.form || publicMethod?.form;
        if (form) {
            assertAuthFormSchema(form);
            transaction.context.form = form;
        }
        const challengeSchema = result.challenge;
        if (challengeSchema) {
            assertAuthChallengeSchema(challengeSchema);
            if (Date.parse(challengeSchema.expiresAt) <= Date.now() || Date.parse(challengeSchema.expiresAt) > expiresAt.getTime()) throw new BadRequestException("Auth challenge expiry must be within its transaction");
            if (challengeSchema.payload?.includes(transactionId)) throw new BadRequestException("Auth challenge payload must not expose the private transaction ID");
            transaction.context.challengeSchema = challengeSchema;
        }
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
                flowType: result.mode,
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
        if (challengeSchema) {
            await this.state.putChallenge(transactionId, challengeSchema as any, this.transactionTtlSeconds);
        }
        return { transactionId, expiresAt, mode: result.mode, authorizationUrl: result.authorizationUrl, ui, transactionToken, form, challenge: challengeSchema, credentialRequest: result.credentialRequest };
    }

    async challengeStatus(transactionId: string): Promise<AuthChallengeSchema> {
        const challenge = await this.state.getChallenge<Record<string, unknown>>(transactionId) as unknown as AuthChallengeSchema | null;
        if (!challenge) throw new NotFoundException("Auth challenge not found or expired");
        if (Date.parse(challenge.expiresAt) <= Date.now() && !["confirmed", "rejected", "expired"].includes(challenge.status)) {
            const expired = { ...challenge, status: "expired" as const };
            await this.state.setChallenge(transactionId, expired as any, 60);
            return expired;
        }
        if (!["confirmed", "expired", "rejected"].includes(challenge.status)) {
            const raw = await this.state.getTransaction<Record<string, unknown>>(transactionId);
            if (!raw) throw new BadRequestException("Auth transaction is missing, expired or already consumed");
            const transaction = deserializeTransaction(raw);
            const connection = await this.connections.findOne({ where: { connectionId: transaction.connectionId, enabled: true } });
            const realm = await this.realms.findOne({ where: { realmKey: transaction.realmKey, enabled: true } });
            if (!isRuntimeAvailable(connection) || !realm || transaction.expiresAt.getTime() <= Date.now()) throw new BadRequestException("Auth challenge source is unavailable");
            const binding = await this.bindings.findOne({ where: { realmId: realm.realmId, connectionId: connection.connectionId, enabled: true } });
            if (!binding || String(realm.identityDomainId) !== transaction.context.identityDomainId || (binding.sessionVersion || 1) !== transaction.context.bindingSessionVersion) throw new BadRequestException("Auth challenge configuration changed");
            const source = await this.sources.resolve(connection, { binding });
            if (source.configFingerprint !== transaction.context.configFingerprint) throw new BadRequestException("Auth challenge configuration changed");
            const driver = this.registry.get(connection.driverKey);
            if (driver.getChallengeStatus) {
                const progress = await driver.getChallengeStatus(source, transaction);
                assertAuthChallengeSchema(progress);
                if (progress.challengeId !== challenge.challengeId || progress.kind !== challenge.kind || progress.expiresAt !== challenge.expiresAt) throw new BadRequestException("Provider returned a different challenge");
                // Only expose progress. A confirmed status is not authentication; complete still verifies proof and issues cookies.
                const next = { ...challenge, status: progress.status };
                await this.state.setChallenge(transactionId, next as any, Math.max(1, Math.ceil((transaction.expiresAt.getTime() - Date.now()) / 1000)));
                return next;
            }
        }
        return challenge;
    }

    async publicConfig(realmKey: string): Promise<{ realmKey: string; name: string; version: string; defaultConnectionKey: string | null; methods: PublicAuthMethodDescriptor[] }> {
        const discovered = await this.discoverMethods(realmKey);
        const methods = discovered.methods;
        return {
            realmKey: discovered.realm.realmKey,
            name: discovered.realm.name,
            version: createHash("sha256").update(JSON.stringify({ name: discovered.realm.name, methods, defaultConnectionKey: discovered.defaultConnectionKey })).digest("hex").slice(0, 16),
            defaultConnectionKey: discovered.defaultConnectionKey,
            methods,
        };
    }

    private async discoverMethods(realmKey: string): Promise<{ realm: AuthRealmEntity; methods: PublicAuthMethodDescriptor[]; defaultConnectionKey: string | null }> {
        const realm = await this.realms.findOne({ where: { realmKey, enabled: true } });
        if (!realm) throw new NotFoundException("Auth realm not found or disabled");
        const bindings = await this.bindings.find({ where: { realmId: realm.realmId, enabled: true }, order: { displayOrder: "ASC" } as any });
        const methods: PublicAuthMethodDescriptor[] = [];
        let defaultConnectionKey: string | null = null;
        for (const binding of bindings) {
            if (!binding.enabled) continue;
            const connection = await this.connections.findOne({ where: { connectionId: binding.connectionId, enabled: true } });
            if (!isRuntimeAvailable(connection) || connection.resourceKind === AuthConnectionResourceKind.TEST || !this.registry.has(connection.driverKey)) continue;
            let source: import("@optimus/auth-provider-contract").AuthProviderConnection;
            try { source = await this.sources.resolve(connection, { binding }); }
            catch (error) { if (error instanceof BadRequestException || error instanceof NotFoundException) continue; throw error; }
            if (connection.methodKind === AuthMethodKind.GOOGLE && !await this.googleReady(connection, source)) continue;
            const provided = await this.sources.describePublicMethod(connection, source);
            const descriptor = provided ? { ...provided, connectionKey: connection.connectionKey, displayOrder: binding.displayOrder } : null;
            if (descriptor) {
                const displayName = binding.bindingConfig?.displayName;
                if (typeof displayName === "string" && displayName.trim() && displayName.length <= 100) descriptor.name = displayName;
                methods.push(descriptor);
                if (binding.isDefault) defaultConnectionKey = descriptor.connectionKey;
            }
        }
        methods.sort((a, b) => a.displayOrder - b.displayOrder || a.connectionKey.localeCompare(b.connectionKey));
        return { realm, methods, defaultConnectionKey };
    }

    async completeByProviderState(state: string, input: AuthProviderInput): Promise<ProviderCompleteResponse> {
        const transactionId = await this.state.consumeProviderState(state);
        if (!transactionId) throw new BadRequestException("Auth callback state is missing, expired or already consumed");
        return this.complete(transactionId, { ...input, state });
    }

    async invoke(transactionId: string, action: string, values: unknown, transactionToken: string): Promise<{ data: Record<string, unknown>; form?: AuthFormSchema; challenge?: AuthChallengeSchema; completionTicket?: string }> {
        if (!/^[a-z][a-z0-9._:-]{0,63}$/.test(action)) throw new BadRequestException("Invalid adapter action");
        try { assertAdapterInput(values); } catch { throw new BadRequestException("Invalid adapter input"); }
        const transaction = await this.readOwnedTransaction(transactionId, transactionToken);
        const ttl = remainingTtl(transaction);
        if (!await this.state.claimTransaction(transactionId, ttl)) throw new ConflictException("Auth transaction is busy");
        try {
            const current = await this.readOwnedTransaction(transactionId, transactionToken);
            if (current.context.readyTicketDigest) throw new BadRequestException("Authentication is ready for completion");
            if (await this.state.incrementRateLimit("adapter:" + transactionId, this.transactionTtlSeconds) > 60) throw new BadRequestException("Adapter action limit reached");
            const actionForm = current.context.form as AuthFormSchema | undefined;
            if (current.context.mode === "form" && actionForm?.actions) {
                const declared = actionForm.actions.find(item => item.key === action);
                if (!declared) throw new BadRequestException("Action is not declared by the current form");
                if (declared.availableAt && Date.parse(declared.availableAt) > Date.now()) throw new HttpException("Please wait before sending another request", 429);
                const fields = declared.fieldIds ? actionForm.fields.filter(field => declared.fieldIds!.includes(field.id)) : actionForm.fields;
                try { assertAuthFormValues(values, { version: 1, fields }); } catch { throw new BadRequestException("Auth form values are invalid"); }
            }
            const source = await this.actionSource(current);
            const driver = this.registry.get(current.driverKey);
            if (!driver.invoke) throw new BadRequestException("Adapter actions are unavailable");
            let result: import("@optimus/auth-provider-contract").AuthAdapterActionResult;
            try { result = await driver.invoke(source, current, action, values); }
            catch (error) {
                if (error instanceof HttpException && error.getStatus() === 429) throw new HttpException("Authentication adapter request limit reached", 429);
                throw new BadRequestException("Authentication adapter rejected the action");
            }
            const data = result.data || {};
            try { assertAdapterPublicData(data); if (result.state) assertAdapterInput(result.state); }
            catch { throw new BadRequestException("Adapter returned unsafe UI data"); }
            // Recheck before storing a proof or publishing data from an asynchronous supplier call.
            await this.actionSource(current);
            if (result.form) { assertAuthFormSchema(result.form); current.context.form = result.form; }
            if (result.challenge) {
                assertAuthChallengeSchema(result.challenge);
                if (Date.parse(result.challenge.expiresAt) <= Date.now() || Date.parse(result.challenge.expiresAt) > current.expiresAt.getTime() || result.challenge.payload?.includes(transactionId)) throw new BadRequestException("Adapter returned an invalid challenge");
                current.context.challengeSchema = result.challenge;
                await this.state.setChallenge(transactionId, result.challenge as any, remainingTtl(current));
            }
            if (result.state) current.context.adapterState = result.state;
            let completionTicket: string | undefined;
            if (result.identity) {
                assertNoSensitiveIdentityOutput(result.identity);
                if (result.identity.connectionId !== current.connectionId) throw new BadRequestException("Provider returned an unexpected connection");
                const identity = serializeProviderIdentity(result.identity);
                completionTicket = randomBytes(32).toString("base64url");
                const digest = secretDigest(completionTicket);
                if (!await this.state.putCompletion(digest, { transactionId, identity }, Math.min(60, remainingTtl(current)))) throw new ServiceUnavailableException("Authentication completion could not be prepared");
                current.context.readyTicketDigest = digest;
            }
            await this.state.updateTransaction(transactionId, serializeTransaction(current), remainingTtl(current));
            return { data, ...(result.form ? { form: result.form } : {}), ...(result.challenge ? { challenge: result.challenge } : {}), ...(completionTicket ? { completionTicket } : {}) };
        } finally { await this.state.releaseTransaction(transactionId); }
    }

    async cancel(transactionId: string, transactionToken: string): Promise<{ cancelled: true }> {
        const transaction = await this.readOwnedTransaction(transactionId, transactionToken);
        if (!await this.state.claimTransaction(transactionId, remainingTtl(transaction))) throw new ConflictException("Auth transaction is busy");
        try {
            const current = await this.readOwnedTransaction(transactionId, transactionToken);
            await this.state.consumeTransaction(transactionId);
            const providerState = stringValue(current.context.state);
            if (providerState) await this.state.discardProviderState(providerState);
            if (current.context.readyTicketDigest) await this.state.discardCompletion(String(current.context.readyTicketDigest));
            await this.state.discardChallenge(transactionId);
            await this.markTransaction(transactionId, AuthTransactionStatus.FAILED);
            return { cancelled: true };
        } finally { await this.state.releaseTransaction(transactionId); }
    }

    private async readOwnedTransaction(transactionId: string, transactionToken: unknown): Promise<AuthProviderTransaction> {
        const raw = await this.state.getTransaction<Record<string, unknown>>(transactionId);
        if (!raw) throw new BadRequestException("Auth transaction is missing, expired or already consumed");
        const transaction = deserializeTransaction(raw);
        if (transaction.expiresAt.getTime() <= Date.now()) throw new BadRequestException("Auth transaction is expired");
        if (typeof transactionToken !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(transactionToken) ||
            typeof transaction.context.ownerDigest !== "string" || !/^[a-f0-9]{64}$/.test(transaction.context.ownerDigest) || !timingSafeEqual(Buffer.from(secretDigest(transactionToken)), Buffer.from(transaction.context.ownerDigest))) {
            throw new ForbiddenException("Auth transaction belongs to another initiator");
        }
        return transaction;
    }

    private async actionSource(transaction: AuthProviderTransaction): Promise<AuthProviderConnection> {
        if (transaction.expiresAt.getTime() <= Date.now()) throw new BadRequestException("Auth transaction is expired");
        const realm = await this.realms.findOne({ where: { realmKey: transaction.realmKey, enabled: true } });
        const connection = await this.connections.findOne({ where: { connectionId: transaction.connectionId, enabled: true } });
        if (!realm || !isRuntimeAvailable(connection) || connection.driverKey !== transaction.driverKey) throw new BadRequestException("Auth transaction source is unavailable");
        const binding = await this.bindings.findOne({ where: { realmId: realm.realmId, connectionId: connection.connectionId, ...(transaction.context.trialOnly === true ? {} : { enabled: true }) } });
        if (!binding) throw new BadRequestException("Auth transaction Connection is no longer bound");
        const source = await this.sources.resolve(connection, { trialOnly: transaction.context.trialOnly === true, binding });
        if (transaction.context.identityDomainId !== String(realm.identityDomainId) || transaction.context.bindingSessionVersion !== (binding.sessionVersion || 1) || transaction.context.configFingerprint !== source.configFingerprint) throw new BadRequestException("Auth transaction configuration changed");
        return source;
    }

    async complete(transactionId: string, input: AuthProviderInput, sourceIp?: string): Promise<ProviderCompleteResponse> {
        const raw = await this.state.getTransaction<Record<string, unknown>>(transactionId);
        if (!raw) throw new BadRequestException("Auth transaction is missing, expired or already consumed");
        const transaction = deserializeTransaction(raw);
        if (input.completionTicket !== undefined) {
            await this.readOwnedTransaction(transactionId, input.transactionToken);
            if (typeof input.completionTicket !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(input.completionTicket) || secretDigest(input.completionTicket) !== transaction.context.readyTicketDigest) throw new BadRequestException("Invalid authentication completion ticket");
        } else if (transaction.context.mode === "custom-ui" || transaction.context.readyTicketDigest || !this.registry.get(transaction.driverKey).complete) throw new BadRequestException("Authentication requires a verified completion ticket");
        if (!await this.state.claimTransaction(transactionId, remainingTtl(transaction))) throw new ConflictException("Auth transaction is busy");
        try { await this.actionSource(transaction); return await this.completeTransaction(transactionId, input, sourceIp); }
        finally { await this.state.releaseTransaction(transactionId); }
    }

    private async completeTransaction(transactionId: string, input: AuthProviderInput, sourceIp?: string): Promise<ProviderCompleteResponse> {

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
        if (transaction.context.identityDomainId !== String(realm.identityDomainId)) {
            throw new BadRequestException("Auth transaction configuration changed");
        }
        const binding = await this.bindings.findOne({ where: { realmId: realm.realmId, connectionId: connection.connectionId, ...(transaction.context.trialOnly === true ? {} : { enabled: true }) } });
        if (!binding) throw new BadRequestException("Auth transaction Connection is no longer bound");
        if (transaction.context.bindingSessionVersion !== (binding.sessionVersion || 1) ||
            transaction.context.configFingerprint !== (await this.sources.resolve(connection, { trialOnly: transaction.context.trialOnly === true, binding })).configFingerprint) {
            throw new BadRequestException("Auth transaction configuration changed");
        }
        if (connection.methodKind === AuthMethodKind.GOOGLE) await this.requireGoogleReady(connection);
        const driver = this.registry.get(connection.driverKey);
        try {
            const providerConnection = await this.sources.resolve(connection, { trialOnly: transaction.context.trialOnly === true, binding });
            if (transaction.context.challengeSchema) {
                const challenge = await this.state.getChallenge<Record<string, unknown>>(transactionId) as unknown as AuthChallengeSchema | null;
                if (!challenge || Date.parse(challenge.expiresAt) <= Date.now() || ["expired", "rejected"].includes(challenge.status)) throw new BadRequestException("Auth challenge is expired or rejected");
            }
            const form = transaction.context.form;
            if (form && !input.completionTicket) {
                assertAuthFormSchema(form);
                try { assertAuthFormValues(input.values, form); }
                catch { throw new BadRequestException('Auth form values are invalid'); }
            }
            const providerInput = input.values !== undefined ? input.values as Record<string, unknown> : { ...input };
            const accessTokenCompleter = driver.completeAccessToken;
            const receipt = input.completionTicket ? await this.state.consumeCompletion<Record<string, unknown>>(String(transaction.context.readyTicketDigest)) : null;
            if (input.completionTicket && (!receipt || receipt.transactionId !== transactionId)) throw new BadRequestException("Authentication completion ticket is expired or consumed");
            const completed = receipt ? parseProviderIdentity(receipt.identity, transaction.connectionId) : transaction.context.operation === "signUp" && typeof driver.register === "function"
                ? await driver.register(providerConnection, transaction, providerInput)
                : providerInput.accessToken && typeof accessTokenCompleter === "function"
                    ? await accessTokenCompleter.call(driver, providerConnection, transaction, providerInput)
                    : await driver.complete!(providerConnection, transaction, providerInput);
            if (isProviderVerificationRequired(completed)) {
                await this.markTransaction(transactionId, AuthTransactionStatus.CONSUMED);
                return { verificationRequired: true, user: null, tokens: null, completionRedirectUri: resolveCompletionRedirect(realm) };
            }
            const identity = completed;
            const [currentSource, currentRealm, currentBinding] = await Promise.all([
                this.connections.findOne({ where: { connectionId: transaction.connectionId, enabled: true } }),
                this.realms.findOne({ where: { realmKey: transaction.realmKey, enabled: true } }),
                this.bindings.findOne({ where: { realmId: realm.realmId, connectionId: connection.connectionId, ...(transaction.context.trialOnly === true ? {} : { enabled: true }) } }),
            ]);
            if (!isRuntimeAvailable(currentSource) || !currentRealm || !currentBinding ||
                (await this.sources.resolve(currentSource, { trialOnly: transaction.context.trialOnly === true, binding: currentBinding })).configFingerprint !== transaction.context.configFingerprint ||
                String(currentRealm.identityDomainId) !== transaction.context.identityDomainId ||
                (currentBinding.sessionVersion || 1) !== transaction.context.bindingSessionVersion) {
                throw new BadRequestException("Auth transaction configuration changed during authentication");
            }
            assertNoSensitiveIdentityOutput(identity);
            const connectionId = String(connection.connectionId);
            if (identity.connectionId !== connectionId) throw new BadRequestException("Provider returned an unexpected connection");
            const auth0Subject = providerConnection.publicConfig?.connection === "google-oauth2" && typeof providerConnection.publicConfig?.issuer === "string" &&
                identity.issuer === normalizeIssuer(providerConnection.publicConfig.issuer) ? auth0GoogleSubject(identity.subject) : null;
            if (identity.canonicalIdentity && !(
                ["generic-oidc", "supabase-google"].includes(connection.driverKey) && connection.methodKind === AuthMethodKind.GOOGLE &&
                identity.canonicalIdentity.issuer === GOOGLE_ISSUER && (
                    identity.issuer === GOOGLE_ISSUER && identity.canonicalIdentity.subject === identity.subject && identity.canonicalIdentity.proof === "google-id-token" ||
                    auth0Subject && identity.canonicalIdentity.subject === auth0Subject && identity.canonicalIdentity.proof === "trusted-upstream-google" ||
                    connection.driverKey === "supabase-google" && identity.evidence.protocol === "supabase-google-pkce" && identity.canonicalIdentity.proof === "supabase-google-userinfo"
                )
            )) throw new BadRequestException("Provider returned an untrusted canonical identity");
            if (identity.verifiedEmail && !(
                (connection.driverKey === "generic-oidc" || connection.driverKey === "supabase-google") && connection.methodKind === AuthMethodKind.GOOGLE &&
                identity.verifiedEmail.value === identity.profile?.email && identity.profile?.emailVerified === true &&
                identity.verifiedEmail.upstreamIssuer === identity.issuer && identity.verifiedEmail.upstreamSubject === identity.subject && (
                    identity.issuer === GOOGLE_ISSUER && identity.verifiedEmail.source === "google-id-token" &&
                    identity.verifiedEmail.method === "oidc-email-verified" && identity.verifiedEmail.evidenceRef === "verified-google-id-token" &&
                    identity.canonicalIdentity?.subject === identity.subject ||
                    auth0Subject && identity.verifiedEmail.source === "auth0-google-social" &&
                    identity.verifiedEmail.method === "auth0-social-email-verified" && identity.verifiedEmail.evidenceRef === "verified-auth0-id-token" &&
                    identity.canonicalIdentity?.subject === auth0Subject ||
                    connection.driverKey === "supabase-google" && identity.evidence.protocol === "supabase-google-pkce" && identity.verifiedEmail.source === "supabase-google-social" &&
                    identity.verifiedEmail.method === "supabase-google-userinfo" && identity.verifiedEmail.evidenceRef === "verified-supabase-google-pkce" &&
                    identity.canonicalIdentity?.proof === "supabase-google-userinfo"
                )
            )) throw new BadRequestException("Provider returned an untrusted email proof");
            if (identity.verifiedPhone && !(connection.driverKey === "supabase-phone-otp" && connection.methodKind === "phone" &&
                identity.evidence.protocol === "supabase-phone-otp" && identity.profile?.phoneVerified === true && identity.verifiedPhone.value === identity.profile?.phone &&
                identity.verifiedPhone.source === "supabase-phone-otp" && identity.verifiedPhone.method === "sms-otp" && identity.verifiedPhone.evidenceRef === "verified-supabase-sms-otp" &&
                identity.verifiedPhone.upstreamIssuer === identity.issuer && identity.verifiedPhone.upstreamSubject === identity.subject)) throw new BadRequestException("Provider returned an untrusted phone proof");
            await this.sources.recordSuccessfulAuth(connection, providerConnection.configFingerprint);
            if (transaction.context.trialOnly === true) {
                await this.markTransaction(transactionId, AuthTransactionStatus.CONSUMED);
                return { trialOnly: true, user: null, tokens: null, completionRedirectUri: "/" };
            }
            if (connection.sessionPolicy?.requireProviderLease && !identity.expiresAt) throw new BadRequestException("Provider lease is required by this path");
            const verifiedIdentity: VerifiedClientIdentity = {
                identityDomainId: realm.identityDomainId,
                connectionId,
                issuer: identity.issuer,
                subject: identity.subject,
                authenticatedAt: identity.authenticatedAt,
                registerSource: connection.driverKey,
                canonicalIdentity: identity.canonicalIdentity,
                providerAccountIdentity: admittedProviderAccount(providerConnection, String(realm.identityDomainId), identity),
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
            const tokens = await this.sessions.issueFor(user, realm, connectionId, connection.driverKey, connection.sessionPolicy?.requireProviderLease ? identity.expiresAt : undefined, identity.authenticatedAt);
            await this.markTransaction(transactionId, AuthTransactionStatus.CONSUMED);
            if (transaction.context.challengeSchema) await this.state.setChallenge(transactionId, { ...(transaction.context.challengeSchema as AuthChallengeSchema), status: "confirmed" }, 60);
            return { user, tokens, completionRedirectUri: resolveCompletionRedirect(realm) };
        } catch (error) {
            await this.markTransaction(transactionId, pendingLinkId(error) ? AuthTransactionStatus.CONSUMED : AuthTransactionStatus.FAILED);
            if (transaction.context.challengeSchema) await this.state.setChallenge(transactionId, { ...(transaction.context.challengeSchema as AuthChallengeSchema), status: "rejected" }, 60);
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
        if (!isRuntimeAvailable(oldConnection) || !oldConnection.methodKind || !this.registry.has(oldConnection.driverKey)) {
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

    private async toProviderConnection(row: AuthConnectionEntity) {
        return this.sources.resolve(row, { trialOnly: true });
    }

    private async googleReady(row: AuthConnectionEntity, source?: import("@optimus/auth-provider-contract").AuthProviderConnection): Promise<boolean> {
        try { await this.requireGoogleReady(row, source); return true; }
        catch (error) {
            if (error instanceof BadRequestException || error instanceof NotFoundException) return false;
            throw error;
        }
    }

    private async requireGoogleReady(row: AuthConnectionEntity, resolved?: import("@optimus/auth-provider-contract").AuthProviderConnection): Promise<void> {
        if (row.driverKey === 'better-auth-oidc') {
            const source = resolved || await this.toProviderConnection(row); betterAuthMethodConfig(source);
            if (!source.secrets?.clientSecret) throw new BadRequestException('Better Auth Client Secret is unavailable');
            return;
        }
        if (row.driverKey === "supabase-google") {
            const source = resolved || await this.toProviderConnection(row); supabaseGoogleConfig(source.publicConfig);
            if (!source.secrets?.clientKey) throw new BadRequestException("Supabase public client key unavailable");
            return;
        }
        if (row.driverKey !== "generic-oidc" || !this.registry.has(row.driverKey)) throw new BadRequestException("Google Connection is not ready");
        const source = resolved || await this.toProviderConnection(row);
        assertGoogleMethodConfig(source.publicConfig);
        const secret = source.secrets || {};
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

function serializePendingLink(identity: VerifiedClientIdentity): Record<string, unknown> {
    return {
        createdAt: new Date().toISOString(),
        identity: {
            identityDomainId: String(identity.identityDomainId), connectionId: String(identity.connectionId),
            issuer: identity.issuer, subject: identity.subject,
            authenticatedAt: identity.authenticatedAt.toISOString(), registerSource: identity.registerSource,
            canonicalIdentity: identity.canonicalIdentity,
            providerAccountIdentity: identity.providerAccountIdentity,
            verifiedPhone: identity.verifiedPhone ? { ...identity.verifiedPhone, observedAt: identity.verifiedPhone.observedAt.toISOString() } : undefined,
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
    const phone = value.verifiedPhone && typeof value.verifiedPhone === "object" ? value.verifiedPhone as Record<string, unknown> : null;
    const phoneObservedAt = phone && typeof phone.observedAt === "string" ? new Date(phone.observedAt) : null;
    if (phone && (!phoneObservedAt || !Number.isFinite(phoneObservedAt.getTime()))) return null;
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
            providerAccountIdentity: value.providerAccountIdentity as VerifiedClientIdentity["providerAccountIdentity"],
            verifiedPhone: phone ? { ...phone, observedAt: phoneObservedAt } as NonNullable<VerifiedClientIdentity["verifiedPhone"]> : undefined,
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

function isProviderVerificationRequired(value: unknown): value is ProviderVerificationRequired {
    return !!value && typeof value === "object" && (value as any).verificationRequired === true && typeof (value as any).provider === "string";
}

/** Archived records may remain referentially intact but can never authenticate. */
function isRuntimeAvailable(connection: AuthConnectionEntity | null): connection is AuthConnectionEntity {
    return !!connection && connection.enabled === true && !connection.archivedAt;
}

function admittedProviderAccount(connection: import("@optimus/auth-provider-contract").AuthProviderConnection, domainId: string,
    identity: import("@optimus/auth-provider-contract").VerifiedExternalIdentity): VerifiedClientIdentity["providerAccountIdentity"] {
    const protocols = { "generic-oidc": "oidc-authorization-code", "better-auth-oidc": "oidc-authorization-code", "supabase-jwks": "supabase-jwks", "supabase-google": "supabase-google-pkce", "supabase-social": "supabase-social-pkce", "supabase-password": "supabase-password", "supabase-phone-otp": "supabase-phone-otp", "remote-provider": "remote-credential-jws" };
    const issuer = connection.publicConfig?.issuer;
    if (!connection.integrationId || protocols[connection.driverKey] !== identity.evidence.protocol ||
        typeof issuer !== "string" || normalizeIssuer(issuer) !== normalizeIssuer(identity.issuer)) return undefined;
    return { issuer: providerAccountIssuer(String(connection.integrationId), domainId), subject: identity.subject, proof: "provider-account" };
}

function secretDigest(value: string): string { return createHash("sha256").update(value).digest("hex"); }
function remainingTtl(transaction: AuthProviderTransaction): number { return Math.max(1, Math.ceil((transaction.expiresAt.getTime() - Date.now()) / 1000)); }
