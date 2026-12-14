import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { Connection, createConnection } from "typeorm";
import { ConflictException, ForbiddenException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { createRepositoryProvider } from "@mosaic-base/repository-provider";
import type { RepositoryProvider } from "@mosaic-base/repository-provider";
import { UserType } from "../../shared/enums/user.enum";
import { OperationLogService } from "../../shared/services/operation-log.service";
import { DeployControlPlane1793300000000 } from "../../migrations/1793300000000-DeployControlPlane";
import { ManagedRepositoryAccess1795300000000 } from "../../migrations/1795300000000-ManagedRepositoryAccess";
import { RepositoryProviderOnboardingMcp1797300000000 } from "../../migrations/1797300000000-RepositoryProviderOnboardingMcp";
import { RepositoryIdentityMigration1797400000000 } from "../../migrations/1797400000000-RepositoryIdentityMigration";
import { UniqueManagedReleaseSource1795400000000 } from "../../migrations/1795400000000-UniqueManagedReleaseSource";
import { SecretsManagement1793200000000 } from "../../migrations/1793200000000-SecretsManagement";
import { ApplicationSecretEnrollment1797700000000 } from "../../migrations/1797700000000-ApplicationSecretEnrollment";
import { PrivateDeploymentOrigins1798000000000 } from "../../migrations/1798000000000-PrivateDeploymentOrigins";
import { ApplicationDisplayNameOverride1798200000000 } from "../../migrations/1798200000000-ApplicationDisplayNameOverride";
import { RepositoryManagementCommand1798300000000 } from "../../migrations/1798300000000-RepositoryManagementCommand";
import { SecretsService } from "../secrets/secrets.service";
import { ApplicationSecretEnrollmentEntity } from "../deploy/entities/application-secret-enrollment.entity";
import { CodeSourceEntity } from "../deploy/entities/code-source.entity";
import { DeployableAppEntity } from "../deploy/entities/deployable-app.entity";
import { RemoteEndpointPolicy } from "../deploy/onboarding/remote-endpoint-policy";
import { ONBOARDING_ENTITIES } from "../deploy/onboarding/onboarding.entity";
import { ManagedRepositoriesService } from "../deploy/repositories/managed-repositories.service";
import { RepositoryCredentialService } from "../deploy/repositories/repository-credential.service";
import { RepositoryGrantsService } from "../deploy/repositories/repository-grants.service";
import { REPOSITORY_MANAGEMENT_ENTITIES, RepositoryCredentialTicketEntity, RepositoryManagementCommandEntity } from "../deploy/repositories/repository-management.entity";
import { GitHubAppFlowEntity } from "../deploy/repositories/github-app.entity";
import { ManagedRepositoryEntity, REPOSITORY_ENTITIES, RepositoryConnectionEntity, RepositoryCreateReceiptEntity, RepositoryGrantEntity, RepositoryGrantKeyEntity } from "../deploy/repositories/storage.entity";
import { RepositoryManagementMcpService } from "./repository-management-mcp.service";

const admin = { id: "1", type: UserType.SUPER_ADMIN };
const writer = { id: "2", type: UserType.ORDINARY_USER };
const other = { id: "3", type: UserType.ORDINARY_USER };
const ns = { id: "10", path: "org", kind: "organization", parentId: null, depth: 0 };
const team = { id: "12", path: "team", kind: "organization", parentId: null, depth: 0 };
const input = { name: "fixture", baseUrl: "https://git.invalid", provider: "gitea" as const, credentialToken: "disposable-fixture", namespaces: ["org"], operatorIds: ["2"] };
const bootstrap = "platform:deploy:bootstrap", deployRead = "platform:deploy:read", deployWrite = "platform:deploy:write";
const adminScopes = [deployRead, deployWrite, bootstrap];
const writerScopes = [deployRead, deployWrite];
const held: Record<string, string[]> = { "1": [bootstrap, deployRead, deployWrite, "deploy:*"], "2": [deployRead, deployWrite, "deploy:*"], "3": [] };
const clientId = "fixture-client";

describe("repository management over MCP", () => {
    let db: Connection;
    let repositories: ManagedRepositoriesService;
    let grants: RepositoryGrantsService;
    let credential: RepositoryCredentialService;
    let service: RepositoryManagementMcpService;
    let supplier: RepositoryProvider;
    let remote: { id: string; namespace: typeof ns; name: string; path: string; description: string; visibility: string; sshUrl: string; webUrl: string; defaultBranch: string; archived: boolean };
    let secrets: { writeInternal: jest.Mock; resolve: jest.Mock };
    let github: { list: jest.Mock; archive: jest.Mock; recover: jest.Mock; requireReady: jest.Mock };
    let oauth: { isSetupCallbackGrantCurrent: jest.Mock; issuer: string };

    beforeEach(async () => {
        db = await createConnection({ name: randomUUID(), type: "better-sqlite3", database: ":memory:", synchronize: false,
            entities: [ApplicationSecretEnrollmentEntity, ...REPOSITORY_ENTITIES, ...ONBOARDING_ENTITIES, ...REPOSITORY_MANAGEMENT_ENTITIES, CodeSourceEntity, DeployableAppEntity] });
        const runner = db.createQueryRunner();
        for (const migration of [new DeployControlPlane1793300000000(), new ManagedRepositoryAccess1795300000000(), new RepositoryProviderOnboardingMcp1797300000000(),
            new UniqueManagedReleaseSource1795400000000(), new SecretsManagement1793200000000(), new ApplicationSecretEnrollment1797700000000(),
            new PrivateDeploymentOrigins1798000000000(), new ApplicationDisplayNameOverride1798200000000(), new RepositoryManagementCommand1798300000000()])
            await migration.up(runner);
        await new RepositoryIdentityMigration1797400000000(async () => { throw new Error("no existing rows expected"); }).up(runner);
        await runner.release();
        remote = { id: "30", namespace: ns, name: "sample", path: "org/sample", description: "", visibility: "private",
            sshUrl: "git@git.invalid:org/sample.git", webUrl: "https://git.invalid/org/sample", defaultBranch: "main", archived: false };
        const credentials = new Map<string, string>();
        secrets = {
            writeInternal: jest.fn(async (ref: string, _environment: string, value: string) => { credentials.set(ref, value); return { version: 1 }; }),
            resolve: jest.fn(async (ref: string) => credentials.get(ref)),
        } as unknown as typeof secrets;
        supplier = {
            inspectConnection: jest.fn(async () => ({ id: "8", username: "robot" })),
            negotiateVersion: jest.fn(async () => ({ version: "1.22.1", apiVersion: "v1" })),
            getNamespace: jest.fn(async (ref: { id?: string; path?: string }) => "path" in ref && ref.path === "team" || !("path" in ref) && ref.id === "12" ? team : ns),
            listRepositories: jest.fn(async () => ({ items: [remote], nextPage: null })),
            getRepository: jest.fn(async () => remote),
            updateDescription: jest.fn(async (_id, description) => ({ ...remote, description })),
            listBranches: jest.fn(async () => ({ items: [{ name: "main", sha: "a".repeat(40) }], nextPage: null })),
        } as unknown as RepositoryProvider;
        const logs = { createLog: jest.fn(async () => null) } as unknown as OperationLogService;
        const factory = jest.fn(() => supplier);
        github = { list: jest.fn(async () => [] as unknown[]), archive: jest.fn(), recover: jest.fn(), requireReady: jest.fn() };
        repositories = new ManagedRepositoriesService(db.getRepository(RepositoryConnectionEntity), db.getRepository(ManagedRepositoryEntity),
            db.getRepository(RepositoryCreateReceiptEntity), db.getRepository(RepositoryGrantEntity), db.getRepository(GitHubAppFlowEntity), secrets as never, logs,
            factory as typeof createRepositoryProvider, github as any, {} as any, new RemoteEndpointPolicy());
        const targets = { get: jest.fn(async (targetId: string) => ({ targetId, state: "active" })) };
        grants = new RepositoryGrantsService(db.getRepository(RepositoryGrantEntity), db.getRepository(RepositoryGrantKeyEntity), repositories, targets as any, secrets as never, logs);
        oauth = { isSetupCallbackGrantCurrent: jest.fn(async () => true), issuer: "https://site.example.test" };
        credential = new RepositoryCredentialService(db.getRepository(RepositoryCredentialTicketEntity), db.getRepository(RepositoryConnectionEntity), repositories, logs, oauth as never);
        service = new RepositoryManagementMcpService(db.getRepository(RepositoryManagementCommandEntity), repositories, grants, github as any, credential,
            { findUserPermissionCodes: async (id: string) => held[id] ?? [] } as any,
            { get: (key: string) => key === "MOSAIC_ADMIN_PUBLIC_URL" ? "https://admin.example.test" : undefined } as any,
            oauth as any);
    });
    afterEach(async () => { jest.restoreAllMocks(); await db?.close(); });

    const call = (name: string, params: Record<string, unknown>, actor = admin as Record<string, unknown>, scopes: readonly string[] = adminScopes) =>
        service.execute(name, params, actor as never, clientId, scopes, { requestId: "fixture", grantId: "grant-1", metadata: {} });
    const manageConnection = (connectionId: string, action: string, extra: Record<string, unknown> = {}, actor?, scopes?) =>
        call("deploy_manage_repository_connection", { commandId: randomUUID(), connectionId, action, ...extra }, actor, scopes);
    const manageRepository = (repositoryId: string, action: string, input?: unknown, actor?, scopes?) =>
        call("deploy_manage_repository", { commandId: randomUUID(), repositoryId, action, ...(input === undefined ? {} : { input }) }, actor, scopes);

    async function tokenConnection() {
        const connection = await repositories.createConnection(admin, input);
        return { connection, repository: await repositories.bind(writer, connection.id, remote.id) };
    }

    it("returns a safe connection detail within the reader's scope", async () => {
        const { connection } = await tokenConnection();
        const detail = await call("deploy_get_repository_connection", { connectionId: connection.id }) as unknown as Record<string, unknown>;
        expect(detail).toMatchObject({ connectionId: connection.id, state: "READY", strategy: "access-token", repositoryCount: 1, operatorIds: ["2"],
            namespaces: [{ id: "10", path: "org", kind: "organization" }], repositories: [{ path: "org/sample" }] });
        expect(JSON.stringify(detail)).not.toMatch(/disposable-fixture|credentialRef|TOKEN_/);
        const asOperator = await call("deploy_get_repository_connection", { connectionId: connection.id }, writer, writerScopes) as Record<string, unknown>;
        expect(asOperator).toMatchObject({ connectionId: connection.id, repositoryCount: 1 });
        expect(asOperator.operatorIds).toBeUndefined();
        await expect(call("deploy_get_repository_connection", { connectionId: connection.id }, other, [])).rejects.toThrow("SETUP_ACCESS_DENIED");
        await expect(call("deploy_get_repository_connection", { connectionId: randomUUID() })).rejects.toThrow("SETUP_RESOURCE_NOT_FOUND");
    });

    it("keeps connection-level actions with the bootstrap super administrator and replays a command from its record", async () => {
        const { connection } = await tokenConnection();
        await expect(manageConnection(connection.id, "disable", {}, writer, writerScopes)).rejects.toThrow("SETUP_ACCESS_DENIED");
        await expect(manageConnection(connection.id, "disable", {}, admin, writerScopes)).rejects.toThrow("SETUP_ACCESS_DENIED");
        const commandId = randomUUID();
        expect(await call("deploy_manage_repository_connection", { commandId, connectionId: connection.id, action: "disable" }))
            .toMatchObject({ commandId, replayed: false, action: "disable", connection: { enabled: false } });
        await expect(repositories.discover(writer, connection.id, ns.id, 1)).rejects.toThrow("REPO_CONNECTION_DISABLED");
        expect(await call("deploy_manage_repository_connection", { commandId, connectionId: connection.id, action: "disable" }))
            .toMatchObject({ replayed: true, connection: { enabled: false } });
        await expect(call("deploy_manage_repository_connection", { commandId, connectionId: connection.id, action: "enable" })).rejects.toThrow("SETUP_COMMAND_REUSED");
        expect(await manageConnection(connection.id, "enable")).toMatchObject({ connection: { enabled: true } });
        expect(await manageConnection(connection.id, "probe")).toMatchObject({ connection: { lastCheckCode: "IDENTITY_VERIFIED" } });
        await expect(manageConnection(connection.id, "update")).rejects.toThrow("SETUP_INPUT_INVALID");
        await expect(manageConnection(connection.id, "update", { input: { namespaces: ["org"], enabled: true } })).rejects.toThrow("SETUP_INPUT_INVALID");
        await expect(manageConnection(connection.id, "rotate")).rejects.toThrow("SETUP_INPUT_INVALID");
        expect(await manageConnection(connection.id, "update", { input: { namespaces: ["team"], operatorIds: [] } }))
            .toMatchObject({ connection: { operatorIds: [], namespaces: [{ id: "12", path: "team", kind: "organization" }] } });
    });

    it("hands reauthorization to a one-time browser link and refuses actions that do not apply to the connection", async () => {
        const { connection } = await tokenConnection();
        const issued = await manageConnection(connection.id, "reauthorize") as unknown as { browserAction: { kind: string; method: string; url: string; expiresAt: string } };
        expect(issued.browserAction).toMatchObject({ kind: "credential-enrollment", method: "GET" });
        const url = new URL(issued.browserAction.url);
        expect(url.origin).toBe("https://admin.example.test");
        expect(url.pathname).toMatch(/^\/api\/deploy\/repository-credentials\/[A-Za-z0-9_-]{43}$/);
        expect(new Date(issued.browserAction.expiresAt).getTime()).toBeGreaterThan(Date.now());
        expect(JSON.stringify(issued)).not.toMatch(/disposable-fixture|tokenHash/);
        await expect(manageConnection(connection.id, "archive")).rejects.toThrow("REPOSITORY_ACTION_NOT_APPLICABLE");

        await db.getRepository(RepositoryConnectionEntity).update(connection.id, { provider: "github", authMode: "github-app" });
        await expect(manageConnection(connection.id, "reauthorize")).rejects.toThrow("REPOSITORY_ACTION_NOT_APPLICABLE");
        github.list.mockResolvedValue([]);
        await expect(manageConnection(connection.id, "archive")).rejects.toThrow("REPOSITORY_ACTION_NOT_APPLICABLE");
        github.list.mockResolvedValue([{ id: "flow-1", connectionId: connection.id, appId: "6190034", installationId: "192246241" }]);
        github.archive.mockResolvedValue({ archived: true });
        expect(await manageConnection(connection.id, "archive")).toMatchObject({ action: "archive", archived: true });
        expect(github.archive).toHaveBeenCalledWith(admin, "flow-1");
        expect(await call("deploy_get_repository_connection", { connectionId: connection.id })).toMatchObject({ github: { appId: "6190034", installationId: "192246241" } });
        github.archive.mockRejectedValue(new ConflictException("GITHUB_APP_ARCHIVE_IN_USE"));
        await expect(manageConnection(connection.id, "archive")).rejects.toThrow("GITHUB_APP_ARCHIVE_IN_USE");
    });

    it("lets a repository operator refresh, edit, revoke and unbind without bootstrap and keeps outsiders out", async () => {
        const { connection, repository } = await tokenConnection();
        expect(await manageRepository(repository.id, "refresh", undefined, writer, writerScopes))
            .toMatchObject({ action: "refresh", repository: { repositoryId: repository.id, path: "org/sample", defaultBranch: "main" } });
        expect(await manageRepository(repository.id, "update", { description: "Notes service" }, writer, writerScopes))
            .toMatchObject({ repository: { description: "Notes service" } });
        await expect(manageRepository(repository.id, "update", { description: "x".repeat(501) }, writer, writerScopes)).rejects.toThrow("SETUP_INPUT_INVALID");
        await expect(manageRepository(repository.id, "refresh", undefined, other, writerScopes)).rejects.toThrow("SETUP_ACCESS_DENIED");
        await expect(service.execute("deploy_manage_repository", { commandId: randomUUID(), repositoryId: randomUUID(), action: "refresh" },
            { id: "2", type: UserType.ORDINARY_USER } as never, clientId, writerScopes)).rejects.toThrow("SETUP_RESOURCE_NOT_FOUND");
        await expect(manageRepository(repository.id, "refresh", undefined, other, [])).rejects.toThrow("SETUP_ACCESS_DENIED");

        const grantId = randomUUID();
        await db.getRepository(RepositoryGrantEntity).insert({ id: grantId, repositoryId: repository.id, targetId: "1", state: "verified", currentVersion: 1, createdBy: admin.id });
        await expect(manageRepository(repository.id, "unbind", undefined, writer, writerScopes)).rejects.toThrow("MANAGED_REPOSITORY_IN_USE");
        await expect(manageRepository(repository.id, "revoke-grant", { targetId: "2" }, writer, writerScopes)).rejects.toThrow("SETUP_RESOURCE_NOT_FOUND");
        await expect(manageRepository(repository.id, "revoke-grant", { targetId: "abc" }, writer, writerScopes)).rejects.toThrow("SETUP_INPUT_INVALID");
        const revoke = jest.spyOn(grants, "revoke").mockResolvedValue({ id: grantId, targetId: "1", state: "revoked", lastOperationCode: null } as never);
        expect(await manageRepository(repository.id, "revoke-grant", { targetId: "1" }, writer, writerScopes))
            .toMatchObject({ action: "revoke-grant", repositoryId: repository.id, grant: { grantId, targetId: "1", state: "revoked" } });
        expect(revoke).toHaveBeenCalledWith(writer, repository.id, grantId);
        await db.getRepository(RepositoryGrantEntity).update(grantId, { state: "revoked" });
        expect(await manageRepository(repository.id, "unbind", undefined, writer, writerScopes)).toMatchObject({ unbound: true });
        expect(await repositories.listRepositories(writer)).toEqual([]);
        expect(connection.id).toBe(connection.id);
    });

    it.each(["key still listed", "confirmation unavailable"])("keeps a grant and its binding protected when revoke is unconfirmed: %s", async outcome => {
        const { repository } = await tokenConnection();
        let installed: any;
        supplier.listDeployKeys = jest.fn(async () => ({ items: installed ? [installed] : [], nextPage: null }));
        supplier.addReadOnlyDeployKey = jest.fn(async (_id, key) => installed = { ...key, id: "9", readOnly: true });
        supplier.getDeployKey = jest.fn(async () => installed);
        supplier.removeDeployKey = jest.fn(async () => undefined);
        const grant = await grants.grant(writer, repository.id, "1");
        expect(grant.state).toBe("registered");
        (supplier.listDeployKeys as jest.Mock).mockClear();
        if (outcome === "confirmation unavailable") {
            (supplier.listDeployKeys as jest.Mock).mockImplementationOnce(async () => ({ items: [installed], nextPage: null }))
                .mockRejectedValueOnce(new Error("supplier confirmation unavailable"));
        }

        const params = { commandId: randomUUID(), repositoryId: repository.id, action: "revoke-grant", input: { targetId: "1" } };
        const expectedCode = outcome === "key still listed" ? "REPO_GRANT_REVOKE_UNCONFIRMED" : "REPO_GRANT_UNCONFIRMED";
        expect(await call("deploy_manage_repository", params, writer, writerScopes)).toMatchObject({
            action: "revoke-grant", grant: { grantId: grant.id, targetId: "1", state: "revoke-pending", lastOperationCode: expectedCode },
        });
        expect(supplier.removeDeployKey).toHaveBeenCalledWith(remote.id, "9");
        expect(supplier.listDeployKeys).toHaveBeenCalledTimes(2);
        expect(supplier.listDeployKeys).toHaveBeenNthCalledWith(1, remote.id, 1);
        expect(supplier.listDeployKeys).toHaveBeenNthCalledWith(2, remote.id, 1);
        expect(await call("deploy_manage_repository", params, writer, writerScopes)).toMatchObject({ replayed: true, grant: { state: "revoke-pending" } });
        expect(supplier.removeDeployKey).toHaveBeenCalledTimes(1);
        expect(await db.getRepository(RepositoryGrantEntity).findOneOrFail(grant.id)).toMatchObject({ state: "revoke-pending", lastOperationCode: expectedCode });
        expect(await db.getRepository(RepositoryGrantKeyEntity).findOneOrFail({ grantId: grant.id })).toMatchObject({ state: "registered" });
        await expect(manageRepository(repository.id, "unbind", undefined, writer, writerScopes)).rejects.toThrow("MANAGED_REPOSITORY_IN_USE");
        expect(await db.getRepository(ManagedRepositoryEntity).findOneOrFail(repository.id)).toMatchObject({ bound: true });
    });

    it.each(["GITHUB_APP_INSTALLATION_SCOPE_MISMATCH", "GITHUB_APP_PERMISSIONS_INSUFFICIENT"])(
        "enables GitHub connections through recover and preserves state on %s", async failure => {
            const { connection } = await tokenConnection();
            const connections = db.getRepository(RepositoryConnectionEntity);
            await connections.update(connection.id, { provider: "github", authMode: "github-app", enabled: false, lastCheckCode: "GITHUB_APP_REVOKED" });
            const before = await connections.findOneOrFail(connection.id);
            github.recover.mockRejectedValueOnce(new ForbiddenException(failure));
            await expect(manageConnection(connection.id, "enable")).rejects.toThrow(failure);
            expect(github.recover).toHaveBeenCalledWith(admin, connection.id, undefined);
            expect(await connections.findOneOrFail(connection.id)).toEqual(before);

            github.recover.mockImplementationOnce(async (_actor, id) => {
                await connections.update(id, { enabled: true, lastCheckCode: "IDENTITY_VERIFIED" });
                return connections.findOneOrFail(id);
            });
            expect(await manageConnection(connection.id, "enable")).toMatchObject({ action: "enable", connection: { connectionId: connection.id, enabled: true, lastCheckCode: "IDENTITY_VERIFIED" } });
            expect(github.recover).toHaveBeenCalledTimes(2);
            expect(github.recover).toHaveBeenLastCalledWith(admin, connection.id, undefined);
            expect(await connections.findOneOrFail(connection.id)).toMatchObject({ enabled: true, lastCheckCode: "IDENTITY_VERIFIED" });
        });

    it("reports an interrupted command as unconfirmed and a running one as in progress instead of replaying them", async () => {
        const { connection } = await tokenConnection();
        const commandId = randomUUID();
        const fingerprint = createHashFingerprint(connection.id);
        await db.getRepository(RepositoryManagementCommandEntity).insert({ id: commandId, commandId, actorId: admin.id, clientId,
            resourceType: "connection", resourceId: connection.id, action: "disable", fingerprint, state: "pending", result: null, failureCode: null, completedAt: null });
        await expect(call("deploy_manage_repository_connection", { commandId, connectionId: connection.id, action: "disable" })).rejects.toThrow("SETUP_COMMAND_IN_PROGRESS");
        await db.getRepository(RepositoryManagementCommandEntity).update(commandId, { createdAt: new Date(Date.now() - 60_000) });
        await expect(call("deploy_manage_repository_connection", { commandId, connectionId: connection.id, action: "disable" })).rejects.toThrow("SETUP_OUTCOME_UNCONFIRMED");
        expect((await db.getRepository(RepositoryManagementCommandEntity).findOneOrFail(commandId)).state).toBe("pending");
        expect((await repositories.listConnections(admin)).find(row => row.id === connection.id)?.enabled).toBe(true);
        await expect(call("deploy_manage_repository_connection", { commandId, connectionId: connection.id, action: "enable" })).rejects.toThrow("SETUP_COMMAND_REUSED");
    });

    it("uses SQLite uniqueness to prevent two requests that both missed the claim from executing twice", async () => {
        const { repository } = await tokenConnection();
        let finish!: () => void;
        let entered!: () => void;
        const started = new Promise<void>(resolve => { entered = resolve; });
        const waiting = new Promise<void>(resolve => { finish = resolve; });
        (supplier.updateDescription as jest.Mock).mockImplementationOnce(async (_id, description) => {
            entered();
            await waiting;
            return { ...remote, description };
        });
        const params = { commandId: randomUUID(), repositoryId: repository.id, action: "update", input: { description: "changed" } };
        const original = call("deploy_manage_repository", params, writer, writerScopes);
        await started;
        // Simulate the competing read having completed before the first insert committed.
        jest.spyOn(db.getRepository(RepositoryManagementCommandEntity), "findOne").mockResolvedValueOnce(undefined);
        try {
            await expect(call("deploy_manage_repository", params, writer, writerScopes)).rejects.toThrow("SETUP_COMMAND_IN_PROGRESS");
        } finally {
            finish();
        }
        expect(await original).toMatchObject({ replayed: false, repository: { description: "changed" } });
        expect(supplier.updateDescription).toHaveBeenCalledTimes(1);
    });

    it.each(["primary", "actor-client-command"])("recognizes an actual SQLite %s claim conflict", async key => {
        const { connection } = await tokenConnection();
        const commandId = randomUUID();
        const commands = db.getRepository(RepositoryManagementCommandEntity);
        await commands.insert({ id: key === "primary" ? commandId : randomUUID(), commandId,
            actorId: key === "primary" ? writer.id : admin.id, clientId, resourceType: "connection", resourceId: connection.id,
            action: "disable", fingerprint: createHashFingerprint(connection.id), state: "pending", result: null, failureCode: null, completedAt: null });
        if (key === "primary") jest.spyOn(commands, "findOne").mockResolvedValueOnce(undefined);
        const update = jest.spyOn(repositories, "updateConnection");
        await expect(call("deploy_manage_repository_connection", { commandId, connectionId: connection.id, action: "disable" }))
            .rejects.toThrow("SETUP_COMMAND_IN_PROGRESS");
        expect(update).not.toHaveBeenCalled();
    });

    it("only maps precisely identified database claim conflicts and propagates other insertion errors", async () => {
        const { connection } = await tokenConnection();
        const commands = db.getRepository(RepositoryManagementCommandEntity);
        const primary = db.namingStrategy.primaryKeyName("op_repo_management_command", ["id"]);
        const error = (driverError: Record<string, unknown>) => Object.assign(new Error("insert failed"), { driverError });
        const conflicts: Error[] = [
            error({ code: "23505", table: "op_repo_management_command", constraint: primary }),
            error({ code: "23505", table: "op_repo_management_command", constraint: "uq_repo_management_command" }),
            error({ code: "ER_DUP_ENTRY", sqlMessage: "Duplicate entry 'x' for key 'op_repo_management_command.PRIMARY'" }),
            error({ code: "ER_DUP_ENTRY", sqlMessage: "Duplicate entry 'x' for key 'uq_repo_management_command'" }),
        ];
        const unrelated = [
            error({ code: "SQLITE_BUSY", message: "database is locked" }),
            error({ code: "SQLITE_CONSTRAINT_NOTNULL", message: "NOT NULL constraint failed: op_repo_management_command.actor_id" }),
            error({ code: "23505", table: "op_repo_management_command", constraint: "some_other_unique_index" }),
            error({ code: "23505", table: "another_table", constraint: primary }),
            error({ code: "ER_DUP_ENTRY", sqlMessage: "Duplicate entry 'x' for key 'another_table.PRIMARY'" }),
            error({ code: "SQLITE_CONSTRAINT_UNIQUE", message: "UNIQUE constraint failed: op_repo_management_command.action" }),
            error({ code: "23505" }),
            new Error("connection unavailable"),
        ];
        const insert = jest.spyOn(commands, "insert");
        const update = jest.spyOn(repositories, "updateConnection");
        for (const failure of [...conflicts, ...unrelated]) {
            insert.mockRejectedValueOnce(failure);
            const request = call("deploy_manage_repository_connection", { commandId: randomUUID(), connectionId: connection.id, action: "disable" });
            if (conflicts.includes(failure)) await expect(request).rejects.toThrow("SETUP_COMMAND_IN_PROGRESS");
            else await expect(request).rejects.toBe(failure);
        }
        expect(update).not.toHaveBeenCalled();
        expect(await commands.count()).toBe(0);
    });

    it("rechecks operator access before replay, including an unbound repository", async () => {
        const { connection, repository } = await tokenConnection();
        const params = { commandId: randomUUID(), repositoryId: repository.id, action: "unbind" };
        expect(await call("deploy_manage_repository", params, writer, writerScopes)).toMatchObject({ unbound: true });
        expect(await call("deploy_manage_repository", params, writer, writerScopes)).toMatchObject({ replayed: true, unbound: true });
        await repositories.updateConnection(admin, connection.id, { operatorIds: [] });
        await expect(call("deploy_manage_repository", params, writer, writerScopes)).rejects.toThrow("SETUP_RESOURCE_NOT_FOUND");
    });

    it("does not repeat a remote mutation after an unknown failure", async () => {
        const { repository } = await tokenConnection();
        const mutation = supplier.updateDescription as jest.Mock;
        mutation.mockRejectedValueOnce(new Error("connection lost after remote mutation"));
        const params = { commandId: randomUUID(), repositoryId: repository.id, action: "update", input: { description: "changed" } };
        await expect(call("deploy_manage_repository", params, writer, writerScopes)).rejects.toThrow();
        await expect(call("deploy_manage_repository", params, writer, writerScopes)).rejects.toThrow("SETUP_OUTCOME_UNCONFIRMED");
        expect(mutation).toHaveBeenCalledTimes(1);
    });

    it("allows the original operation to finish after a concurrent request sees an unconfirmed outcome", async () => {
        const { repository } = await tokenConnection();
        let finish!: () => void;
        let entered!: () => void;
        const started = new Promise<void>(resolve => { entered = resolve; });
        const waiting = new Promise<void>(resolve => { finish = resolve; });
        (supplier.updateDescription as jest.Mock).mockImplementationOnce(async (_id, description) => {
            entered();
            await waiting;
            return { ...remote, description };
        });
        const params = { commandId: randomUUID(), repositoryId: repository.id, action: "update", input: { description: "changed" } };
        const original = call("deploy_manage_repository", params, writer, writerScopes);
        await started;
        await db.getRepository(RepositoryManagementCommandEntity).update(params.commandId, { createdAt: new Date(Date.now() - 60_000) });
        await expect(call("deploy_manage_repository", params, writer, writerScopes)).rejects.toThrow("SETUP_OUTCOME_UNCONFIRMED");
        finish();
        expect(await original).toMatchObject({ replayed: false, repository: { description: "changed" } });
        expect(await call("deploy_manage_repository", params, writer, writerScopes)).toMatchObject({ replayed: true });
        expect(supplier.updateDescription).toHaveBeenCalledTimes(1);
    });

    it("keeps the connection unchanged until enrollment and enforces ticket ownership and expiry", async () => {
        const { connection } = await tokenConnection();
        const connections = db.getRepository(RepositoryConnectionEntity);
        const tickets = db.getRepository(RepositoryCredentialTicketEntity);
        await connections.update(connection.id, { enabled: false, lastCheckCode: "REPO_CONNECTION_REVOKED" });
        const before = await connections.findOneOrFail(connection.id);
        secrets.writeInternal.mockClear();
        (supplier.inspectConnection as jest.Mock).mockClear();
        const issued = await manageConnection(connection.id, "reauthorize") as unknown as { browserAction: { url: string } };
        const token = new URL(issued.browserAction.url).pathname.split("/").pop()!;
        expect(await connections.findOneOrFail(connection.id)).toEqual(before);
        expect(secrets.writeInternal).not.toHaveBeenCalled();
        expect(supplier.inspectConnection).not.toHaveBeenCalled();
        const ticket = await tickets.findOneOrFail({ connectionId: connection.id });
        expect(ticket).toMatchObject({ actorId: admin.id, clientId, connectionId: connection.id, state: "active", result: { grantId: "grant-1" } });
        expect(oauth.isSetupCallbackGrantCurrent).toHaveBeenCalledWith("grant-1", admin.id, clientId);
        const submission = { csrfToken: token, credential: "blocked-fixture", origin: "https://admin.example.test" };
        expect(await credential.form(writer.id, token)).toEqual({ expired: true });
        await expect(credential.submit(writer, token, submission)).rejects.toThrow("SETUP_ACCESS_DENIED");
        expect(await credential.form(admin.id, token)).toEqual({ expired: false, csrfToken: token });
        await tickets.update(ticket.id, { expiresAt: new Date(Date.now() - 60_000) });
        expect(await credential.form(admin.id, token)).toEqual({ expired: true });
        await expect(credential.submit(admin, token, submission)).rejects.toThrow("SETUP_FLOW_EXPIRED");
        expect(await tickets.findOneOrFail(ticket.id)).toMatchObject({ state: "active" });
        expect(await connections.findOneOrFail(connection.id)).toEqual(before);
        expect(secrets.writeInternal).not.toHaveBeenCalled();
        expect(supplier.inspectConnection).not.toHaveBeenCalled();
    });

    it("turns the browser enrollment into one verified credential rotation", async () => {
        const { connection } = await tokenConnection();
        const issued = await manageConnection(connection.id, "reauthorize") as unknown as { browserAction: { url: string } };
        const token = new URL(issued.browserAction.url).pathname.split("/").pop()!;
        expect(await credential.form(writer.id, token)).toEqual({ expired: true });
        expect(await credential.form(admin.id, token)).toEqual({ expired: false, csrfToken: token });
        await expect(credential.submit(admin, token, { csrfToken: token, credential: "replacement-fixture", origin: "https://evil.example.test" }))
            .rejects.toThrow("SETUP_CALLBACK_ORIGIN_INVALID");
        await expect(credential.submit(admin, token, { csrfToken: "wrong", credential: "replacement-fixture", origin: "https://admin.example.test" }))
            .rejects.toThrow("SETUP_CSRF_INVALID");
        expect(await credential.submit(admin, token, { csrfToken: token, credential: "replacement-fixture", origin: "https://admin.example.test" }))
            .toEqual({ redirectUrl: "https://admin.example.test/repositories" });
        expect(secrets.writeInternal).toHaveBeenCalledWith(expect.stringMatching(/^repo-connections\/TOKEN_[0-9A-F]{32}$/), "default", "replacement-fixture",
            "repo-connection-rotate:" + connection.id, expect.anything(), { type: "repo-provider", id: connection.id });
        expect(await db.getRepository(RepositoryCredentialTicketEntity).count({ where: { state: "consumed" } })).toBe(1);
        expect(await credential.form(admin.id, token)).toEqual({ expired: true });
        await expect(credential.submit(admin, token, { csrfToken: token, credential: "again", origin: "https://admin.example.test" }))
            .rejects.toThrow("SETUP_FLOW_EXPIRED");

        const revoked = await manageConnection(connection.id, "reauthorize") as unknown as { browserAction: { url: string } };
        const revokedToken = new URL(revoked.browserAction.url).pathname.split("/").pop()!;
        oauth.isSetupCallbackGrantCurrent.mockResolvedValueOnce(false);
        expect(await credential.form(admin.id, revokedToken)).toEqual({ expired: true });
        oauth.isSetupCallbackGrantCurrent.mockResolvedValueOnce(false);
        await expect(credential.submit(admin, revokedToken, { csrfToken: revokedToken, credential: "blocked-fixture", origin: "https://admin.example.test" }))
            .rejects.toThrow("SETUP_ACCESS_DENIED");
        expect(secrets.writeInternal).not.toHaveBeenCalledWith(expect.anything(), expect.anything(), "blocked-fixture", expect.anything(), expect.anything(), expect.anything());

        const second = await manageConnection(connection.id, "reauthorize") as unknown as { browserAction: { url: string } };
        const token2 = new URL(second.browserAction.url).pathname.split("/").pop()!;
        (supplier.inspectConnection as jest.Mock).mockResolvedValueOnce({ id: "9", username: "someone-else" });
        await expect(credential.submit(admin, token2, { csrfToken: token2, credential: "another-fixture", origin: "https://admin.example.test" }))
            .rejects.toThrow("REPO_CONNECTION_IDENTITY_CHANGED");
        expect(JSON.stringify(await db.getRepository(RepositoryCredentialTicketEntity).find())).not.toMatch(/replacement-fixture|another-fixture/);
    });
});

function createHashFingerprint(resourceId: string) {
    const { createHash } = require("node:crypto") as typeof import("node:crypto");
    return createHash("sha256").update(JSON.stringify({ resourceType: "connection", resourceId, action: "disable", input: null })).digest("hex");
}
