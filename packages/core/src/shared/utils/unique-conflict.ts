/**
 * 唯一冲突的精确分类:只凭错误对象,不回库查询(PostgreSQL 23505 之后事务已中止)。
 *
 * - PostgreSQL:driverError.constraint 是哈希索引名,按 DefaultNamingStrategy 推导名精确比对;
 * - MySQL:mysql2 不暴露 constraint,只能解析 sqlMessage/message 的 for key \x27table.IDX\x27(单引号包裹);
 *   若错误对象带 constraint(如 schema.IDX)则按末段精确比对;
 * - SQLite:无 constraint,把 "UNIQUE constraint failed: t.a, t.b" 解析为列集合,
 *   必须与某个已声明索引的列集合完全相同才分类;收到未知 constraint 时不再回落到子串匹配。
 */
export type UniqueIndexSpec = { readonly name: string; readonly columns: readonly string[] };

const UNIQUE_VIOLATION_CODES = new Set(["23505", "ER_DUP_ENTRY", "SQLITE_CONSTRAINT_UNIQUE", "SQLITE_CONSTRAINT_PRIMARYKEY"]);

interface UniqueErrorShape {
    code?: unknown;
    constraint?: unknown;
    table?: unknown;
    message?: unknown;
    sqlMessage?: unknown;
    driverError?: { code?: unknown; constraint?: unknown; table?: unknown; message?: unknown; sqlMessage?: unknown };
}

export function isUniqueViolation(error: unknown): boolean {
    const raw = error as UniqueErrorShape | null;
    const code = raw?.driverError?.code ?? raw?.code;
    return typeof code === "string" && UNIQUE_VIOLATION_CODES.has(code);
}

function firstText(...candidates: unknown[]): string | undefined {
    return candidates.find((item): item is string => typeof item === "string" && item.length > 0);
}

function leaf(name: string): string {
    return name.split(".").pop() ?? name;
}

/** MySQL 5.7/8:Duplicate entry ... for key ...;键名形如 table.IDX 或仅 IDX。正则用 \x27 表示单引号。 */
function mysqlKey(message: string): { table: string | null; index: string } | null {
    const match = /for key \x27([^\x27]+)\x27/i.exec(message);
    if (!match) return null;
    const parts = match[1].split(".");
    if (parts.length === 1) return { table: null, index: parts[0] };
    if (parts.length === 2) return { table: parts[0], index: parts[1] };
    return null;
}

/** SQLite:UNIQUE constraint failed: t.a, t.b.c —— 每段必须是 table.column 或 column。 */
function sqliteColumns(message: string): { table: string | null; column: string }[] | null {
    const header = /^UNIQUE constraint failed:\s*/i.exec(message);
    if (!header) return null;
    const body = message.slice(header[0].length);
    if (!body.trim()) return null;
    const columns: { table: string | null; column: string }[] = [];
    for (const part of body.split(",")) {
        const piece = part.trim();
        const dot = piece.split(".");
        if (dot.length === 1) columns.push({ table: null, column: dot[0] });
        else if (dot.length === 2) columns.push({ table: dot[0], column: dot[1] });
        else return null;
    }
    return columns;
}

/**
 * 返回命中的索引名;没有命中或无法确认时返回 null(调用方必须原样传播错误)。
 * 只在错误能被**精确**归因到某个已声明索引时返回非空值。
 */
export function classifyUniqueConflict(error: unknown, table: string, indexes: readonly UniqueIndexSpec[]): string | null {
    const raw = error as UniqueErrorShape | null;
    if (!raw || !isUniqueViolation(raw)) return null;
    const code = raw.driverError?.code ?? raw.code;
    const driver = raw.driverError ?? raw;
    const constraint = driver.constraint ?? raw.constraint;
    // A driver may name the table explicitly (PostgreSQL: driverError.table). A constraint whose name matches the
    // expected index but belongs to ANOTHER table must never be classified as this table conflict.
    const driverTable = driver.table ?? raw.table;
    if (typeof driverTable === "string" && driverTable && leaf(driverTable) !== table) return null;
    // 1) 明确的 constraint 名:只接受精确匹配;未知名字直接判否,不再回落到消息子串。
    if (typeof constraint === "string" && constraint) {
        const wanted = leaf(constraint);
        return indexes.find(spec => leaf(spec.name) === wanted)?.name ?? null;
    }
    // 2) MySQL(mysql2):无 constraint 字段,解析 for key。
    if (code === "ER_DUP_ENTRY") {
        const text = firstText(driver.sqlMessage, driver.message, raw.sqlMessage, raw.message);
        if (!text) return null;
        const key = mysqlKey(text);
        if (!key) return null;
        if (key.table !== null && key.table !== table) return null;
        return indexes.find(spec => leaf(spec.name) === key.index)?.name ?? null;
    }
    // 3) SQLite:解析失败列集合,与已声明索引的列集合精确相等才命中。
    if (code === "SQLITE_CONSTRAINT_UNIQUE" || code === "SQLITE_CONSTRAINT_PRIMARYKEY") {
        const text = firstText(driver.message, raw.message);
        if (!text) return null;
        const failed = sqliteColumns(text);
        if (!failed) return null;
        if (failed.some(item => item.table !== null && item.table !== table)) return null;
        const failedColumns = failed.map(item => item.column);
        const hit = indexes.find(spec => sameSet(spec.columns, failedColumns));
        return hit?.name ?? null;
    }
    return null;
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
    if (a.length !== b.length) return false;
    const sortedA = [...a].sort();
    const sortedB = [...b].sort();
    return sortedA.every((item, index) => item === sortedB[index]);
}
