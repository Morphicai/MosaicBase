import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { Connection, ConnectionOptions, createConnection } from "typeorm";
import { createDatabaseConfig } from "@mosaic-base/database-config";
import { RepositoryProviderOnboardingMcp1797300000000 } from "../1797300000000-RepositoryProviderOnboardingMcp";
import {
    ONBOARDING_ENTITIES, OnboardingBindReceiptEntity, OnboardingCommandEntity, OnboardingFlowEntity,
    OnboardingSecretEnrollmentEntity,
} from "../../system/deploy/onboarding/onboarding.entity";

type DatabaseKind = "sqlite" | "postgres" | "mysql";
const selected: DatabaseKind[] = ["sqlite"];
if (process.env.MOSAIC_TEST_ONBOARDING_POSTGRES === "true") selected.push("postgres");
if (process.env.MOSAIC_TEST_ONBOARDING_MYSQL === "true") selected.push("mysql");

function options(kind: DatabaseKind): ConnectionOptions {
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
    return {
        type: "mysql", host: process.env.MOSAIC_TEST_MYSQL_HOST || "127.0.0.1",
        port: Number(process.env.MOSAIC_TEST_MYSQL_PORT || 53306), username: process.env.MOSAIC_TEST_MYSQL_USER,
        password: process.env.MOSAIC_TEST_MYSQL_PASSWORD, database: process.env.MOSAIC_TEST_MYSQL_DATABASE || "mosaic_onboarding_test",
    };
}

describe.each(selected)("repository provider onboarding migration on %s", kind => {
    jest.setTimeout(30000);
    let db: Connection;
    beforeEach(async () => {
        db = await createConnection({ ...options(kind), name: randomUUID(), entities: ONBOARDING_ENTITIES, synchronize: false } as ConnectionOptions);
    });
    afterEach(async () => { await db?.close(); });

    it("creates and reverses portable non-secret tables with command and resource identity uniqueness", async () => {
        const runner = db.createQueryRunner();
        const migration = new RepositoryProviderOnboardingMcp1797300000000();
        try {
            await migration.up(runner);
            await migration.up(runner);
            const flow = db.getRepository(OnboardingFlowEntity).create({
                id: randomUUID(), resourceType: "repository", providerKind: "gitea", driverKey: null, strategy: "access-token",
                instanceId: randomUUID(), flowVersion: 1, catalogRevision: "a".repeat(64), revision: 0, state: "STARTED",
                resumeState: null, failureCode: null, retryable: false, options: { name: "safe-options" }, context: null, descriptorSnapshot: { schema: {} },
                remoteIdentity: null, capabilities: null, createdBy: "actor-1", clientId: "client-1", connectionId: null, targetId: null,
                targetFinalizedAt: null, targetProbedAt: null, unconfirmedAction: null, expiresAt: new Date(Date.now() + 60_000),
            });
            await db.getRepository(OnboardingFlowEntity).insert(flow);
            const commands = db.getRepository(OnboardingCommandEntity);
            const command = commands.create({ id: randomUUID(), actorId: "actor-1", clientId: "client-1", commandScope: "root",
                commandId: randomUUID(), flowId: flow.id, commandType: "start", fingerprint: "b".repeat(64), state: "completed",
                result: { flowId: flow.id }, failureCode: null, completedAt: new Date() });
            await commands.insert(command);
            await expect(commands.insert({ ...command, id: randomUUID() })).rejects.toThrow();
            await commands.insert({ ...command, id: randomUUID(), commandType: "advance", commandScope: flow.id });

            const enrollment = db.getRepository(OnboardingSecretEnrollmentEntity).create({ id: randomUUID(), flowId: flow.id,
                kind: "access-token", secretRef: "repo-connections/TOKEN_FIXTURE", state: "stored", storedAt: new Date() });
            await db.getRepository(OnboardingSecretEnrollmentEntity).insert(enrollment);
            await expect(db.getRepository(OnboardingSecretEnrollmentEntity).insert({ ...enrollment, id: randomUUID() })).rejects.toThrow();

            const receipts = db.getRepository(OnboardingBindReceiptEntity);
            const receipt = receipts.create({ id: randomUUID(), actorId: "actor-1", clientId: "client-1", commandId: randomUUID(),
                connectionId: randomUUID(), remoteId: "42", expectedNamespaceId: "7", instanceKey: "c".repeat(64), repositoryId: null,
                fingerprint: "d".repeat(64), state: "unconfirmed", failureCode: "SETUP_OUTCOME_UNCONFIRMED" });
            await receipts.insert(receipt);
            await expect(receipts.insert({ ...receipt, id: randomUUID(), commandId: randomUUID() })).rejects.toThrow();

            for (const table of await Promise.all((["op_onboarding_flow", "op_onboarding_command", "op_onboarding_secret_enrollment",
                "op_onboarding_callback_ticket", "op_onboarding_rate_limit_bucket", "op_onboarding_bind_receipt"]).map(name => runner.getTable(name)))) {
                expect(table).toBeDefined();
                expect(table!.columns.map(column => column.name)).not.toEqual(expect.arrayContaining([
                    "token", "private_key", "client_secret", "webhook_secret", "credential_token", "secret_value",
                ]));
            }
            await migration.down(runner);
            await migration.down(runner);
            expect(await runner.hasTable("op_onboarding_flow")).toBe(false);
            expect(await runner.hasTable("op_onboarding_bind_receipt")).toBe(false);
        } finally {
            await runner.release();
        }
    });
});
