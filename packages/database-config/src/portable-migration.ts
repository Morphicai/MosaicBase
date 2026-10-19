import { QueryRunner, Table, TableColumnOptions, TableForeignKey, TableForeignKeyOptions, TableIndex, TableIndexOptions } from "typeorm";

/** Frozen schema snapshots used by versioned migrations, never live Entity metadata. */
export interface PortableTableDefinition {
    name: string;
    columns: TableColumnOptions[];
    indices?: TableIndexOptions[];
    foreignKeys?: TableForeignKeyOptions[];
}

/** TypeORM classes must come from the caller's physical package copy. */
export interface MigrationTableClasses {
    Table: typeof Table;
    TableIndex: typeof TableIndex;
    TableForeignKey: typeof TableForeignKey;
}

/** Create every table before applying references, including circular foreign keys. */
export async function createPortableTables(queryRunner: QueryRunner, definitions: PortableTableDefinition[], classes: MigrationTableClasses): Promise<void> {
    for (const definition of definitions) {
        const existing = await queryRunner.getTable(definition.name);
        if (existing) {
            const missing = definition.columns.filter((column) => !existing.findColumnByName(column.name));
            if (missing.length) throw new Error(`Existing ${definition.name} is missing columns: ${missing.map((column) => column.name).join(", ")}`);
            continue;
        }
        await queryRunner.createTable(new classes.Table({
            name: definition.name,
            columns: definition.columns.map((column) => portableColumn(column, queryRunner)),
        }), false, false, false);
    }

    for (const definition of definitions) {
        let table = await queryRunner.getTable(definition.name);
        if (!table) throw new Error(`Expected migration table ${definition.name}`);
        for (const index of definition.indices || []) {
            // MySQL reports an FK's supporting index under the foreign key name
            // rather than as a standalone TableIndex on some versions.
            if (table.indices.some((item) => item.name === index.name) || table.foreignKeys.some((item) => item.name === index.name)) continue;
            await queryRunner.createIndex(definition.name, new classes.TableIndex(index));
        }
        table = await queryRunner.getTable(definition.name);
        if (!table) throw new Error(`Expected migration table ${definition.name}`);
        for (const foreignKey of definition.foreignKeys || []) {
            if (table.foreignKeys.some((item) => item.name === foreignKey.name)) continue;
            await queryRunner.createForeignKey(definition.name, new classes.TableForeignKey(foreignKey));
        }
    }
}

export async function dropPortableTables(queryRunner: QueryRunner, definitions: PortableTableDefinition[]): Promise<void> {
    for (const definition of [...definitions].reverse()) {
        if (await queryRunner.hasTable(definition.name)) await queryRunner.dropTable(definition.name, true, true, true);
    }
}

function portableColumn(column: TableColumnOptions, queryRunner: QueryRunner): TableColumnOptions {
    const provider = queryRunner.connection.options.type;
    const sqlite = provider === "sqlite" || provider === "better-sqlite3";
    const postgres = provider === "postgres";
    const type = String(column.type).toLowerCase();
    const result = { ...column };
    if (sqlite && column.isGenerated && column.isPrimary) result.type = "integer";
    else if (type === "enum" && (sqlite || postgres)) {
        result.type = "varchar";
        result.length = String(Math.max(1, ...(column.enum || []).map((value) => String(value).length)));
        delete result.enum;
    } else if (type === "tinyint") result.type = sqlite ? "integer" : postgres ? "smallint" : "tinyint";
    else if (type === "datetime" && postgres) result.type = "timestamp";
    else if (type === "int" && (sqlite || postgres)) result.type = "integer";
    // MySQL only accepts CURRENT_TIMESTAMP(n) defaults on datetime(n) columns, which
    // is also how @CreateDateColumn renders there; SQLite/Postgres only accept the
    // bare keyword, so strip the precision instead.
    const mysql = provider === "mysql" || provider === "mariadb";
    const timestampDefault = typeof result.default === "string" ? /^CURRENT_TIMESTAMP\((\d+)\)$/i.exec(result.default) : null;
    if (timestampDefault) {
        if (mysql) result.precision = Number(timestampDefault[1]);
        else result.default = "CURRENT_TIMESTAMP";
    }
    return result;
}
