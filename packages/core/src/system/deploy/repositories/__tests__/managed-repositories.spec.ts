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
import { SecretsService } from "../../../secrets/secrets.service";
import { CodeSourceEntity } from "../../entities/code-source.entity";
import { DeployableAppEntity } from "../../entities/deployable-app.entity";
import { AppRegistrationService } from "../../apps/app-registration.service";
import { ManagedRepositoriesService } from "../managed-repositories.service";
import { RepositoryGrantsService } from "../repository-grants.service";
import { ManagedRepositoryEntity, REPOSITORY_ENTITIES, RepositoryConnectionEntity, RepositoryCreateReceiptEntity, RepositoryGrantEntity, RepositoryGrantKeyEntity } from "../storage.entity";
import { GitHubAppFlowEntity } from "../github-app.entity";

const admin = { id: "1", type: UserType.SUPER_ADMIN };
const writer = { id: "2", type: UserType.ORDINARY_USER };
const other = { id: "3", type: UserType.ORDINARY_USER };
const ns = { id: "10", path: "org" };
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
    let service: ManagedRepositoriesService;
    let grants: RepositoryGrantsService;
    let apps: AppRegistrationService;
    let supplier: RepositoryProvider;
    let targets: any;
    let remote: RemoteRepository;
    const credentials = new Map<string, string>();

    beforeEach(async () => {
        credentials.clear();
        db = await createConnection({ name: randomUUID(), type: "better-sqlite3", database: ":memory:", synchronize: false,
            entities: [...REPOSITORY_ENTITIES, CodeSourceEntity, DeployableAppEntity] });
        const runner = db.createQueryRunner();
        await new DeployControlPlane1793300000000().up(runner);
        await new ManagedRepositoryAccess1795300000000().up(runner);
        await new UniqueManagedReleaseSource1795400000000().up(runner);
        await runner.release();
        remote = { id: "30", namespace: ns, name: "sample", path: "org/sample", description: "", visibility: "private",
            sshUrl: "git@git.invalid:org/sample.git", webUrl: "https://git.invalid/org/sample", defaultBranch: "main", archived: false };
        supplier = {
            inspectConnection: jest.fn(async () => ({ id: "8", username: "robot" })),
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
        service = new ManagedRepositoriesService(db.getRepository(RepositoryConnectionEntity), db.getRepository(ManagedRepositoryEntity),
            db.getRepository(RepositoryCreateReceiptEntity), db.getRepository(RepositoryGrantEntity), db.getRepository(GitHubAppFlowEntity), secrets, logs,
            (() => supplier) as typeof createRepositoryProvider);
        targets = { get: jest.fn(async (targetId) => ({ targetId, state: "active" })) };
        grants = new RepositoryGrantsService(db.getRepository(RepositoryGrantEntity), db.getRepository(RepositoryGrantKeyEntity), service, targets, secrets, logs);
        apps = new AppRegistrationService(db.getRepository(DeployableAppEntity), logs, db.getRepository(CodeSourceEntity), null, service);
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
        expect((await apps.syncManifest(writer, stable.appId, yaml("stable"))).manifest.services[0].source.branch).toBe("release/stable");
        await expect(apps.syncManifest(writer, stable.appId, yaml("stable").replace("git-deploykey }", "git-deploykey, branch: main }")))
            .rejects.toThrow("REPO_BRANCH_CHANGE_UNSUPPORTED");
        await db.getRepository(DeployableAppEntity).delete({ codeSourceId: sample.codeSourceId });
        expect(await service.unbind(writer, bound.id)).toEqual({ unbound: true });
        expect(await db.getRepository(CodeSourceEntity).count()).toBe(0);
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
        await db.getRepository(RepositoryConnectionEntity).update(connection.id, { namespaces: [{ id: "11", path: "other" }] });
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
