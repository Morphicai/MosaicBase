import { MigrationInterface, QueryRunner, TableIndex } from "typeorm";
import { DefaultNamingStrategy } from "typeorm/naming-strategy/DefaultNamingStrategy";

const TARGET = "op_deploy_target";
const index = new DefaultNamingStrategy().indexName(TARGET, ["credential_ref"]);

/**
 * A target name is a mutable display label; its credential reference is not. Manual target
 * creation used to derive that reference from the name, so renaming a target and re-creating
 * the old name could overwrite the renamed target's live credential. New targets now receive
 * a random reference, and this index rejects any second row that claims the same one.
 *
 * Legacy rows that already collide are left untouched: the migration reports them instead of
 * guessing which row owns the credential, so an operator resolves the conflict explicitly.
 */
export class DeployTargetCredentialRefUnique1798400000000 implements MigrationInterface {
    name = "DeployTargetCredentialRefUnique1798400000000";

    async up(runner: QueryRunner): Promise<void> {
        const table = await runner.getTable(TARGET);
        if (!table) return;
        const existing = table.indices.find(item => item.name === index);
        if (existing) {
            // 只凭索引名跳过是不够的:同名索引可能列不同、并非 unique、或是带 WHERE 的部分唯一索引
            // (部分索引只约束满足谓词的行,无法保证全表唯一)。任何形态不符都明确报错,由操作者处理;
            // 不自动 drop/重建,避免悄悄改变既有约束。
            if (!existing.isUnique || existing.columnNames.length !== 1 || existing.columnNames[0] !== "credential_ref"
                || existing.isSpatial || existing.isFulltext || !!existing.where)
                throw new Error(`op_deploy_target already has an index named ${index} but it is not a full-table single-column UNIQUE index on credential_ref (no WHERE predicate, not spatial/fulltext). ` +
                    "Resolve the conflicting index definition before applying this migration; no row or index was modified.");
            // PostgreSQL catalog check. TypeORM builds index metadata with an INNER JOIN on attnum = ANY(indkey); an
            // expression column (e.g. lower(name)) has attnum 0 in indkey and is silently DROPPED, so a composite
            // UNIQUE (credential_ref, lower(name)) can surface as a single-column index and would pass the checks above.
            // Its WHERE predicate is parsed from pg_get_expr and can likewise be lost, so indpred is checked here
            // directly instead of relying on `existing.where`. Verify against pg_catalog instead, keyed by the TARGET
            // TABLE OID (not just the index name, which is only unique per schema): valid, exactly one key attribute,
            // no expressions, no predicate, and that attribute is credential_ref.
            if (runner.connection.options.type === "postgres") {
                const rows: Array<{ indisvalid: boolean; indisunique: boolean; key_count: number | string; has_expressions: boolean; has_predicate: boolean; key_column: string | null }> = await runner.query(
                    "SELECT i.indisvalid, i.indisunique, i.indnkeyatts::int AS key_count, i.indexprs IS NOT NULL AS has_expressions, " +
                    "i.indpred IS NOT NULL AS has_predicate, " +
                    "a.attname AS key_column FROM pg_index i " +
                    "JOIN pg_class idx ON idx.oid = i.indexrelid JOIN pg_namespace n ON n.oid = idx.relnamespace " +
                    "JOIN pg_class tgt ON tgt.oid = i.indrelid JOIN pg_namespace tn ON tn.oid = tgt.relnamespace " +
                    "LEFT JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = i.indkey[0] " +
                    "WHERE idx.relname = $1 AND n.nspname = $2 AND tgt.relname = $3 AND tn.nspname = $2",
                    [index, table.schema ?? "public", TARGET]);
                const catalog = rows[0];
                if (rows.length !== 1 || !catalog)
                    throw new Error(`op_deploy_target index ${index} was not found in the PostgreSQL catalog for the target table. ` +
                        "Resolve the conflicting index before applying this migration; no row or index was modified.");
                if (catalog.indisvalid !== true)
                    throw new Error(`op_deploy_target index ${index} is not a valid index in PostgreSQL (indisvalid is false). ` +
                        "Rebuild or drop the invalid index before applying this migration; no row or index was modified.");
                if (catalog.has_predicate === true)
                    throw new Error(`op_deploy_target index ${index} is a partial index in PostgreSQL (indpred is set); it only enforces uniqueness ` +
                        "for rows matching its WHERE predicate, not for the whole table. Resolve the conflicting index before applying this migration; " +
                        "no row or index was modified.");
                if (catalog.indisunique !== true || Number(catalog.key_count) !== 1 || catalog.has_expressions === true || catalog.key_column !== "credential_ref")
                    throw new Error(`op_deploy_target index ${index} is not a single-column UNIQUE index on credential_ref in the PostgreSQL catalog ` +
                        "(composite, expression-based, or not unique). Resolve the conflicting index before applying this migration; no row or index was modified.");
            } else if (runner.connection.options.type === "sqlite" || runner.connection.options.type === "better-sqlite3") {
                // SQLite: an expression column appears in PRAGMA index_xinfo as a KEY column with name NULL.
                // TypeORM maps it to a null entry, which the length check above already rejects; verify explicitly so the
                // reason is reported precisely and so a future driver that drops nulls cannot let it slip through.
                const sqliteIndexName = (existing.name ?? index).split(".").pop() ?? index;
                const infos: Array<{ key: number; name: string | null }> = await runner.query(`PRAGMA index_xinfo(${quoteSqlite(sqliteIndexName)})`);
                const keyColumns = infos.filter(row => Number(row.key) === 1);
                if (keyColumns.length !== 1 || keyColumns[0].name !== "credential_ref")
                    throw new Error(`op_deploy_target index ${index} is not a single-column UNIQUE index on credential_ref in SQLite ` +
                        "(composite or expression-based). Resolve the conflicting index before applying this migration; no row or index was modified.");
            }
            return;
        }
        const duplicatedGroups = await countDuplicatedCredentialRefs(runner);
        if (duplicatedGroups > 0)
            // 不回显引用值:credential_ref 虽非密钥本身,但属于内部凭据定位信息,不应进入迁移日志。
            throw new Error(`op_deploy_target has ${duplicatedGroups} duplicated credential_ref value(s). ` +
                "Resolve the duplicated references before applying this migration; no row or credential was modified.");
        await runner.createIndex(TARGET, new TableIndex({ name: index, columnNames: ["credential_ref"], isUnique: true }));
    }

    async down(runner: QueryRunner): Promise<void> {
        const table = await runner.getTable(TARGET);
        if (table?.indices.some(item => item.name === index)) await runner.dropIndex(TARGET, index);
    }
}

async function countDuplicatedCredentialRefs(runner: QueryRunner): Promise<number> {
    // 只取重复组的数量;引用值本身留在数据库里,不进入错误消息或日志。
    const rows: Array<{ total: string | number }> = await runner.query(
        `SELECT COUNT(*) AS total FROM (SELECT credential_ref FROM ${runner.connection.driver.escape(TARGET)} ` +
        "WHERE credential_ref IS NOT NULL GROUP BY credential_ref HAVING COUNT(*) > 1) duplicated",
    );
    return Number(rows[0]?.total ?? 0);
}

function quoteSqlite(identifier: string): string {
    if (!/^[A-Za-z0-9_]+$/.test(identifier)) throw new Error(`Unsafe SQLite index identifier: ${identifier}`);
    return `"${identifier}"`;
}
