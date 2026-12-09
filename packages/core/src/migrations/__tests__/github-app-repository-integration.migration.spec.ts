import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { createConnection } from "typeorm";
import { ManagedRepositoryAccess1795300000000 } from "../1795300000000-ManagedRepositoryAccess";
import { DeployControlPlane1793300000000 } from "../1793300000000-DeployControlPlane";
import { GitHubAppRepositoryIntegration1797100000000 } from "../1797100000000-GitHubAppRepository";
import { GitHubAppFlowEntity } from "../../system/deploy/repositories/github-app.entity";
import { RepositoryConnectionEntity } from "../../system/deploy/repositories/storage.entity";

describe("GitHub App repository integration migration", () => {
    it("creates a portable, idempotent and reversible flow table with unique callback and installation identities", async () => {
        const db = await createConnection({ name: randomUUID(), type: "better-sqlite3", database: ":memory:", synchronize: false,
            entities: [RepositoryConnectionEntity, GitHubAppFlowEntity] });
        const runner = db.createQueryRunner();
        try {
            await new DeployControlPlane1793300000000().up(runner);
            await new ManagedRepositoryAccess1795300000000().up(runner);
            const migration = new GitHubAppRepositoryIntegration1797100000000();
            await migration.up(runner);
            await migration.up(runner);
            expect(await runner.hasTable("op_repo_github_app")).toBe(true);
            const connection = await db.getRepository(RepositoryConnectionEntity).save(db.getRepository(RepositoryConnectionEntity).create({
                id: randomUUID(), name: "github", provider: "github", baseUrl: "https://github.com", instanceKey: "instance",
                authMode: "github-app", credentialRef: "github-apps/PRIVATE_KEY", namespaces: [], operators: [], identityId: "77",
                identityName: "acme", enabled: true, lastCheckedAt: null, lastCheckCode: null, createdBy: "1",
            }));
            const flows = db.getRepository(GitHubAppFlowEntity);
            const flow = flows.create({ id: randomUUID(), name: "github", organization: "acme", publicApiUrl: "https://platform.example/api",
                adminOrigin: "https://admin.example", operators: ["2"], webhookEnabled: true, webhookUrl: "https://platform.example/hook",
                createStateHash: "a".repeat(64), setupStateHash: "b".repeat(64), state: "installed", appId: "12345", appSlug: "mosaic-acme",
                clientId: "client", privateKeyRef: "github-apps/PRIVATE_KEY", webhookSecretRef: "github-apps/WEBHOOK_KEY",
                clientSecretRef: "github-apps/CLIENT_SECRET", installationId: "77", connectionId: connection.id, lastError: null,
                expiresAt: new Date(Date.now() + 60_000), convertedAt: new Date(), installedAt: new Date(), createdBy: "1" });
            await flows.insert(flow);
            await expect(flows.insert({ ...flow, id: randomUUID(), createStateHash: "c".repeat(64), setupStateHash: "d".repeat(64) })).rejects.toThrow();
            await migration.down(runner);
            await migration.down(runner);
            expect(await runner.hasTable("op_repo_github_app")).toBe(false);
        } finally {
            await runner.release();
            await db.close();
        }
    });
});
