import { MigrationInterface, QueryRunner, Table, TableForeignKey, TableIndex, TableColumn } from "typeorm";
import { createPortableTables, dropPortableTables, PortableTableDefinition } from "@mosaic-base/database-config";
import { DefaultNamingStrategy } from "typeorm";
import { addPortableColumn, dropPortableColumn } from "./schema/portable-data";

/**
 * 通用密钥绑定（secret-field-bindings 变更）：资源字段 → 密钥。
 * 同时给 op_secret 增加资源专用归属列；归属判定不再解析分组名前缀。
 * 无外键，索引名用 DefaultNamingStrategy 生成，与 Entity 元数据一致。
 */
const naming = new DefaultNamingStrategy();
const BINDING = "op_secret_binding";
const SECRET = "op_secret";

const OWNER_COLUMNS: TableColumn[] = [
    new TableColumn({ name: "owner_type", type: "varchar", length: "64", isNullable: true }),
    new TableColumn({ name: "owner_id", type: "varchar", length: "128", isNullable: true }),
];

const tables: PortableTableDefinition[] = [{
    name: BINDING,
    columns: [
        { name: "binding_id", type: "bigint", isPrimary: true, isGenerated: true, generationStrategy: "increment" },
        { name: "owner_type", type: "varchar", length: "64" },
        { name: "owner_id", type: "varchar", length: "128" },
        { name: "field", type: "varchar", length: "64" },
        { name: "env", type: "varchar", length: "64" },
        { name: "secret_id", type: "bigint" },
        { name: "created_by", type: "varchar", length: "64", isNullable: true },
        { name: "created_at", type: "datetime", default: "CURRENT_TIMESTAMP(6)" },
        { name: "updated_at", type: "datetime", default: "CURRENT_TIMESTAMP(6)", onUpdate: "CURRENT_TIMESTAMP(6)" },
    ],
    indices: [
        { name: naming.indexName(BINDING, ["owner_type", "owner_id", "field", "env"]), columnNames: ["owner_type", "owner_id", "field", "env"], isUnique: true },
        { name: naming.indexName(BINDING, ["secret_id"]), columnNames: ["secret_id"] },
    ],
    foreignKeys: [],
}];

export class SecretBindings1796100000000 implements MigrationInterface {
    name = "SecretBindings1796100000000";

    async up(runner: QueryRunner) {
        await createPortableTables(runner, tables, { Table, TableIndex, TableForeignKey });
        for (const column of OWNER_COLUMNS) await addPortableColumn(runner, SECRET, column);
    }

    async down(runner: QueryRunner) {
        await dropPortableTables(runner, tables);
        for (const column of OWNER_COLUMNS) await dropPortableColumn(runner, SECRET, column.name);
    }
}
