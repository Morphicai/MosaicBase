import "reflect-metadata";
import { randomUUID } from "crypto";
import { readdirSync } from "fs";
import { join } from "path";
import { Connection, createConnection } from "typeorm";
import { ClientUserEntity } from "../../business/client-user/entities/client-user.entity";
import { ClientUserUuid1733460000000 } from "../1733460000000-ClientUserUuid";

const migrations = readdirSync(join(__dirname, "..")).filter(name => /^\d{13}-.+\.ts$/.test(name)).sort()
    .flatMap(name => Object.values(require(join(__dirname, "..", name)))) as any[];
const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("ClientUser UUID portable migration", () => {
    let database: Connection;
    afterEach(async () => { await database?.close(); });

    async function connect(includeUuid = true): Promise<void> {
        database = await createConnection({
            name: `client-uuid-${randomUUID()}`, type: "better-sqlite3", database: ":memory:",
            entities: [ClientUserEntity], synchronize: false,
            migrations: includeUuid ? migrations : migrations.filter(item => item !== ClientUserUuid1733460000000),
        });
        await database.runMigrations();
    }

    it("runs the full history, generates UUIDs on save and insert, and restores user references", async () => {
        await connect();
        expect(await database.runMigrations()).toEqual([]);
        const users = database.getRepository(ClientUserEntity);
        const first = await users.save(users.create({ nickname: "UUID user" }));
        const inserted = await users.insert({ nickname: "Second UUID user" });
        const secondId = inserted.identifiers[0].userId;
        expect(first.userId).toMatch(uuidV4);
        expect(secondId).toMatch(uuidV4);
        expect(first.userId).not.toBe(secondId);
        expect((await users.findOne({ userId: first.userId })).userId).toBe(first.userId);

        const runner = database.createQueryRunner();
        for (const [table, columns] of [
            ["op_biz_client_user", ["user_id"]],
            ["op_biz_client_user_external_account", ["user_id"]],
            ["op_auth_external_identity", ["user_id"]], ["op_auth_session", ["user_id"]],
            ["op_auth_account_identifier", ["user_id"]], ["op_auth_canonical_identity", ["user_id"]],
            ["op_auth_identifier_audit", ["actor_user_id", "owner_user_id"]],
        ] as Array<[string, string[]]>) {
            const schema = await runner.getTable(table);
            for (const name of columns) {
                expect(schema.findColumnByName(name)).toMatchObject({ type: "varchar", length: "36", isGenerated: false });
            }
            if (table !== "op_biz_client_user") expect(schema.foreignKeys.filter(key => key.referencedTableName === "op_biz_client_user")).toHaveLength(1);
        }
        const [domain] = await database.query("SELECT identity_domain_id FROM op_auth_identity_domain");
        const args = [domain.identity_domain_id, first.userId, "https://accounts.google.com", "uuid-subject", "google-id-token", new Date().toISOString()];
        await database.query("INSERT INTO op_auth_canonical_identity(identity_domain_id,user_id,canonical_issuer,canonical_subject,proof_source,verified_at) VALUES(?,?,?,?,?,?)", args);
        expect((await database.query("SELECT user_id FROM op_auth_canonical_identity"))[0].user_id).toBe(first.userId);
        await expect(database.query("INSERT INTO op_auth_canonical_identity(identity_domain_id,user_id,canonical_issuer,canonical_subject,proof_source,verified_at) VALUES(?,?,?,?,?,?)",
            [domain.identity_domain_id, randomUUID(), "https://accounts.google.com", "missing-user", "google-id-token", new Date().toISOString()])).rejects.toThrow();
        expect(await runner.query("PRAGMA foreign_key_check")).toEqual([]);
        await new ClientUserUuid1733460000000().up(runner); // Does not delete UUID accounts on rerun.
        expect(await users.count()).toBe(2);
        const schema = await runner.getTable("op_auth_session");
        await runner.dropForeignKey(schema, schema.foreignKeys.find(key => key.referencedTableName === "op_biz_client_user"));
        await expect(new ClientUserUuid1733460000000().up(runner)).rejects.toThrow("Incomplete ClientUser UUID schema");
        await runner.release();
    });

    it("rejects old test accounts before changing columns or dropping foreign keys", async () => {
        await connect(false);
        await database.query("INSERT INTO op_biz_client_user (nickname) VALUES ('Old test user')");
        const runner = database.createQueryRunner();
        await expect(new ClientUserUuid1733460000000().up(runner)).rejects.toThrow("requires empty op_biz_client_user");
        expect((await runner.getTable("op_biz_client_user")).findColumnByName("user_id").isGenerated).toBe(true);
        expect((await database.query("SELECT user_id FROM op_biz_client_user"))[0].user_id).toBe(1);
        expect((await runner.getTable("op_auth_session")).foreignKeys.some(key => key.referencedTableName === "op_biz_client_user")).toBe(true);
        await runner.release();
    });
});
