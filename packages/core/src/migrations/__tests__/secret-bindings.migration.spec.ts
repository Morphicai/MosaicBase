import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { ConnectionOptions, createConnection } from "typeorm";
import { SecretsManagement1793200000000 } from "../1793200000000-SecretsManagement";
import { SecretBindings1796100000000 } from "../1796100000000-SecretBindings";

const dialects: Pick<ConnectionOptions, "type">[] = [{ type: "better-sqlite3" }];
if (process.env.SECRETS_TEST_POSTGRES_PORT) dialects.push({ type: "postgres" });
if (process.env.SECRETS_TEST_MYSQL_PORT) dialects.push({ type: "mysql" });

describe.each(dialects)("secret bindings on $type", ({ type }) => {
    it("installs op_secret_binding and owner columns on an empty database and on an existing secrets schema", async () => {
        const options = type === "better-sqlite3" ? { type, database: ":memory:" } : {
            type, host: "127.0.0.1", username: "mosaic_test", password: "fixture-only", database: "mosaic_test",
            port: Number(type === "postgres" ? process.env.SECRETS_TEST_POSTGRES_PORT : process.env.SECRETS_TEST_MYSQL_PORT),
        };
        const connection = await createConnection({ ...options, name: randomUUID(), synchronize: false, entities: [] } as ConnectionOptions);
        const runner = connection.createQueryRunner();
        const ph = (...count: number[]) => count.map(index => type === "postgres" ? `$${index}` : "?").join(", ");
        try {
            // Persistent server databases are shared across runs; start from a clean secrets schema.
            for (const table of ["op_secret_binding", "op_secret_value", "op_secret", "op_secret_group"]) {
                if (await runner.hasTable(table)) await runner.dropTable(table, true, true, true);
            }
            // Upgrade path: an instance that already has the secrets tables from 1793200000000.
            await new SecretsManagement1793200000000().up(runner);
            await runner.query(`INSERT INTO op_secret_group (name) VALUES (${ph(1)})`, ["ai-providers"]);
            await runner.query(`INSERT INTO op_secret (group_id, key_name) VALUES (1, ${ph(1)})`, ["OPENAI_API_KEY"]);

            await new SecretBindings1796100000000().up(runner);
            // Idempotent rerun leaves the schema unchanged.
            await new SecretBindings1796100000000().up(runner);

            expect(await runner.hasTable("op_secret_binding")).toBe(true);
            const secret = await runner.getTable("op_secret");
            expect(secret.findColumnByName("owner_type")).toEqual(expect.objectContaining({ type: expect.stringMatching(/character varying|varchar/i), isNullable: true }));
            expect(secret.findColumnByName("owner_id")).toEqual(expect.objectContaining({ type: expect.stringMatching(/character varying|varchar/i), isNullable: true }));
            // Existing rows keep working with the nullable ownership columns.
            expect(await runner.query(`SELECT owner_type, owner_id FROM op_secret`)).toEqual([expect.objectContaining({ owner_type: null, owner_id: null })]);

            await runner.query(
                `INSERT INTO op_secret_binding (owner_type, owner_id, field, env, secret_id) VALUES (${ph(1, 2, 3, 4, 5)})`,
                ["message-connection", "c1", "apiKeySecret", "default", 1],
            );
            await expect(runner.query(
                `INSERT INTO op_secret_binding (owner_type, owner_id, field, env, secret_id) VALUES (${ph(1, 2, 3, 4, 5)})`,
                ["message-connection", "c1", "apiKeySecret", "default", 1],
            )).rejects.toThrow();
            await runner.query(
                `INSERT INTO op_secret_binding (owner_type, owner_id, field, env, secret_id) VALUES (${ph(1, 2, 3, 4, 5)})`,
                ["message-connection", "c1", "apiKeySecret", "staging", 1],
            );

            await new SecretBindings1796100000000().down(runner);
            expect(await runner.hasTable("op_secret_binding")).toBe(false);
            expect((await runner.getTable("op_secret")).findColumnByName("owner_type")).toBeUndefined();
            await new SecretBindings1796100000000().up(runner);
            expect(await runner.hasTable("op_secret_binding")).toBe(true);
        } finally {
            await connection.close();
        }
    });
});
