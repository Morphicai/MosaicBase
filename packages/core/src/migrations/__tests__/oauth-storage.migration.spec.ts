import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { ConnectionOptions, createConnection } from "typeorm";
import { OAuthStorage1797000000000 } from "../1797000000000-OAuthStorage";

const dialects: Pick<ConnectionOptions, "type">[] = [{ type: "better-sqlite3" }];
if (process.env.OAUTH_TEST_POSTGRES_PORT) dialects.push({ type: "postgres" });
if (process.env.OAUTH_TEST_MYSQL_PORT) dialects.push({ type: "mysql" });

describe.each(dialects)("OAuth storage migration on $type", ({ type }) => {
    it("runs up/down/re-up with portable timestamps and indexes", async () => {
        const options = type === "better-sqlite3" ? { type, database: ":memory:" } : {
            type, host: "127.0.0.1", username: "mosaic_test", password: "fixture-only", database: "mosaic_test",
            port: Number(type === "postgres" ? process.env.OAUTH_TEST_POSTGRES_PORT : process.env.OAUTH_TEST_MYSQL_PORT),
        };
        const connection = await createConnection({ ...options, name: randomUUID(), synchronize: false, entities: [] } as ConnectionOptions);
        const runner = connection.createQueryRunner();
        const migration = new OAuthStorage1797000000000();
        try {
            for (const table of ["op_oauth_grant", "op_oauth_model", "op_oauth_quota"]) {
                if (await runner.hasTable(table)) await runner.dropTable(table, true, true, true);
            }
            await migration.up(runner);
            for (const name of ["op_oauth_model", "op_oauth_grant", "op_oauth_quota"]) expect(await runner.hasTable(name)).toBe(true);

            const model = await runner.getTable("op_oauth_model");
            const grant = await runner.getTable("op_oauth_grant");
            for (const column of ["consumed_at", "created_at"]) {
                expect(model?.findColumnByName(column)?.type).toMatch(type === "postgres" ? /timestamp/ : /datetime/);
            }
            expect(grant?.findColumnByName("created_at")?.type).toMatch(type === "postgres" ? /timestamp/ : /datetime/);
            expect(grant?.findColumnByName("id")?.isGenerated).toBe(true);
            expect(grant?.indices.find(index => index.name === "idx_oauth_grant_grant_id")?.isUnique).toBe(true);
            for (const name of ["uid", "user_code", "grant_id", "expires_at"]) {
                expect(model?.indices.some(index => index.name === `idx_oauth_model_${name}`)).toBe(true);
            }

            await migration.down(runner);
            expect(await runner.hasTable("op_oauth_grant")).toBe(false);
            expect(await runner.hasTable("op_oauth_model")).toBe(false);
            expect(await runner.hasTable("op_oauth_quota")).toBe(false);
            await migration.up(runner);
            expect(await runner.hasTable("op_oauth_grant")).toBe(true);
            expect(await runner.hasTable("op_oauth_model")).toBe(true);
        } finally {
            for (const table of ["op_oauth_grant", "op_oauth_model", "op_oauth_quota"]) {
                if (await runner.hasTable(table)) await runner.dropTable(table, true, true, true);
            }
            await connection.close();
        }
    }, 30000);
});
