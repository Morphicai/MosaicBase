import { test } from "node:test";
import assert from "node:assert/strict";
import type { QueryRunner } from "typeorm";
import { Table, TableForeignKey, TableIndex } from "typeorm";
import { createPortableTables } from "../portable-migration";

type RecordedColumn = { name: string; default?: unknown; precision?: number };
type RecordedTable = { name: string; columns: RecordedColumn[] };

// 只关心传给 createTable 的列定义，其余 QueryRunner 能力用最小桩实现。
function fakeRunner(provider: string) {
    const created: RecordedTable[] = [];
    const existing = new Map<string, unknown>();
    const runner = {
        connection: { options: { type: provider } },
        async getTable(name: string) {
            return existing.get(name);
        },
        async createTable(table: { name: string; columns: RecordedColumn[] }) {
            created.push(table);
            existing.set(table.name, table);
        },
        async createIndex() {},
        async createForeignKey() {},
    };
    return { runner: runner as unknown as QueryRunner, created };
}

const TIMESTAMP_COLUMN = { name: "created_at", type: "datetime", isNullable: false, default: "CURRENT_TIMESTAMP(6)" };

test("Feature: portable-schema: mysql 保留 CURRENT_TIMESTAMP(6) 默认值并补列精度", async () => {
    const { runner, created } = fakeRunner("mysql");
    await createPortableTables(runner, [{ name: "t", columns: [TIMESTAMP_COLUMN] }], { Table, TableIndex, TableForeignKey });
    const column = created[0].columns[0];
    assert.equal(column.default, "CURRENT_TIMESTAMP(6)");
    assert.equal(column.precision, 6);
});

test("Feature: portable-schema: sqlite 把 CURRENT_TIMESTAMP(6) 规整为无精度关键字", async () => {
    const { runner, created } = fakeRunner("sqlite");
    await createPortableTables(runner, [{ name: "t", columns: [TIMESTAMP_COLUMN] }], { Table, TableIndex, TableForeignKey });
    const column = created[0].columns[0];
    assert.equal(column.default, "CURRENT_TIMESTAMP");
    assert.equal(column.precision, undefined);
});

test("Feature: portable-schema: postgres 同样规整为无精度关键字", async () => {
    const { runner, created } = fakeRunner("postgres");
    await createPortableTables(runner, [{ name: "t", columns: [TIMESTAMP_COLUMN] }], { Table, TableIndex, TableForeignKey });
    const column = created[0].columns[0];
    assert.equal(column.default, "CURRENT_TIMESTAMP");
    assert.equal(column.precision, undefined);
});
