import { MigrationInterface, QueryRunner, TableColumn, TableIndex } from "typeorm";

/**
 * 页面命名空间 pattern 化(spec: c-end-page-namespace)。
 *
 * - `path_prefix` → `path_pattern`,长度 50→200(多段 pattern 需要);
 * - 唯一索引先放下、换列后重建到新列(SQLite 换列走整表重建,挂着旧列名的
 *   索引会把重建带崩;MySQL CHANGE 列索引随列走,重建同样无害);
 * - 旧值折算:单段前缀 `/x` 的既有语义是"整树归属"(startsWith),在 pattern
 *   模型下等价于 `/x/*`(结尾通配零段或更多)。注入式改写,唯一性不变;
 * - 历史行全部来自旧 PREFIX_RE(`/[a-z][a-z0-9-]{0,49}`),字符集封闭,拼接安全。
 *
 * Frozen migration snapshot. Deliberately does not import runtime entities.
 */
export class ZoneRoutePatterns1794300000000 implements MigrationInterface {
    name = "ZoneRoutePatterns1794300000000";
    async up(runner: QueryRunner): Promise<void> {
        const table = await runner.getTable("op_sys_service_registry");
        if (!table) return;
        const oldColumn = table.findColumnByName("path_prefix");
        if (!oldColumn) return; // 已迁移(重复执行守卫)
        const oldIndices = table.indices.filter((index) => index.columnNames.includes("path_prefix"));
        for (const index of oldIndices) await runner.dropIndex("op_sys_service_registry", index);
        await runner.changeColumn(
            "op_sys_service_registry",
            oldColumn,
            new TableColumn({ name: "path_pattern", type: oldColumn.type, length: "200", isNullable: true }),
        );
        for (const index of oldIndices) {
            await runner.createIndex(
                "op_sys_service_registry",
                new TableIndex({ name: index.name, columnNames: ["path_pattern"], isUnique: index.isUnique }),
            );
        }
        const rows: Array<{ id: number; path_pattern: string }> = await runner.query(
            `SELECT id, path_pattern FROM op_sys_service_registry WHERE path_pattern IS NOT NULL`,
        );
        for (const row of rows) {
            const value = String(row.path_pattern);
            if (!/^\/[a-z][a-z0-9-]{0,49}$/.test(value)) continue; // 非旧格式不折算,留给注册侧校验
            await runner.query(`UPDATE op_sys_service_registry SET path_pattern = '${value}/*' WHERE id = ${Number(row.id)}`);
        }
    }
    async down(): Promise<void> {
        throw new Error("Page namespace patterns are a forward-only contract change");
    }
}
