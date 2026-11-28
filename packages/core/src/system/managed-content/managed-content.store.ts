import { randomBytes } from "node:crypto";
import { mkdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { conflict } from "./managed-content.errors";
import { ContentGrantAction, ContentGrantSubjectType, ContentValues, ContentModelDefinition, ContentScope, ManagedGrantRow, ManagedModelRow, ManagedRecordRow } from "./managed-content.types";

/**
 * 内容库的存储层：三个固定集合，记录写入带修订和模型状态守护条件。
 *
 * 守护语句把「模型处于启用状态且定义修订等于调用方看到的修订」放进写入语句本身，
 * 由数据库在语句执行时裁决。读取模型和写入记录之间的任何停用或定义变更
 * 都会让写入落空。正式模式将字段引用校验和媒体保护一起纳入外层事务。
 *
 * PostgreSQL 写记录时在同一守护语句内对模型行加共享锁，和更新模型的事务排序。
 * SQLite 试点使用独立实例，正式模式复用 Core 的 Payload 连接。
 */

export interface ManagedContentModuleLoader {
    (name: string): any; // eslint-disable-line @typescript-eslint/no-explicit-any
}

interface Drizzle {
    run(query: unknown): Promise<{ rowsAffected?: number | bigint }>;
    all(query: unknown): Promise<Record<string, any>[]>; // eslint-disable-line @typescript-eslint/no-explicit-any
}
interface SqlTag {
    (strings: TemplateStringsArray, ...values: unknown[]): unknown;
    join(chunks: unknown[], separator?: unknown): unknown;
    raw(text: string): unknown;
}
/** Local API 的切片：只用得到 drizzle 句柄和销毁。 */
interface ManagedContentLocalApi {
    db: { drizzle: Drizzle };
    destroy(): Promise<void>;
}

export const MANAGED_CONTENT_DATABASE = "managed-content.sqlite";

/** 每次打开都重新生成一份：Payload 在 sanitize 时会往 collections 数组和字段定义里追加系统集合，复用同一个对象会撞出重复的 slug。 */
export const managedContentCollections = (): Record<string, unknown>[] => [
    {
        slug: "managed-models",
        lockDocuments: false,
        indexes: [{ fields: ["ownerKind", "ownerKey", "modelKey"], unique: true }],
        fields: [
            { name: "ownerKind", type: "text", required: true },
            { name: "ownerKey", type: "text", required: true },
            { name: "modelKey", type: "text", required: true },
            { name: "status", type: "text", required: true, defaultValue: "candidate" },
            { name: "isPublic", type: "checkbox", required: true, defaultValue: false },
            { name: "accessMode", type: "text", required: true, defaultValue: "inherit" },
            { name: "definitionRevision", type: "number", required: true, defaultValue: 0, min: 0 },
            { name: "candidateRevision", type: "number", required: true, defaultValue: 0, min: 0 },
            { name: "declaredVersion", type: "number", min: 0 },
            { name: "declaredDigest", type: "text" },
            { name: "candidate", type: "json" },
            { name: "active", type: "json" },
        ],
    },
    {
        slug: "managed-records",
        lockDocuments: false,
        indexes: [{ fields: ["modelId", "recordKey"], unique: true }],
        fields: [
            { name: "modelId", type: "text", required: true },
            { name: "recordKey", type: "text", required: true },
            { name: "revision", type: "number", required: true, defaultValue: 1, min: 0 },
            { name: "visible", type: "checkbox", required: true, defaultValue: false },
            { name: "archived", type: "checkbox", required: true, defaultValue: false },
            { name: "content", type: "json", required: true },
        ],
    },
    {
        slug: "managed-grants",
        lockDocuments: false,
        indexes: [{ fields: ["ownerKind", "ownerKey", "modelKey", "subjectType", "subjectId"], unique: true }],
        fields: [
            { name: "ownerKind", type: "text", required: true },
            { name: "ownerKey", type: "text", required: true },
            { name: "modelKey", type: "text", required: true },
            { name: "subjectType", type: "text", required: true },
            { name: "subjectId", type: "text", required: true },
            { name: "actions", type: "json", required: true },
        ],
    },
];

/** 每张表上守护语句依赖的唯一约束；打开库时核对，缺失即拒绝提供写入。 */
const REQUIRED_UNIQUE: { table: string; columns: string[] }[] = [
    { table: "managed_models", columns: ["owner_kind", "owner_key", "model_key"] },
    { table: "managed_records", columns: ["model_id", "record_key"] },
    { table: "managed_grants", columns: ["owner_kind", "owner_key", "model_key", "subject_type", "subject_id"] },
];

export const modelIdOf = (scope: ContentScope, modelKey: string): string => `${scope.kind}:${scope.key}:${modelKey}`;
export const recordReferencePrefix = (publicOnly: boolean) => publicOnly ? "managed-public/" : "managed-record/";

export interface RecordFilterClause {
    /** 形如 `$.shared.track`，只来自已声明的共享枚举字段。 */
    jsonPath: string;
    value: string;
}

export interface ListRecordsInput {
    scope: ContentScope;
    modelKey: string;
    definitionRevision: number;
    /** 公开读取和一切写入要求模型当前启用；后台可查看停用模型保留的记录。 */
    requireActive: boolean;
    visible?: boolean;
    archived?: boolean;
    filters?: RecordFilterClause[];
    referenceProjection?: { locale: string; publicOnly: boolean };
    after?: string;
    limit: number;
}

const json = (value: unknown, fallback: unknown): unknown => {
    if (typeof value !== "string") return value ?? fallback;
    try { return JSON.parse(value); } catch { return fallback; }
};
const text = (value: unknown): string => (typeof value === "string" ? value : new Date(value as string).toISOString());
const number = (value: unknown): number => Number(value ?? 0);

/**
 * Payload 把实例缓存在进程级的 `global._payload` 里，缓存键缺省是 "default"。
 * 同一进程里的首页文案试点用的就是这个缺省键：内容库如果也用它，后打开的一方会拿到对方的实例，连着对方的库；
 * 销毁之后再打开则拿回那个已销毁的实例（没有数据库句柄）。所以内容库每次打开都用一个只属于自己的键。
 */
const CACHE_KEY_PREFIX = "mosaic-managed-content:";
let openSequence = 0;

type StoreOptions = { database: string; load: ManagedContentModuleLoader } | {
    sql: SqlTag;
    drizzle: { execute(query: unknown): Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }> };
};

export class ManagedContentStore {
    private db?: Drizzle;
    private tag?: SqlTag;
    private api?: ManagedContentLocalApi;

    constructor(private readonly options: StoreOptions) {
        if ("drizzle" in options) {
            this.tag = options.sql;
            this.db = {
                all: async query => (await options.drizzle.execute(query)).rows,
                run: async query => ({ rowsAffected: (await options.drizzle.execute(query)).rowCount ?? 0 }),
            };
        }
    }

    private get postgres(): boolean { return "drizzle" in this.options; }

    get opened(): boolean {
        return !!this.db;
    }

    get supportsMedia(): boolean { return this.postgres; }

    async open(): Promise<void> {
        if (!("load" in this.options)) return;
        const load = this.options.load;
        const { buildConfig, getPayload } = load("payload");
        const { sqliteAdapter, sql } = load("@payloadcms/db-sqlite");
        // Payload 的开发态表结构推送在进程级记着「上一次推过的表结构」，相同的表结构第二次会被整段跳过，
        // 哪怕这次指向的是另一个空库。打开期间强制推送一次，保证 open() 成功时表结构一定就绪。
        const forcePush = process.env.PAYLOAD_FORCE_DRIZZLE_PUSH;
        process.env.PAYLOAD_FORCE_DRIZZLE_PUSH = "true";
        let api: ManagedContentLocalApi;
        try {
            api = await getPayload({
                key: `${CACHE_KEY_PREFIX}${pathToFileURL(this.options.database).href}#${++openSequence}`,
                config: buildConfig({
                    secret: randomBytes(32).toString("hex"),
                    telemetry: false,
                    admin: { disable: true },
                    typescript: { autoGenerate: false },
                    db: sqliteAdapter({ client: { url: pathToFileURL(this.options.database).href }, push: true, wal: true, busyTimeout: 5000 }),
                    collections: managedContentCollections(),
                }),
            });
        } finally {
            if (forcePush === undefined) delete process.env.PAYLOAD_FORCE_DRIZZLE_PUSH;
            else process.env.PAYLOAD_FORCE_DRIZZLE_PUSH = forcePush;
        }
        this.api = api;
        this.db = api.db.drizzle;
        this.tag = sql;
        try {
            await this.assertUniqueConstraints();
        } catch (error) {
            await this.close();
            throw error;
        }
    }

    async close(): Promise<void> {
        const api = this.api;
        this.api = undefined;
        this.db = undefined;
        this.tag = undefined;
        await api?.destroy();
    }

    private q(strings: TemplateStringsArray, ...values: unknown[]): unknown {
        if (!this.tag) throw new Error("ManagedContentStore is not open");
        return this.tag(strings, ...values);
    }

    private handle(): { db: Drizzle; q: SqlTag } {
        if (!this.db || !this.tag) throw new Error("ManagedContentStore is not open");
        return { db: this.db, q: this.tag as SqlTag };
    }

    /**
     * 写语句的唯一出口。SQLite 在自动提交语句开始时取得写锁，
     * 语句里的守护子查询读到的就是随后被写入的同一份状态，模型启用状态、定义修订与记录修订因此在一条语句内比较。
     * 只有当这条连接停在比另一条连接的提交更早的读快照上时，SQLite 才会以 SQLITE_BUSY_SNAPSHOT 拒绝写入；
     * 隔离 SQLite 试点不开启显式事务，正常路径不会出现。一旦出现，按「基线已过期」处理。
     */
    private async write(query: unknown): Promise<number> {
        const { db } = this.handle();
        try {
            return affected(await db.run(query));
        } catch (error) {
            if (snapshotRejected(error)) throw conflict("CONTENT_REVISION_CONFLICT", "写入所依据的读快照已被另一条连接的提交淘汰，请重新加载后再保存", { reason: "snapshot" });
            throw error;
        }
    }

    private async assertUniqueConstraints(): Promise<void> {
        const { db } = this.handle();
        for (const expected of REQUIRED_UNIQUE) {
            const indexes = await db.all(this.q`select name from pragma_index_list(${expected.table}) where "unique" = 1`);
            let satisfied = false;
            for (const index of indexes) {
                const columns = await db.all(this.q`select name from pragma_index_info(${index.name})`);
                if (columns.length === expected.columns.length && expected.columns.every(column => columns.some(item => item.name === column))) satisfied = true;
            }
            if (!satisfied) throw new Error(`Content store is missing its unique constraint on ${expected.table} (${expected.columns.join(", ")})`);
        }
    }

    // ---- 模型 ----

    async findModel(scope: ContentScope, modelKey: string): Promise<ManagedModelRow | null> {
        const { db } = this.handle();
        // 单行读取一律走 all() 再取第一行：锁定的 drizzle-orm 0.45.2 libsql 会话里，
        // 不带字段声明的 db.get() 在查不到行时抛 TypeError 而不是返回 undefined。
        const [row] = await db.all(
            this.q`select id, owner_kind as "ownerKind", owner_key as "ownerKey", model_key as "modelKey", status, is_public as "isPublic", access_mode as "accessMode",
                definition_revision as "definitionRevision", candidate_revision as "candidateRevision", declared_version as "declaredVersion", declared_digest as "declaredDigest",
                candidate, active, created_at as "createdAt", updated_at as "updatedAt"
                from managed_models where owner_kind = ${scope.kind} and owner_key = ${scope.key} and model_key = ${modelKey}`,
        );
        return row ? toModel(row) : null;
    }

    async listModels(scope: ContentScope | null): Promise<ManagedModelRow[]> {
        const { db } = this.handle();
        const rows = await db.all(
            scope
                ? this.q`select id, owner_kind as "ownerKind", owner_key as "ownerKey", model_key as "modelKey", status, is_public as "isPublic", access_mode as "accessMode",
                    definition_revision as "definitionRevision", candidate_revision as "candidateRevision", declared_version as "declaredVersion", declared_digest as "declaredDigest",
                    candidate, active, created_at as "createdAt", updated_at as "updatedAt"
                    from managed_models where owner_kind = ${scope.kind} and owner_key = ${scope.key} order by model_key asc`
                : this.q`select id, owner_kind as "ownerKind", owner_key as "ownerKey", model_key as "modelKey", status, is_public as "isPublic", access_mode as "accessMode",
                    definition_revision as "definitionRevision", candidate_revision as "candidateRevision", declared_version as "declaredVersion", declared_digest as "declaredDigest",
                    candidate, active, created_at as "createdAt", updated_at as "updatedAt"
                    from managed_models order by owner_kind asc, owner_key asc, model_key asc`,
        );
        return rows.map(toModel);
    }

    async insertModel(input: { scope: ContentScope; modelKey: string; candidate: string; declaredVersion: number | null; declaredDigest: string | null }): Promise<boolean> {
        const now = new Date().toISOString();
        const result = await this.write(
            this.q`insert into managed_models (owner_kind, owner_key, model_key, status, is_public, access_mode, definition_revision, candidate_revision, declared_version, declared_digest, candidate, active, created_at, updated_at)
                values (${input.scope.kind}, ${input.scope.key}, ${input.modelKey}, ${"candidate"}, false, ${input.scope.kind === "app" ? "explicit" : "inherit"}, ${0}, ${1}, ${input.declaredVersion}, ${input.declaredDigest}, ${input.candidate}, ${null}, ${now}, ${now})
                on conflict (owner_kind, owner_key, model_key) do nothing`,
        );
        return result > 0;
    }

    async updateModel(input: {
        scope: ContentScope;
        modelKey: string;
        definitionRevision?: number | null;
        candidateRevision?: number | null;
        status?: string;
        set: { status?: string; isPublic?: boolean; accessMode?: string; active?: string; candidate?: string; declaredVersion?: number; declaredDigest?: string | null; bumpDefinition?: boolean; bumpCandidate?: boolean };
    }): Promise<boolean> {
        const sets: unknown[] = [];
        if (input.set.status !== undefined) sets.push(this.q`status = ${input.set.status}`);
        if (input.set.isPublic !== undefined) sets.push(this.q`is_public = ${input.set.isPublic}`);
        if (input.set.accessMode !== undefined) sets.push(this.q`access_mode = ${input.set.accessMode}`);
        if (input.set.active !== undefined) sets.push(this.q`active = ${input.set.active}`);
        if (input.set.candidate !== undefined) sets.push(this.q`candidate = ${input.set.candidate}`);
        if (input.set.declaredVersion !== undefined) sets.push(this.q`declared_version = ${input.set.declaredVersion}`);
        if (input.set.declaredDigest !== undefined) sets.push(this.q`declared_digest = ${input.set.declaredDigest}`);
        if (input.set.bumpDefinition) sets.push(this.q`definition_revision = definition_revision + 1`);
        if (input.set.bumpCandidate) sets.push(this.q`candidate_revision = candidate_revision + 1`);
        sets.push(this.q`updated_at = ${new Date().toISOString()}`);
        const wheres: unknown[] = [this.q`owner_kind = ${input.scope.kind}`, this.q`owner_key = ${input.scope.key}`, this.q`model_key = ${input.modelKey}`];
        if (input.definitionRevision !== undefined && input.definitionRevision !== null) wheres.push(this.q`definition_revision = ${input.definitionRevision}`);
        if (input.candidateRevision !== undefined && input.candidateRevision !== null) wheres.push(this.q`candidate_revision = ${input.candidateRevision}`);
        if (input.status !== undefined) wheres.push(this.q`status = ${input.status}`);
        const result = await this.write(
            this.q`update managed_models set ${(this.tag as SqlTag).join(sets, (this.tag as SqlTag).raw(", "))} where ${(this.tag as SqlTag).join(wheres, (this.tag as SqlTag).raw(" and "))}`,
        );
        return result > 0;
    }

    // ---- 授权 ----

    /** `scope` 为空时列出全部授权（只用于汇总菜单与可定义作用域，按主体过滤后再用）。 */
    async listGrants(scope: ContentScope | null, modelKey?: string | null): Promise<ManagedGrantRow[]> {
        const { db } = this.handle();
        const raw = (text: string) => (this.tag as SqlTag).raw(text);
        const select = `select id, owner_kind as "ownerKind", owner_key as "ownerKey", model_key as "modelKey", subject_type as "subjectType", subject_id as "subjectId", actions, created_at as "createdAt", updated_at as "updatedAt" from managed_grants`;
        const order = "order by model_key asc, subject_type asc, subject_id asc";
        const rows = await db.all(
            !scope
                ? this.q`${raw(select)} ${raw(order)}`
                : modelKey === undefined
                    ? this.q`${raw(select)} where owner_kind = ${scope.kind} and owner_key = ${scope.key} ${raw(order)}`
                    : this.q`${raw(select)} where owner_kind = ${scope.kind} and owner_key = ${scope.key} and model_key in (${""}, ${modelKey}) ${raw(order)}`,
        );
        return rows.map(toGrant);
    }

    async upsertGrant(input: { scope: ContentScope; modelKey: string; subjectType: ContentGrantSubjectType; subjectId: string; actions: string }): Promise<boolean> {
        const now = new Date().toISOString();
        const result = await this.write(
            this.q`insert into managed_grants (owner_kind, owner_key, model_key, subject_type, subject_id, actions, created_at, updated_at)
                values (${input.scope.kind}, ${input.scope.key}, ${input.modelKey}, ${input.subjectType}, ${input.subjectId}, ${input.actions}, ${now}, ${now})
                on conflict (owner_kind, owner_key, model_key, subject_type, subject_id) do update set actions = excluded.actions, updated_at = excluded.updated_at`,
        );
        return result > 0;
    }

    async deleteGrant(scope: ContentScope, id: number): Promise<boolean> {
        return (await this.write(this.q`delete from managed_grants where id = ${id} and owner_kind = ${scope.kind} and owner_key = ${scope.key}`)) > 0;
    }

    // ---- 记录 ----

    /** `requireActive` 为真时只匹配「启用中且定义修订为 `definitionRevision`」的模型。 */
    private modelGuard(scope: ContentScope, modelKey: string, definitionRevision: number | null, requireActive: boolean, write = false): unknown {
        const parts = [this.q`m.owner_kind = ${scope.kind}`, this.q`m.owner_key = ${scope.key}`, this.q`m.model_key = ${modelKey}`];
        if (definitionRevision !== null) parts.push(this.q`m.definition_revision = ${definitionRevision}`);
        if (requireActive) parts.push(this.q`m.status = ${"active"}`);
        const lock = (this.tag as SqlTag).raw(write && this.postgres ? " for share" : "");
        return this.q`select 1 from managed_models m where ${(this.tag as SqlTag).join(parts, (this.tag as SqlTag).raw(" and "))}${lock}`;
    }

    private recordSelect(): unknown {
        return this.q`select r.id, r.model_id as "modelId", r.record_key as "recordKey", r.revision, r.visible, r.archived, r.content, r.created_at as "createdAt", r.updated_at as "updatedAt" from managed_records r`;
    }

    async findRecord(input: { scope: ContentScope; modelKey: string; recordKey: string; definitionRevision: number; requireActive: boolean }): Promise<ManagedRecordRow | null> {
        const { db } = this.handle();
        const [row] = await db.all(
            this.q`${this.recordSelect()} where r.model_id = ${modelIdOf(input.scope, input.modelKey)} and r.record_key = ${input.recordKey} and exists (${this.modelGuard(input.scope, input.modelKey, input.definitionRevision, input.requireActive)})`,
        );
        return row ? toRecord(row) : null;
    }

    async insertRecord(input: { scope: ContentScope; modelKey: string; recordKey: string; visible: boolean; content: string; expectedDefinitionRevision: number }): Promise<number> {
        const now = new Date().toISOString();
        const values = this.postgres
            ? this.q`${modelIdOf(input.scope, input.modelKey)}, ${input.recordKey}, 1, ${input.visible}::boolean, false, ${input.content}::jsonb, ${now}::timestamptz, ${now}::timestamptz`
            : this.q`${modelIdOf(input.scope, input.modelKey)}, ${input.recordKey}, 1, ${input.visible}, false, ${input.content}, ${now}, ${now}`;
        const result = await this.write(
            this.q`insert into managed_records (model_id, record_key, revision, visible, archived, content, created_at, updated_at)
                select ${values}
                where exists (${this.modelGuard(input.scope, input.modelKey, input.expectedDefinitionRevision, true, true)})
                on conflict (model_id, record_key) do nothing`,
        );
        return result;
    }

    async updateRecord(input: {
        scope: ContentScope;
        modelKey: string;
        recordKey: string;
        expectedRevision: number;
        expectedDefinitionRevision: number;
        content?: string;
        visible?: boolean;
        archived?: boolean;
    }): Promise<number> {
        const sets: unknown[] = [];
        if (input.content !== undefined) sets.push(this.q`content = ${input.content}`);
        if (input.visible !== undefined) sets.push(this.q`visible = ${input.visible}`);
        if (input.archived !== undefined) sets.push(this.q`archived = ${input.archived}`);
        sets.push(this.q`revision = revision + 1`, this.q`updated_at = ${new Date().toISOString()}`);
        const result = await this.write(
            this.q`update managed_records set ${(this.tag as SqlTag).join(sets, (this.tag as SqlTag).raw(", "))}
                where model_id = ${modelIdOf(input.scope, input.modelKey)} and record_key = ${input.recordKey} and revision = ${input.expectedRevision} and archived = false
                and exists (${this.modelGuard(input.scope, input.modelKey, input.expectedDefinitionRevision, true, true)})`,
        );
        return result;
    }

    async listRecords(input: ListRecordsInput): Promise<ManagedRecordRow[]> {
        const { db } = this.handle();
        const wheres: unknown[] = [this.q`r.model_id = ${modelIdOf(input.scope, input.modelKey)}`, this.q`exists (${this.modelGuard(input.scope, input.modelKey, input.definitionRevision, input.requireActive)})`];
        if (input.visible !== undefined) wheres.push(this.q`r.visible = ${input.visible}`);
        if (input.archived !== undefined) wheres.push(this.q`r.archived = ${input.archived}`);
        for (const clause of input.filters ?? []) {
            const key = clause.jsonPath.slice("$.shared.".length);
            const projection = input.referenceProjection;
            const direct = this.q`r.content -> 'shared' ->> ${key}::text`;
            const value = !this.postgres ? this.q`json_extract(r.content, ${clause.jsonPath})` : !projection ? direct :
                this.q`CASE WHEN jsonb_typeof(r.content -> 'shared' -> ${key}::text) = 'object' THEN (
                    SELECT p.value #>> '{}' FROM mosaic_content_reference_projections p
                    WHERE p.consumer = ${recordReferencePrefix(projection.publicOnly)} || r.model_id || '/' || r.record_key
                        AND p.locale = ${projection.locale} AND p.field = ${key}
                ) ELSE ${direct} END`;
            wheres.push(this.q`${value} = ${clause.value}`);
        }
        if (input.after !== undefined) wheres.push(this.q`r.record_key > ${input.after}`);
        const rows = await db.all(
            this.q`${this.recordSelect()} where ${(this.tag as SqlTag).join(wheres, (this.tag as SqlTag).raw(" and "))} order by r.record_key asc limit ${input.limit}`,
        );
        return rows.map(toRecord);
    }

    async recordsWithReferences(scope: ContentScope, modelKey: string): Promise<ManagedRecordRow[]> {
        if (!this.postgres) return [];
        const { db } = this.handle();
        const rows = await db.all(this.q`${this.recordSelect()} WHERE r.model_id = ${modelIdOf(scope, modelKey)}
            AND (r.content @? '$.shared.*.kind' OR r.content @? '$.localized.*.*.kind') ORDER BY r.record_key`);
        return rows.map(toRecord);
    }

    /**
     * 仅供引擎实验脚本和诊断使用：故障注入、对照组和直接核对库内状态。
     * 管理与公开读取路径不得调用它。
     */
    raw(): ManagedContentRawHandle {
        const { db, q } = this.handle();
        return { run: query => this.write(query), all: query => db.all(query), get: async query => (await db.all(query))[0], sql: q };
    }
}

interface ManagedContentRawHandle {
    run(query: unknown): Promise<number>;
    all(query: unknown): Promise<Record<string, unknown>[]>;
    get(query: unknown): Promise<Record<string, unknown> | undefined>;
    sql: SqlTag;
}

const affected = (result: { rowsAffected?: number | bigint }): number => {
    const value = result?.rowsAffected;
    return typeof value === "bigint" ? Number(value) : Number(value ?? 0);
};

/** 写入被 SQLite 以 SQLITE_BUSY_SNAPSHOT 拒绝；驱动会把它包在 cause 链里，所以逐层找。 */
const snapshotRejected = (error: unknown): boolean => {
    for (let current = error, depth = 0; current && depth < 8; current = (current as { cause?: unknown }).cause, depth += 1) {
        if ((current as { code?: unknown }).code === "SQLITE_BUSY_SNAPSHOT") return true;
    }
    return false;
};

const toModel =(row: Record<string, any>): ManagedModelRow => ({
    id: number(row.id),
    ownerKind: row.ownerKind,
    ownerKey: row.ownerKey,
    modelKey: row.modelKey,
    status: row.status,
    isPublic: !!row.isPublic,
    accessMode: row.accessMode,
    definitionRevision: number(row.definitionRevision),
    candidateRevision: number(row.candidateRevision),
    declaredVersion: row.declaredVersion === null || row.declaredVersion === undefined ? null : number(row.declaredVersion),
    declaredDigest: row.declaredDigest ?? null,
    candidate: json(row.candidate, null) as ContentModelDefinition | null,
    active: json(row.active, null) as ContentModelDefinition | null,
    createdAt: text(row.createdAt),
    updatedAt: text(row.updatedAt),
});

const toRecord = (row: Record<string, any>): ManagedRecordRow => ({
    id: number(row.id),
    modelId: row.modelId,
    recordKey: row.recordKey,
    revision: number(row.revision),
    visible: !!row.visible,
    archived: !!row.archived,
    content: (json(row.content, null) as ContentValues | null) ?? { shared: {}, localized: {} },
    createdAt: text(row.createdAt),
    updatedAt: text(row.updatedAt),
});

const toGrant = (row: Record<string, any>): ManagedGrantRow => ({
    id: number(row.id),
    ownerKind: row.ownerKind,
    ownerKey: row.ownerKey,
    modelKey: row.modelKey,
    subjectType: row.subjectType,
    subjectId: row.subjectId,
    actions: Array.isArray(json(row.actions, [])) ? ((json(row.actions, []) as unknown[]) as string[]).filter((item): item is ContentGrantAction => typeof item === "string") : [],
    createdAt: text(row.createdAt),
    updatedAt: text(row.updatedAt),
});

/** 创建内容库目录并确认它与平台库不是同一个文件。返回内容库的绝对路径。 */
export async function prepareManagedContentDirectory(directory: string, platformDatabase?: string): Promise<string> {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const database = join(directory, MANAGED_CONTENT_DATABASE);
    if (platformDatabase) {
        const platform = await stat(platformDatabase);
        const content = await stat(database).catch(error => {
            if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
            throw error;
        });
        if (content && content.dev === platform.dev && content.ino === platform.ino) throw new Error("Payload and platform must use different SQLite files");
    }
    return database;
}
