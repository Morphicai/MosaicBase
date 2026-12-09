import { BadGatewayException, BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { createHash, randomUUID } from "node:crypto";
import { EntityManager, In, Not, Repository as Store } from "typeorm";
import { canonicalRepositoryBaseUrl, createRepositoryProvider, RepositoryProviderError } from "@mosaic-base/repository-provider";
import type { ProviderNamespace, Repository, RepositoryProvider, RepositoryProviderKind } from "@mosaic-base/repository-provider";
import { UserType } from "../../../shared/enums/user.enum";
import { OperationLogService } from "../../../shared/services/operation-log.service";
import { SecretsService } from "../../secrets/secrets.service";
import { CodeSourceEntity } from "../entities/code-source.entity";
import { DeployableAppEntity } from "../entities/deployable-app.entity";
import { deploymentWriteLock } from "../apps/deployable-app-lock";
import { databaseTransaction } from "../../../shared/database/transaction";
import { ManagedRepositoryEntity, RepositoryConnectionEntity, RepositoryCreateReceiptEntity, RepositoryGrantEntity, RepositoryGrantState } from "./storage.entity";
import { GitHubAppFlowEntity } from "./github-app.entity";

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

export function mapRepositoryProviderError(error: unknown): never {
    if (!(error instanceof RepositoryProviderError)) throw error;
    switch (error.code) {
        case "INVALID_INPUT": case "REMOTE_REJECTED": throw new BadRequestException(error.code);
        case "AUTHENTICATION_FAILED": case "FORBIDDEN": throw new ForbiddenException(error.code);
        case "NOT_ACCESSIBLE": throw new NotFoundException(error.code);
        case "CONFLICT": throw new ConflictException(error.code);
        case "RATE_LIMITED": case "REMOTE_UNAVAILABLE": throw new ServiceUnavailableException(error.code);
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
        const credentialRef = "repo-connections/TOKEN_" + id.replace(/-/g, "").toUpperCase();
        await this.secrets.writeInternal(credentialRef, defaultEnvironment, input.credentialToken, "repo-connection-create:" + id);
        const row = this.connections.create({ id, name: input.name, provider: input.provider, baseUrl,
            instanceKey: digest(input.provider + "\n" + baseUrl), authMode: "access-token", credentialRef, namespaces, operators,
            identityId: identity.id, identityName: identity.username, enabled: true, lastCheckedAt: new Date(), lastCheckCode: "IDENTITY_VERIFIED", createdBy: actor.id });
        try { await this.connections.insert(row); }
        catch (e) { if (isUnique(e)) throw new ConflictException("REPO_CONNECTION_NAME_TAKEN"); throw e; }
        await this.audit(actor, "connection-created", { connectionId: id });
        return this.connectionView(actor, row);
    }

    async updateConnection(actor: RepositoryActor, id: string, input: { enabled?: boolean; operatorIds?: string[]; credentialToken?: string }) {
        this.assertAdmin(actor);
        const row = await this.requireConnection(actor, id, true);
        const operators = input.operatorIds === undefined ? row.operators : this.operatorIds(input.operatorIds);
        if (input.credentialToken !== undefined) {
            if (row.provider === "github") throw new BadRequestException("GITHUB_APP_CREDENTIAL_ROTATION_UNSUPPORTED");
            const candidate = this.candidate(row.provider, row.baseUrl, input.credentialToken);
            const identity = await this.remote(() => candidate.inspectConnection());
            if (identity.id !== row.identityId) throw new ConflictException("REPO_CONNECTION_IDENTITY_CHANGED");
            for (const ns of row.namespaces) await this.remote(() => candidate.getNamespace({ id: ns.id }));
            await this.secrets.writeInternal(row.credentialRef, defaultEnvironment, input.credentialToken, "repo-connection-rotate:" + id);
            row.lastCheckedAt = new Date();
            row.lastCheckCode = "IDENTITY_VERIFIED";
            row.identityName = identity.username;
        }
        row.operators = operators;
        if (row.provider === "github" && input.enabled === true) {
            const app = await this.githubApps.findOne({ connectionId: row.id });
            if (!app || app.state !== "installed") throw new ConflictException("GITHUB_APP_REVOKED");
        }
        row.enabled = input.enabled ?? row.enabled;
        await this.connections.save(row);
        await this.audit(actor, "connection-updated", { connectionId: id });
        return this.connectionView(actor, row);
    }

    async probeConnection(actor: RepositoryActor, id: string) {
        const row = await this.requireConnection(actor, id, true);
        const adapter = this.provider(row);
        try {
            const identity = await adapter.inspectConnection();
            if (identity.id !== row.identityId) throw new ConflictException("REPO_CONNECTION_IDENTITY_CHANGED");
            for (const ns of row.namespaces) await adapter.getNamespace({ id: ns.id });
            row.identityName = identity.username;
            row.lastCheckCode = "IDENTITY_VERIFIED";
        } catch (e) {
            row.lastCheckCode = e instanceof RepositoryProviderError ? e.code
                : e instanceof Error && /^[A-Z][A-Z0-9_]{0,39}$/.test(e.message) ? e.message : "IDENTITY_MISMATCH";
        }
        row.lastCheckedAt = new Date();
        await this.connections.save(row);
        return this.connectionView(actor, row);
    }

    async discover(actor: RepositoryActor, connectionId: string, namespaceId: string, page: number) {
        const conn = await this.requireConnection(actor, connectionId);
        this.assertNamespace(conn, namespaceId);
        return this.remote(() => this.provider(conn).listRepositories(namespaceId, page));
    }

    async listRepositories(actor: RepositoryActor, forRelease = false) {
        const connections = await this.visibleConnections(actor);
        if (!connections.length) return [];
        const rows = await this.repositories.find({ where: { connectionId: In(connections.map(conn => conn.id)), bound: true }, order: { path: "ASC" } });
        const byId = new Map(connections.map(connection => [connection.id, connection]));
        return rows.flatMap(row => {
            const connection = byId.get(row.connectionId);
            // Namespace is an access boundary, not merely a release-eligibility hint.
            if (!connection || !connection.namespaces.some(ns => ns.id === row.namespaceId)
                || forRelease && !this.isReleaseEligible(row, connection)) return [];
            return [{ ...this.repositoryView(row), connectionName: connection.name, connectionProvider: connection.provider,
                releaseEligible: this.isReleaseEligible(row, connection) }];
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
        return { ...this.repositoryView(repository), connectionName: connection.name,
            releaseEligible: this.isReleaseEligible(repository, connection), applications, sources: sources.map(s => ({ id: s.codeSourceId, name: s.name })),
            grants: grants.map(g => ({ id: g.id, targetId: g.targetId, state: g.state, verifiedAt: g.verifiedAt, lastOperationCode: g.lastOperationCode })) };
    }

    async bind(actor: RepositoryActor, connectionId: string, remoteId: string) {
        const conn = await this.requireConnection(actor, connectionId);
        if (!REF.test(remoteId)) throw new BadRequestException("INVALID_REPOSITORY_ID");
        const remote = await this.remote(() => this.provider(conn).getRepository(remoteId));
        this.assertNamespace(conn, remote.namespace.id);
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
            const remote = await this.provider(conn).createRepository({ namespaceId: input.namespaceId, name: input.name, description: input.description });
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
            const definite = providerCode && ["INVALID_INPUT", "AUTHENTICATION_FAILED", "FORBIDDEN", "NOT_ACCESSIBLE", "CONFLICT", "REMOTE_REJECTED"].includes(providerCode);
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
        return this.updateBoundMetadata(current.row, current.remote);
    }

    async updateDescription(actor: RepositoryActor, id: string, description: string) {
        const current = await this.current(actor, id);
        const remote = await this.remote(() => current.provider.updateDescription(current.row.remoteId, description));
        this.assertNamespace(current.connection, remote.namespace.id);
        const updated = await this.updateBoundMetadata(current.row, remote);
        await this.audit(actor, "repository-description-updated", { repositoryId: id });
        return updated;
    }

    private async updateBoundMetadata(row: ManagedRepositoryEntity, remote: Repository) {
        const fields = this.repoFields(remote);
        if (!(await this.repositories.update({ id: row.id, bound: true }, fields)).affected)
            throw new NotFoundException("MANAGED_REPOSITORY_NOT_FOUND");
        return this.repositoryView({ ...row, ...fields });
    }

    async branches(actor: RepositoryActor, id: string, page: number) {
        const current = await this.current(actor, id);
        if (current.remote.defaultBranch === null) return { items: [], nextPage: null };
        return this.remote(() => current.provider.listBranches(current.row.remoteId, page));
    }

    async commits(actor: RepositoryActor, id: string, branch: string, page: number) {
        const current = await this.current(actor, id);
        if (current.remote.defaultBranch === null) return { items: [], nextPage: null };
        return this.remote(() => current.provider.listCommits(current.row.remoteId, branch, page));
    }

    async manifest(actor: RepositoryActor, id: string, sha: string) {
        const current = await this.current(actor, id);
        return this.readManifest(current, sha);
    }

    async releaseManifest(actor: RepositoryActor, id: string, branch: string, expectedSha?: string) {
        const current = await this.current(actor, id);
        if (current.remote.archived) throw new BadRequestException("MANAGED_REPOSITORY_ARCHIVED");
        if (!current.remote.defaultBranch) throw new BadRequestException("REPO_EMPTY");
        let page: number | null = 1;
        for (let index = 0; page !== null && index < 100; index++) {
            const pageNumber = page;
            const branches = await this.remote(() => current.provider.listBranches(current.row.remoteId, pageNumber));
            const head = branches.items.find(item => item.name === branch);
            if (head) {
                if (expectedSha && head.sha !== expectedSha) throw new ConflictException("REPO_PREVIEW_STALE");
                return { current, ...await this.readManifest(current, head.sha) };
            }
            page = branches.nextPage;
        }
        if (page !== null) throw new ServiceUnavailableException("REPO_BRANCH_LIST_INCOMPLETE");
        throw new NotFoundException("REPO_BRANCH_NOT_FOUND");
    }

    private async readManifest(current: Awaited<ReturnType<ManagedRepositoriesService["current"]>>, sha: string) {
        const file = await this.remote(() => current.provider.readFileAtCommit(current.row.remoteId, sha, "mosaic.app.yaml")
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
        return this.resolveCurrent(row, connection);
    }

    // Deployment has already checked the app/environment permission. It cannot browse other repositories.
    async currentForRelease(id: string) {
        const row = await this.repositories.findOne({ id, bound: true });
        if (!row) throw new NotFoundException("MANAGED_REPOSITORY_NOT_FOUND");
        const connection = await this.connections.findOne(row.connectionId);
        if (!connection?.enabled) throw new BadRequestException("REPO_CONNECTION_DISABLED");
        return this.resolveCurrent(row, connection);
    }

    async lockBinding(manager: EntityManager, actor: RepositoryActor, id: string, live?: { namespaceId: string; connectionId: string }) {
        const row = await manager.getRepository(ManagedRepositoryEntity).findOne({ where: { id, bound: true }, ...deploymentWriteLock(manager) });
        if (!row) throw new NotFoundException("MANAGED_REPOSITORY_NOT_FOUND");
        const connection = await manager.getRepository(RepositoryConnectionEntity).findOne(row.connectionId);
        if (!connection || (!this.isAdmin(actor) && !connection.operators.includes(actor.id)))
            throw new NotFoundException("MANAGED_REPOSITORY_NOT_FOUND");
        if (live) {
            if (!connection.enabled) throw new BadRequestException("REPO_CONNECTION_DISABLED");
            if (live.connectionId !== connection.id) throw new ConflictException("REPO_PREVIEW_STALE");
            this.assertNamespace(connection, live.namespaceId);
        }
    }

    private async resolveCurrent(row: ManagedRepositoryEntity, connection: RepositoryConnectionEntity) {
        const provider = this.provider(connection);
        const remote = await this.remote(() => provider.getRepository(row.remoteId));
        this.assertNamespace(connection, remote.namespace.id);
        return { row, connection, provider, remote };
    }

    private async bindRemote(store: Store<ManagedRepositoryEntity>, conn: RepositoryConnectionEntity, source: Repository, actor: RepositoryActor) {
        const criteria = { instanceKey: conn.instanceKey, remoteId: source.id };
        let row = await store.findOne(criteria);
        if (!row) {
            row = store.create({ ...criteria, ...this.repoFields(source), id: randomUUID(), connectionId: conn.id, bound: true, createdBy: actor.id });
            await store.insert(row);
        } else {
            if (row.connectionId !== conn.id) throw new ConflictException("REPO_BOUND_BY_OTHER_CONNECTION");
            row = await store.save(Object.assign(row, this.repoFields(source), { bound: true }));
        }
        return row;
    }

    private repoFields(source: Repository) {
        return { namespaceId: source.namespace.id, namespacePath: source.namespace.path, path: source.path,
            name: source.name, description: source.description, visibility: source.visibility, sshUrl: source.sshUrl,
            webUrl: source.webUrl, defaultBranch: source.defaultBranch, archived: source.archived, lastCheckedAt: new Date() };
    }

    async requireVisibleRepository(actor: RepositoryActor, id: string) {
        return (await this.visibleBinding(actor, id)).row;
    }

    private async visibleBinding(actor: RepositoryActor, id: string) {
        const row = await this.repositories.findOne({ id, bound: true });
        if (!row) throw new NotFoundException("MANAGED_REPOSITORY_NOT_FOUND");
        const connection = await this.connections.findOne(row.connectionId);
        // Do not reveal whether a binding exists under another operator's connection.
        if (!connection || (!this.isAdmin(actor) && !connection.operators.includes(actor.id)))
            throw new NotFoundException("MANAGED_REPOSITORY_NOT_FOUND");
        return { row, connection };
    }

    private isReleaseEligible(row: ManagedRepositoryEntity, connection: RepositoryConnectionEntity) {
        return Boolean(row.defaultBranch && !row.archived && connection.enabled && connection.namespaces.some(ns => ns.id === row.namespaceId));
    }

    private async visibleConnections(actor: RepositoryActor) {
        const rows = await this.connections.find({ order: { name: "ASC" } });
        return rows.filter(row => this.isAdmin(actor) || row.operators.includes(actor.id));
    }

    private async requireConnection(actor: RepositoryActor, id: string, allowDisabled = false) {
        const row = await this.connections.findOne(id);
        if (!row || !this.isAdmin(actor) && !row.operators.includes(actor.id)) throw new NotFoundException("REPO_CONNECTION_NOT_FOUND");
        if (!allowDisabled && !row.enabled) throw new BadRequestException("REPO_CONNECTION_DISABLED");
        return row;
    }

    private assertNamespace(row: RepositoryConnectionEntity, id: string) {
        if (!row.namespaces.some(ns => ns.id === id)) throw new ForbiddenException("REPO_NAMESPACE_NOT_ALLOWED");
    }

    private candidate(kind: RepositoryProviderKind, baseUrl: string, token: string): RepositoryProvider {
        return this.factory(kind, { baseUrl, credential: async () => ({ kind: "access-token", token }) });
    }

    private provider(row: RepositoryConnectionEntity) {
        if (row.provider === "github") return this.factory(row.provider, { baseUrl: row.baseUrl,
            assertRepositoryScope: repo => this.assertNamespace(row, repo.namespace.id), credential: async () => {
                const app = await this.githubApps.findOne({ connectionId: row.id });
                if (!app || app.state !== "installed" || !app.appId || !app.installationId || !app.privateKeyRef)
                    throw new ForbiddenException("GITHUB_APP_REVOKED");
                return { kind: "github-app", appId: app.appId, installationId: app.installationId,
                    privateKey: await this.secrets.resolve(app.privateKeyRef, defaultEnvironment, "github-app:" + app.id) };
            } });
        return this.factory(row.provider, { baseUrl: row.baseUrl, assertRepositoryScope: repo => this.assertNamespace(row, repo.namespace.id),
            credential: async () => ({ kind: "access-token",
            token: await this.secrets.resolve(row.credentialRef, defaultEnvironment, "repo-provider:" + row.id) }) });
    }

    private connectionView(actor: RepositoryActor, row: RepositoryConnectionEntity) {
        return { id: row.id, name: row.name, provider: row.provider, baseUrl: row.baseUrl, authMode: row.authMode, namespaces: row.namespaces,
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
    private audit(actor: RepositoryActor, action: string, data: Record<string, unknown>) {
        return this.logs.createLog({ module: "managed-repository", action, description: action, userId: actor.id, afterData: data });
    }
}
