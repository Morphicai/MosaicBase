import "reflect-metadata";
import { Connection, createConnection } from "typeorm";
import { SecretsManagement1793200000000 } from "../1793200000000-SecretsManagement";

describe("SecretsManagement1793200000000", () => {
    let connection: Connection;

    beforeEach(async () => {
        connection = await createConnection({
            name: `secrets-management-${Date.now()}-${Math.random()}`,
            type: "better-sqlite3",
            database: ":memory:",
            entities: [],
            synchronize: false,
        });
    });

    afterEach(async () => { await connection?.close(); });

    it("creates op_secret_group/op_secret/op_secret_value, idempotent and reversible", async () => {
        const runner = connection.createQueryRunner();
        const migration = new SecretsManagement1793200000000();
        await migration.up(runner);
        // 幂等:重复 up 不报错
        await migration.up(runner);
        for (const table of ["op_secret_group", "op_secret", "op_secret_value"]) {
            expect(await runner.hasTable(table)).toBe(true);
        }

        await runner.query(`INSERT INTO op_secret_group (name) VALUES (?)`, ["ai-providers"]);
        // 分组名唯一约束
        await expect(runner.query(`INSERT INTO op_secret_group (name) VALUES (?)`, ["ai-providers"])).rejects.toThrow();

        await runner.query(`INSERT INTO op_secret (group_id, key_name) VALUES (1, ?)`, ["OPENAI_API_KEY"]);
        // (group_id, key_name) 唯一约束
        await expect(runner.query(`INSERT INTO op_secret (group_id, key_name) VALUES (1, ?)`, ["OPENAI_API_KEY"])).rejects.toThrow();

        await runner.query(
            `INSERT INTO op_secret_value (secret_id, env, version, encrypted_payload, iv, auth_tag) VALUES (1, 'prod', 1, 'c', 'i', 't')`,
        );
        // (secret_id, env, version) 唯一约束
        await expect(runner.query(
            `INSERT INTO op_secret_value (secret_id, env, version, encrypted_payload, iv, auth_tag) VALUES (1, 'prod', 1, 'c2', 'i2', 't2')`,
        )).rejects.toThrow();

        await migration.down(runner);
        for (const table of ["op_secret_group", "op_secret", "op_secret_value"]) {
            expect(await runner.hasTable(table)).toBe(false);
        }
        await migration.up(runner);
        expect(await runner.hasTable("op_secret_group")).toBe(true);
        await runner.release();
    });
});
