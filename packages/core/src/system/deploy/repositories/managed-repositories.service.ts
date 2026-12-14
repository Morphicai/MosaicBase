import { BadGatewayException, BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { createHash, randomUUID } from "node:crypto";
import { EntityManager, In, Not, Repository as Store } from "typeorm";
import { canonicalRepositoryBaseUrl, createRepositoryProvider, RepositoryProviderError } from "@mosaic-base/repository-provider";
import type { ProviderConnection, ProviderNamespace, Repository, RepositoryProvider, RepositoryProviderKind } from "@mosaic-base/repository-provider";
import { UserType } from "../../../shared/enums/user.enum";
import { OperationLogService } from "../../../shared/services/operation-log.service";
import { SecretsService } from "../../secrets/secrets.service";
import { CodeSourceEntity } from "../entities/code-source.entity";
import { DeployableAppEntity } from "../entities/deployable-app.entity";
import { deploymentWriteLock } from "../apps/deployable-app-lock";
import { databaseTransaction } from "../../../shared/database/transaction";
import { isRepositoryConnectionRevoked, ManagedRepositoryEntity, RepositoryConnectionEntity, RepositoryCreateReceiptEntity, RepositoryGrantEntity, RepositoryGrantState } from "./storage.entity";
import { GitHubAppFlowEntity, isGitHubAppArchived } from "./github-app.entity";
import { SecretEnrollmentService } from "../onboarding/secret-enrollment.service";
import { OnboardingError } from "../onboarding/onboarding-flow.service";
import { verifyTokenRepositoryDiscovery } from "../onboarding/token-repository-onboarding.adapter";
import { OnboardingFlowEntity } from "../onboarding/onboarding.entity";
import { REMOTE_ENDPOINT_POLICY, RemoteEndpointPolicy } from "../onboarding/remote-endpoint-policy";
import { GitHubAppsService } from "./github-app.service";
import { sameRepositoryNamespace } from "./namespace-identity";

export const REPOSITORY_PROVIDER_FACTORY = Symbol("REPOSITORY_PROVIDER_FACTORY");
export interface RepositoryActor { id: string; type?: UserType }
const NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;
const REF = /^[1-9][0-9]{0,19}$/;
const ACTOR_ID = /^[a-zA-Z0-9_-]{1,64}$/;
const REQUEST_ID = /^[a-zA-Z0-9_-]{1,64}$/;
const isUnique = (e: any) => ["23505", "ER_DUP_ENTRY", "SQLITE_CONSTRAINT_UNIQUE", "SQLITE_CONSTRAINT_PRIMARYKEY"].includes(e?.driverError?.code ?? e?.code);
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const defaultEnvironment = "default";

type CreateConnection = { name: string; provider: RepositoryProviderKind; baseUrl: string; credentialToken: string; namespaces: string[]; operatorIds?: string[] };
type CreateRepository = { namespaceId: string; name: string; description?: string; requestId: string };

export function repositoryHandoff(connection: Pick<RepositoryConnectionEntity, "id" | "provider" | "instanceId">,
    remote: Pick<Repository, "id" | "path" | "namespace" | "defaultBranch">) {
    return { connectionId: connection.id, provider: connection.provider, instanceId: connection.instanceId,
        remoteId: remote.id, namespaceId: remote.namespace.id, namespacePath: remote.namespace.path,
        repositoryPath: remote.path, defaultBranch: remote.defaultBranch };
}

/** A revocation that could not be persisted. It is neither a supplier verdict nor a domain failure and must propagate. */
class ConnectionCheckWriteError extends Error {
    constructor(readonly cause: unknown) { super("REPO_CONNECTION_CHECK_UNAVAILABLE"); this.name = "ConnectionCheckWriteError"; }
}

export function mapRepositoryProviderError(error: unknown): never {
    if (!(error instanceof RepositoryProviderError)) throw error;
    switch (error.code) {
        case "INVALID_INPUT": case "REMOTE_REJECTED": throw new BadRequestException(error.code);
        case "AUTHENTICATION_FAILED": case "INSTALLATION_SUSPENDED": case "FORBIDDEN": throw new ForbiddenException(error.code);
        case "NOT_ACCESSIBLE": throw new NotFoundException(error.code);
        case "CONFLICT": throw new ConflictException(error.code);
        case "RATE_LIMITED": throw new ServiceUnavailableException({ message: error.code, retryAfter: error.retryAfter });
        case "REMOTE_UNAVAILABLE": throw new ServiceUnavailableException(error.code);
        default: throw new BadGatewayException(error.code);
    }
}

@Injectable()
export class ManagedRepositoriesService {
    constructor(
        @InjectRepository(RepositoryConnectionEntity) private readonly connections: Store<RepositoryConnectionEntity>,
        @InjectRepository(ManagedRepositoryEntity) private readonly repositories: Store<ManagedRepositoryEntity>,
        @InjectRepository(RepositoryCreateReceiptEntity) private readonly receipts: Store<RepositoryCreateReceiptEntity>,
        @InjectRepository(RepositoryGrantEntity) private readonly grants: Store<RepositoryGrantEntity>,
        @InjectRepository(GitHubAppFlowEntity) private readonly githubApps: Store<GitHubAppFlowEntity>,
        private readonly secrets: SecretsService,
        private readonly logs: OperationLogService,
        @Inject(REPOSITORY_PROVIDER_FACTORY) private readonly factory: typeof createRepositoryProvider,
        private readonly githubManager: GitHubAppsService,
        private readonly enrollment: SecretEnrollmentService,
        @Inject(REMOTE_ENDPOINT_POLICY) private readonly endpointPolicy: RemoteEndpointPolicy,
    ) {}

    async listConnections(actor: RepositoryActor) {
        return (await this.visibleConnections(actor)).map(row => this.connectionView(actor, row));
    }

    async createConnection(actor: RepositoryActor, input: CreateConnection) {
        this.assertAdmin(actor);
        if (!NAME.test(input.name) || (input.provider !== "gitea" && input.provider !== "gitlab"))
            throw new BadRequestException("INVALID_REPO_CONNECTION");
        const baseUrl = await this.remote(() => canonicalRepositoryBaseUrl(input.baseUrl));
        if (baseUrl.length > 255) throw new BadRequestException("INVALID_REPO_CONNECTION");
        const operators = this.operatorIds(input.operatorIds ?? []);
        if (!input.namespaces.length || input.namespaces.length > 32 || input.namespaces.some(p => !p || p.length > 255))
            throw new BadRequestException("INVALID_REPO_NAMESPACES");
        if (await this.connections.findOne({ name: input.name })) throw new ConflictException("REPO_CONNECTION_NAME_TAKEN");

        const provider = this.candidate(input.provider, baseUrl, input.credentialToken);
        const identity = await this.remote(() => provider.inspectConnection());
        const namespaces: ProviderNamespace[] = [];
        for (const path of [...new Set(input.namespaces)]) {
            const ns = await this.remote(() => provider.getNamespace({ path }));
            if (!namespaces.some(row => row.id === ns.id)) namespaces.push(ns);
        }
        const id = randomUUID();
        const instanceId = randomUUID();
        const persistedNamespaces = namespaces.map(namespace => this.persistedNamespace(instanceId, namespace));
        const credentialRef = "repo-connections/TOKEN_" + id.replace(/-/g, "").toUpperCase();
        await this.secrets.writeInternal(credentialRef, defaultEnvironment, input.credentialToken, "repo-connection-create:" + id,
            undefined, { type: "repo-provider", id });
        const row = this.connections.create({ id, name: input.name, provider: input.provider, baseUrl,
            instanceKey: digest(input.provider + "\n" + baseUrl + "\n" + identity.id), instanceId, authMode: "access-token", credentialRef,
            namespaces: persistedNamespaces, operators,
            identityId: identity.id, identityName: identity.username, enabled: true, lastCheckedAt: new Date(), lastCheckCode: "IDENTITY_VERIFIED", createdBy: actor.id });
        try { await this.connections.insert(row); }
        catch (e) { if (isUnique(e)) throw new ConflictException("REPO_CONNECTION_NAME_TAKEN"); throw e; }
        await this.audit(actor, "connection-created", { connectionId: id });
        return this.connectionView(actor, row);
    }

    async updateConnection(actor: RepositoryActor, id: string, input: { enabled?: boolean; operatorIds?: string[]; credentialToken?: string; namespaces?: string[] }) {
        this.assertAdmin(actor);
        const row = await this.requireConnection(actor, id, true);
        if (row.provider === "github") {
            if (input.credentialToken !== undefined) throw new BadRequestException("GITHUB_APP_CREDENTIAL_ROTATION_UNSUPPORTED");
            // The GitHub App installation decides the organization scope on GitHub; Mosaic only observes it.
            if (input.namespaces !== undefined) throw new BadRequestException("GITHUB_APP_NAMESPACE_CHANGE_UNSUPPORTED");
            const operators = input.operatorIds === undefined ? undefined : this.operatorIds(input.operatorIds);
            let current: RepositoryConnectionEntity;
            if (input.enabled === true) {
                current = await this.githubManager.recover(actor, id, operators);
            } else {
                const fields = { ...(operators === undefined ? {} : { operators }),
                    ...(input.enabled === false ? { enabled: false } : {}) };
                if (Object.keys(fields).length) await this.connections.update(id, fields);
                current = await this.requireConnection(actor, id, true);
            }
            await this.audit(actor, "connection-updated", { connectionId: id });
            return this.connectionView(actor, current);
        }
        // A plain configuration edit touches only the submitted fields: it can never restore a stale check state.
        const fields: Partial<RepositoryConnectionEntity> = {};
        if (input.operatorIds !== undefined) fields.operators = this.operatorIds(input.operatorIds);
        if (input.enabled !== undefined) fields.enabled = input.enabled;
        // A credential rotation or a scope change re-verifies the remote before anything is written.
        const rotates = input.credentialToken !== undefined;
        if (rotates || input.namespaces !== undefined) {
            const flow = await this.connectionOwner(row.id);
            const candidate = rotates
                ? this.candidate(row.provider, row.baseUrl, input.credentialToken!, flow ? this.endpointPolicy.fetch : undefined)
                : await this.provider(row, false, undefined, flow ?? null);
            const scoped = input.namespaces === undefined ? row
                : { ...row, namespaces: await this.requestedNamespaces(row, candidate, input.namespaces) };
            if (rotates) {
                const identity = await this.remote(() => candidate.inspectConnection());
                if (identity.id !== row.identityId) throw new ConflictException("REPO_CONNECTION_IDENTITY_CHANGED");
                Object.assign(fields, { credentialRef: "repo-connections/TOKEN_" + randomUUID().replace(/-/g, "").toUpperCase(),
                    lastCheckedAt: new Date(), lastCheckCode: "IDENTITY_VERIFIED", identityName: identity.username });
            }
            if (scoped !== row) fields.namespaces = scoped.namespaces;
            await this.checkConnectionNamespaces(scoped, candidate, flow);
            if (rotates) {
                const credentialRef = fields.credentialRef!;
                // Every rotation switches to a fresh immutable reference, so a verdict that arrives late for the
                // previous credential no longer matches this connection.
                const token = input.credentialToken!;
                await databaseTransaction(this.connections.manager, async manager => {
                    const rotated = await manager.getRepository(RepositoryConnectionEntity).update({ id, credentialRef: row.credentialRef }, fields);
                    if (!rotated.affected) throw new ConflictException("REPO_CONNECTION_CREDENTIAL_CHANGED");
                    await this.secrets.writeInternal(credentialRef, defaultEnvironment, token, "repo-connection-rotate:" + id, manager,
                        { type: "repo-provider", id });
                });
            } else {
                await this.connections.update(id, fields);
            }
        } else if (Object.keys(fields).length) {
            await this.connections.update(id, fields);
        }
        await this.audit(actor, "connection-updated", { connectionId: id });
        return this.connectionView(actor, await this.requireConnection(actor, id, true));
    }

    async probeConnection(actor: RepositoryActor, id: string) {
        const row = await this.requireConnection(actor, id, true);
        const flow = await this.connectionOwner(row.id);
        const adapter = await this.provider(row, false, undefined, flow ?? null);
        let outcome: { code: string; identityName?: string };
        try {
            const identity = await adapter.inspectConnection();
            if (identity.id !== row.identityId) throw new ConflictException("REPO_CONNECTION_IDENTITY_CHANGED");
            await this.checkConnectionNamespaces(row, adapter, flow);
            outcome = { code: "IDENTITY_VERIFIED", identityName: identity.username };
        } catch (e) {
            if (e instanceof ConnectionCheckWriteError) throw e.cause ?? e;
            outcome = { code: e instanceof RepositoryProviderError ? e.code
                : e instanceof Error && /^[A-Z][A-Z0-9_]{0,39}$/.test(e.message) ? e.message : "IDENTITY_MISMATCH" };
        }
        return this.connectionView(actor, await this.recordProbeCheck(actor, row, outcome, flow));
    }

    async discover(actor: RepositoryActor, connectionId: string, namespaceId: string, page: number) {
        const conn = await this.requireConnection(actor, connectionId);
        this.assertNamespace(conn, namespaceId);
        const namespace = conn.namespaces.find(ns => ns.id === namespaceId)!;
        const provider = await this.provider(conn);
        return this.connectionRemote(conn, () => conn.provider === "gitlab"
            ? provider.listRepositories(namespaceId, page, { id: namespace.id, kind: namespace.kind })
            : provider.listRepositories(namespaceId, page));
    }

    async setupConnections(actor: RepositoryActor) {
        const rows = await this.visibleConnections(actor);
        const revoked = await this.revokedConnectionIds(rows.map(row => row.id));
        return rows.map(row => ({
            connectionId: row.id, name: row.name, provider: row.provider, instanceId: row.instanceId,
            strategy: row.authMode === "github-app" ? "github-app-manifest" : row.authMode,
            state: this.connectionState(row, revoked.has(row.id)), verification: "snapshot" as const,
            lastCheckedAt: row.lastCheckedAt,
        }));
    }

    async setupNamespaces(actor: RepositoryActor, connectionId: string, page: number, admit?: (connection: RepositoryConnectionEntity) => Promise<void>) {
        const connection = await this.requireConnection(actor, connectionId);
        await this.assertFlowNotRevoked(connection.id);
        await admit?.(connection);
        const provider = await this.setupProvider(connection);
        const size = 20;
        const offset = (page - 1) * size;
        const items = [];
        for (const scope of connection.namespaces.slice(offset, offset + size)) {
            try {
                const remote = await this.setupNamespace(provider, scope);
                items.push(this.persistedNamespace(connection.instanceId, remote));
            } catch (error) {
                if (!(error instanceof NotFoundException) && !(error instanceof ForbiddenException && error.message === "FORBIDDEN")) throw error;
            }
        }
        return { items, nextPage: page < 1000 && offset + size < connection.namespaces.length ? page + 1 : null };
    }

    async setupDiscover(actor: RepositoryActor, connectionId: string, namespaceId: string, page: number, admit?: (connection: RepositoryConnectionEntity) => Promise<void>) {
        const { connection, scope } = await this.setupScope(actor, connectionId, namespaceId);
        await admit?.(connection);
        const provider = await this.setupProvider(connection);
        await this.setupNamespace(provider, scope);
        const result = await this.connectionRemote(connection, () => provider.listRepositories(scope.id, page, { id: scope.id, kind: scope.kind }));
        return {
            items: result.items.slice(0, 50).filter(repo => this.sameNamespace(scope, repo.namespace)).map(repo => repositoryHandoff(connection, repo)),
            nextPage: page < 1000 && result.nextPage === page + 1 ? result.nextPage : null,
        };
    }

    async setupScope(actor: RepositoryActor, connectionId: string, namespaceId: string, operatorOnly = false) {
        const connection = await this.requireConnection(actor, connectionId, true);
        const scope = connection.namespaces.find(ns => ns.id === namespaceId);
        if (!scope || operatorOnly && !connection.operators.includes(actor.id))
            throw new NotFoundException("REPO_CONNECTION_NOT_FOUND");
        await this.assertFlowNotRevoked(connection.id);
        this.assertConnectionUsable(connection);
        return { connection, scope };
    }

    async resolveSetupRepository(actor: RepositoryActor, connectionId: string, remoteId: string, namespaceId: string, operatorOnly: boolean) {
        const { connection, scope } = await this.setupScope(actor, connectionId, namespaceId, operatorOnly);
        const provider = await this.setupProvider(connection);
        await this.setupNamespace(provider, scope);
        const remote = await this.connectionRemote(connection, () => provider.getRepository(remoteId));
        if (remote.id !== remoteId || !this.sameNamespace(scope, remote.namespace))
            throw new NotFoundException("MANAGED_REPOSITORY_NOT_FOUND");
        return { connection, remote, scope };
    }

    async bindSetupRepository(manager: EntityManager, actor: RepositoryActor,
        verified: Awaited<ReturnType<ManagedRepositoriesService["resolveSetupRepository"]>>, operatorOnly: boolean) {
        const current = await this.lockSetupConnection(manager, actor, verified, operatorOnly);
        return this.bindRemote(manager.getRepository(ManagedRepositoryEntity), current, verified.remote, actor);
    }

    private async lockSetupConnection(manager: EntityManager, actor: RepositoryActor,
        verified: Awaited<ReturnType<ManagedRepositoriesService["resolveSetupRepository"]>>, operatorOnly: boolean) {
        const { connection, remote } = verified;
        const store = manager.getRepository(RepositoryConnectionEntity);
        const current = await store.findOne(connection.id, ["sqlite", "better-sqlite3"].includes(manager.connection.options.type)
            ? {} : { lock: { mode: "pessimistic_write" } });
        const allowed = current?.namespaces.find(ns => ns.id === remote.namespace.id);
        if (!current?.enabled || current.instanceKey !== connection.instanceKey || current.credentialRef !== connection.credentialRef
            || !allowed || !this.sameNamespace(allowed, remote.namespace)
            || (operatorOnly || !this.isAdmin(actor)) && !current.operators.includes(actor.id))
            throw new NotFoundException("MANAGED_REPOSITORY_NOT_FOUND");
        await this.assertFlowNotRevoked(current.id, manager);
        this.assertConnectionUsable(current);
        return current;
    }

    async verifySetupBinding(verified: Awaited<ReturnType<ManagedRepositoriesService["resolveSetupRepository"]>>, id: string, manager?: EntityManager) {
        const { connection, remote, scope } = verified;
        const store = manager?.getRepository(ManagedRepositoryEntity) ?? this.repositories;
        const row = await store.findOne({
            where: { id, instanceKey: connection.instanceKey, connectionId: connection.id, remoteId: remote.id,
                namespaceId: scope.id, namespaceKind: scope.kind },
            ...(manager ? deploymentWriteLock(manager) : {}),
        });
        if (!row || !sameRepositoryNamespace(this.boundNamespace(row), scope) || !sameRepositoryNamespace(scope, remote.namespace))
            throw new NotFoundException("MANAGED_REPOSITORY_NOT_FOUND");
        return row.bound;
    }

    async lockSetupBinding(manager: EntityManager, actor: RepositoryActor,
        verified: Awaited<ReturnType<ManagedRepositoriesService["resolveSetupRepository"]>>, id: string, operatorOnly: boolean) {
        await this.lockSetupConnection(manager, actor, verified, operatorOnly);
        return this.verifySetupBinding(verified, id, manager);
    }

    private async setupProvider(connection: RepositoryConnectionEntity) {
        const provider = await this.provider(connection, true);
        const identity = await this.connectionRemote(connection, () => provider.inspectConnection());
        if (identity.id !== connection.identityId) throw new NotFoundException("REPO_CONNECTION_NOT_FOUND");
        return provider;
    }

    private async setupNamespace(provider: RepositoryProvider, scope: RepositoryConnectionEntity["namespaces"][number]) {
        const remote = await this.remote(() => provider.getNamespace({ id: scope.id, kind: scope.kind }));
        if (!this.sameNamespace(scope, remote)) throw new NotFoundException("REPO_CONNECTION_NOT_FOUND");
        return remote;
    }

    private sameNamespace(scope: RepositoryConnectionEntity["namespaces"][number], remote: ProviderNamespace) {
        return sameRepositoryNamespace(scope, remote);
    }

    private boundNamespace(row: ManagedRepositoryEntity): ProviderNamespace {
        return { id: row.namespaceId, path: row.namespacePath, kind: row.namespaceKind, parentId: row.namespaceParentId, depth: row.namespaceDepth };
    }

    private bindingInScope(row: ManagedRepositoryEntity, connection: RepositoryConnectionEntity) {
        return row.instanceKey === connection.instanceKey && connection.namespaces.some(scope => this.sameNamespace(scope, this.boundNamespace(row)));
    }

    private async revokedConnectionIds(ids: string[], manager = this.connections.manager) {
        if (!ids.length) return new Set<string>();
        const flows = await manager.getRepository(OnboardingFlowEntity).find({
            select: ["connectionId"], where: { resourceType: "repository", state: "REVOKED", connectionId: In(ids) },
        });
        return new Set(flows.flatMap(flow => flow.connectionId ? [flow.connectionId] : []));
    }

    private async assertFlowNotRevoked(id: string, manager = this.connections.manager) {
        if ((await this.revokedConnectionIds([id], manager)).has(id)) throw new ForbiddenException("GITHUB_APP_REVOKED");
    }

    private connectionState(row: RepositoryConnectionEntity, flowRevoked: boolean) {
        if (flowRevoked || isRepositoryConnectionRevoked(row.lastCheckCode)) return "REVOKED";
        if (!row.enabled) return "DISABLED";
        return row.lastCheckCode === "IDENTITY_VERIFIED" ? "READY" : "FAILED";
    }

    async listRepositories(actor: RepositoryActor, forRelease = false) {
        const connections = await this.visibleConnections(actor);
        if (!connections.length) return [];
        const rows = await this.repositories.find({ where: { connectionId: In(connections.map(conn => conn.id)), bound: true }, order: { path: "ASC" } });
        const revoked = await this.revokedConnectionIds(connections.map(connection => connection.id));
        const byId = new Map(connections.map(connection => [connection.id, connection]));
        return rows.flatMap(row => {
            const connection = byId.get(row.connectionId);
            // Namespace is an access boundary, not merely a release-eligibility hint.
            if (!connection || !this.bindingInScope(row, connection)) return [];
            const connectionState = this.connectionState(connection, revoked.has(connection.id));
            const releaseEligible = this.isReleaseEligible(row, connection, connectionState);
            if (forRelease && !releaseEligible) return [];
            return [{ ...this.repositoryView(row), instanceId: connection.instanceId, connectionName: connection.name, connectionProvider: connection.provider,
                connectionState, releaseEligible }];
        });
    }

    async details(actor: RepositoryActor, id: string) {
        const { row: repository, connection } = await this.visibleBinding(actor, id);
        const manager = this.repositories.manager;
        const sources = await manager.getRepository(CodeSourceEntity).find({ managedRepositoryId: id });
        const applications = sources.length ? await manager.getRepository(DeployableAppEntity).find({
            select: ["appId", "name"], where: { codeSourceId: In(sources.map(source => source.codeSourceId)) }, order: { name: "ASC" },
        }) : [];
        const grants = await this.grants.find({ repositoryId: id });
        const revoked = await this.revokedConnectionIds([connection.id]);
        return { ...this.repositoryView(repository), instanceId: connection.instanceId, connectionName: connection.name,
            releaseEligible: this.isReleaseEligible(repository, connection, this.connectionState(connection, revoked.has(connection.id))), applications, sources: sources.map(s => ({ id: s.codeSourceId, name: s.name })),
            grants: grants.map(g => ({ id: g.id, targetId: g.targetId, state: g.state, verifiedAt: g.verifiedAt, lastOperationCode: g.lastOperationCode })) };
    }

    async bind(actor: RepositoryActor, connectionId: string, remoteId: string) {
        const conn = await this.requireConnection(actor, connectionId);
        if (!REF.test(remoteId)) throw new BadRequestException("INVALID_REPOSITORY_ID");
        const provider = await this.provider(conn);
        const remote = await this.remote(() => provider.getRepository(remoteId));
        this.assertRemoteNamespace(conn, remote.namespace);
        const row = await this.bindRemote(this.repositories, conn, remote, actor).catch(e => {
            if (!isUnique(e)) throw e;
            return this.bindRemote(this.repositories, conn, remote, actor);
        });
        await this.audit(actor, "repository-bound", { repositoryId: row.id, connectionId });
        return this.repositoryView(row);
    }

    async create(actor: RepositoryActor, connectionId: string, input: CreateRepository) {
        const conn = await this.requireConnection(actor, connectionId);
        this.assertNamespace(conn, input.namespaceId);
        if (!REQUEST_ID.test(input.requestId) || !NAME.test(input.name))
            throw new BadRequestException("INVALID_REPO_CREATE_REQUEST");
        const paramsDigest = digest(JSON.stringify([input.namespaceId, input.name, input.description ?? ""]));
        const criteria = { connectionId, createdBy: actor.id, requestId: input.requestId };
        const receipt = this.receipts.create({ ...criteria, id: randomUUID(), paramsDigest,
            namespaceId: input.namespaceId, repositoryName: input.name, repositoryId: null, remoteId: null,
            state: "pending", failureCode: null });
        try { await this.receipts.insert(receipt); }
        catch (e) {
            if (!isUnique(e)) throw e;
            const previous = await this.receipts.findOneOrFail(criteria);
            if (previous.paramsDigest !== paramsDigest) throw new ConflictException("REPO_REQUEST_ID_REUSED");
            return this.receiptView(previous);
        }
        try {
            const provider = await this.provider(conn);
            const remote = await provider.createRepository({ namespaceId: input.namespaceId, name: input.name, description: input.description });
            // Record the provider ID before attempting local binding; the same-name path is not evidence.
            await this.receipts.update(receipt.id, { remoteId: remote.id });
            const result = await this.repositories.manager.transaction(async manager => {
                const row = await this.bindRemote(manager.getRepository(ManagedRepositoryEntity), conn, remote, actor);
                await manager.getRepository(RepositoryCreateReceiptEntity).update(receipt.id, { state: "created", repositoryId: row.id });
                return row;
            });
            await this.audit(actor, "repository-created", { repositoryId: result.id, connectionId });
        } catch (e) {
            const providerCode = e instanceof RepositoryProviderError ? e.code : null;
            const definite = providerCode && ["INVALID_INPUT", "AUTHENTICATION_FAILED", "INSTALLATION_SUSPENDED", "FORBIDDEN", "NOT_ACCESSIBLE", "CONFLICT", "REMOTE_REJECTED"].includes(providerCode);
            const state = definite ? "rejected" : "unconfirmed";
            const failureCode = providerCode ?? "LOCAL_RECONCILIATION_REQUIRED";
            await this.receipts.update(receipt.id, { state, failureCode });
            await this.audit(actor, "repository-create-" + state, { receiptId: receipt.id, failureCode });
            if (providerCode === "CONFLICT") throw new ConflictException("REPO_NAME_TAKEN");
            if (definite) mapRepositoryProviderError(e);
        }
        return this.receiptView(await this.receipts.findOneOrFail(receipt.id));
    }

    async receipt(actor: RepositoryActor, connectionId: string, id: string) {
        await this.requireConnection(actor, connectionId, true);
        const row = await this.receipts.findOne({ id, connectionId });
        if (!row || row.createdBy !== actor.id && !this.isAdmin(actor)) throw new NotFoundException("REPO_RECEIPT_NOT_FOUND");
        return this.receiptView(row);
    }

    async refresh(actor: RepositoryActor, id: string) {
        const current = await this.current(actor, id);
        return this.updateBoundMetadata(current.row, current.connection, current.remote);
    }

    async updateDescription(actor: RepositoryActor, id: string, description: string) {
        const current = await this.current(actor, id);
        const remote = await this.remote(() => current.provider.updateDescription(current.row.remoteId, description));
        this.assertBoundRepository(current.connection, remote, current.row);
        const updated = await this.updateBoundMetadata(current.row, current.connection, remote);
        await this.audit(actor, "repository-description-updated", { repositoryId: id });
        return updated;
    }

    private async updateBoundMetadata(row: ManagedRepositoryEntity, connection: RepositoryConnectionEntity, remote: Repository) {
        const fields = this.repoFields(remote, connection);
        if (!(await this.repositories.update({ id: row.id, bound: true }, fields)).affected)
            throw new NotFoundException("MANAGED_REPOSITORY_NOT_FOUND");
        return this.repositoryView({ ...row, ...fields });
    }

    async branches(actor: RepositoryActor, id: string, page: number) {
        const current = await this.current(actor, id);
        if (current.remote.defaultBranch === null) return { items: [], nextPage: null };
        return this.connectionRemote(current.connection, () => current.provider.listBranches(current.row.remoteId, page));
    }

    async commits(actor: RepositoryActor, id: string, branch: string, page: number) {
        const current = await this.current(actor, id);
        if (current.remote.defaultBranch === null) return { items: [], nextPage: null };
        return this.connectionRemote(current.connection, () => current.provider.listCommits(current.row.remoteId, branch, page));
    }

    async manifest(actor: RepositoryActor, id: string, sha: string) {
        const current = await this.current(actor, id);
        return this.readManifest(current, sha);
    }

    async releaseManifest(actor: RepositoryActor, id: string, branch: string, expectedSha?: string) {
        return this.readReleaseManifest(await this.current(actor, id), branch, expectedSha);
    }

    async releaseManifestForRelease(id: string, branch: string, expectedSha?: string) {
        return this.readReleaseManifest(await this.currentForRelease(id), branch, expectedSha);
    }

    private async readReleaseManifest(current: Awaited<ReturnType<ManagedRepositoriesService["current"]>>, branch: string, expectedSha?: string) {
        if (current.remote.archived) throw new BadRequestException("MANAGED_REPOSITORY_ARCHIVED");
        if (!current.remote.defaultBranch) throw new BadRequestException("REPO_EMPTY");
        let page: number | null = 1;
        for (let index = 0; page !== null && index < 100; index++) {
            const pageNumber = page;
            const branches = await this.connectionRemote(current.connection, () => current.provider.listBranches(current.row.remoteId, pageNumber));
            const head = branches.items.find(item => item.name === branch);
            if (head) {
                if (expectedSha && head.sha.toLowerCase() !== expectedSha.toLowerCase()) throw new ConflictException("REPO_PREVIEW_STALE");
                return { current, ...await this.readManifest(current, head.sha) };
            }
            page = branches.nextPage;
        }
        if (page !== null) throw new ServiceUnavailableException("REPO_BRANCH_LIST_INCOMPLETE");
        throw new NotFoundException("REPO_BRANCH_NOT_FOUND");
    }

    private async readManifest(current: Awaited<ReturnType<ManagedRepositoriesService["current"]>>, sha: string) {
        const file = await this.connectionRemote(current.connection, () => current.provider.readFileAtCommit(current.row.remoteId, sha, "mosaic.app.yaml")
            .catch(error => {
                if (error instanceof RepositoryProviderError && error.code === "NOT_ACCESSIBLE") throw new NotFoundException("REPO_MANIFEST_NOT_FOUND");
                throw error;
            }));
        if (file.commitSha !== sha) throw new BadGatewayException("INVALID_RESPONSE");
        if (file.content.length > 256 * 1024) throw new BadRequestException("REPO_MANIFEST_TOO_LARGE");
        return { commitSha: file.commitSha, manifestYaml: Buffer.from(file.content).toString("utf8") };
    }

    async unbind(actor: RepositoryActor, id: string) {
        await databaseTransaction(this.repositories.manager, async manager => {
            await this.lockBinding(manager, actor, id);
            const sources = manager.getRepository(CodeSourceEntity);
            const source = await sources.findOne({ managedRepositoryId: id });
            if ((source && await manager.getRepository(DeployableAppEntity).count({ codeSourceId: source.codeSourceId })) ||
                await manager.getRepository(RepositoryGrantEntity).count({ repositoryId: id, state: Not<RepositoryGrantState>("revoked") }))
                throw new ConflictException("MANAGED_REPOSITORY_IN_USE");
            if (source) await sources.delete(source.codeSourceId);
            await manager.getRepository(ManagedRepositoryEntity).update(id, { bound: false });
        });
        await this.audit(actor, "repository-unbound", { repositoryId: id });
        return { unbound: true };
    }

    async current(actor: RepositoryActor, id: string, allowDisabled = false) {
        const row = await this.requireVisibleRepository(actor, id);
        const connection = await this.requireConnection(actor, row.connectionId, allowDisabled);
        return this.resolveCurrent(row, connection, actor, allowDisabled);
    }

    // Deployment has already checked the app/environment permission. It cannot browse other repositories.
    async currentForRelease(id: string) {
        const row = await this.repositories.findOne({ id, bound: true });
        if (!row) throw new NotFoundException("MANAGED_REPOSITORY_NOT_FOUND");
        const connection = await this.connections.findOne(row.connectionId);
        if (!connection) throw new BadRequestException("REPO_CONNECTION_DISABLED");
        this.assertConnectionUsable(connection);
        return this.resolveCurrent(row, connection);
    }

    // Replaying a recorded command must honor current operator and namespace access,
    // including after unbind has made the repository invisible in normal listings.
    async assertCommandAccess(actor: RepositoryActor, id: string) {
        const row = await this.repositories.findOne(id);
        const connection = row && await this.connections.findOne(row.connectionId);
        if (!row || !connection || !this.bindingInScope(row, connection) ||
            (!this.isAdmin(actor) && !connection.operators.includes(actor.id)))
            throw new NotFoundException("MANAGED_REPOSITORY_NOT_FOUND");
    }

    async lockBinding(manager: EntityManager, actor: RepositoryActor, id: string, live?: { namespaceId: string; connectionId: string }) {
        const row = await manager.getRepository(ManagedRepositoryEntity).findOne({ where: { id, bound: true }, ...deploymentWriteLock(manager) });
        if (!row) throw new NotFoundException("MANAGED_REPOSITORY_NOT_FOUND");
        const connection = await manager.getRepository(RepositoryConnectionEntity).findOne(row.connectionId);
        if (!connection || !this.bindingInScope(row, connection) || (!this.isAdmin(actor) && !connection.operators.includes(actor.id)))
            throw new NotFoundException("MANAGED_REPOSITORY_NOT_FOUND");
        if (live) {
            this.assertConnectionUsable(connection);
            if (live.connectionId !== connection.id || live.namespaceId !== row.namespaceId) throw new ConflictException("REPO_PREVIEW_STALE");
            this.assertNamespace(connection, live.namespaceId);
        }
    }

    private async resolveCurrent(row: ManagedRepositoryEntity, connection: RepositoryConnectionEntity, actor?: RepositoryActor, allowDisabled = false) {
        if (!this.bindingInScope(row, connection)) throw new NotFoundException("MANAGED_REPOSITORY_NOT_FOUND");
        await this.assertFlowNotRevoked(connection.id);
        const provider = await this.provider(connection, false, async remote => {
            const { row: current, connection: owner } = await this.visibleBinding(actor, row.id);
            if (!allowDisabled) this.assertConnectionUsable(owner);
            if (owner.id !== connection.id || owner.instanceKey !== connection.instanceKey || owner.credentialRef !== connection.credentialRef
                || current.remoteId !== row.remoteId || !sameRepositoryNamespace(this.boundNamespace(current), this.boundNamespace(row)))
                throw new ForbiddenException("REPO_NAMESPACE_NOT_ALLOWED");
            this.assertBoundRepository(owner, remote, current);
        });
        const remote = await this.connectionRemote(connection, () => provider.getRepository(row.remoteId));
        this.assertBoundRepository(connection, remote, row);
        return { row, connection, provider, remote };
    }

    private async bindRemote(store: Store<ManagedRepositoryEntity>, conn: RepositoryConnectionEntity, source: Repository, actor: RepositoryActor) {
        const criteria = { instanceKey: conn.instanceKey, remoteId: source.id };
        let row = await store.findOne(criteria);
        if (!row) {
            row = store.create({ ...criteria, ...this.repoFields(source, conn), id: randomUUID(), connectionId: conn.id, bound: true, createdBy: actor.id });
            await store.insert(row);
        } else {
            if (row.connectionId !== conn.id) throw new ConflictException("REPO_BOUND_BY_OTHER_CONNECTION");
            if (row.bound) this.assertBoundRepository(conn, source, row);
            row = await store.save(Object.assign(row, this.repoFields(source, conn), { bound: true }));
        }
        return row;
    }

    private repoFields(source: Repository, connection: RepositoryConnectionEntity) {
        const namespace = this.persistedNamespace(connection.instanceId, source.namespace);
        return { namespaceId: namespace.id, namespacePath: namespace.path, namespaceKind: namespace.kind,
            namespaceParentId: namespace.parentId, namespaceDepth: namespace.depth, path: source.path,
            name: source.name, description: source.description, visibility: source.visibility, sshUrl: source.sshUrl,
            webUrl: source.webUrl, defaultBranch: source.defaultBranch, archived: source.archived, lastCheckedAt: new Date() };
    }

    async requireVisibleRepository(actor: RepositoryActor, id: string) {
        return (await this.visibleBinding(actor, id)).row;
    }

    private async visibleBinding(actor: RepositoryActor | undefined, id: string) {
        const row = await this.repositories.findOne({ id, bound: true });
        if (!row) throw new NotFoundException("MANAGED_REPOSITORY_NOT_FOUND");
        const connection = await this.connections.findOne(row.connectionId);
        // Do not reveal whether a binding exists under another operator's connection.
        if (!connection || !this.bindingInScope(row, connection) || (actor && !this.isAdmin(actor) && !connection.operators.includes(actor.id)))
            throw new NotFoundException("MANAGED_REPOSITORY_NOT_FOUND");
        return { row, connection };
    }

    private isReleaseEligible(row: ManagedRepositoryEntity, connection: RepositoryConnectionEntity, state: ReturnType<ManagedRepositoriesService["connectionState"]>) {
        return Boolean(row.defaultBranch && !row.archived && state === "READY" && this.bindingInScope(row, connection));
    }

    private async visibleConnections(actor: RepositoryActor) {
        const rows = (await this.connections.find({ order: { name: "ASC" } }))
            .filter(row => this.isAdmin(actor) || row.operators.includes(actor.id));
        const ids = rows.filter(row => row.provider === "github").map(row => row.id);
        if (!ids.length) return rows;
        const flows = await this.connections.manager.getRepository(OnboardingFlowEntity).find({
            select: ["connectionId", "context"], where: { resourceType: "repository", providerKind: "github", connectionId: In(ids) },
        });
        const archived = new Set(flows.filter(isGitHubAppArchived).map(flow => flow.connectionId));
        return rows.filter(row => !archived.has(row.id));
    }

    private async requireConnection(actor: RepositoryActor, id: string, allowDisabled = false, manager?: EntityManager) {
        const row = manager
            ? await manager.getRepository(RepositoryConnectionEntity).findOne({ where: { id }, ...deploymentWriteLock(manager) })
            : await this.connections.findOne(id);
        if (!row || !this.isAdmin(actor) && !row.operators.includes(actor.id)) throw new NotFoundException("REPO_CONNECTION_NOT_FOUND");
        if (row.provider === "github") {
            const flow = await (manager ?? this.connections.manager).getRepository(OnboardingFlowEntity)
                .findOne({ connectionId: id, resourceType: "repository", providerKind: "github" });
            if (isGitHubAppArchived(flow)) throw new NotFoundException("REPO_CONNECTION_NOT_FOUND");
        }
        if (!allowDisabled) this.assertConnectionUsable(row);
        return row;
    }

    private assertNamespace(row: RepositoryConnectionEntity, id: string) {
        if (!row.namespaces.some(ns => ns.id === id)) throw new ForbiddenException("REPO_NAMESPACE_NOT_ALLOWED");
    }

    private assertRemoteNamespace(row: RepositoryConnectionEntity, remote: ProviderNamespace) {
        if (!row.namespaces.some(scope => this.sameNamespace(scope, remote)))
            throw new ForbiddenException("REPO_NAMESPACE_NOT_ALLOWED");
    }

    private assertBoundRepository(connection: RepositoryConnectionEntity, remote: Repository, bound?: ManagedRepositoryEntity) {
        this.assertRemoteNamespace(connection, remote.namespace);
        if (bound && (bound.remoteId !== remote.id || !connection.namespaces.some(scope =>
            this.sameNamespace(scope, this.boundNamespace(bound)) && this.sameNamespace(scope, remote.namespace))))
            throw new ForbiddenException("REPO_NAMESPACE_NOT_ALLOWED");
    }

    private connectionOwner(connectionId: string) {
        return this.connections.manager.getRepository(OnboardingFlowEntity).findOne({ connectionId, resourceType: "repository" });
    }

    private async checkConnectionNamespaces(row: RepositoryConnectionEntity, provider: RepositoryProvider, flow?: OnboardingFlowEntity) {
        const namespaces: ProviderNamespace[] = [];
        for (const scope of row.namespaces) namespaces.push(await this.setupNamespace(provider, scope));
        if (flow?.strategy !== "access-token") return;
        try { await verifyTokenRepositoryDiscovery(provider, namespaces, flow.capabilities); }
        catch (error) {
            if (error instanceof OnboardingError) throw new ConflictException(error.code);
            mapRepositoryProviderError(error);
        }
    }

    private assertConnectionUsable(row: RepositoryConnectionEntity) {
        if (!row.enabled) throw new BadRequestException("REPO_CONNECTION_DISABLED");
        if (row.lastCheckCode === "AUTHENTICATION_FAILED" || row.lastCheckCode === "GITHUB_APP_REVOKED")
            throw new ForbiddenException(row.lastCheckCode);
        if (["SETUP_ADAPTER_INCOMPATIBLE", "SETUP_CAPABILITY_UNSUPPORTED"].includes(row.lastCheckCode ?? ""))
            throw new ConflictException(row.lastCheckCode);
    }

    /** 修改授权范围与创建时一样逐个解析远端 namespace;身份不完整的条目让整次修改失败。 */
    private async requestedNamespaces(row: RepositoryConnectionEntity, provider: RepositoryProvider, paths: string[]) {
        if (!paths.length || paths.length > 32 || paths.some(path => !path || path.length > 255))
            throw new BadRequestException("INVALID_REPO_NAMESPACES");
        const namespaces: RepositoryConnectionEntity["namespaces"] = [];
        for (const path of [...new Set(paths)]) {
            const namespace = await this.remote(() => provider.getNamespace({ path }));
            if (!namespaces.some(scope => scope.id === namespace.id)) namespaces.push(this.persistedNamespace(row.instanceId, namespace));
        }
        return namespaces;
    }

    private candidate(kind: RepositoryProviderKind, baseUrl: string, token: string, fetch?: typeof globalThis.fetch): RepositoryProvider {
        return this.factory(kind, { baseUrl, fetch, credential: async () => ({ kind: "access-token", token }) });
    }

    private async provider(row: RepositoryConnectionEntity, setup = false,
        assertRepositoryScope: ProviderConnection["assertRepositoryScope"] = repo => this.assertBoundRepository(row, repo),
        owner?: OnboardingFlowEntity | null) {
        const flow = owner === undefined ? await this.connectionOwner(row.id) : owner;
        const fetch = setup || flow ? this.endpointPolicy.fetch : undefined;
        if (row.provider === "github") return this.observeRevocation(row, this.factory(row.provider, { baseUrl: row.baseUrl, ...(fetch ? { fetch } : {}),
            assertRepositoryScope, credential: async () => {
                const app = await this.githubManager.requireReady(row.id);
                return { kind: "github-app", appId: app.appId!, installationId: app.installationId!,
                    privateKey: await this.secrets.resolve(app.privateKeyRef!, defaultEnvironment, "github-app:" + app.id) };
            } }), flow ?? undefined);
        return this.observeRevocation(row, this.factory(row.provider, { baseUrl: row.baseUrl, ...(fetch ? { fetch } : {}), assertRepositoryScope,
            credential: async () => ({ kind: "access-token",
            token: row.credentialRef.startsWith("onboarding/")
                ? await this.enrollment.resolveRepositoryConnection(row.id, row.credentialRef)
                : await this.secrets.resolve(row.credentialRef, defaultEnvironment, "repo-provider:" + row.id) }) }));
    }

    private persistedNamespace(instanceId: string, namespace: ProviderNamespace) {
        if (!namespace.kind || typeof namespace.depth !== "number" || !Number.isInteger(namespace.depth) || namespace.depth < 0 ||
            namespace.parentId === undefined) throw new BadGatewayException("REPO_NAMESPACE_IDENTITY_UNVERIFIED");
        return { id: namespace.id, instanceId, kind: namespace.kind, path: namespace.path, parentId: namespace.parentId, depth: namespace.depth };
    }

    private connectionView(actor: RepositoryActor, row: RepositoryConnectionEntity) {
        return { id: row.id, name: row.name, provider: row.provider, instanceId: row.instanceId, baseUrl: row.baseUrl, authMode: row.authMode, namespaces: row.namespaces,
            identityName: row.identityName, enabled: row.enabled, lastCheckedAt: row.lastCheckedAt, lastCheckCode: row.lastCheckCode,
            ...(this.isAdmin(actor) ? { operatorIds: row.operators } : {}) };
    }

    private repositoryView(row: ManagedRepositoryEntity) {
        const { instanceKey: _ignored, ...view } = row;
        return view;
    }

    private receiptView(row: RepositoryCreateReceiptEntity) {
        return { id: row.id, requestId: row.requestId, state: row.state, repositoryId: row.repositoryId,
            remoteId: row.remoteId, failureCode: row.failureCode, name: row.repositoryName, namespaceId: row.namespaceId };
    }

    private operatorIds(ids: string[]) {
        if (ids.length > 100 || ids.some(id => !ACTOR_ID.test(id))) throw new BadRequestException("INVALID_REPO_OPERATORS");
        return [...new Set(ids)];
    }
    private isAdmin(actor: RepositoryActor) { return actor.type === UserType.SUPER_ADMIN; }
    private assertAdmin(actor: RepositoryActor) { if (!this.isAdmin(actor)) throw new ForbiddenException("REPO_CONNECTION_ADMIN_REQUIRED"); }
    private async remote<T>(run: () => T | Promise<T>): Promise<T> {
        try { return await run(); } catch (e) { mapRepositoryProviderError(e); }
    }
    private connectionRemote<T>(_connection: RepositoryConnectionEntity, run: () => Promise<T>) {
        return this.remote(run);
    }
    /** A suspended GitHub installation without a webhook is observed when a supplier call fails. */
    private observeRevocation(connection: RepositoryConnectionEntity, provider: RepositoryProvider, flow?: OnboardingFlowEntity): RepositoryProvider {
        return new Proxy(provider, { get: (target, property) => {
            const member = Reflect.get(target, property, target);
            if (typeof member !== "function") return member;
            return async (...args: unknown[]) => {
                try { return await member.apply(target, args); }
                catch (error) {
                    if (error instanceof RepositoryProviderError && (error.code === "AUTHENTICATION_FAILED" || error.code === "INSTALLATION_SUSPENDED")) {
                        const code = error.code === "INSTALLATION_SUSPENDED" ? "GITHUB_APP_REVOKED" : error.code;
                        try { await this.recordRevokedCheck(connection, code, new Date(), flow); }
                        catch (cause) { throw new ConnectionCheckWriteError(cause); }
                    }
                    throw error;
                }
            };
        } });
    }

    private async lockGitHubCheck(manager: EntityManager, connectionId: string, flow?: OnboardingFlowEntity) {
        if (!flow) return undefined;
        // Match the flow-first lock order used by GitHub recovery and webhooks.
        return manager.getRepository(OnboardingFlowEntity).findOne({
            where: { id: flow.id, connectionId, resourceType: "repository", providerKind: "github" },
            ...deploymentWriteLock(manager),
        });
    }

    private async recordRevokedCheck(connection: RepositoryConnectionEntity, code: string, lastCheckedAt: Date,
        flow?: OnboardingFlowEntity): Promise<boolean> {
        return databaseTransaction(this.connections.manager, async manager => {
            const currentFlow = await this.lockGitHubCheck(manager, connection.id, flow);
            if (connection.provider === "github" && (!currentFlow || currentFlow.revision !== flow?.revision)) return false;
            const connections = manager.getRepository(RepositoryConnectionEntity);
            const saved = await connections.update({ id: connection.id, credentialRef: connection.credentialRef }, { lastCheckedAt, lastCheckCode: code });
            if (!saved.affected) return false;
            if (currentFlow) await manager.getRepository(OnboardingFlowEntity).increment({ id: currentFlow.id }, "revision", 1);
            return true;
        });
    }

    private async recordProbeCheck(actor: RepositoryActor, connection: RepositoryConnectionEntity,
        outcome: { code: string; identityName?: string }, flow?: OnboardingFlowEntity): Promise<RepositoryConnectionEntity> {
        return databaseTransaction(this.connections.manager, async manager => {
            const currentFlow = connection.provider === "github" ? await this.lockGitHubCheck(manager, connection.id, flow) : undefined;
            const fresh = await this.requireConnection(actor, connection.id, true, manager);
            if (fresh.credentialRef !== connection.credentialRef) throw new ConflictException("REPO_CONNECTION_CREDENTIAL_CHANGED");
            // The supplier observer may already have recorded revocation. Recovery also advances the flow revision,
            // so a probe started before recovery cannot overwrite the verified state even if the check code matches.
            if (isRepositoryConnectionRevoked(fresh.lastCheckCode) ||
                connection.provider === "github" && currentFlow?.revision !== flow?.revision) return fresh;
            const check = { lastCheckedAt: new Date(), lastCheckCode: outcome.code,
                ...(outcome.identityName === undefined ? {} : { identityName: outcome.identityName }) };
            await manager.getRepository(RepositoryConnectionEntity).update(fresh.id, check);
            return { ...fresh, ...check };
        });
    }

    private audit(actor: RepositoryActor, action: string, data: Record<string, unknown>) {
        return this.logs.createLog({ module: "managed-repository", action, description: action, userId: actor.id, afterData: data });
    }
}
