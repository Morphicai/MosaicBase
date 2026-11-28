import "reflect-metadata";
import { Connection, createConnection, Table } from "typeorm";
import { AuthIdentityDomainLinkPolicy1733420000000 } from "../1733420000000-AuthIdentityDomainLinkPolicy";
import { parseAuthDomainLinkPolicy } from "../../system/client-auth/auth-domain-link-policy";

describe("Identity Domain link policy migration", () => {
    let connection: Connection;

    beforeEach(async () => {
        connection = await createConnection({
            name: `auth-domain-policy-${Date.now()}-${Math.random()}`,
            type: "better-sqlite3", database: ":memory:", entities: [], synchronize: false,
        });
        const runner = connection.createQueryRunner();
        await runner.createTable(new Table({ name: "op_auth_identity_domain", columns: [
            { name: "identity_domain_id", type: "integer", isPrimary: true },
            { name: "domain_key", type: "varchar", length: "64" },
        ] }));
        await runner.query("INSERT INTO op_auth_identity_domain (identity_domain_id, domain_key) VALUES (1, 'existing')");
        await runner.release();
    });

    afterEach(async () => { await connection?.close(); });

    it("adds the same nullable policy column without changing existing Domain ownership", async () => {
        const runner = connection.createQueryRunner();
        const migration = new AuthIdentityDomainLinkPolicy1733420000000();
        await migration.up(runner);
        await migration.up(runner);
        expect(await runner.query("SELECT identity_domain_id, domain_key, link_policy FROM op_auth_identity_domain"))
            .toEqual([{ identity_domain_id: 1, domain_key: "existing", link_policy: null }]);
        const policy = { version: 1, trustedEmailSources: ["google-id-token"], autoLinkEmailSources: [], unverifiedEmailAction: "pending" };
        await runner.query("UPDATE op_auth_identity_domain SET link_policy = ? WHERE identity_domain_id = 1", [JSON.stringify(policy)]);
        await expect(migration.down(runner)).rejects.toThrow("Cannot remove configured");
        await runner.release();
    });
});

describe("Identity Domain link policy validation", () => {
    it("defaults to pending with Google proof only and rejects an auto-link source outside its trust list", () => {
        expect(parseAuthDomainLinkPolicy(null)).toEqual({ version: 1, trustedEmailSources: ["google-id-token"], autoLinkEmailSources: [], trustedPhoneSources: [], unverifiedEmailAction: "pending" });
        expect(() => parseAuthDomainLinkPolicy({ version: 1, trustedEmailSources: [], autoLinkEmailSources: ["google-id-token"], unverifiedEmailAction: "pending" }))
            .toThrow("policy is invalid");
        expect(parseAuthDomainLinkPolicy({ version: 1, trustedEmailSources: ["google-id-token"], autoLinkEmailSources: ["google-id-token"], unverifiedEmailAction: "independent" }))
            .toMatchObject({ autoLinkEmailSources: ["google-id-token"], unverifiedEmailAction: "independent" });
    });
});
