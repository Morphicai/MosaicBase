import { MigrationInterface, QueryRunner, TableColumn, TableForeignKey } from "typeorm";

const USER_TABLE = "op_biz_client_user";
const REFERENCES: Array<[string, string[]]> = [
    ["op_biz_client_user_external_account", ["user_id"]],
    ["op_auth_external_identity", ["user_id"]],
    ["op_auth_session", ["user_id"]],
    ["op_auth_account_identifier", ["user_id"]],
    ["op_auth_canonical_identity", ["user_id"]],
    ["op_auth_identifier_audit", ["actor_user_id", "owner_user_id"]],
];

/** Schema only: reset pre-release client test accounts explicitly before applying. */
export class ClientUserUuid1733460000000 implements MigrationInterface {
    name = "ClientUserUuid1733460000000";

    async up(runner: QueryRunner): Promise<void> {
        const userTable = await runner.getTable(USER_TABLE);
        if (!userTable) throw new Error("ClientUser table is required before the UUID migration");
        const oldKey = userTable.findColumnByName("user_id");
        const postgres = runner.connection.options.type === "postgres";
        const isUuidKey = (column: TableColumn | undefined) => postgres
            ? column?.type === "uuid"
            : column?.type === "varchar" && column.length === "36" && !column.isGenerated;
        if (isUuidKey(oldKey)) {
            // MySQL DDL is not transactional. Never mistake a partial conversion
            // (for example, a failed FK recreation) for a completed migration.
            for (const [name, columns] of REFERENCES) {
                const table = await runner.getTable(name);
                if (columns.some(name => {
                    const column = table?.findColumnByName(name);
                    return !isUuidKey(column);
                }) || !table.foreignKeys.some(key => key.referencedTableName === USER_TABLE && key.columnNames.length === 1 && key.referencedColumnNames[0] === "user_id")) {
                    throw new Error(`Incomplete ClientUser UUID schema in ${name}; restore the reviewed pre-migration backup`);
                }
            }
            return;
        }

        const definitions = [[USER_TABLE, ["user_id"]], ...REFERENCES] as Array<[string, string[]]>;
        // Refuse data conversion; this project explicitly rebuilds its development baseline.
        for (const [name] of definitions) {
            const rows = await runner.query(`SELECT COUNT(*) AS count FROM ${runner.connection.driver.escape(name)}`);
            if (Number(rows[0].count)) throw new Error(`ClientUser UUID migration requires empty ${name}; run auth:reset-client-test-data first`);
        }
        const foreignKeys: Array<{ table: string; key: TableForeignKey }> = [];
        // TypeORM 0.2's MySQL getTables() without names scans every accessible
        // schema and combines same-named foreign keys. Restrict it to this schema.
        for (const table of await runner.getTables(definitions.map(([name]) => name))) {
            for (const key of table.foreignKeys.filter(item => item.referencedTableName === USER_TABLE)) {
                foreignKeys.push({ table: table.name, key: key.clone() });
            }
        }
        const sqlite = ["sqlite", "better-sqlite3"].includes(runner.connection.options.type);
        if (sqlite) await runner.query("PRAGMA defer_foreign_keys = ON");
        for (const { table, key } of foreignKeys) await runner.dropForeignKey(table, key);
        for (const [name, columns] of definitions) {
            for (const columnName of columns) {
                const column = (await runner.getTable(name)).findColumnByName(columnName);
                await runner.changeColumn(name, column, new TableColumn({
                    ...column, type: postgres ? "uuid" : "varchar", length: postgres ? "" : "36", isGenerated: false,
                    generationStrategy: undefined, default: postgres && name === USER_TABLE ? "gen_random_uuid()" : undefined,
                }));
            }
        }
        for (const { table, key } of foreignKeys) await runner.createForeignKey(table, key);
        if (sqlite) {
            const errors = await runner.query("PRAGMA foreign_key_check");
            if (errors.length) throw new Error("ClientUser UUID migration has inconsistent foreign references");
            await runner.query("PRAGMA defer_foreign_keys = OFF");
        }
    }

    async down(): Promise<void> {
        throw new Error("ClientUser UUID migration is irreversible; restore a reviewed development backup");
    }
}
