import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { ConnectionOptions, createConnection } from "typeorm";
import { DefaultNamingStrategy } from "typeorm";
import { SecretsManagement1793200000000 } from "../1793200000000-SecretsManagement";
import { SecretBindings1796100000000 } from "../1796100000000-SecretBindings";
import { SecretReferencesByName1796100200000 } from "../1796100200000-SecretReferencesByName";

const dialects: Pick<ConnectionOptions, "type">[] = [{ type: "better-sqlite3" }];
if (process.env.SECRETS_TEST_POSTGRES_PORT) dialects.push({ type: "postgres" });
if (process.env.SECRETS_TEST_MYSQL_PORT) dialects.push({ type: "mysql" });

const BINDING = "op_secret_binding";

describe.each(dialects)("secret references by name on $type", ({ type }) => {
    const options = type === "better-sqlite3" ? { type, database: ":memory:" } : {
        type, host: "127.0.0.1", username: "mosaic_test", password: "fixture-only", database: "mosaic_test",
        port: Number(type === "postgres" ? process.env.SECRETS_TEST_POSTGRES_PORT : process.env.SECRETS_TEST_MYSQL_PORT),
    };
    const pg = type === "postgres";
    const ph = (count: number) => Array.from({ length: count }, (_, index) => pg ? `$${index + 1}` : "?").join(", ");

    it("backfills binding names from the referenced secrets, drops secret_id and adds label", async () => {
        const connection = await createConnection({ ...options, name: randomUUID(), synchronize: false, entities: [] } as ConnectionOptions);
        const runner = connection.createQueryRunner();
        try {
            for (const table of ["op_secret_binding", "op_secret_value", "op_secret", "op_secret_group", "op_secret_environment"]) {
                if (await runner.hasTable(table)) await runner.dropTable(table, true, true, true);
            }
            await new SecretsManagement1793200000000().up(runner);
            await new SecretBindings1796100000000().up(runner);
            // Legacy shape: a binding that points at a secret by numeric id.
            await runner.query(`INSERT INTO op_secret_group (name) VALUES (${ph(1)})`, ["messaging"]);
            await runner.query(`INSERT INTO op_secret (group_id, key_name) SELECT group_id, ? FROM op_secret_group WHERE name = 'messaging'`.replace("?", pg ? "$1" : "?"), ["RESEND_API_KEY"]);
            const id = (await runner.query(`SELECT secret_id AS id FROM op_secret WHERE key_name = 'RESEND_API_KEY'`))[0].id;
            await runner.query(`INSERT INTO ${BINDING} (owner_type, owner_id, field, env, secret_id) VALUES (?, ?, ?, ?, ?)`.replace("?, ?, ?, ?, ?", ph(5)),
                ["message-connection", "c1", "apiKey", "default", id]);
            await runner.query(`INSERT INTO ${BINDING} (owner_type, owner_id, field, env, secret_id) VALUES (?, ?, ?, ?, ?)`.replace("?, ?, ?, ?, ?", ph(5)),
                ["message-connection", "c2", "apiKey", "default", id]);

            await new SecretReferencesByName1796100200000().up(runner);
            await new SecretReferencesByName1796100200000().up(runner); // idempotent

            const rows = await runner.query(`SELECT owner_id AS owner_id, group_name AS group_name, key_name AS key_name FROM ${BINDING} ORDER BY owner_id`);
            expect(rows).toEqual([
                { owner_id: "c1", group_name: "messaging", key_name: "RESEND_API_KEY" },
                { owner_id: "c2", group_name: "messaging", key_name: "RESEND_API_KEY" },
            ]);
            const table = await runner.getTable(BINDING);
            expect(table.findColumnByName("secret_id")).toBeUndefined();
            expect(table.findColumnByName("group_name")).toBeDefined();
            expect(table.indices.map(index => index.name)).toEqual(expect.arrayContaining([
                new DefaultNamingStrategy().indexName(BINDING, ["group_name", "key_name"]),
                new DefaultNamingStrategy().indexName(BINDING, ["owner_type", "owner_id", "field", "env"]),
            ]));
            expect(table.indices.some(index => index.columnNames.includes("secret_id"))).toBe(false);
            expect((await runner.getTable("op_secret")).findColumnByName("label")).toBeDefined();
            // The (owner, field, env) uniqueness still holds after the column swap.
            await expect(runner.query(`INSERT INTO ${BINDING} (owner_type, owner_id, field, env, group_name, key_name) VALUES (?, ?, ?, ?, ?, ?)`.replace("?, ?, ?, ?, ?, ?", ph(6)),
                ["message-connection", "c1", "apiKey", "default", "messaging", "OTHER_KEY"])).rejects.toThrow();
        } finally {
            await connection.close();
        }
    });

    it("refuses to drop secret_id while a binding has no resolvable secret", async () => {
        const connection = await createConnection({ type: "better-sqlite3", database: ":memory:", synchronize: false, entities: [] } as ConnectionOptions);
        const runner = connection.createQueryRunner();
        try {
            await new SecretsManagement1793200000000().up(runner);
            await new SecretBindings1796100000000().up(runner);
            await runner.query(`INSERT INTO ${BINDING} (owner_type, owner_id, field, env, secret_id) VALUES (?, ?, ?, ?, ?)`, ["message-connection", "c1", "apiKey", "default", 999]);
            await expect(new SecretReferencesByName1796100200000().up(runner)).rejects.toThrow(/resolvable secret/);
            expect((await runner.getTable(BINDING)).findColumnByName("secret_id")).toBeDefined();
        } finally {
            await connection.close();
        }
    });
});
