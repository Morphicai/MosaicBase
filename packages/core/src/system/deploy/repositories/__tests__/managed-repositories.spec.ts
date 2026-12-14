import { PrivateDeploymentOrigins1798000000000 } from "../../../../migrations/1798000000000-PrivateDeploymentOrigins";
import { ApplicationDisplayNameOverride1798200000000 } from "../../../../migrations/1798200000000-ApplicationDisplayNameOverride";
import { ConfigService } from "@nestjs/config";
import { ApplicationSecretEnrollmentService } from "../../apps/application-secret-enrollment.service";
import { SecretsManagement1793200000000 } from "../../../../migrations/1793200000000-SecretsManagement";
import { ApplicationSecretEnrollment1797700000000 } from "../../../../migrations/1797700000000-ApplicationSecretEnrollment";
import { ApplicationSecretEnrollmentEntity } from "../../entities/application-secret-enrollment.entity";
import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { Connection, createConnection } from "typeorm";
import { createRepositoryProvider, RepositoryProviderError } from "@mosaic-base/repository-provider";
import type { Repository as RemoteRepository, RepositoryProvider } from "@mosaic-base/repository-provider";
import { UserType } from "../../../../shared/enums/user.enum";
import { OperationLogService } from "../../../../shared/services/operation-log.service";
import { DeployControlPlane1793300000000 } from "../../../../migrations/1793300000000-DeployControlPlane";
import { ManagedRepositoryAccess1795300000000 } from "../../../../migrations/1795300000000-ManagedRepositoryAccess";
import { UniqueManagedReleaseSource1795400000000 } from "../../../../migrations/1795400000000-UniqueManagedReleaseSource";
import { RepositoryIdentityMigration1797400000000 } from "../../../../migrations/1797400000000-RepositoryIdentityMigration";
import { RepositoryProviderOnboardingMcp1797300000000 } from "../../../../migrations/1797300000000-RepositoryProviderOnboardingMcp";
import { SecretsService } from "../../../secrets/secrets.service";
import { CodeSourceEntity } from "../../entities/code-source.entity";
import { DeployableAppEntity } from "../../entities/deployable-app.entity";
import { AppRegistrationService } from "../../apps/app-registration.service";
import { ManagedRepositoriesService } from "../managed-repositories.service";
import { RepositoryGrantsService } from "../repository-grants.service";
import { ManagedRepositoryEntity, REPOSITORY_ENTITIES, RepositoryConnectionEntity, RepositoryCreateReceiptEntity, RepositoryGrantEntity, RepositoryGrantKeyEntity } from "../storage.entity";
import { RemoteEndpointPolicy } from "../../onboarding/remote-endpoint-policy";
import { ONBOARDING_ENTITIES, OnboardingFlowEntity } from "../../onboarding/onboarding.entity";
import { GitHubAppFlowEntity } from "../github-app.entity";

const admin = { id: "1", type: UserType.SUPER_ADMIN };
const writer = { id: "2", type: UserType.ORDINARY_USER };
const other = { id: "3", type: UserType.ORDINARY_USER };
const ns = { id: "10", path: "org", kind: "organization", parentId: null, depth: 0 };
const sha = "a".repeat(40);
const secondSha = "b".repeat(40);
const input = { name: "fixture", baseUrl: "https://git.invalid", provider: "gitea" as const, credentialToken: "disposable-fixture", namespaces: ["org"], operatorIds: ["2"] };
const yaml = (name: string, domain = `${name}.example.com`, source = "git-deploykey") => `name: ${name}
domains: { prod: ${domain} }
services:
  - key: web
    source: { type: ${source} }
    build: { pack: dockerfile }
    port: 3000
    healthCheck: /
`;

describe("managed repositories on SQLite", () => {
    let db: Connection;
    let permissions: string[];
    let service: ManagedRepositoriesService;
    let grants: RepositoryGrantsService;
    let apps: AppRegistrationService;
    let supplier: RepositoryProvider;
    let targets: any;
    let remote: RemoteRepository;
    let factory: jest.Mock;
    let policy: RemoteEndpointPolicy;
    const credentials = new Map<string, string>();

    beforeEach(async () => {
        credentials.clear();
        permissions = ["platform:deploy:write", "deploy:*"];
        db = await createConnection({ name: randomUUID(), type: "better-sqlite3", database: ":memory:", synchronize: false,
            entities: [ApplicationSecretEnrollmentEntity, ...REPOSITORY_ENTITIES, ...ONBOARDING_ENTITIES, CodeSourceEntity, DeployableAppEntity] });
        const runner = db.createQueryRunner();
        await new DeployControlPlane1793300000000().up(runner);
        await new ManagedRepositoryAccess1795300000000().up(runner);
        await new RepositoryProviderOnboardingMcp1797300000000().up(runner);
        await new RepositoryIdentityMigration1797400000000(async () => { throw new Error("no existing rows expected"); }).up(runner);
        await new UniqueManagedReleaseSource1795400000000().up(runner);
        await new SecretsManagement1793200000000().up(runner);
        await new ApplicationSecretEnrollment1797700000000().up(runner);
        await new PrivateDeploymentOrigins1798000000000().up(runner);
        await new ApplicationDisplayNameOverride1798200000000().up(runner);
        await runner.release();
        remote = { id: "30", namespace: ns, name: "sample", path: "org/sample", description: "", visibility: "private",
            sshUrl: "git@git.invalid:org/sample.git", webUrl: "https://git.invalid/org/sample", defaultBranch: "main", archived: false };
        supplier = {
            inspectConnection: jest.fn(async () => ({ id: "8", username: "robot" })),
            negotiateVersion: jest.fn(async () => ({ version: "1.22.1", apiVersion: "v1" })),
            getNamespace: jest.fn(async () => ns),
            listRepositories: jest.fn(async () => ({ items: [remote], nextPage: null })),
            getRepository: jest.fn(async () => remote),
            createRepository: jest.fn(async () => remote),
            updateDescription: jest.fn(async (_id, description) => ({ ...remote, description })),
            listBranches: jest.fn(async () => ({ items: [{ name: "main", sha }], nextPage: null })),
            listCommits: jest.fn(async () => ({ items: [{ sha, title: "initial" }], nextPage: null })),
            readFileAtCommit: jest.fn(async (_id, commitSha, path) => ({ commitSha, path, content: Buffer.from("name: sample\n") })),
        } as unknown as RepositoryProvider;
        const secrets = {
            writeInternal: jest.fn(async (ref, _environment, value) => { credentials.set(ref, value); return { version: 1 }; }),
            resolve: jest.fn(async (ref) => credentials.get(ref)),
        } as unknown as SecretsService;
        const logs = { createLog: jest.fn(async () => null) } as unknown as OperationLogService;
        factory = jest.fn(() => supplier);
        policy = new RemoteEndpointPolicy();
        service = new ManagedRepositoriesService(db.getRepository(RepositoryConnectionEntity), db.getRepository(ManagedRepositoryEntity),
            db.getRepository(RepositoryCreateReceiptEntity), db.getRepository(RepositoryGrantEntity), db.getRepository(GitHubAppFlowEntity), secrets, logs,
            factory as typeof createRepositoryProvider, { recover: jest.fn(), requireReady: jest.fn() } as any, {} as any, policy);
        targets = { get: jest.fn(async (targetId) => ({ targetId, state: "active" })) };
        grants = new RepositoryGrantsService(db.getRepository(RepositoryGrantEntity), db.getRepository(RepositoryGrantKeyEntity), service, targets, secrets, logs);
        apps = new AppRegistrationService(db.getRepository(DeployableAppEntity), logs, db.getRepository(CodeSourceEntity), null, { findUserPermissionCodes: async () => permissions } as any, service);
    });
    afterEach(async () => { await db?.close(); });

    it("scopes discovery and binding to assigned operators and current namespace", async () => {
        await expect(service.createConnection(writer, input)).rejects.toThrow("REPO_CONNECTION_ADMIN_REQUIRED");
        const connection = await service.createConnection(admin, input);
        expect(JSON.stringify(connection)).not.toMatch(/credentialRef|disposable-fixture/);
        expect(await service.listConnections(other)).toEqual([]);
        await expect(service.discover(other, connection.id, "10", 1)).rejects.toThrow("REPO_CONNECTION_NOT_FOUND");
        expect(supplier.listRepositories).not.toHaveBeenCalled();
        expect((await service.discover(writer, connection.id, "10", 1)).items).toEqual([remote]);
        const bound = await service.bind(writer, connection.id, remote.id);
        expect((await service.bind(writer, connection.id, remote.id)).id).toBe(bound.id);
        expect(await service.listRepositories(other)).toEqual([]);
        expect((await service.updateDescription(writer, bound.id, "changed")).description).toBe("changed");
        expect(await service.manifest(writer, bound.id, sha)).toEqual({ commitSha: sha, manifestYaml: "name: sample\n" });
        remote = { ...remote, namespace: { id: "11", path: "out-of-scope" } };
        await expect(service.updateDescription(writer, bound.id, "outside")).rejects.toThrow("REPO_NAMESPACE_NOT_ALLOWED");
        expect(supplier.updateDescription).toHaveBeenCalledTimes(1);
    });

    it("re-checks the persisted namespace kind on every GitLab read and never widens a user scope through the group API", async () => {
        const connection = await service.createConnection(admin, input);
        const userKind = { id: "10", path: "alice", kind: "user", parentId: null, depth: 0 };
        await db.getRepository(RepositoryConnectionEntity).update(connection.id, { provider: "gitlab",
            namespaces: [{ id: "10", instanceId: connection.instanceId, kind: "user", path: "alice", parentId: null, depth: 0 }] });
        remote = { ...remote, namespace: userKind, path: "alice/sample" };
        const bound = await service.bind(writer, connection.id, remote.id);
        expect(bound).toMatchObject({ namespaceKind: "user", namespacePath: "alice", namespaceDepth: 0 });

        (supplier.getNamespace as jest.Mock).mockClear();
        (supplier.getRepository as jest.Mock).mockClear();
        (supplier.listRepositories as jest.Mock).mockClear();
        (supplier.listBranches as jest.Mock).mockClear();
        (supplier.listCommits as jest.Mock).mockClear();
        (supplier.readFileAtCommit as jest.Mock).mockClear();
        await service.branches(writer, bound.id, 1);
        await service.commits(writer, bound.id, "main", 1);
        await service.manifest(writer, bound.id, sha);
        expect(supplier.getRepository).toHaveBeenCalledTimes(3);
        expect(supplier.getNamespace).not.toHaveBeenCalled();
        expect(supplier.listBranches).toHaveBeenCalledWith(bound.remoteId, 1);
        expect(supplier.listCommits).toHaveBeenCalledWith(bound.remoteId, "main", 1);
        expect(supplier.readFileAtCommit).toHaveBeenCalledWith(bound.remoteId, sha, "mosaic.app.yaml");
    });

    it("denies a GitLab read when the repository has moved out of its persisted namespace kind", async () => {
        const connection = await service.createConnection(admin, input);
        const subgroup = { id: "12", path: "org/child", kind: "subgroup", parentId: "11", depth: 1 };
        await db.getRepository(RepositoryConnectionEntity).update(connection.id, { provider: "gitlab",
            namespaces: [{ id: "12", instanceId: connection.instanceId, kind: "subgroup", path: "org/child", parentId: "11", depth: 1 }] });
        remote = { ...remote, namespace: subgroup, path: "org/child/sample" };
        const bound = await service.bind(writer, connection.id, remote.id);
        expect(bound).toMatchObject({ namespaceKind: "subgroup", namespaceParentId: "11", namespaceDepth: 1 });
        // The remote moves the project to a different group; the persisted namespace no longer matches.
        remote = { ...remote, namespace: { id: "13", path: "org/other", kind: "group", parentId: null, depth: 0 } };
        await expect(service.branches(writer, bound.id, 1)).rejects.toThrow("REPO_NAMESPACE_NOT_ALLOWED");
        await expect(service.manifest(writer, bound.id, sha)).rejects.toThrow("REPO_NAMESPACE_NOT_ALLOWED");
        expect(supplier.listBranches).not.toHaveBeenCalled();
    });

    it("denies namespace drift even when the destination is also selected on the connection", async () => {
        const connection = await service.createConnection(admin, input);
        const bound = await service.bind(writer, connection.id, remote.id);
        const neighbor = { id: "11", path: "neighbor", kind: "organization", parentId: null, depth: 0 };
        await db.getRepository(RepositoryConnectionEntity).update(connection.id, {
            namespaces: [...connection.namespaces, { ...neighbor, instanceId: connection.instanceId }],
        });
        remote = { ...remote, namespace: neighbor, path: "neighbor/sample" };
        for (const read of [
            () => service.branches(writer, bound.id, 1),
            () => service.commits(writer, bound.id, "main", 1),
            () => service.manifest(writer, bound.id, sha),
        ]) await expect(read()).rejects.toThrow("REPO_NAMESPACE_NOT_ALLOWED");
        expect(supplier.listBranches).not.toHaveBeenCalled();
        expect(supplier.listCommits).not.toHaveBeenCalled();
        expect(supplier.readFileAtCommit).not.toHaveBeenCalled();
    });

    it("rejects a different full namespace path even with the same ID, kind and hierarchy", async () => {
        const connection = await service.createConnection(admin, input);
        const bound = await service.bind(writer, connection.id, remote.id);
        remote = { ...remote, namespace: { ...ns, path: "renamed" }, path: "renamed/sample" };
        await expect(service.branches(writer, bound.id, 1)).rejects.toThrow("REPO_NAMESPACE_NOT_ALLOWED");
        await expect(service.resolveSetupRepository(writer, connection.id, remote.id, ns.id, true)).rejects.toThrow("MANAGED_REPOSITORY_NOT_FOUND");
        expect(supplier.listBranches).not.toHaveBeenCalled();
        const stored = await db.getRepository(ManagedRepositoryEntity).findOneOrFail(bound.id);
        expect(stored.namespacePath).toBe(ns.path);
    });

    it("keeps the same endpoint policy after Admin changes a flow-owned credential reference", async () => {
        const connection = await service.createConnection(admin, input);
        expect(factory.mock.calls[0][1].fetch).toBeUndefined();
        const rows = db.getRepository(RepositoryConnectionEntity);
        const original = await rows.findOneOrFail(connection.id);
        await db.getRepository(OnboardingFlowEntity).insert({
            id: randomUUID(), resourceType: "repository", providerKind: original.provider, strategy: "access-token",
            instanceId: original.instanceId, flowVersion: 1, catalogRevision: "a".repeat(64), revision: 5, state: "READY",
            options: {}, descriptorSnapshot: {}, createdBy: admin.id, clientId: "fixture-client", connectionId: original.id,
            capabilities: { version: "1.22.1", apiVersion: "v1", namespacesReadVerified: true },
            expiresAt: new Date(Date.now() + 60_000),
        });
        await rows.update(original.id, { credentialRef: "onboarding/TOKEN_FIXTURE" });
        await service.updateConnection(admin, original.id, { credentialToken: "replacement-fixture" });
        expect(factory.mock.calls[1][1].fetch).toBe(policy.fetch);
        // Each rotation moves to a fresh immutable reference, so a late verdict for the replaced credential cannot apply.
        const rotated = (await rows.findOneOrFail(original.id)).credentialRef;
        expect(rotated).toMatch(/^repo-connections\/TOKEN_[0-9A-F]{32}$/);
        expect(rotated).not.toBe(original.credentialRef);
        expect((await rows.findOneOrFail(original.id)).lastCheckCode).toBe("IDENTITY_VERIFIED");
        await service.discover(writer, original.id, ns.id, 1);
        expect(factory.mock.calls[2][1].fetch).toBe(policy.fetch);
        (supplier.negotiateVersion as jest.Mock).mockResolvedValueOnce({ version: "1.23.0", apiVersion: "v1" });
        await expect(service.probeConnection(writer, original.id)).resolves.toMatchObject({ lastCheckCode: "SETUP_ADAPTER_INCOMPATIBLE" });
        await expect(service.discover(writer, original.id, ns.id, 1)).rejects.toThrow("SETUP_ADAPTER_INCOMPATIBLE");
    });

    it("fails closed for a revoked token on the next probe or discovery without trusting the old READY snapshot", async () => {
        const connection = await service.createConnection(admin, input);
        expect(connection.lastCheckCode).toBe("IDENTITY_VERIFIED");
        const bound = await service.bind(writer, connection.id, remote.id);
        (supplier.inspectConnection as jest.Mock).mockRejectedValueOnce(new RepositoryProviderError("AUTHENTICATION_FAILED", 401));
        await expect(service.probeConnection(writer, connection.id)).resolves.toMatchObject({ lastCheckCode: "AUTHENTICATION_FAILED" });
        expect(await service.setupConnections(writer)).toEqual([expect.objectContaining({ connectionId: connection.id, state: "REVOKED" })]);
        await expect(service.discover(writer, connection.id, "10", 1)).rejects.toThrow("AUTHENTICATION_FAILED");
        expect(supplier.listRepositories).not.toHaveBeenCalled();
        expect(await service.listRepositories(writer)).toMatchObject([{ id: bound.id, connectionState: "REVOKED", releaseEligible: false }]);
        expect(await service.listRepositories(writer, true)).toEqual([]);
    });

    it("keeps GitLab namespace pagination bounded and never follows a remote next URL", async () => {
        const connection = await service.createConnection(admin, input);
        (supplier.listRepositories as jest.Mock).mockResolvedValueOnce({ items: [remote], nextPage: 3 });
        expect(await service.discover(writer, connection.id, "10", 2)).toEqual({ items: [remote], nextPage: 3 });
        expect(supplier.listRepositories).toHaveBeenCalledWith("10", 2);
    });

    it("replays a completed create once and never binds a same-name conflict", async () => {
        const connection = await service.createConnection(admin, input);
        const payload = { namespaceId: "10", name: "sample", requestId: "op-1" };
        const result = await service.create(writer, connection.id, payload);
        expect(result.state).toBe("created");
        expect(await service.create(writer, connection.id, payload)).toEqual(result);
        expect(supplier.createRepository).toHaveBeenCalledTimes(1);
        await expect(service.create(writer, connection.id, { ...payload, name: "other" })).rejects.toThrow("REPO_REQUEST_ID_REUSED");
        (supplier.createRepository as jest.Mock).mockRejectedValueOnce(new RepositoryProviderError("CONFLICT", 409));
        await expect(service.create(writer, connection.id, { ...payload, requestId: "op-2" })).rejects.toThrow("REPO_NAME_TAKEN");
        expect((await service.listRepositories(writer)).map(r => r.id)).toEqual([result.repositoryId]);
    });

    it("keeps ambiguous create results queryable without reissuing the remote mutation", async () => {
        const connection = await service.createConnection(admin, input);
        (supplier.createRepository as jest.Mock).mockRejectedValueOnce(new RepositoryProviderError("REMOTE_UNAVAILABLE"));
        const payload = { namespaceId: "10", name: "lost", requestId: "lost-1" };
        const result = await service.create(writer, connection.id, payload);
        expect(result.state).toBe("unconfirmed");
        expect(result.repositoryId).toBeNull();
        expect(await service.receipt(writer, connection.id, result.id)).toEqual(result);
        expect(await service.create(writer, connection.id, payload)).toEqual(result);
        expect(supplier.createRepository).toHaveBeenCalledTimes(1);
        expect(await service.listRepositories(writer)).toEqual([]);
    });

    it("recovers the exact key after a lost response, and only confirms revoke after reading the provider", async () => {
        const connection = await service.createConnection(admin, input);
        const bound = await service.bind(writer, connection.id, remote.id);
        const remoteKeys = new Map();
        remoteKeys.set("8", { id: "8", title: "unrelated", publicKey: "ssh-ed25519 unrelated", readOnly: true });
        supplier.listDeployKeys = jest.fn(async () => ({ items: [...remoteKeys.values()], nextPage: null }));
        supplier.getDeployKey = jest.fn(async (_id, keyId) => remoteKeys.get(keyId));
        supplier.addReadOnlyDeployKey = jest.fn(async (_id, key) => {
            remoteKeys.set("9", { ...key, id: "9", readOnly: true });
            throw new RepositoryProviderError("REMOTE_UNAVAILABLE");
        });
        await expect(grants.grant(writer, bound.id, "1")).rejects.toThrow("REMOTE_UNAVAILABLE");
        expect((await service.details(writer, bound.id)).grants[0].state).toBe("pending");
        const grant = await grants.grant(writer, bound.id, "1");
        expect(grant.state).toBe("registered");
        expect(grant.verifiedAt).toBeNull();
        expect(supplier.addReadOnlyDeployKey).toHaveBeenCalledTimes(1);
        expect(await grants.grant(writer, bound.id, "1")).toEqual(grant);
        await expect(service.unbind(writer, bound.id)).rejects.toThrow("MANAGED_REPOSITORY_IN_USE");
        supplier.removeDeployKey = jest.fn(async (_id, keyId) => { remoteKeys.delete(keyId); });
        (supplier.listDeployKeys as jest.Mock).mockRejectedValueOnce(new RepositoryProviderError("REMOTE_UNAVAILABLE"));
        expect((await grants.revoke(writer, bound.id, grant.id)).state).toBe("revoke-pending");
        expect(supplier.removeDeployKey).not.toHaveBeenCalled();
        const revoked = await grants.revoke(writer, bound.id, grant.id);
        expect(revoked.state).toBe("revoked");
        expect(supplier.removeDeployKey).toHaveBeenCalledWith("30", "9");
        expect(remoteKeys.has("8")).toBe(true);
        expect(await service.unbind(writer, bound.id)).toEqual({ unbound: true });
    });

    it("applies the Admin display name override ahead of the declaration without touching the digest", async () => {
        const connection = await service.createConnection(admin, input);
        const bound = await service.bind(admin, connection.id, remote.id);
        jest.mocked(supplier.readFileAtCommit).mockImplementation(async (_id, commitSha, path) => ({ commitSha, path,
            content: Buffer.from(yaml("sample") + (commitSha === secondSha ? "displayName: Declared Label\n" : "")) }));
        const preview = await apps.previewFromRepository(admin, bound.id, "main");
        const registered = await apps.registerFromRepository(admin, bound.id, "main", sha);
        expect(preview.manifestDigest).toBe(registered.manifestDigest);
        expect(registered).toMatchObject({ displayName: "sample", displayNameSource: "name" });

        expect(await apps.updateDisplayName(admin, registered.appId, "  Sample App  ")).toMatchObject({ displayName: "Sample App", displayNameSource: "override" });
        jest.mocked(supplier.listBranches).mockImplementation(async () => ({ items: [{ name: "main", sha: secondSha }], nextPage: null }));
        const synced = await apps.syncFromRepository(admin, registered.appId, secondSha, registered.manifestDigest);
        expect(synced.manifestDigest).not.toBe(registered.manifestDigest);
        expect(await apps.list()).toMatchObject([{ name: "sample", displayName: "Sample App", displayNameSource: "override",
            manifestDigest: synced.manifestDigest, manifest: { displayName: "Declared Label" } }]);
        expect(await apps.updateDisplayName(admin, registered.appId, null)).toMatchObject({ displayName: "Declared Label", displayNameSource: "manifest" });
        for (const invalid of ["", "  ", "a\nb", "x".repeat(129)])
            await expect(apps.updateDisplayName(admin, registered.appId, invalid)).rejects.toThrow("DISPLAY_NAME_INVALID");
        expect(await apps.list()).toMatchObject([{ displayName: "Declared Label", displayNameSource: "manifest" }]);
        permissions = [];
        await expect(apps.updateDisplayName(admin, registered.appId, "Denied")).rejects.toThrow("DEPLOYMENT_ACCESS_DENIED");
        expect(await apps.list()).toMatchObject([{ displayName: "Declared Label", displayNameSource: "manifest" }]);
    });

    it("changes a token connection scope only after the remote confirms each requested namespace", async () => {
        const connection = await service.createConnection(admin, input);
        const extra = { id: "12", path: "team", kind: "organization", parentId: null, depth: 0 };
        jest.mocked(supplier.getNamespace).mockImplementation(async ref =>
            ("path" in ref ? ref.path === "team" : ref.id === "12") ? extra : ns);
        const updated = await service.updateConnection(admin, connection.id, { namespaces: ["team", "org"] });
        expect(updated.namespaces.map((scope: { path: string }) => scope.path).sort()).toEqual(["org", "team"]);
        expect(updated.namespaces.every((scope: { instanceId: string }) => scope.instanceId === connection.instanceId)).toBe(true);
        await expect(service.discover(writer, connection.id, "12", 1)).resolves.toBeDefined();

        // A namespace the remote cannot identify leaves the saved scope untouched.
        jest.mocked(supplier.getNamespace).mockImplementation(async () => ({ id: "13", path: "ghost" }));
        await expect(service.updateConnection(admin, connection.id, { namespaces: ["ghost"] })).rejects.toThrow("REPO_NAMESPACE_IDENTITY_UNVERIFIED");
        await expect(service.updateConnection(admin, connection.id, { namespaces: [] })).rejects.toThrow("INVALID_REPO_NAMESPACES");
        expect((await service.listConnections(admin)).find(row => row.id === connection.id)!.namespaces.map((scope: { path: string }) => scope.path).sort())
            .toEqual(["org", "team"]);

        // A GitHub App connection reads its organization from the installation and cannot be rescoped here.
        await db.getRepository(RepositoryConnectionEntity).update(connection.id, { provider: "github", authMode: "github-app" });
        await expect(service.updateConnection(admin, connection.id, { namespaces: ["org"] })).rejects.toThrow("GITHUB_APP_NAMESPACE_CHANGE_UNSUPPORTED");
    });

    it("requires the exact deployment target grant and only verifies it after build evidence", async () => {
        const connection = await service.createConnection(admin, input);
        const bound = await service.bind(writer, connection.id, remote.id);
        jest.mocked(supplier.readFileAtCommit).mockImplementation(async (_id, commitSha, path) => ({ commitSha, path, content: Buffer.from(yaml("sample")) }));
        const source = await apps.registerFromRepository(writer, bound.id, "main", sha);
        let installed;
        supplier.listDeployKeys = jest.fn(async () => ({ items: installed ? [installed] : [], nextPage: null }));
        supplier.addReadOnlyDeployKey = jest.fn(async (_id, key) => installed = { ...key, id: "18", readOnly: true });
        supplier.getDeployKey = jest.fn(async () => installed);
        await grants.grant(writer, bound.id, "1");
        expect(await grants.accessStatus(other, source.codeSourceId, "1")).toEqual({ state: "registered" });
        expect(await grants.accessStatus(writer, source.codeSourceId, "2")).toEqual({ state: "missing", repositoryId: bound.id });
        const declared = { type: "git-deploykey" };
        await expect(grants.resolveReleaseSource(source.codeSourceId, "2", declared, "fixture")).rejects.toThrow("MANAGED_REPOSITORY_GRANT_REQUIRED");
        const resolved = await grants.resolveReleaseSource(source.codeSourceId, "1", declared, "fixture");
        expect(resolved).toMatchObject({ url: remote.sshUrl, branch: "main", managedKeyId: expect.any(String) });
        const keyId = (resolved as { managedKeyId: string }).managedKeyId;
        await grants.confirmSuccessfulBuild(keyId, "2");
        expect((await service.details(writer, bound.id)).grants[0].state).toBe("registered");
        await grants.confirmSuccessfulBuild(keyId, "1");
        expect((await service.details(writer, bound.id)).grants[0].state).toBe("verified");
        await expect(grants.resolveReleaseSource(source.codeSourceId, "1", { ...declared, url: "git@elsewhere.invalid:repo.git" }, "fixture"))
            .rejects.toThrow("RELEASE_SOURCE_MISMATCH");
    });

    it("previews without writes and reuses one source for concurrent app registrations while retaining each branch", async () => {
        const connection = await service.createConnection(admin, input);
        const bound = await service.bind(writer, connection.id, remote.id);
        jest.mocked(supplier.listBranches).mockImplementation(async (_id, page) => page === 1
            ? { items: [{ name: "main", sha }], nextPage: 2 } : { items: [{ name: "release/stable", sha: secondSha }], nextPage: null });
        jest.mocked(supplier.readFileAtCommit).mockImplementation(async (_id, commitSha, path) =>
            ({ commitSha, path, content: Buffer.from(yaml(commitSha === sha ? "sample" : "stable")) }));
        const preview = await apps.previewFromRepository(writer, bound.id, "release/stable");
        expect(preview).toMatchObject({ commitSha: secondSha, manifest: { name: "stable", services: [{ source: { branch: "release/stable" } }] } });
        expect(await db.getRepository(CodeSourceEntity).count()).toBe(0);
        await expect(apps.registerFromRepository(other, bound.id, "release/stable", secondSha)).rejects.toThrow("MANAGED_REPOSITORY_NOT_FOUND");
        await expect(apps.registerFromRepository(writer, bound.id, "release/stable", sha)).rejects.toThrow("REPO_PREVIEW_STALE");
        await service.updateConnection(admin, connection.id, { operatorIds: [] });
        await expect(apps.registerFromRepository(writer, bound.id, "release/stable", secondSha)).rejects.toThrow("MANAGED_REPOSITORY_NOT_FOUND");
        await service.updateConnection(admin, connection.id, { operatorIds: [writer.id] });
        expect(await db.getRepository(CodeSourceEntity).count()).toBe(0);
        const [sample, stable] = await Promise.all([apps.registerFromRepository(writer, bound.id, "main", sha),
            apps.registerFromRepository(writer, bound.id, "release/stable", secondSha)]);
        expect(sample.codeSourceId).toBe(stable.codeSourceId);
        expect(await db.getRepository(CodeSourceEntity).count()).toBe(1);
        await expect(apps.registerFromRepository(writer, bound.id, "main", sha)).rejects.toThrow("APP_NAME_TAKEN");
        await expect(apps.register(writer, { codeSourceId: sample.codeSourceId, manifestYaml: yaml("shadow") })).rejects.toThrow("REPO_REGISTRATION_REQUIRED");
        await expect(service.unbind(writer, bound.id)).rejects.toThrow("MANAGED_REPOSITORY_IN_USE");
        expect((await apps.syncManifest(writer, stable.appId, yaml("stable"))).manifest.services[0].source).toMatchObject({ branch: "release/stable" });
        await expect(apps.syncManifest(writer, stable.appId, yaml("stable").replace("git-deploykey }", "git-deploykey, branch: main }")))
            .rejects.toThrow("REPO_BRANCH_CHANGE_UNSUPPORTED");
        await db.getRepository(DeployableAppEntity).delete({ codeSourceId: sample.codeSourceId });
        expect(await service.unbind(writer, bound.id)).toEqual({ unbound: true });
        expect(await db.getRepository(CodeSourceEntity).count()).toBe(0);
    });

    it.each(["admin", "mcp"] as const)("permanently expires pending tickets on declaration changes starting with %s", async first => {
        const connection = await service.createConnection(admin, input);
        const bound = await service.bind(writer, connection.id, remote.id);
        const originalYaml = yaml("sample") + "env: { TOKEN: { kind: secret } }\n";
        const updatedYaml = originalYaml.replace("port: 3000", "port: 3001");
        let head = sha;
        const manifests = { [sha]: originalYaml, [secondSha]: updatedYaml };
        jest.mocked(supplier.listBranches).mockImplementation(async () => ({ items: [{ name: "main", sha: head }], nextPage: null }));
        jest.mocked(supplier.readFileAtCommit).mockImplementation(async (_id, commitSha, path) =>
            ({ commitSha, path, content: Buffer.from(manifests[commitSha]) }));
        const original = await apps.registerFromRepository(writer, bound.id, "main", sha);
        const appId = String(original.appId);
        const origin = "https://admin.example.test";
        permissions.push("platform:deploy:read");
        const writeInternal = jest.fn(async () => ({ version: 1 }));
        const enrollment = new ApplicationSecretEnrollmentService(db.getRepository(ApplicationSecretEnrollmentEntity),
            { findUserPermissionCodes: async () => permissions } as any, { internalActiveValue: async () => null, writeInternal } as any,
            new ConfigService({ MOSAIC_ADMIN_PUBLIC_URL: origin }), { createLog: jest.fn() } as any);
        async function issue() {
            const receipt = await enrollment.start(writer, appId, "prod", "TOKEN");
            const ticket = new URL(receipt.enrollmentUrl).pathname.split("/").pop()!;
            const { csrfToken } = await enrollment.form(writer, ticket);
            return { receipt, ticket, submit: () => enrollment.submit(writer, ticket, { csrfToken, origin, value: "synthetic-fixture" }) };
        }
        const pending = await issue();
        const completed = await issue();
        await apps.syncManifest(writer, appId, originalYaml);
        await apps.syncFromRepository(writer, appId, sha, original.manifestDigest);
        expect((await enrollment.get(writer, pending.receipt.enrollmentId)).expiresAt).toBe(pending.receipt.expiresAt);
        await completed.submit();

        head = secondSha;
        const updated = first === "admin"
            ? await apps.syncManifest(writer, appId, updatedYaml)
            : await apps.syncFromRepository(writer, appId, secondSha, original.manifestDigest);
        expect((await enrollment.get(writer, pending.receipt.enrollmentId)).state).toBe("expired");
        await expect(enrollment.form(writer, pending.ticket)).rejects.toThrow("APPLICATION_SECRET_ENROLLMENT_EXPIRED");

        head = sha;
        const restored = first === "mcp"
            ? await apps.syncManifest(writer, appId, originalYaml)
            : await apps.syncFromRepository(writer, appId, sha, updated.manifestDigest);
        expect(restored.manifestDigest).toBe(original.manifestDigest);
        await expect(pending.submit()).rejects.toThrow("APPLICATION_SECRET_ENROLLMENT_EXPIRED");
        expect((await enrollment.get(writer, completed.receipt.enrollmentId)).state).toBe("completed");
        expect(writeInternal).toHaveBeenCalledTimes(1);
        await (await issue()).submit();
        expect(writeInternal).toHaveBeenCalledTimes(2);
    });

    it("syncs the confirmed branch into the same app and rechecks source and all environment permissions", async () => {
        const connection = await service.createConnection(admin, input);
        const bound = await service.bind(writer, connection.id, remote.id);
        let content = yaml("sample");
        const branch = jest.mocked(supplier.listBranches);
        jest.mocked(supplier.readFileAtCommit).mockImplementation(async (_id, commitSha, path) =>
            ({ commitSha, path, content: Buffer.from(content) }));
        const original = await apps.registerFromRepository(writer, bound.id, "main", sha);
        content = yaml("sample", "next.example.com").replace("prod: next.example.com", "prod: next.example.com, stage: stage.example.com");
        branch.mockResolvedValue({ items: [{ name: "main", sha: secondSha }], nextPage: null });
        const sync = () => apps.syncFromRepository(writer, original.appId, secondSha, original.manifestDigest);
        await expect(apps.syncFromRepository(writer, original.appId, sha, original.manifestDigest)).rejects.toThrow("REPO_PREVIEW_STALE");
        permissions = ["platform:deploy:write", "deploy:prod:sample"];
        await expect(sync()).rejects.toThrow("DEPLOYMENT_ACCESS_DENIED");
        permissions.push("deploy:stage:sample");
        const [first, retry] = await Promise.all([sync(), sync()]);
        expect(first).toEqual(retry);
        expect(first).toMatchObject({ appId: String(original.appId), commitSha: secondSha });
        expect(first.manifestDigest).not.toEqual(original.manifestDigest);
        expect(await db.getRepository(DeployableAppEntity).count()).toBe(1);
        expect(await db.manager.query("SELECT deployment_id FROM op_deployment")).toEqual([]);

        const changedSha = "c".repeat(40);
        branch.mockResolvedValue({ items: [{ name: "main", sha: changedSha }], nextPage: null });
        const next = () => apps.syncFromRepository(writer, original.appId, changedSha, original.manifestDigest);
        content = yaml("sample", "third.example.com");
        await expect(next()).rejects.toThrow("DEPLOY_CONFIGURATION_CHANGED");
        content = content.replace("git-deploykey }", "git-deploykey, branch: other }");
        await expect(next()).rejects.toThrow("REPO_BRANCH_MISMATCH");
        content = yaml("sample").replace("git-deploykey }", "git-deploykey, url: git@other.invalid:org/sample.git }");
        await expect(next()).rejects.toThrow("RELEASE_SOURCE_MISMATCH");
        await service.updateConnection(admin, connection.id, { operatorIds: [] });
        await expect(next()).rejects.toThrow("MANAGED_REPOSITORY_NOT_FOUND");
        expect((await apps.get(original.appId)).manifestDigest).toBe(first.manifestDigest);
    });

    it("rejects invalid previews and rolls back a source when manual and managed apps contend for one domain", async () => {
        const connection = await service.createConnection(admin, input);
        const bound = await service.bind(writer, connection.id, remote.id);
        const sources = db.getRepository(CodeSourceEntity);
        const manual = await sources.save(sources.create({ name: "manual", configJson: "{}", kind: "git-url" }));
        jest.mocked(supplier.readFileAtCommit).mockRejectedValueOnce(new RepositoryProviderError("NOT_ACCESSIBLE"));
        await expect(apps.previewFromRepository(writer, bound.id, "main")).rejects.toThrow("REPO_MANIFEST_NOT_FOUND");
        jest.mocked(supplier.readFileAtCommit).mockRejectedValueOnce(new RepositoryProviderError("REMOTE_UNAVAILABLE"));
        await expect(apps.registerFromRepository(writer, bound.id, "main", sha)).rejects.toThrow("REMOTE_UNAVAILABLE");
        jest.mocked(supplier.readFileAtCommit).mockImplementationOnce(async (_id, commitSha, path) => ({ commitSha, path,
            content: Buffer.from(yaml("other-branch").replace("git-deploykey }", "git-deploykey, branch: another }")) }));
        await expect(apps.previewFromRepository(writer, bound.id, "main")).rejects.toThrow("REPO_BRANCH_MISMATCH");
        expect(await sources.count({ managedRepositoryId: bound.id })).toBe(0);
        await expect(apps.previewFromRepository(writer, bound.id, "missing")).rejects.toThrow("REPO_BRANCH_NOT_FOUND");
        jest.mocked(supplier.readFileAtCommit).mockImplementation(async (_id, commitSha, path) =>
            ({ commitSha, path, content: Buffer.from(yaml("managed", "same.example.com")) }));
        const result = await Promise.allSettled([
            apps.register(writer, { codeSourceId: manual.codeSourceId, repoRef: "https://git.invalid/example", manifestYaml: yaml("manual", "same.example.com", "git") }),
            apps.registerFromRepository(writer, bound.id, "main", sha),
        ]);
        expect(result.filter(item => item.status === "fulfilled")).toHaveLength(1);
        expect(result.find(item => item.status === "rejected")).toMatchObject({ reason: { message: "DOMAIN_CONFLICT" } });
        const registered = await apps.list();
        expect(registered).toHaveLength(1);
        expect(await sources.count({ managedRepositoryId: bound.id })).toBe(registered[0].name === "managed" ? 1 : 0);
        await service.updateConnection(admin, connection.id, { enabled: false });
        expect(await service.listRepositories(writer, true)).toEqual([]);
        await expect(apps.registerFromRepository(writer, bound.id, "main", sha)).rejects.toThrow("REPO_CONNECTION_DISABLED");
    });

    it("normalizes missing and other-operator repositories and always trims revoked namespaces", async () => {
        const connection = await service.createConnection(admin, input);
        const bound = await service.bind(writer, connection.id, remote.id);
        const missing = randomUUID();
        const [missingRead, otherOperatorRead] = await Promise.allSettled([
            service.branches(writer, missing, 1),
            service.branches(other, bound.id, 1),
        ]);
        expect(missingRead).toMatchObject({ status: "rejected", reason: { message: "MANAGED_REPOSITORY_NOT_FOUND" } });
        expect(otherOperatorRead).toMatchObject({ status: "rejected", reason: { message: missingRead.status === "rejected" ? missingRead.reason.message : undefined } });
        expect(supplier.listBranches).not.toHaveBeenCalled();

        expect((await service.listRepositories(writer)).map(row => row.id)).toEqual([bound.id]);
        await db.getRepository(RepositoryConnectionEntity).update(connection.id, { namespaces: [{ id: "11", instanceId: connection.instanceId,
            kind: "organization", path: "other", parentId: null, depth: 0 }] });
        expect(await service.listRepositories(writer)).toEqual([]);
        expect(await service.listRepositories(writer, true)).toEqual([]);
    });

    it("returns stable manifest issues and writes no grant for a disabled target", async () => {
        const connection = await service.createConnection(admin, input);
        const bound = await service.bind(writer, connection.id, remote.id);
        const illegalValue = "raw_illegal_value_canary";
        jest.mocked(supplier.readFileAtCommit).mockResolvedValue({ commitSha: sha, path: "mosaic.app.yaml",
            content: Buffer.from(yaml("sample").replace("name: sample", `name: ${illegalValue}`)) });
        const failure = await apps.previewFromRepository(writer, bound.id, "main").catch(error => error);
        expect(failure).toMatchObject({
            response: {
                code: "MANIFEST_INVALID",
                errors: [{ field: "name", message: "name 必须是小写字母/数字/连字符 slug" }],
                details: { issues: [{ field: "name", code: "INVALID_MANIFEST_FIELD" }] },
            },
        });
        expect(JSON.stringify(failure.response)).not.toContain(illegalValue);
        expect(await db.getRepository(CodeSourceEntity).count()).toBe(0);
        expect(await db.getRepository(DeployableAppEntity).count()).toBe(0);

        targets.get.mockResolvedValue({ targetId: "1", state: "disabled" });
        await expect(grants.grant(writer, bound.id, "1")).rejects.toThrow("TARGET_DISABLED");
        expect(await db.getRepository(RepositoryGrantEntity).count()).toBe(0);
        expect(await db.getRepository(RepositoryGrantKeyEntity).count()).toBe(0);
    });

    it("does not reserve a pull grant when the repository was unbound during the provider lookup", async () => {
        const connection = await service.createConnection(admin, input);
        const bound = await service.bind(writer, connection.id, remote.id);
        jest.mocked(supplier.getRepository).mockImplementationOnce(async () => {
            await service.unbind(writer, bound.id);
            return remote;
        });
        await expect(grants.grant(writer, bound.id, "1")).rejects.toThrow("MANAGED_REPOSITORY_NOT_FOUND");
        expect(await db.getRepository(RepositoryGrantEntity).count()).toBe(0);
    });
});
