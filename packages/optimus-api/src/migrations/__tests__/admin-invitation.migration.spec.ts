import "reflect-metadata";
import { Connection, createConnection } from "typeorm";
import { AdminInvitation1793100000000 } from "../1793100000000-AdminInvitation";

describe("AdminInvitation1793100000000", () => {
    let connection: Connection;

    beforeEach(async () => {
        connection = await createConnection({
            name: `admin-invitation-${Date.now()}-${Math.random()}`,
            type: "better-sqlite3",
            database: ":memory:",
            entities: [],
            synchronize: false,
        });
    });

    afterEach(async () => { await connection?.close(); });

    it("creates op_auth_admin_invitation with unique token_hash, idempotent and reversible", async () => {
        const runner = connection.createQueryRunner();
        const migration = new AdminInvitation1793100000000();
        await migration.up(runner);
        // 幂等:重复 up 不报错
        await migration.up(runner);
        expect(await runner.hasTable("op_auth_admin_invitation")).toBe(true);

        await runner.query(
            `INSERT INTO op_auth_admin_invitation
             (email_digest, email_ciphertext, token_hash, status, expires_at)
             VALUES (?, ?, ?, ?, datetime('now', '+7 days'))`,
            ["digest-a", "cipher-a", "hash-a", "pending"],
        );
        // token_hash 唯一约束
        await expect(runner.query(
            `INSERT INTO op_auth_admin_invitation
             (email_digest, email_ciphertext, token_hash, status, expires_at)
             VALUES (?, ?, ?, ?, datetime('now'))`,
            ["digest-b", "cipher-b", "hash-a", "pending"],
        )).rejects.toThrow();

        await migration.down(runner);
        expect(await runner.hasTable("op_auth_admin_invitation")).toBe(false);
        await migration.up(runner);
        expect(await runner.hasTable("op_auth_admin_invitation")).toBe(true);
        await runner.release();
    });
});
