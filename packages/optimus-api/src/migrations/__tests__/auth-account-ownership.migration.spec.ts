import "reflect-metadata";
import { Connection, createConnection, Table } from "typeorm";
import { AuthAccountOwnership1733410000000 } from "../1733410000000-AuthAccountOwnership";
import { AuthIdentifierAudit1733430000000 } from "../1733430000000-AuthIdentifierAudit";

describe("AuthAccountOwnership migration", () => {
    let connection: Connection;

    beforeEach(async () => {
        connection = await createConnection({
            name: `auth-account-ownership-${Date.now()}-${Math.random()}`,
            type: "better-sqlite3", database: ":memory:", entities: [], synchronize: false,
        });
        const runner = connection.createQueryRunner();
        await runner.createTable(new Table({ name: "op_auth_identity_domain", columns: [
            { name: "identity_domain_id", type: "integer", isPrimary: true },
        ] }));
        await runner.createTable(new Table({ name: "op_biz_client_user", columns: [
            { name: "user_id", type: "integer", isPrimary: true },
        ] }));
        await runner.query("INSERT INTO op_auth_identity_domain (identity_domain_id) VALUES (1), (2)");
        await runner.query("INSERT INTO op_biz_client_user (user_id) VALUES (41), (42)");
        await runner.release();
    });

    afterEach(async () => { await connection?.close(); });

    it("allows many emails per account, but only one owner per verified alias in each domain", async () => {
        const runner = connection.createQueryRunner();
        const migration = new AuthAccountOwnership1733410000000();
        await migration.up(runner);
        await migration.up(runner);
        const insert = (domain: number, user: number, kind: string, digest: string) => runner.query(
            "INSERT INTO op_auth_account_identifier (identity_domain_id, user_id, identifier_kind, lookup_digest, lookup_key_version, proof_source, proof_method, verified_at) VALUES (?, ?, ?, ?, 1, 'platform', 'email-otp', '2026-09-29 00:00:00')",
            [domain, user, kind, digest],
        );
        await insert(1, 41, "email", "a".repeat(64));
        await insert(1, 41, "email", "b".repeat(64));
        await expect(insert(1, 42, "email", "a".repeat(64))).rejects.toThrow();
        await insert(2, 42, "email", "a".repeat(64));
        await insert(1, 42, "phone", "a".repeat(64));
        await expect(insert(1, 99, "email", "c".repeat(64))).rejects.toThrow();
        expect(await runner.query("SELECT COUNT(*) AS n FROM op_auth_account_identifier")).toEqual([{ n: 4 }]);
        await expect(migration.down()).rejects.toThrow("intentionally irreversible");
        await runner.release();
    });

    it("keeps a canonical upstream subject unique within each domain", async () => {
        const runner = connection.createQueryRunner();
        await new AuthAccountOwnership1733410000000().up(runner);
        const insert = (domain: number, user: number) => runner.query(
            "INSERT INTO op_auth_canonical_identity (identity_domain_id, user_id, canonical_issuer, canonical_subject, proof_source, verified_at) VALUES (?, ?, 'https://accounts.google.com', 'google-sub', 'google', '2026-09-29 00:00:00')",
            [domain, user],
        );
        await insert(1, 41);
        await expect(insert(1, 42)).rejects.toThrow();
        await insert(2, 42);
        expect(await runner.query("SELECT COUNT(*) AS n FROM op_auth_canonical_identity")).toEqual([{ n: 2 }]);
        await runner.release();
    });

    it("keeps identifier ownership history after a current alias is removed", async () => {
        const runner = connection.createQueryRunner();
        await new AuthAccountOwnership1733410000000().up(runner);
        const migration = new AuthIdentifierAudit1733430000000();
        await migration.up(runner);
        await migration.up(runner);
        await runner.query("INSERT INTO op_auth_account_identifier (identity_domain_id, user_id, identifier_kind, lookup_digest, lookup_key_version, proof_source, proof_method, verified_at) VALUES (1, 41, 'phone', ?, 1, 'platform', 'phone-code', '2026-09-29 00:00:00')", ["f".repeat(64)]);
        await runner.query("INSERT INTO op_auth_identifier_audit (identity_domain_id, identifier_kind, lookup_digest, actor_user_id, owner_user_id, action, reason) VALUES (1, 'phone', ?, 41, 41, 'unbound', 'owner-request')", ["f".repeat(64)]);
        await runner.query("DELETE FROM op_auth_account_identifier WHERE lookup_digest = ?", ["f".repeat(64)]);
        expect(await runner.query("SELECT action, owner_user_id FROM op_auth_identifier_audit")).toEqual([{ action: "unbound", owner_user_id: 41 }]);
        await expect(migration.down()).rejects.toThrow("irreversible");
        await runner.release();
    });

    it("stops before creating ownership tables when old paths claim the same digest for different users", async () => {
        const runner = connection.createQueryRunner();
        await runner.createTable(new Table({ name: "op_auth_local_identifier", columns: [
            { name: "identity_domain_id", type: "integer" },
            { name: "user_id", type: "integer" },
            { name: "identifier_kind", type: "varchar" },
            { name: "lookup_digest", type: "varchar" },
            { name: "lookup_key_version", type: "integer" },
            { name: "verified_at", type: "datetime", isNullable: true },
            { name: "enabled", type: "integer" },
        ] }));
        await runner.query("INSERT INTO op_auth_local_identifier VALUES (1, 41, 'email', 'same-digest', 1, NULL, 1), (1, 42, 'email', 'same-digest', 1, NULL, 1)");
        await expect(new AuthAccountOwnership1733410000000().up(runner)).rejects.toThrow("cross-user conflicts");
        expect(await runner.hasTable("op_auth_account_identifier")).toBe(false);
        await runner.release();
    });

    it("does not promote a legacy verified timestamp without its proof source", async () => {
        const runner = connection.createQueryRunner();
        await runner.createTable(new Table({ name: "op_auth_local_identifier", columns: [
            { name: "identity_domain_id", type: "integer" },
            { name: "user_id", type: "integer" },
            { name: "identifier_kind", type: "varchar" },
            { name: "lookup_digest", type: "varchar" },
            { name: "lookup_key_version", type: "integer" },
            { name: "verified_at", type: "datetime", isNullable: true },
            { name: "enabled", type: "integer" },
        ] }));
        await runner.query("INSERT INTO op_auth_local_identifier VALUES (1, 41, 'email', 'a-digest', 1, '2026-09-29 00:00:00', 1)");
        await expect(new AuthAccountOwnership1733410000000().up(runner)).rejects.toThrow("verified rows without provenance");
        expect(await runner.hasTable("op_auth_account_identifier")).toBe(false);
        await runner.release();
    });

    it("does not silently treat an unverified legacy login as a verified account alias", async () => {
        const runner = connection.createQueryRunner();
        await runner.createTable(new Table({ name: "op_auth_local_identifier", columns: [
            { name: "identity_domain_id", type: "integer" },
            { name: "user_id", type: "integer" },
            { name: "identifier_kind", type: "varchar" },
            { name: "lookup_digest", type: "varchar" },
            { name: "lookup_key_version", type: "integer" },
            { name: "verified_at", type: "datetime", isNullable: true },
            { name: "enabled", type: "integer" },
        ] }));
        await runner.query("INSERT INTO op_auth_local_identifier VALUES (1, 41, 'email', 'a-digest', 1, NULL, 1)");
        await expect(new AuthAccountOwnership1733410000000().up(runner)).rejects.toThrow("requiring explicit migration");
        expect(await runner.hasTable("op_auth_account_identifier")).toBe(false);
        await runner.release();
    });
});
