import { MigrationInterface, QueryRunner, Table, TableForeignKey, TableIndex } from "typeorm";
import { createPortableTables } from "@mosaic-base/database-config";
import { TABLES } from "./schema/1733410000000-AuthAccountOwnership.schema";

/** Schema only: historical contact data does not become verified login ownership. */
export class AuthAccountOwnership1733410000000 implements MigrationInterface {
    name = "AuthAccountOwnership1733410000000";

    public async up(queryRunner: QueryRunner): Promise<void> {
        await assertNoUnreviewedLegacyIdentifiers(queryRunner);
        await createPortableTables(queryRunner, TABLES, { Table, TableIndex, TableForeignKey });
        if (await queryRunner.hasTable("op_auth_local_identifier")) {
            await queryRunner.dropTable("op_auth_local_identifier", true, true, true);
        }
    }

    public async down(): Promise<void> {
        throw new Error("Auth account ownership migration is intentionally irreversible: restore a database backup for rollback");
    }
}

/** Old digests can be compared only within the same version; no contact claim is promoted here. */
async function assertNoUnreviewedLegacyIdentifiers(queryRunner: QueryRunner): Promise<void> {
    if (!await queryRunner.hasTable("op_auth_local_identifier")) return;
    const rows = await queryRunner.query(
        `SELECT identity_domain_id, user_id, identifier_kind, lookup_digest, lookup_key_version, verified_at, enabled
         FROM ${queryRunner.connection.driver.escape("op_auth_local_identifier")}`,
    );
    const owners = new Map<string, string>();
    let conflicts = 0;
    let verified = 0;
    for (const row of rows) {
        if (Number(row.enabled) !== 1) continue;
        if (row.verified_at != null) verified++;
        const key = JSON.stringify([row.identity_domain_id, row.identifier_kind, row.lookup_key_version, row.lookup_digest]);
        const userId = String(row.user_id);
        const owner = owners.get(key);
        if (owner !== undefined && owner !== userId) conflicts++;
        else owners.set(key, userId);
    }
    if (conflicts) throw new Error(`Legacy Auth identifiers have ${conflicts} comparable cross-user conflicts; review before migration`);
    if (verified) throw new Error(`Legacy Auth identifiers have ${verified} verified rows without provenance; review before promotion`);
    if (rows.length) throw new Error(`Legacy Auth identifiers have ${rows.length} rows requiring explicit migration; no account alias was promoted`);
}
