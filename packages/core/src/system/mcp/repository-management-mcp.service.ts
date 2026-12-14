import { HttpException, Injectable, NotFoundException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { ConfigService } from "@nestjs/config";
import { matches } from "@mosaic-base/permission";
import { createHash } from "node:crypto";
import { Repository } from "typeorm";
import { UserType } from "../../shared/enums/user.enum";
import { classifyUniqueConflict } from "../../shared/utils/unique-conflict";
import { BOOTSTRAP_SCOPES, DEPLOY_SCOPES, OAuthService } from "../oauth/oauth.service";
import { PermService } from "../perm/perm.service";
import { onboardingOrigins } from "../deploy/onboarding/onboarding-origins";
import { SetupInvocation } from "../deploy/onboarding/onboarding-audit";
import { OnboardingActorClient, OnboardingError } from "../deploy/onboarding/onboarding-flow.service";
import { GitHubAppsService } from "../deploy/repositories/github-app.service";
import { ManagedRepositoriesService, RepositoryActor } from "../deploy/repositories/managed-repositories.service";
import { RepositoryGrantsService } from "../deploy/repositories/repository-grants.service";
import { RepositoryCredentialService } from "../deploy/repositories/repository-credential.service";
import { RepositoryManagementCommandEntity } from "../deploy/repositories/repository-management.entity";
import { setupFailureCode } from "./mcp-errors";

const [bootstrap] = BOOTSTRAP_SCOPES;
const [deployRead, deployWrite] = DEPLOY_SCOPES;
const CONNECTION_ACTIONS = ["update", "probe", "disable", "enable", "reauthorize", "archive"] as const;
const REPOSITORY_ACTIONS = ["refresh", "update", "unbind", "revoke-grant"] as const;
type ConnectionAction = (typeof CONNECTION_ACTIONS)[number];
type RepositoryAction = (typeof REPOSITORY_ACTIONS)[number];
const COMMAND = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const TARGET = /^[1-9][0-9]{0,19}$/;
// A command that never reached a recorded outcome is reported as unconfirmed instead of being replayed.
const PENDING_TTL_MS = 30_000;
const COMMAND_TABLE = "op_repo_management_command";

/** 连接与托管仓库就绪后的受治理管理。权限、事务和引用检查都在既有服务层,这里只做命令幂等和安全投影。 */
@Injectable()
export class RepositoryManagementMcpService {
    constructor(
        @InjectRepository(RepositoryManagementCommandEntity) private readonly commands: Repository<RepositoryManagementCommandEntity>,
        private readonly repositories: ManagedRepositoriesService,
        private readonly grants: RepositoryGrantsService,
        private readonly github: GitHubAppsService,
        private readonly credentials: RepositoryCredentialService,
        private readonly permissions: PermService,
        private readonly config: ConfigService,
        private readonly oauth: OAuthService,
    ) {}

    async execute(name: string, params: Record<string, unknown>, actor: RepositoryActor, clientId: string, scopes: readonly string[],
        invocation?: SetupInvocation) {
        const held = await this.permissions.findUserPermissionCodes(actor.id, actor.type ?? UserType.ORDINARY_USER);
        const allows = (permission: string) => scopes.includes(permission) && held.some(code => matches(code, permission));
        const admin = actor.type === UserType.SUPER_ADMIN && allows(bootstrap);
        const identity = { actorId: actor.id, clientId };
        const connectionId = String(params.connectionId ?? "");
        const repositoryId = String(params.repositoryId ?? "");
        const metadata = invocation?.metadata ?? {} as Record<string, unknown>;
        try {
            switch (name) {
                case "deploy_get_repository_connection": {
                    if (!allows(deployRead) && !admin) denied();
                    Object.assign(metadata, { resourceType: "connection", connectionId });
                    return await this.connectionDetail(actor, connectionId);
                }
                case "deploy_manage_repository_connection": {
                    // Connection-level actions stay with the bootstrap super administrator, exactly like the other setup writes.
                    if (!admin) denied();
                    const action = this.actionOf(params.action, CONNECTION_ACTIONS);
                    Object.assign(metadata, { resourceType: "connection", connectionId, action });
                    return await this.command(identity, String(params.commandId), "connection", connectionId, action, params.input,
                        () => this.manageConnection(actor, clientId, connectionId, action, params.input, invocation?.grantId));
                }
                case "deploy_manage_repository": {
                    // Repository-level actions follow the bind exception: deploy write plus current connection operator.
                    if (!allows(deployWrite) && !admin) denied();
                    const action = this.actionOf(params.action, REPOSITORY_ACTIONS);
                    Object.assign(metadata, { resourceType: "repository", repositoryId, action });
                    return await this.command(identity, String(params.commandId), "repository", repositoryId, action, params.input,
                        () => this.manageRepository(actor, repositoryId, action, params.input),
                        () => this.repositories.assertCommandAccess(actor, repositoryId));
                }
                default:
                    throw new OnboardingError("SETUP_CAPABILITY_UNSUPPORTED");
            }
        } catch (error) {
            throw this.public(error);
        }
    }

    private async connectionDetail(actor: RepositoryActor, connectionId: string) {
        const [connections, statuses, repositories] = await Promise.all([
            this.repositories.listConnections(actor), this.repositories.setupConnections(actor), this.repositories.listRepositories(actor),
        ]);
        const connection = connections.find(row => row.id === connectionId);
        if (!connection) throw new OnboardingError("SETUP_RESOURCE_NOT_FOUND");
        const status = statuses.find(row => row.connectionId === connectionId);
        const linked = repositories.filter(row => row.connectionId === connectionId);
        const flow = actor.type === UserType.SUPER_ADMIN
            ? (await this.github.list(actor)).find(row => row.connectionId === connectionId) : undefined;
        return {
            connectionId, name: connection.name, provider: connection.provider, instanceId: connection.instanceId, baseUrl: connection.baseUrl,
            strategy: status?.strategy ?? connection.authMode, state: status?.state ?? "FAILED", verification: "snapshot" as const,
            enabled: connection.enabled, identityName: connection.identityName,
            lastCheckedAt: connection.lastCheckedAt ? new Date(connection.lastCheckedAt).toISOString() : null,
            lastCheckCode: connection.lastCheckCode ?? null,
            namespaces: connection.namespaces.map(scope => ({ id: scope.id, path: scope.path, ...(scope.kind ? { kind: scope.kind } : {}) })),
            ...(connection.operatorIds ? { operatorIds: [...connection.operatorIds] } : {}),
            repositoryCount: linked.length,
            repositories: linked.map(row => ({ repositoryId: row.id, path: row.path })),
            ...(flow?.appId ? { github: { appId: flow.appId, installationId: flow.installationId ?? null } } : {}),
        };
    }

    private async manageConnection(actor: RepositoryActor, clientId: string, connectionId: string, action: ConnectionAction, input: unknown, grantId?: string) {
        const connection = (await this.repositories.listConnections(actor)).find(row => row.id === connectionId);
        if (!connection) throw new OnboardingError("SETUP_RESOURCE_NOT_FOUND");
        const token = connection.authMode === "access-token";
        // reauthorize only has a meaning for a stored token; archive is only implemented for GitHub App records.
        if ((action === "reauthorize" && !token) || (action === "archive" && token)) throw new OnboardingError("REPOSITORY_ACTION_NOT_APPLICABLE");
        if (action === "archive") {
            const flow = (await this.github.list(actor)).find(row => row.connectionId === connectionId);
            if (!flow) throw new OnboardingError("REPOSITORY_ACTION_NOT_APPLICABLE");
            await this.github.archive(actor, flow.id);
            return { action, archived: true };
        }
        if (action === "reauthorize") {
            const { returnOrigin } = onboardingOrigins(this.config, this.oauth.issuer);
            if (!grantId) throw new OnboardingError("SETUP_ACCESS_DENIED");
            const issued = await this.credentials.issue(actor, clientId, connectionId,
                { coreOrigin: returnOrigin, returnUrl: returnOrigin + "/repositories", throughAdmin: true, grantId });
            return { action, browserAction: { kind: "credential-enrollment", method: "GET", url: issued.enrollmentUrl, expiresAt: issued.expiresAt } };
        }
        const view = action === "probe" ? await this.repositories.probeConnection(actor, connectionId)
            : await this.repositories.updateConnection(actor, connectionId, action === "disable" ? { enabled: false }
                : action === "enable" ? { enabled: true } : this.updateInput(input));
        return { action, connection: this.connectionView(view) };
    }

    private async manageRepository(actor: RepositoryActor, repositoryId: string, action: RepositoryAction, input: unknown) {
        if (action === "refresh") return { action, repository: this.repositoryView(await this.repositories.refresh(actor, repositoryId)) };
        if (action === "update") {
            const description = (input as Record<string, unknown> | undefined)?.description;
            if (typeof description !== "string" || description.length > 500) throw new OnboardingError("SETUP_INPUT_INVALID");
            return { action, repository: this.repositoryView(await this.repositories.updateDescription(actor, repositoryId, description)) };
        }
        if (action === "unbind") {
            await this.repositories.unbind(actor, repositoryId);
            return { action, repositoryId, unbound: true };
        }
        const targetId = String((input as Record<string, unknown> | undefined)?.targetId ?? "");
        if (!TARGET.test(targetId)) throw new OnboardingError("SETUP_INPUT_INVALID");
        const grant = (await this.repositories.details(actor, repositoryId)).grants.find(row => String(row.targetId) === targetId);
        if (!grant) throw new OnboardingError("SETUP_RESOURCE_NOT_FOUND");
        const revoked = await this.grants.revoke(actor, repositoryId, grant.id);
        return { action, repositoryId, grant: { grantId: revoked.id, targetId: String(revoked.targetId), state: revoked.state, lastOperationCode: revoked.lastOperationCode ?? null } };
    }

    private updateInput(input: unknown) {
        if (!input || typeof input !== "object" || Array.isArray(input)) throw new OnboardingError("SETUP_INPUT_INVALID");
        const record = input as Record<string, unknown>;
        if (Object.keys(record).some(key => !["namespaces", "operatorIds"].includes(key))) throw new OnboardingError("SETUP_INPUT_INVALID");
        // The operator list may be cleared; the namespace scope must keep at least one entry.
        const list = (key: string, min: number, max: number, length: number) => {
            const value = record[key];
            if (value === undefined) return {};
            if (!Array.isArray(value) || value.length < min || value.length > max || value.some(item => typeof item !== "string" || !item || item.length > length))
                throw new OnboardingError("SETUP_INPUT_INVALID");
            return { [key]: [...new Set(value as string[])] };
        };
        const update = { ...list("namespaces", 1, 32, 255), ...list("operatorIds", 0, 100, 64) };
        if (!Object.keys(update).length) throw new OnboardingError("SETUP_INPUT_INVALID");
        return update;
    }

    private async command(identity: OnboardingActorClient, commandId: string, resourceType: "connection" | "repository", resourceId: string,
        action: string, input: unknown, run: () => Promise<unknown>, authorizeReplay?: () => Promise<void>) {
        if (!COMMAND.test(commandId)) throw new OnboardingError("SETUP_INPUT_INVALID");
        const fingerprint = createHash("sha256").update(JSON.stringify({ resourceType, resourceId, action, input: input ?? null })).digest("hex");
        const existing = await this.commands.findOne(commandId);
        if (existing) {
            if (existing.actorId !== identity.actorId || existing.clientId !== identity.clientId || existing.fingerprint !== fingerprint)
                throw new OnboardingError("SETUP_COMMAND_REUSED");
            if (authorizeReplay) await authorizeReplay();
            if (existing.state === "completed") return { commandId, replayed: true, ...(existing.result ?? {}) };
            if (existing.state === "pending") {
                if (Date.now() - existing.createdAt.getTime() < PENDING_TTL_MS) throw new OnboardingError("SETUP_COMMAND_IN_PROGRESS");
                throw new OnboardingError("SETUP_OUTCOME_UNCONFIRMED", { unconfirmed: true });
            }
            // Never repeat an operation after a recorded failure: the remote side may have changed
            // before an error or a lost response. A fresh command requires explicit reconciliation.
            throw new OnboardingError(existing.failureCode ?? "SETUP_OUTCOME_UNCONFIRMED", { unconfirmed: existing.failureCode === "SETUP_OUTCOME_UNCONFIRMED" });
        } else {
            try {
                await this.commands.insert({ id: commandId, commandId, actorId: identity.actorId, clientId: identity.clientId,
                    resourceType, resourceId, action, fingerprint, state: "pending", result: null, failureCode: null, completedAt: null });
            } catch (error) {
                const primaryKey = this.commands.manager.connection.namingStrategy.primaryKeyName(COMMAND_TABLE, ["id"]);
                if (classifyUniqueConflict(error, COMMAND_TABLE, [
                    { name: primaryKey, columns: ["id"] },
                    { name: "PRIMARY", columns: ["id"] },
                    { name: "uq_repo_management_command", columns: ["actor_id", "client_id", "command_id"] },
                ])) throw new OnboardingError("SETUP_COMMAND_IN_PROGRESS");
                throw error;
            }
        }
        try {
            const result = JSON.parse(JSON.stringify(run ? await run() : {})) as Record<string, unknown>;
            await this.commands.update(commandId, { state: "completed", result, completedAt: new Date() });
            return { commandId, replayed: false, ...result };
        } catch (error) {
            const code = error instanceof OnboardingError ? setupFailureCode(error.code)
                : error instanceof HttpException ? setupFailureCode(error.message) : undefined;
            await this.commands.update(commandId, { state: "failed", failureCode: code ?? "SETUP_OUTCOME_UNCONFIRMED", completedAt: new Date() });
            throw error;
        }
    }

    private actionOf<T extends string>(value: unknown, allowed: readonly T[]): T {
        if (typeof value !== "string" || !(allowed as readonly string[]).includes(value)) throw new OnboardingError("SETUP_INPUT_INVALID");
        return value as T;
    }

    private connectionView(view: { id: string; name: string; provider: string; instanceId: string; baseUrl: string; authMode: string;
        namespaces: { id: string; path: string; kind?: string }[]; identityName: string; enabled: boolean; lastCheckedAt: Date | null;
        lastCheckCode: string | null; operatorIds?: string[] }) {
        return {
            connectionId: view.id, name: view.name, provider: view.provider, instanceId: view.instanceId, baseUrl: view.baseUrl, authMode: view.authMode,
            enabled: view.enabled, identityName: view.identityName,
            lastCheckedAt: view.lastCheckedAt ? new Date(view.lastCheckedAt).toISOString() : null, lastCheckCode: view.lastCheckCode ?? null,
            namespaces: view.namespaces.map(scope => ({ id: scope.id, path: scope.path, ...(scope.kind ? { kind: scope.kind } : {}) })),
            ...(view.operatorIds ? { operatorIds: [...view.operatorIds] } : {}),
        };
    }

    private repositoryView(row: { id: string; connectionId: string; remoteId: string; namespaceId: string; path: string; description: string;
        visibility: string; defaultBranch: string | null; archived: boolean; lastCheckedAt: Date }) {
        return { repositoryId: row.id, connectionId: row.connectionId, remoteId: row.remoteId, namespaceId: row.namespaceId, path: row.path,
            description: row.description, visibility: row.visibility, defaultBranch: row.defaultBranch ?? null, archived: row.archived,
            lastCheckedAt: new Date(row.lastCheckedAt).toISOString() };
    }

    private public(error: unknown): unknown {
        if (error instanceof OnboardingError) return error;
        if (error instanceof NotFoundException) return new OnboardingError("SETUP_RESOURCE_NOT_FOUND");
        if (error instanceof HttpException) {
            const code = setupFailureCode(error.message);
            if (code) return new OnboardingError(code);
            if (error.getStatus() === 403) return new OnboardingError("SETUP_ACCESS_DENIED");
            if (error.getStatus() < 500) return new OnboardingError("SETUP_INPUT_INVALID");
        }
        return error;
    }
}

function denied(): never { throw new OnboardingError("SETUP_ACCESS_DENIED"); }
