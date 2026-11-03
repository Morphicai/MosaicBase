import { DefaultNamingStrategy, MigrationInterface, QueryRunner, TableColumn, TableIndex } from "typeorm";
import { addPortableColumn, dropPortableColumn } from "./schema/portable-data";

const COLUMN = "entry_domain";
const TABLES = ["op_auth_realm", "op_auth_connection"] as const;
const INDEXED_TABLE = "op_auth_connection";
const INDEX = new DefaultNamingStrategy().indexName(INDEXED_TABLE, [COLUMN]);

/** 入口域(client|admin):既有行保持 client;两域配置互不可见、互不影响。 */
export class AuthEntryDomain1793000000000 implements MigrationInterface {
    name = "AuthEntryDomain1793000000000";

    async up(runner: QueryRunner): Promise<void> {
        const mysql = runner.connection.options.type === "mysql" || runner.connection.options.type === "mariadb";
        for (const table of TABLES) {
            // Entity 侧是 simple-enum,MySQL 生成原生 ENUM,SQLite 退化为 varchar。
            await addPortableColumn(runner, table, new TableColumn({
                name: COLUMN,
                ...(mysql ? { type: "enum", enum: ["client", "admin"] } : { type: "varchar", length: "16" }),
                isNullable: false,
                default: "'client'",
            }));
        }
        const table = await runner.getTable(INDEXED_TABLE);
        if (!table) throw new Error(`${INDEXED_TABLE} is missing`);
        if (!table.indices.some((index) => index.name === INDEX)) {
            await runner.createIndex(INDEXED_TABLE, new TableIndex({ name: INDEX, columnNames: [COLUMN] }));
        }
    }

    async down(runner: QueryRunner): Promise<void> {
        const table = await runner.getTable(INDEXED_TABLE);
        if (table?.indices.some((index) => index.name === INDEX)) await runner.dropIndex(INDEXED_TABLE, INDEX);
        for (const table of [...TABLES].reverse()) {
            await dropPortableColumn(runner, table, COLUMN);
        }
    }
}
