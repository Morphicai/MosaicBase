import "reflect-metadata";
import { createHash } from "crypto";
import { Connection, createConnection, MigrationInterface } from "typeorm";
import { Baseline1732000000000 } from "../1732000000000-Baseline";
import { NormalizePortAllocation1733200000000 } from "../1733200000000-NormalizePortAllocation";
import { AuthCoreControlPlane1733300000000 } from "../1733300000000-AuthCoreControlPlane";
import { AuthCredentialStore1733310000000 } from "../1733310000000-AuthCredentialStore";
import { SeedLegacyClientAuthRealm1733320000000 } from "../1733320000000-SeedLegacyClientAuthRealm";
import { AuthIntrospectionGrant1733330000000 } from "../1733330000000-AuthIntrospectionGrant";
import { AuthProviderOnboarding1733340000000 } from "../1733340000000-AuthProviderOnboarding";
import { AuthConnectionArchival1733350000000 } from "../1733350000000-AuthConnectionArchival";
import { NameDefaultClientAuthRealm1733360000000 } from "../1733360000000-NameDefaultClientAuthRealm";
import { CanonicalDefaultClientAuthKeys1733370000000 } from "../1733370000000-CanonicalDefaultClientAuthKeys";
import { LocalPasswordProvider1733380000000 } from "../1733380000000-LocalPasswordProvider";
import { AuthMethodKind1733390000000 } from "../1733390000000-AuthMethodKind";
import { RemoveUnusedLegacyAuthTopology1733400000000 } from "../1733400000000-RemoveUnusedLegacyAuthTopology";

const history: Array<new () => MigrationInterface> = [
    Baseline1732000000000, NormalizePortAllocation1733200000000, AuthCoreControlPlane1733300000000,
    AuthCredentialStore1733310000000, SeedLegacyClientAuthRealm1733320000000, AuthIntrospectionGrant1733330000000,
    AuthProviderOnboarding1733340000000, AuthConnectionArchival1733350000000,
    NameDefaultClientAuthRealm1733360000000, CanonicalDefaultClientAuthKeys1733370000000,
];

describe("portable Auth migration history", () => {
    let connection: Connection;

    beforeEach(async () => {
        connection = await createConnection({
            name: `portable-auth-${Date.now()}-${Math.random()}`,
            type: "better-sqlite3", database: ":memory:", entities: [], synchronize: false,
        });
        const runner = connection.createQueryRunner();
        for (const Migration of history) await new Migration().up(runner);
        await runner.release();
    });

    afterEach(async () => { await connection?.close(); });

    it("preserves a legacy user's ID and hash without classifying old OIDC as Google", async () => {
        await connection.query("INSERT INTO op_biz_client_user (username, email, phone, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
            ["LegacyUser", "Legacy@Example.com", "+1 (555) 123-4567", "legacy-bcrypt-hash", "2020-01-02 03:04:05", "2021-02-03 04:05:06"]);
        const runner = connection.createQueryRunner();
        await new LocalPasswordProvider1733380000000().up(runner);
        await new AuthMethodKind1733390000000().up(runner);
        const users = await runner.query("SELECT user_id FROM op_biz_client_user WHERE username = ?", ["LegacyUser"]);
        const identities = await runner.query("SELECT user_id, issuer, subject, verified_at FROM op_auth_external_identity WHERE issuer = ?", ["optimus://local/default-client-users"]);
        expect(String(identities[0].user_id)).toBe(String(users[0].user_id));
        expect(identities[0].subject).toBe(`client-user:${users[0].user_id}`);
        expect(identities[0].verified_at).toBe("2020-01-02 03:04:05");
        const credentials = await runner.query("SELECT password_hash, hash_version, password_changed_at FROM op_auth_local_credential");
        expect(credentials).toEqual([{ password_hash: "legacy-bcrypt-hash", hash_version: 0, password_changed_at: "2021-02-03 04:05:06" }]);
        const expected = createHash("sha256").update("optimus-local-identifier-v0:email:legacy@example.com").digest("hex");
        const identifiers = await runner.query("SELECT identifier_kind, lookup_digest, lookup_key_version FROM op_auth_local_identifier WHERE identifier_kind = 'email'");
        expect(identifiers).toEqual([{ identifier_kind: "email", lookup_digest: expected, lookup_key_version: 0 }]);
        const connectionRows = await runner.query("SELECT method_kind FROM op_auth_connection WHERE connection_key = 'username-password'");
        expect(connectionRows).toEqual([{ method_kind: "password" }]);
        await runner.release();
    });

    it("rejects two historical users with the same normalized email before importing identities", async () => {
        await connection.query("INSERT INTO op_biz_client_user (username, email, password_hash) VALUES (?, ?, ?), (?, ?, ?)",
            ["first", "Same@Example.com", "hash-1", "second", "same@example.com", "hash-2"]);
        const runner = connection.createQueryRunner();
        await expect(new LocalPasswordProvider1733380000000().up(runner)).rejects.toThrow("identifier conflicts");
        expect(await runner.hasTable("op_auth_local_identifier")).toBe(false);
        await runner.release();
    });

    it("preserves separate legacy and canonical identity domains when both already exist", async () => {
        await connection.query("INSERT INTO op_auth_identity_domain (domain_key, name, owner_scope, enabled) VALUES (?, ?, ?, ?)",
            ["legacy-client-users", "Legacy retained", "system", 1]);
        const runner = connection.createQueryRunner();
        await new CanonicalDefaultClientAuthKeys1733370000000().up(runner);
        const domains = await runner.query("SELECT domain_key FROM op_auth_identity_domain WHERE domain_key IN (?, ?) ORDER BY domain_key", ["default-client-users", "legacy-client-users"]);
        expect(domains).toEqual([{ domain_key: "default-client-users" }, { domain_key: "legacy-client-users" }]);
        await runner.release();
    });

    it("removes only an unreferenced duplicate legacy Realm, domain and password Connection", async () => {
        const runner = connection.createQueryRunner();
        await new LocalPasswordProvider1733380000000().up(runner);
        await new AuthMethodKind1733390000000().up(runner);
        await runner.query("INSERT INTO op_auth_identity_domain (domain_key, name, owner_scope, enabled) VALUES ('legacy-client-users', 'Legacy duplicate', 'system', 1)");
        await runner.query("INSERT INTO op_auth_connection (connection_key, driver_key, owner_scope, enabled) VALUES ('legacy-local-password', 'local-password', 'system', 1)");
        const domain = await runner.query("SELECT identity_domain_id FROM op_auth_identity_domain WHERE domain_key = 'legacy-client-users'");
        const local = await runner.query("SELECT connection_id FROM op_auth_connection WHERE connection_key = 'legacy-local-password'");
        await runner.query("INSERT INTO op_auth_realm (identity_domain_id, realm_key, name, enabled) VALUES (?, 'legacy-client', 'Legacy duplicate', 1)", [domain[0].identity_domain_id]);
        const realm = await runner.query("SELECT realm_id FROM op_auth_realm WHERE realm_key = 'legacy-client'");
        await runner.query("INSERT INTO op_auth_realm_connection (realm_id, connection_id, enabled, is_default, display_order) VALUES (?, ?, 1, 1, 0)", [realm[0].realm_id, local[0].connection_id]);

        await runner.query("UPDATE op_auth_connection SET public_config = ? WHERE connection_key = 'legacy-local-password'", ['{"custom":true}']);
        await expect(new RemoveUnusedLegacyAuthTopology1733400000000().up(runner)).rejects.toThrow("contains data or custom configuration");
        expect(await runner.query("SELECT realm_key FROM op_auth_realm WHERE realm_key = 'legacy-client'")).toHaveLength(1);
        await runner.query("UPDATE op_auth_connection SET public_config = NULL WHERE connection_key = 'legacy-local-password'");
        await new RemoveUnusedLegacyAuthTopology1733400000000().up(runner);
        expect(await runner.query("SELECT realm_key FROM op_auth_realm ORDER BY realm_key")).toEqual([{ realm_key: "default-client" }]);
        expect(await runner.query("SELECT domain_key FROM op_auth_identity_domain ORDER BY domain_key")).toEqual([{ domain_key: "default-client-users" }]);
        expect(await runner.query("SELECT connection_key FROM op_auth_connection ORDER BY connection_key")).toEqual([{ connection_key: "username-password" }]);
        await runner.release();
    });
});
