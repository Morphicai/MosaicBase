import { DefaultNamingStrategy, MigrationInterface, QueryRunner, TableColumn, TableIndex } from "typeorm";
import { addPortableColumn, dropPortableColumn, selectAll, updateBy } from "./schema/portable-data";

const TABLE = "op_auth_connection";
const COLUMN = "method_kind";
const INDEX = new DefaultNamingStrategy().indexName(TABLE, [COLUMN]);

/** A portable metadata-only addition. Existing OIDC rows stay unclassified. */
export class AuthMethodKind1733390000000 implements MigrationInterface {
    name = "AuthMethodKind1733390000000";

    public async up(queryRunner: QueryRunner): Promise<void> {
        await addPortableColumn(queryRunner, TABLE, new TableColumn({ name: COLUMN, type: "varchar", length: "32", isNullable: true }));
        const table = await queryRunner.getTable(TABLE);
        if (!table) throw new Error(`${TABLE} is missing`);
        if (!table.indices.some((index) => index.name === INDEX)) {
            await queryRunner.createIndex(TABLE, new TableIndex({ name: INDEX, columnNames: [COLUMN] }));
        }
        for (const connection of await selectAll(queryRunner, TABLE)) {
            if (connection.driver_key === "local-password" && isSafePasswordPolicy(connection.public_config)) {
                await updateBy(queryRunner, TABLE, "connection_id", connection.connection_id, { method_kind: "password" });
            }
        }
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        if (!await queryRunner.hasColumn(TABLE, COLUMN)) return;
        const configured = await queryRunner.query(`SELECT ${COLUMN} FROM ${TABLE} WHERE ${COLUMN} IS NOT NULL LIMIT 1`);
        if (configured.length) throw new Error("Cannot remove method_kind while configured login methods exist");
        const table = await queryRunner.getTable(TABLE);
        if (table?.indices.some((index) => index.name === INDEX)) await queryRunner.dropIndex(TABLE, INDEX);
        await dropPortableColumn(queryRunner, TABLE, COLUMN);
    }
}

/** Frozen v1 policy check; historical OIDC and malformed password rows remain unclassified. */
function isSafePasswordPolicy(raw: unknown): boolean {
    let policy: Record<string, any>;
    try { policy = typeof raw === "string" ? JSON.parse(raw) : raw as Record<string, any>; }
    catch { return false; }
    if (!policy || policy.version !== 1 || !Array.isArray(policy.loginIdentifiers) || !policy.loginIdentifiers.length) return false;
    if (!policy.loginIdentifiers.every((kind: unknown) => ["username", "email", "phone"].includes(String(kind)))) return false;
    const minimum = policy.password?.minimumLength;
    const maximum = policy.password?.maximumLength;
    return Number.isInteger(minimum) && Number.isInteger(maximum) && minimum >= 8 && maximum <= 128 && maximum >= minimum &&
        typeof policy.registrationEnabled === "boolean" && policy.recoveryEnabled === false && policy.requireVerifiedIdentifier === false;
}
