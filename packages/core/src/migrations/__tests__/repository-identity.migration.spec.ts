import "reflect-metadata";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Connection, ConnectionOptions, createConnection, QueryRunner } from "typeorm";
import { createDatabaseConfig } from "@mosaic-base/database-config";
import { createRepositoryProvider } from "@mosaic-base/repository-provider";
import { SecretsManagement1793200000000 } from "../1793200000000-SecretsManagement";
import { DeployControlPlane1793300000000 } from "../1793300000000-DeployControlPlane";
import { ManagedRepositoryAccess1795300000000 } from "../1795300000000-ManagedRepositoryAccess";
import { RepositoryIdentityMigration1797400000000 } from "../1797400000000-RepositoryIdentityMigration";
import type { RepositoryIdentityReverifier, VerifiedConnectionIdentity } from "../schema/repository-identity-reverify";
import { REPOSITORY_ENTITIES, RepositoryConnectionEntity, RepositoryIdentityReconciliationEntity } from "../../system/deploy/repositories/storage.entity";
import { AuthSecretCipher } from "../../system/client-auth/auth-secret-cipher";

jest.mock("@mosaic-base/repository-provider", () => ({
    ...jest.requireActual("@mosaic-base/repository-provider"),
    createRepositoryProvider: jest.fn(() => { throw new Error("Provider fixture is required"); }),
}));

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
const key = (baseUrl: string, identity: string) => createHash("sha256").update(`gitea\n${baseUrl}\n${identity}`).digest("hex");

function verified(runner: QueryRunner, connection: any, repositories: any[]): VerifiedConnectionIdentity {
    const identity = connection.identity_id;
    return { connectionId: connection.id, instanceKey: key(connection.base_url, identity), identityId: identity, identityName: "robot",
        namespaces: [{ id: "10", kind: "organization", path: "org", parentId: null, depth: 0 }],
        repositories: repositories.map(row => ({ managedRepositoryId: row.id, remote: {
            id: row.remote_id, namespace: { id: "10", path: "org", kind: "organization", parentId: null, depth: 0 },
            name: row.name, path: row.path, description: "", visibility: "private", sshUrl: row.ssh_url, webUrl: row.web_url,
            defaultBranch: "main", archived: false,
        } })) };
}

describe.each(kinds)("repository identity migration on %s", kind => {
    jest.setTimeout(30000);
    let db: Connection;
    let runner: QueryRunner;
    beforeEach(async () => {
        db = await createConnection({ ...options(kind), name: randomUUID(), entities: REPOSITORY_ENTITIES, synchronize: false } as ConnectionOptions);
        runner = db.createQueryRunner();
        await new DeployControlPlane1793300000000().up(runner);
        await new ManagedRepositoryAccess1795300000000().up(runner);
    });
    afterEach(async () => {
        if (kind !== "sqlite" && runner) {
            await new RepositoryIdentityMigration1797400000000().down(runner);
            await new ManagedRepositoryAccess1795300000000().down(runner);
            await new DeployControlPlane1793300000000().down(runner);
        }
        await runner?.release();
        await db?.close();
    });

    async function seed(name: string, baseUrl: string, identity = "8") {
        const connection = { id: randomUUID(), name, provider: "gitea", base_url: baseUrl, instance_key: `old-${name}`,
            auth_mode: "access-token", credential_ref: `repo-connections/TOKEN_${name.toUpperCase()}`, namespaces_json: JSON.stringify([{ id: "10", path: "org" }]),
            operators_json: JSON.stringify(["2"]), identity_id: identity, identity_name: "robot", enabled: 1,
            last_checked_at: new Date(), last_check_code: "IDENTITY_VERIFIED", created_by: "1" };
        await insert(runner, "op_repo_connection", connection);
        const repository = { id: randomUUID(), connection_id: connection.id, instance_key: connection.instance_key, remote_id: "42",
            namespace_id: "10", namespace_path: "org", name: `repo-${name}`, path: `org/repo-${name}`, description: "", visibility: "private",
            ssh_url: `git@example.invalid:org/repo-${name}.git`, web_url: `https://example.invalid/org/repo-${name}`, default_branch: "main",
            archived: 0, bound: 1, last_checked_at: new Date(), created_by: "1" };
        await insert(runner, "op_managed_repository", repository);
        return { connection, repository };
    }

    it("reverifies through the default entry point with a real encrypted SQL secret", async () => {
        const { connection, repository } = await seed("encrypted", "https://gitea-encrypted.invalid");
        const secretSchema = new SecretsManagement1793200000000();
        const previousKey = process.env.AUTH_SECRET_ENCRYPTION_KEY;
        const fixtureKey = randomBytes(32);
        process.env.AUTH_SECRET_ENCRYPTION_KEY = fixtureKey.toString("base64");
        const token = randomUUID();
        const [group, secretKey] = connection.credential_ref.split("/");
        const cipher = new AuthSecretCipher(fixtureKey);
        try {
            await secretSchema.up(runner);
            await insert(runner, "op_secret_group", { group_id: 1, name: group });
            await insert(runner, "op_secret", { secret_id: 1, group_id: 1, key_name: secretKey });
            const active = kind === "postgres" ? true : 1;
            const writeValue = async (env: string, version: number, isActive: boolean, value: string) => {
                const box = cipher.encrypt({ [secretKey]: value });
                await insert(runner, "op_secret_value", { secret_id: 1, env, version, is_active: isActive ? active : kind === "postgres" ? false : 0,
                    encrypted_payload: box.encryptedPayload, iv: box.iv, auth_tag: box.authTag });
            };
            await writeValue("default", 1, false, randomUUID());
            await writeValue("other", 1, true, randomUUID());
            await writeValue("default", 2, true, token);
            const plan = verified(runner, connection, [repository]);
            (createRepositoryProvider as jest.Mock).mockImplementationOnce((_kind, config) => ({
                inspectConnection: async () => {
                    const resolved = await config.credential();
                    if (resolved.kind !== "access-token" || resolved.token !== token) throw new Error("Unexpected fixture credential");
                    return { id: plan.identityId, username: plan.identityName };
                },
                getNamespace: async () => plan.namespaces[0],
                getRepository: async () => plan.repositories[0].remote,
            }));
            await new RepositoryIdentityMigration1797400000000().up(runner);
            expect(await db.getRepository(RepositoryConnectionEntity).findOneOrFail(connection.id)).toMatchObject({
                instanceKey: plan.instanceKey, identityId: plan.identityId,
            });
            expect(await db.getRepository(RepositoryIdentityReconciliationEntity).count()).toBe(0);
        } finally {
            if (previousKey === undefined) delete process.env.AUTH_SECRET_ENCRYPTION_KEY;
            else process.env.AUTH_SECRET_ENCRYPTION_KEY = previousKey;
            await secretSchema.down(runner);
        }
    });

    it("reverifies and backfills existing bindings while preserving equal remote IDs on separate instances", async () => {
        const first = await seed("first", "https://gitea-a.invalid");
        const second = await seed("second", "https://gitea-b.invalid");
        const reverify = jest.fn(async (_runner, connection, repositories) => verified(_runner, connection, repositories));
        const migration = new RepositoryIdentityMigration1797400000000(reverify);
        await migration.up(runner);
        const reverifyCount = reverify.mock.calls.length;
        await migration.up(runner);
        expect(reverify).toHaveBeenCalledTimes(reverifyCount);
        const rows = await db.getRepository(RepositoryConnectionEntity).find({ order: { name: "ASC" } });
        expect(rows).toHaveLength(2);
        expect(rows[0].instanceKey).not.toBe(rows[1].instanceKey);
        for (const row of rows) {
            expect(row.instanceId).toMatch(/^[a-f0-9-]{36}$/);
            expect(row.namespaces[0]).toEqual({ id: "10", instanceId: row.instanceId, kind: "organization", path: "org", parentId: null, depth: 0 });
            const bound = await db.getRepository("op_managed_repository").findOneOrFail({ connectionId: row.id }) as any;
            expect(bound).toMatchObject({ remoteId: "42", instanceKey: row.instanceKey, namespaceKind: "organization", namespaceParentId: null, namespaceDepth: 0 });
        }
        const physical = await runner.getTable("op_repo_connection");
        expect(physical?.indices.some(row => row.name === "uq_repo_connection_instance" && row.isUnique)).toBe(true);
        expect((await runner.query("SELECT remote_id FROM op_managed_repository")).map(row => row.remote_id)).toEqual(["42", "42"]);
        expect(first.connection.instance_key).not.toBe(rows[0].instanceKey);
        expect(second.connection.instance_key).not.toBe(rows[1].instanceKey);
        await migration.down(runner);
        expect(await runner.hasTable("op_repo_identity_reconciliation")).toBe(false);
    });

    it("records instance conflicts without merging or creating the unique identity index", async () => {
        await seed("first", "https://gitea-a.invalid");
        await seed("second", "https://gitea-b.invalid");
        const conflict = "a".repeat(64);
        const reverify: RepositoryIdentityReverifier = async (_runner, connection, repositories) => ({ ...verified(_runner, connection, repositories), instanceKey: conflict });
        const migration = new RepositoryIdentityMigration1797400000000(reverify);
        await expect(migration.up(runner)).rejects.toThrow("REPO_INSTANCE_IDENTITY_CONFLICT");
        expect(await db.getRepository(RepositoryIdentityReconciliationEntity).count({ code: "REPO_INSTANCE_IDENTITY_CONFLICT" })).toBe(2);
        expect((await runner.getTable("op_repo_connection"))?.indices.some(row => row.name === "uq_repo_connection_instance")).toBe(false);
        expect(Number((await runner.query("SELECT COUNT(*) AS count FROM op_repo_connection WHERE instance_key LIKE 'old-%'"))[0].count)).toBe(2);
    });

    it("records managed repository identity conflicts without merging bindings", async () => {
        const { repository } = await seed("duplicate", "https://gitea-duplicate.invalid");
        await insert(runner, "op_managed_repository", { ...repository, id: randomUUID(), instance_key: "old-duplicate-second" });
        const migration = new RepositoryIdentityMigration1797400000000(async (_runner, connection, repositories) =>
            verified(_runner, connection, repositories));
        await expect(migration.up(runner)).rejects.toThrow("REPO_REMOTE_IDENTITY_CONFLICT");
        const rows = await db.getRepository(RepositoryIdentityReconciliationEntity).find();
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ resourceType: "repository", code: "REPO_REMOTE_IDENTITY_CONFLICT", state: "open" });
        expect((await runner.getTable("op_repo_connection"))?.indices.some(row => row.name === "uq_repo_connection_instance")).toBe(false);
    });

    it("fails closed and records reconciliation when current remote identity cannot be reverified", async () => {
        await seed("broken", "https://gitea-broken.invalid");
        const migration = new RepositoryIdentityMigration1797400000000(async () => { throw new Error("upstream details must not escape"); });
        await expect(migration.up(runner)).rejects.toThrow("REPO_CONNECTION_REVERIFY_FAILED");
        const rows = await db.getRepository(RepositoryIdentityReconciliationEntity).find();
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ resourceType: "connection", code: "REPO_CONNECTION_REVERIFY_FAILED", state: "open" });
        expect(JSON.stringify(rows)).not.toContain("upstream details");
    });
});

async function insert(runner: QueryRunner, table: string, values: Record<string, unknown>): Promise<void> {
    const columns = Object.keys(values);
    await runner.query(`INSERT INTO ${table} (${columns.map(column => runner.connection.driver.escape(column)).join(", ")}) VALUES (${columns.map((_, index) =>
        runner.connection.options.type === "postgres" ? `$${index + 1}` : "?").join(", ")})`, columns.map(column => values[column] instanceof Date &&
        runner.connection.options.type !== "mysql" ? (values[column] as Date).toISOString() : values[column]));
}
