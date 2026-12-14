import { QueryRunner, TableColumn } from "typeorm";

/** Historical migrations use physical column names and must not load current Entity metadata. */
export async function insertIgnore(queryRunner: QueryRunner, table: string, values: Record<string, unknown>): Promise<void> {
    const columns = Object.keys(values);
    const quoted = columns.map((column) => escape(queryRunner, column)).join(", ");
    const placeholders = columns.map((_, index) => placeholder(queryRunner, index + 1)).join(", ");
    const mysql = queryRunner.connection.options.type === "mysql";
    const sql = `INSERT ${mysql ? "IGNORE " : ""}INTO ${escape(queryRunner, table)} (${quoted}) VALUES (${placeholders})${mysql ? "" : " ON CONFLICT DO NOTHING"}`;
    await queryRunner.query(sql, columns.map((column) => parameter(queryRunner, values[column])));
}

export async function findBy(queryRunner: QueryRunner, table: string, column: string, value: unknown): Promise<Record<string, any> | undefined> {
    return findByFields(queryRunner, table, { [column]: value });
}

export async function findByFields(queryRunner: QueryRunner, table: string, fields: Record<string, unknown>): Promise<Record<string, any> | undefined> {
    const entries = Object.entries(fields);
    const conditions = entries.map(([column], index) => `${escape(queryRunner, column)} = ${placeholder(queryRunner, index + 1)}`).join(" AND ");
    const rows = await queryRunner.query(`SELECT * FROM ${escape(queryRunner, table)} WHERE ${conditions} LIMIT 1`, entries.map(([, value]) => value));
    return rows[0];
}

export async function selectAll(queryRunner: QueryRunner, table: string): Promise<Array<Record<string, any>>> {
    return queryRunner.query(`SELECT * FROM ${escape(queryRunner, table)}`);
}

export async function deleteBy(queryRunner: QueryRunner, table: string, column: string, value: unknown): Promise<void> {
    await queryRunner.query(`DELETE FROM ${escape(queryRunner, table)} WHERE ${escape(queryRunner, column)} = ${placeholder(queryRunner, 1)}`, [value]);
}

export async function updateBy(queryRunner: QueryRunner, table: string, keyColumn: string, keyValue: unknown, values: Record<string, unknown>): Promise<void> {
    const entries = Object.entries(values);
    const assignments = entries.map(([column], index) => `${escape(queryRunner, column)} = ${placeholder(queryRunner, index + 1)}`).join(", ");
    const sql = `UPDATE ${escape(queryRunner, table)} SET ${assignments} WHERE ${escape(queryRunner, keyColumn)} = ${placeholder(queryRunner, entries.length + 1)}`;
    await queryRunner.query(sql, [...entries.map(([, value]) => parameter(queryRunner, value)), parameter(queryRunner, keyValue)]);
}

/** TypeORM 0.2 rebuilds SQLite tables for addColumn, invalidating incoming FKs. */
export async function addPortableColumn(queryRunner: QueryRunner, table: string, column: TableColumn): Promise<void> {
    if (await queryRunner.hasColumn(table, column.name)) return;
    if (isSqlite(queryRunner)) {
        const type = String(column.type).toLowerCase();
        if (!/^(bigint|int|integer|boolean|datetime|varchar|text)$/.test(type) || (column.length && !/^\d+$/.test(column.length))) throw new Error("Unsupported portable SQLite column type");
        const dataType = type + (column.length ? `(${column.length})` : "");
        const defaultSql = column.default === undefined || column.default === null ? "" : ` DEFAULT ${column.default}`;
        await queryRunner.query(`ALTER TABLE ${escape(queryRunner, table)} ADD COLUMN ${escape(queryRunner, column.name)} ${dataType}${column.isNullable ? "" : " NOT NULL"}${defaultSql}`);
    } else {
        await queryRunner.addColumn(table, column);
    }
}

export async function dropPortableColumn(queryRunner: QueryRunner, table: string, column: string): Promise<void> {
    if (!await queryRunner.hasColumn(table, column)) return;
    if (isSqlite(queryRunner)) await queryRunner.query(`ALTER TABLE ${escape(queryRunner, table)} DROP COLUMN ${escape(queryRunner, column)}`);
    else await queryRunner.dropColumn(table, column);
}

function isSqlite(queryRunner: QueryRunner): boolean {
    return ["sqlite", "better-sqlite3"].includes(queryRunner.connection.options.type);
}

function escape(queryRunner: QueryRunner, identifier: string): string {
    if (!/^[a-z][a-z0-9_]*$/.test(identifier)) throw new Error("Unsafe migration identifier");
    return queryRunner.connection.driver.escape(identifier);
}

function placeholder(queryRunner: QueryRunner, index: number): string {
    return queryRunner.connection.options.type === "postgres" ? `$${index}` : "?";
}

function parameter(queryRunner: QueryRunner, value: unknown): unknown {
    // Raw migration queries have no column metadata, so preserve Date for mysql2's
    // own conversion and use ISO timestamps where SQLite/PostgreSQL accept them.
    if (value instanceof Date) return queryRunner.connection.options.type === "mysql" ? value : value.toISOString();
    if (typeof value === "boolean") return queryRunner.connection.options.type === "postgres" ? value : Number(value);
    return value;
}
