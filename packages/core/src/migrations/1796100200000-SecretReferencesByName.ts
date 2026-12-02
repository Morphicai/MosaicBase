import { MigrationInterface, QueryRunner, TableColumn, TableIndex } from "typeorm";
import { DefaultNamingStrategy } from "typeorm";
import { addPortableColumn, dropPortableColumn, updateBy } from "./schema/portable-data";

/**
 * 密钥引用改为名称（reference-secrets-by-name）：绑定表以 group_name + key_name 取代 secret_id，
 * op_secret 增加显示名 label。对外引用统一为 `分组/键名`，数字 ID 只做内部主键。
 * 无外键；索引名用 DefaultNamingStrategy 生成，与 Entity 元数据一致。
 */
const naming = new DefaultNamingStrategy();
const BINDING = "op_secret_binding";
const SECRET = "op_secret";

export class SecretReferencesByName1796100200000 implements MigrationInterface {
    name = "SecretReferencesByName1796100200000";

    async up(runner: QueryRunner) {
        const binding = await runner.getTable(BINDING);
        if (!binding) throw new Error("op_secret_binding is missing; run the secret bindings migration first.");
        for (const column of [new TableColumn({ name: "group_name", type: "varchar", length: "64", isNullable: true }),
            new TableColumn({ name: "key_name", type: "varchar", length: "64", isNullable: true })]) await addPortableColumn(runner, BINDING, column);
        if (binding.findColumnByName("secret_id")) {
            // Backfill names from the secret each row pointed at, one row at a time (dialect-neutral).
            const rows = await runner.query(
                `SELECT b.binding_id AS binding_id, g.name AS group_name, s.key_name AS key_name FROM op_secret_binding b
                 LEFT JOIN op_secret s ON s.secret_id = b.secret_id LEFT JOIN op_secret_group g ON g.group_id = s.group_id`) as Array<{ binding_id: string; group_name: string | null; key_name: string | null }>;
            for (const row of rows) {
                if (!row.group_name || !row.key_name) throw new Error("Secret bindings without a resolvable secret; resolve them before upgrading.");
                await updateBy(runner, BINDING, "binding_id", row.binding_id, { group_name: row.group_name, key_name: row.key_name });
            }
            const oldIndex = binding.indices.find(index => index.columnNames.length === 1 && index.columnNames[0] === "secret_id");
            if (oldIndex) await runner.dropIndex(BINDING, oldIndex.name);
            await dropPortableColumn(runner, BINDING, "secret_id");
        }
        const indexName = naming.indexName(BINDING, ["group_name", "key_name"]);
        if (!(await runner.getTable(BINDING)).indices.some(index => index.name === indexName)) {
            await runner.createIndex(BINDING, new TableIndex({ name: indexName, columnNames: ["group_name", "key_name"] }));
        }
        await addPortableColumn(runner, SECRET, new TableColumn({ name: "label", type: "varchar", length: "128", isNullable: true }));
    }

    async down(runner: QueryRunner) {
        const indexName = naming.indexName(BINDING, ["group_name", "key_name"]);
        if ((await runner.getTable(BINDING)).indices.some(index => index.name === indexName)) await runner.dropIndex(BINDING, indexName);
        await dropPortableColumn(runner, SECRET, "label");
        await dropPortableColumn(runner, BINDING, "key_name");
        await dropPortableColumn(runner, BINDING, "group_name");
    }
}
