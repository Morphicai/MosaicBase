import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { createConnection } from "typeorm";
import { ManagedRepositoryAccess1795300000000 } from "../1795300000000-ManagedRepositoryAccess";
import { RepositoryIdentityMigration1797400000000 } from "../1797400000000-RepositoryIdentityMigration";
import { DeployControlPlane1793300000000 } from "../1793300000000-DeployControlPlane";
import { UniqueManagedReleaseSource1795400000000 } from "../1795400000000-UniqueManagedReleaseSource";
import {
    ManagedRepositoryEntity, REPOSITORY_ENTITIES, RepositoryConnectionEntity, RepositoryCreateReceiptEntity,
    RepositoryGrantEntity, RepositoryGrantKeyEntity,
} from "../../system/deploy/repositories/storage.entity";

it("enforces repository identity, grant version and receipt uniqueness in the physical schema", async () => {
    const db = await createConnection({ name: randomUUID(), type: "better-sqlite3", database: ":memory:",
        entities: REPOSITORY_ENTITIES, synchronize: false });
    const migration = new ManagedRepositoryAccess1795300000000();
    const runner = db.createQueryRunner();
    try {
        await new DeployControlPlane1793300000000().up(runner);
        await runner.query("INSERT INTO op_deploy_code_source (name, kind, config_json) VALUES ('legacy', 'git-url', '{}')");
        await migration.up(runner);
        await migration.up(runner);
        const identity = new RepositoryIdentityMigration1797400000000(async () => { throw new Error("no existing rows expected"); });
        await identity.up(runner);
        expect(await runner.query("SELECT managed_repository_id FROM op_deploy_code_source")).toEqual([{ managed_repository_id: null }]);
        const connections = db.getRepository(RepositoryConnectionEntity);
        const connection = { id: randomUUID(), name: "gitea-test", provider: "gitea" as const, baseUrl: "https://git.invalid",
            instanceKey: "forge-instance", instanceId: randomUUID(), authMode: "access-token" as const, credentialRef: "connections/TOKEN",
            namespaces: [{ id: "7", instanceId: "placeholder", kind: "organization", path: "demo", parentId: null, depth: 0 }],
            operators: ["1"], identityId: "19", identityName: "example", createdBy: "1" };
        connection.namespaces[0].instanceId = connection.instanceId;
        await connections.insert(connection);
        const other = { ...connection, id: randomUUID(), name: "another-connection", instanceKey: "other-forge-instance", instanceId: randomUUID() };
        other.namespaces = [{ ...connection.namespaces[0], instanceId: other.instanceId }];
        await connections.insert(other);
        expect((await connections.findOneOrFail(connection.id)).namespaces).toEqual(connection.namespaces);

        const repos = db.getRepository(ManagedRepositoryEntity);
        const repository = { id: randomUUID(), connectionId: connection.id, instanceKey: connection.instanceKey, remoteId: "22", namespaceId: "7",
            namespacePath: "demo", namespaceKind: "organization", namespaceParentId: null, namespaceDepth: 0, name: "example", path: "demo/example", description: "", visibility: "private" as const,
            sshUrl: "git@git.invalid:demo/example.git", webUrl: "https://git.invalid/demo/example", defaultBranch: null, lastCheckedAt: new Date(), createdBy: "1" };
        await repos.insert(repository);
        await expect(repos.insert({ ...repository, id: randomUUID(), connectionId: other.id, path: "demo/renamed" })).rejects.toThrow();
        await expect(repos.insert({ ...repository, id: randomUUID(), remoteId: "23", connectionId: randomUUID() })).rejects.toThrow();

        const grants = db.getRepository(RepositoryGrantEntity);
        const grant = { id: randomUUID(), repositoryId: repository.id, targetId: "5", state: "pending" as const, currentVersion: 1, createdBy: "1" };
        await grants.insert(grant);
        await expect(grants.insert({ ...grant, id: randomUUID() })).rejects.toThrow();
        const keys = db.getRepository(RepositoryGrantKeyEntity);
        const key = { id: randomUUID(), grantId: grant.id, version: 1, title: "mosaic-check", publicKey: "test public key", fingerprint: "fingerprint",
            privateKeyRef: "repo-keys/PRIVATE_V1", state: "pending" as const };
        await keys.insert(key);
        await expect(keys.insert({ ...key, id: randomUUID() })).rejects.toThrow();
        await keys.insert({ ...key, id: randomUUID(), version: 2, privateKeyRef: "repo-keys/PRIVATE_V2" });
        expect(await keys.count({ grantId: grant.id })).toBe(2);

        const receipts = db.getRepository(RepositoryCreateReceiptEntity);
        const receipt = { id: randomUUID(), connectionId: connection.id, createdBy: "1", requestId: "demo-try", paramsDigest: "digest", namespaceId: "7",
            repositoryName: "new", state: "unconfirmed" as const };
        await receipts.insert(receipt);
        await expect(receipts.insert({ ...receipt, id: randomUUID() })).rejects.toThrow();
        await expect(repos.delete(repository.id)).rejects.toThrow();

        const sources = new UniqueManagedReleaseSource1795400000000();
        await sources.up(runner);
        await sources.up(runner);
        await runner.query("INSERT INTO op_deploy_code_source (name, kind, config_json) VALUES ('image', 'image', '{}')");
        await runner.query("INSERT INTO op_deploy_code_source (name, kind, config_json, managed_repository_id) VALUES ('managed', 'managed-git', '{}', ?)", [repository.id]);
        await expect(runner.query("INSERT INTO op_deploy_code_source (name, kind, config_json, managed_repository_id) VALUES ('duplicate', 'managed-git', '{}', ?)", [repository.id])).rejects.toThrow();
        await sources.down(runner);
        await runner.query("DELETE FROM op_deploy_code_source WHERE name IN ('managed', 'image')");

        await identity.down(runner);
        await migration.down(runner);
        await migration.down(runner);
        expect(await runner.hasTable("op_repo_connection")).toBe(false);
        expect(await runner.query("SELECT name FROM op_deploy_code_source")).toEqual([{ name: "legacy" }]);
    } finally {
        await runner.release();
        await db.close();
    }
});
