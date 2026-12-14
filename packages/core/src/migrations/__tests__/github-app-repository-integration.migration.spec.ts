import "reflect-metadata";
import { createHash, randomUUID } from "node:crypto";
import { Connection, ConnectionOptions, createConnection, QueryRunner } from "typeorm";
import { createDatabaseConfig } from "@mosaic-base/database-config";
import { DeployControlPlane1793300000000 } from "../1793300000000-DeployControlPlane";
import { ManagedRepositoryAccess1795300000000 } from "../1795300000000-ManagedRepositoryAccess";
import { GitHubAppRepositoryIntegration1797100000000 } from "../1797100000000-GitHubAppRepository";
import { RepositoryProviderOnboardingMcp1797300000000 } from "../1797300000000-RepositoryProviderOnboardingMcp";
import { RepositoryIdentityMigration1797400000000 } from "../1797400000000-RepositoryIdentityMigration";
import { GitHubAppOnboardingConsolidation1797500000000 } from "../1797500000000-GitHubAppOnboardingConsolidation";
import { ONBOARDING_ENTITIES, OnboardingFlowEntity } from "../../system/deploy/onboarding/onboarding.entity";
import { GitHubAppFlowEntity } from "../../system/deploy/repositories/github-app.entity";
import { REPOSITORY_ENTITIES, RepositoryConnectionEntity } from "../../system/deploy/repositories/storage.entity";

type Kind = "sqlite" | "postgres" | "mysql";
const kinds: Kind[] = ["sqlite"];
if (process.env.MOSAIC_TEST_ONBOARDING_POSTGRES === "true") kinds.push("postgres");
if (process.env.MOSAIC_TEST_ONBOARDING_MYSQL === "true") kinds.push("mysql");
function options(kind: Kind): ConnectionOptions {
    if (kind === "sqlite") return { type: "better-sqlite3", database: ":memory:" };
    if (kind === "postgres") {
        const previous = process.env.DATABASE_PROVIDER;
        process.env.DATABASE_PROVIDER = "postgresql";
        try {
            return { ...createDatabaseConfig({ entities: [], synchronize: false }), host: process.env.MOSAIC_TEST_POSTGRES_HOST || "127.0.0.1",
                port: Number(process.env.MOSAIC_TEST_POSTGRES_PORT || 55432), username: process.env.MOSAIC_TEST_POSTGRES_USER,
                password: process.env.MOSAIC_TEST_POSTGRES_PASSWORD, database: process.env.MOSAIC_TEST_POSTGRES_DATABASE || "mosaic_onboarding_test" } as ConnectionOptions;
        } finally {
            if (previous === undefined) delete process.env.DATABASE_PROVIDER;
            else process.env.DATABASE_PROVIDER = previous;
        }
    }
    return { type: "mysql", host: process.env.MOSAIC_TEST_MYSQL_HOST || "127.0.0.1", port: Number(process.env.MOSAIC_TEST_MYSQL_PORT || 53306),
        username: process.env.MOSAIC_TEST_MYSQL_USER, password: process.env.MOSAIC_TEST_MYSQL_PASSWORD,
        database: process.env.MOSAIC_TEST_MYSQL_DATABASE || "mosaic_onboarding_test" };
}

describe.each(kinds)("GitHub App onboarding consolidation on %s", kind => {
    jest.setTimeout(30000);
    let db: Connection;
    let runner: QueryRunner;
    beforeEach(async () => {
        db = await createConnection({ ...options(kind), name: randomUUID(), entities: [...REPOSITORY_ENTITIES, ...ONBOARDING_ENTITIES], synchronize: false } as ConnectionOptions);
        runner = db.createQueryRunner();
        await new DeployControlPlane1793300000000().up(runner);
        await new ManagedRepositoryAccess1795300000000().up(runner);
        await new GitHubAppRepositoryIntegration1797100000000().up(runner);
    });
    afterEach(async () => { await runner?.release(); await db?.close(); });

    it("preserves existing installation, binding, callbacks and secret refs while moving state to the common flow", async () => {
        const connectionId = randomUUID();
        const flowId = randomUUID();
        const repositoryId = randomUUID();
        await insert(runner, "op_repo_connection", { id: connectionId, name: "github", provider: "github", base_url: "https://github.com",
            instance_key: "old-github", auth_mode: "github-app", credential_ref: "github-apps/PRIVATE_KEY", namespaces_json: JSON.stringify([{ id: "9", path: "acme" }]),
            operators_json: JSON.stringify(["2"]), identity_id: "77", identity_name: "acme", enabled: 1, last_checked_at: new Date(),
            last_check_code: "IDENTITY_VERIFIED", created_by: "1" });
        await insert(runner, "op_managed_repository", { id: repositoryId, connection_id: connectionId, instance_key: "old-github", remote_id: "55",
            namespace_id: "9", namespace_path: "acme", name: "demo", path: "acme/demo", description: "", visibility: "private",
            ssh_url: "git@github.com:acme/demo.git", web_url: "https://github.com/acme/demo", default_branch: "main", archived: 0, bound: 1,
            last_checked_at: new Date(), created_by: "1" });
        await insert(runner, "op_repo_github_app", { id: flowId, name: "github", organization: "acme", public_api_url: "https://api.example.test",
            admin_origin: "https://admin.example.test", operators_json: JSON.stringify(["2"]), webhook_enabled: 1,
            webhook_url: "https://api.example.test/hook", create_state_hash: "a".repeat(64), setup_state_hash: "b".repeat(64), state: "installed",
            app_id: "12345", app_slug: "mosaic-acme", client_id: "client", private_key_ref: "github-apps/PRIVATE_KEY",
            webhook_secret_ref: "github-apps/WEBHOOK_KEY", client_secret_ref: "github-apps/CLIENT_SECRET", installation_id: "77",
            connection_id: connectionId, last_error: null, expires_at: new Date(Date.now() + 60_000), converted_at: new Date(), installed_at: new Date(), created_by: "1" });
        await new RepositoryProviderOnboardingMcp1797300000000().up(runner);
        const instanceKey = createHash("sha256").update("github\nhttps://github.com\n77").digest("hex");
        await new RepositoryIdentityMigration1797400000000(async (_runner, connection, repositories) => ({
            connectionId: connection.id, instanceKey, identityId: "77", identityName: "acme",
            namespaces: [{ id: "9", path: "acme", kind: "organization", parentId: null, depth: 0 }],
            repositories: repositories.map(row => ({ managedRepositoryId: row.id, remote: { id: "55", namespace: { id: "9", path: "acme", kind: "organization", parentId: null, depth: 0 },
                name: "demo", path: "acme/demo", description: "", visibility: "private", sshUrl: row.ssh_url, webUrl: row.web_url, defaultBranch: "main", archived: false } })),
        })).up(runner);
        const migration = new GitHubAppOnboardingConsolidation1797500000000();
        await migration.up(runner);
        await migration.up(runner);
        expect(await runner.hasTable("op_repo_github_app")).toBe(false);
        const flow = await db.getRepository(OnboardingFlowEntity).findOneOrFail(flowId);
        expect(flow).toMatchObject({ state: "READY", providerKind: "github", connectionId, instanceId: (await db.getRepository(RepositoryConnectionEntity).findOneOrFail(connectionId)).instanceId });
        expect(flow.options).toMatchObject({ name: "github", organization: "acme", operatorIds: ["2"], webhookEnabled: true });
        expect(flow.context).toEqual({ publicApiUrl: "https://api.example.test", adminOrigin: "https://admin.example.test", webhookUrl: "https://api.example.test/hook" });
        const detail = await db.getRepository(GitHubAppFlowEntity).findOneOrFail(flowId);
        expect(detail).toMatchObject({ appId: "12345", installationId: "77", connectionId, privateKeyRef: "github-apps/PRIVATE_KEY",
            webhookSecretRef: "github-apps/WEBHOOK_KEY", clientSecretRef: "github-apps/CLIENT_SECRET" });
        expect((await runner.getTable("op_repo_github_app_detail"))?.columns.map(column => column.name)).not.toContain("state");
        expect(await db.getRepository("op_onboarding_secret_enrollment").count({ flowId })).toBe(3);
        expect(await db.getRepository("op_onboarding_callback_ticket").count({ flowId })).toBe(2);
        expect(await db.getRepository("op_managed_repository").findOneOrFail(repositoryId)).toMatchObject({ id: repositoryId, connectionId, remoteId: "55", bound: true });

        await migration.down(runner);
        expect(await runner.hasTable("op_repo_github_app_detail")).toBe(false);
        expect((await runner.query("SELECT state, app_id, installation_id FROM op_repo_github_app"))[0]).toMatchObject({ state: "installed", app_id: "12345", installation_id: "77" });
    });
});

async function insert(runner: QueryRunner, table: string, values: Record<string, unknown>): Promise<void> {
    const columns = Object.keys(values);
    await runner.query(`INSERT INTO ${table} (${columns.map(column => runner.connection.driver.escape(column)).join(", ")}) VALUES (${columns.map((_, index) =>
        runner.connection.options.type === "postgres" ? `$${index + 1}` : "?").join(", ")})`, columns.map(column => values[column] instanceof Date &&
        runner.connection.options.type !== "mysql" ? (values[column] as Date).toISOString() : values[column]));
}
