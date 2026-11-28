import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { isContentReferenceValue } from "@mosaic-base/site-contract";
import type { ContentReferencePlan, ContentReferenceResult } from "../metadata/content-reference-store";
import {
    SINGLETON_RECORD_KEY,
    ContentFieldDefinition,
    ContentGrantAction,
    ContentListModelView,
    ContentLocales,
    ContentModelDefinition,
    ContentModelView,
    ContentPublicPage,
    ContentPublicResult,
    ContentRecordEnvelope,
    ContentRecordPage,
    ContentRecordState,
    ContentRecordView,
    ContentValues,
    ContentScope,
    ManagedGrantRow,
    ManagedModelRow,
    ManagedRecordRow,
    mediaKind,
} from "./managed-content.types";
import {
    activationConflict,
    applyRecordPatch,
    assertRecordKey,
    definitionDigest,
    publicFields,
    referenceField,
    validateDefinition,
} from "./managed-content.definition";
import { ManagedContentError, conflict, invalid, missing, unavailable } from "./managed-content.errors";
import { ManagedContentStore, RecordFilterClause, modelIdOf, recordReferencePrefix } from "./managed-content.store";
import { ContentValueReader, ReadContentAsset } from "./managed-content.values";

/**
 * 内容引擎：定义、声明、启用、授权、记录读写与公开投影的唯一规则实现。
 *
 * 不依赖 Nest、请求或主体——归属、权限和语言来源都由调用方以参数传入。
 * 「模型启用状态 + 定义修订 + 记录修订」的比较写在 store 的单条守护语句里，
 * 由数据库在语句执行时裁决；这里负责把调用方的意图翻译成带修订的写入，
 * 写入落空后读回精确原因，以及让跨多步读取在返回前确认定义没有变化。
 */

export interface ManagedContentEngineOptions {
    store: ManagedContentStore;
    /** 站点语言：决定标签、译文与回退的合法集合。 */
    languages(): Promise<ContentLocales>;
    /** 游标签名密钥，由平台配置派生，不落内容库。 */
    cursorSecret: string;
    mutate?<T>(work: () => Promise<T>): Promise<T>;
    snapshot?<T>(work: () => Promise<T>): Promise<T>;
    readAsset?: ReadContentAsset;
    saveMedia?(owner: string, files: { key: string; kind: NonNullable<ReturnType<typeof mediaKind>> }[]): Promise<void>;
    resolveReferences?(plans: ContentReferencePlan[], locales: ContentLocales): Promise<ContentReferenceResult[]>;
    trackReferences?(consumer: string, plans: ContentReferencePlan[], locales: ContentLocales): Promise<void>;
}

export interface SaveRecordInput {
    scope: ContentScope;
    modelKey: string;
    /** 省略时由服务端生成；单条模型使用保留键。 */
    recordKey?: unknown;
    patch: unknown;
    /** 写入所依据的生效定义修订，与启用状态在同一条语句里比较。 */
    expectedDefinitionRevision: number;
    /** 省略表示只创建：记录已存在时返回冲突。 */
    expectedRevision?: number;
}

/** 列表请求的原始查询参数；除保留键外一律按筛选字段解释。 */
export interface ListQueryInput {
    scope: ContentScope;
    modelKey: string;
    query: Record<string, unknown>;
}

export interface ListPublicInput extends ListQueryInput {
    locale: string;
}

const MAX_READ_ATTEMPTS = 5;
const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 50;
const MAX_RECORD_KEY_LENGTH = 100;
const MISSING: ContentPublicResult = { status: "missing" };

interface CursorBinding {
    modelId: string;
    definitionRevision: number;
    locale: string;
    filter: string;
    state: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isRevision = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const isText = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";

function revision(value: unknown, name: string): number {
    if (!isRevision(value)) throw invalid("CONTENT_INPUT_INVALID", `${name} 必须是非负整数`);
    return value;
}

function definitionOf(value: ContentModelDefinition | null, label: string): ContentModelDefinition {
    if (!value) throw conflict("CONTENT_DEFINITION_INVALID", `模型没有${label}定义`);
    return value;
}

function recordView(row: Omit<ManagedRecordRow, "id">): ContentRecordView {
    return {
        recordKey: row.recordKey,
        revision: row.revision,
        visible: row.visible,
        archived: row.archived,
        values: { shared: row.content.shared, localized: row.content.localized },
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    };
}

function modelView(scope: ContentScope, row: ManagedModelRow): ContentModelView {
    const candidate = row.candidate;
    const active = row.active;
    return {
        scope,
        modelKey: row.modelKey,
        kind: (active ?? candidate)?.kind ?? "multiple",
        status: row.status,
        isPublic: row.isPublic,
        accessMode: row.accessMode,
        definitionRevision: row.definitionRevision,
        candidateRevision: row.candidateRevision,
        declaredVersion: row.declaredVersion,
        candidateDiffers: !candidate || !active || definitionDigest(candidate) !== definitionDigest(active),
        candidate,
        active,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    };
}

function listModel(row: ManagedModelRow): ContentListModelView {
    const definition = definitionOf(row.active, "生效");
    return { modelKey: definition.modelKey, kind: definition.kind, label: definition.label, definitionRevision: row.definitionRevision, fields: definition.fields };
}

const publiclyReadable = (row: ManagedModelRow | null): boolean => !!row && row.status === "active" && row.isPublic && !!row.active;

const encodeBase64Url = (text: string): string => Buffer.from(text, "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

const canonicalFilters = (filters: RecordFilterClause[]): string => JSON.stringify(filters.map(clause => [clause.jsonPath, clause.value]));

export class ManagedContentEngine {
    private readonly store: ManagedContentStore;

    constructor(private readonly options: ManagedContentEngineOptions) {
        this.store = options.store;
    }

    private values(locales: ContentLocales) {
        return new ContentValueReader(locales, this.options.readAsset);
    }

    private mutate<T>(work: () => Promise<T>) {
        return this.options.mutate ? this.options.mutate(work) : work();
    }

    private snapshot<T>(work: () => Promise<T>) {
        return this.options.snapshot ? this.options.snapshot(work) : work();
    }

    private async resolveReferences(reader: ContentValueReader, scope: ContentScope, definition: ContentModelDefinition,
        contents: ContentValues[], locale: string, locales: ContentLocales, publicOnly: boolean) {
        if (!this.options.resolveReferences) return [];
        const plans = contents.map(content => {
            const values = reader.referenceValues(definition, content, locale, publicOnly);
            return { ...values, locale, ...(scope.kind === "app" && !publicOnly && { audience: { appKey: scope.key } }) };
        });
        if (plans.every(plan => !Object.keys(plan.fields).length)) return [];
        return this.options.resolveReferences(plans, locales);
    }

    private async syncReferences(scope: ContentScope, model: ManagedModelRow, record: Pick<ManagedRecordRow, "recordKey" | "visible" | "archived" | "content">,
        locales: ContentLocales, previous?: ContentValues) {
        if (!this.options.trackReferences || !model.active) return;
        const hasReferences = (value?: ContentValues) => value && [value.shared, ...Object.values(value.localized)].some(bucket =>
            Object.values(bucket).some(isContentReferenceValue));
        if (!hasReferences(record.content) && !hasReferences(previous)) return;
        const effective = model.status === "active" && record.visible && !record.archived;
        const fieldsFor = (publicOnly: boolean) => publicOnly ? publicFields(model.active) : model.active.fields;
        for (const publicOnly of [false, true]) {
            const eligible = !publicOnly || (effective && model.isPublic);
            const fields = eligible ? fieldsFor(publicOnly).filter(field => effective || field.filterable) : [];
            const plan: ContentReferencePlan = {
                locale: locales.defaultLanguage,
                eachEnabledLocale: true,
                fields: Object.fromEntries(fields.map(field => [field.key, referenceField(field)])),
                values: record.content.shared,
                localizedValues: record.content.localized,
                queryKeys: fields.filter(field => field.filterable).map(field => field.key),
                enforce: effective,
                ...(scope.kind === "app" && !publicOnly && { audience: { appKey: scope.key } }),
            };
            const consumer = recordReferencePrefix(publicOnly) + modelIdOf(scope, model.modelKey) + "/" + record.recordKey;
            await this.options.trackReferences(consumer, eligible ? [plan] : [], locales);
        }
    }

    private async syncModelReferences(scope: ContentScope, model: ManagedModelRow) {
        if (!this.options.trackReferences) return;
        const records = await this.store.recordsWithReferences(scope, model.modelKey);
        if (!records.length) return;
        const locales = await this.options.languages();
        for (const record of records) await this.syncReferences(scope, model, record, locales);
    }

    private assertSupported(definition: ContentModelDefinition) {
        if (!this.store.supportsMedia && definition.fields.some(field => mediaKind(field.type))) {
            throw invalid("CONTENT_MEDIA_UNAVAILABLE", "媒体字段需要正式内容库");
        }
    }

    private async saveMedia(scope: ContentScope, definition: ContentModelDefinition, recordKey: string, content: ContentValues | null) {
        const fields = definition.fields.filter(field => mediaKind(field.type));
        if (!fields.length) return;
        if (!this.options.saveMedia) throw unavailable("内容媒体服务不可用");
        const files = content ? fields.flatMap(field => {
            const kind = mediaKind(field.type)!;
            const values = field.localized ? Object.values(content.localized).map(values => values[field.key]) : [content.shared[field.key]];
            return values.filter((key): key is string => typeof key === "string").map(key => ({ key, kind }));
        }) : [];
        const owner = createHash("sha256").update(JSON.stringify([scope.kind, scope.key, definition.modelKey, recordKey])).digest("hex");
        await this.options.saveMedia(owner, files);
    }

    private ready(): void {
        if (!this.store.opened) throw unavailable("内容库未打开");
    }

    private async requireModel(scope: ContentScope, modelKey: string): Promise<ManagedModelRow> {
        const row = await this.store.findModel(scope, modelKey);
        if (!row) throw missing("CONTENT_MODEL_NOT_FOUND", `内容模型不存在：${modelKey}`);
        return row;
    }

    /** 模型行，不存在时返回空；授权判定用它在读取任何值之前决定 404 还是 403。 */
    lookup(scope: ContentScope, modelKey: string): Promise<ManagedModelRow | null> {
        this.ready();
        return this.store.findModel(scope, modelKey);
    }

    async rows(scope: ContentScope | null): Promise<ManagedModelRow[]> {
        this.ready();
        return this.store.listModels(scope);
    }

    async grants(scope: ContentScope | null, modelKey: string | null = null): Promise<ManagedGrantRow[]> {
        this.ready();
        return this.store.listGrants(scope, modelKey === null ? undefined : modelKey);
    }

    // ---- 定义 ----

    async getModel(scope: ContentScope, modelKey: string): Promise<ContentModelView | null> {
        this.ready();
        const row = await this.store.findModel(scope, modelKey);
        return row ? modelView(scope, row) : null;
    }

    async listModels(scope: ContentScope): Promise<ContentModelView[]> {
        this.ready();
        return (await this.store.listModels(scope)).map(row => modelView(scope, row));
    }

    /** 后台或应用首次提交模型；键已存在时返回冲突，不覆盖既有候选。 */
    async createModel(input: { scope: ContentScope; definition: unknown }): Promise<ContentModelView> {
        this.ready();
        const definition = validateDefinition(input.definition, await this.options.languages());
        this.assertSupported(definition);
        const created = await this.store.insertModel({
            scope: input.scope,
            modelKey: definition.modelKey,
            candidate: JSON.stringify(definition),
            declaredVersion: null,
            declaredDigest: null,
        });
        if (!created) throw conflict("CONTENT_MODEL_EXISTS", `模型键已存在：${definition.modelKey}`, { modelKey: definition.modelKey });
        return modelView(input.scope, await this.requireModel(input.scope, definition.modelKey));
    }

    /** 整体替换候选；不改变生效定义和声明登记。 */
    async replaceCandidate(input: { scope: ContentScope; modelKey: string; definition: unknown; expectedCandidateRevision: number }): Promise<ContentModelView> {
        this.ready();
        const { scope, modelKey } = input;
        const expected = revision(input.expectedCandidateRevision, "expectedCandidateRevision");
        await this.requireModel(scope, modelKey);
        const definition = validateDefinition(input.definition, await this.options.languages(), modelKey);
        this.assertSupported(definition);
        const written = await this.store.updateModel({
            scope,
            modelKey,
            candidateRevision: expected,
            set: { candidate: JSON.stringify(definition), bumpCandidate: true },
        });
        if (!written) throw await this.candidateFailure(scope, modelKey);
        return modelView(scope, await this.requireModel(scope, modelKey));
    }

    /**
     * 应用按声明版本提交定义。相同版本相同摘要是幂等确认，相同版本不同摘要被拒绝，
     * 已被超过的版本不接受重放。更高的版本只有在候选仍是上次声明的内容时才直接替换，
     * 否则调用方必须带上当前的候选修订——两个入口都不得静默覆盖对方。
     */
    async submitDeclaration(input: { scope: ContentScope; modelKey: string; version: number; definition: unknown; expectedCandidateRevision?: number }): Promise<{ model: ContentModelView; outcome: "created" | "accepted" | "unchanged" }> {
        this.ready();
        const { scope, modelKey } = input;
        if (typeof input.version !== "number" || !Number.isSafeInteger(input.version) || input.version < 1) {
            throw invalid("CONTENT_INPUT_INVALID", "声明版本必须是正整数");
        }
        const confirmed = input.expectedCandidateRevision === undefined ? null : revision(input.expectedCandidateRevision, "expectedCandidateRevision");
        const definition = validateDefinition(input.definition, await this.options.languages(), modelKey);
        this.assertSupported(definition);
        const digest = definitionDigest(definition);
        const candidate = JSON.stringify(definition);

        let row = await this.store.findModel(scope, modelKey);
        let outcome: "created" | "accepted" | "unchanged";
        if (!row) {
            const created = await this.store.insertModel({ scope, modelKey, candidate, declaredVersion: input.version, declaredDigest: digest });
            if (!created) throw conflict("CONTENT_MODEL_EXISTS", `模型键已存在：${modelKey}`, { modelKey });
            outcome = "created";
        } else {
            const step = this.declarationStep(row, input.version, digest, confirmed);
            outcome = step === "unchanged" ? "unchanged" : "accepted";
            if (step !== "unchanged") {
                const written = await this.store.updateModel({
                    scope,
                    modelKey,
                    candidateRevision: step,
                    set: { candidate, declaredVersion: input.version, declaredDigest: digest, bumpCandidate: true },
                });
                if (!written) throw await this.candidateFailure(scope, modelKey);
            }
        }
        row = await this.requireModel(scope, modelKey);
        return { model: modelView(scope, row), outcome };
    }

    /** 返回 `unchanged`，或替换候选时应带上的候选修订；不满足时抛出冲突。 */
    private declarationStep(row: ManagedModelRow, version: number, digest: string, confirmed: number | null): "unchanged" | number {
        if (row.declaredVersion === version) {
            if (row.declaredDigest === digest) return "unchanged";
            throw conflict("CONTENT_DECLARATION_CONFLICT", "同一声明版本不能对应不同的定义", { declaredVersion: version });
        }
        if (row.declaredVersion !== null && version < row.declaredVersion) {
            throw conflict("CONTENT_DECLARATION_STALE", "声明版本早于已登记的版本", { declaredVersion: row.declaredVersion });
        }
        const untouched = definitionOf(row.candidate, "候选") && definitionDigest(row.candidate) === row.declaredDigest;
        if (untouched || (confirmed !== null && confirmed === row.candidateRevision)) return row.candidateRevision;
        throw conflict("CONTENT_CANDIDATE_MODIFIED", "候选定义已被另一个入口修改，请带上当前的候选修订后重新提交", { candidateRevision: row.candidateRevision });
    }

    /** 启用候选：先做兼容检查，再以候选修订和定义修订为条件替换生效定义。 */
    async activateModel(input: { scope: ContentScope; modelKey: string; expectedCandidateRevision: number }): Promise<ContentModelView> {
        return this.mutate(() => this.activate(input));
    }

    private async activate(input: { scope: ContentScope; modelKey: string; expectedCandidateRevision: number }): Promise<ContentModelView> {
        this.ready();
        const { scope, modelKey } = input;
        const expected = revision(input.expectedCandidateRevision, "expectedCandidateRevision");
        const row = await this.requireModel(scope, modelKey);
        const candidate = definitionOf(row.candidate, "候选");
        this.assertSupported(candidate);
        const blocked = activationConflict(row.active, candidate);
        if (blocked) throw blocked;
        const written = await this.store.updateModel({
            scope,
            modelKey,
            candidateRevision: expected,
            set: { status: "active", active: JSON.stringify(candidate), bumpDefinition: true },
        });
        if (!written) throw await this.candidateFailure(scope, modelKey);
        const next = await this.requireModel(scope, modelKey);
        await this.syncModelReferences(scope, next);
        return modelView(scope, next);
    }

    /** 停用推进定义修订：停用前发出的写入在重新启用后也不会被接受。 */
    async deactivateModel(input: { scope: ContentScope; modelKey: string }): Promise<ContentModelView> {
        return this.mutate(() => this.deactivate(input));
    }

    private async deactivate(input: { scope: ContentScope; modelKey: string }): Promise<ContentModelView> {
        this.ready();
        const { scope, modelKey } = input;
        const row = await this.requireModel(scope, modelKey);
        if (row.status !== "active") throw conflict("CONTENT_MODEL_NOT_ACTIVE", "模型未处于启用状态");
        const written = await this.store.updateModel({ scope, modelKey, definitionRevision: row.definitionRevision, status: "active", set: { status: "disabled", bumpDefinition: true } });
        if (!written) throw await this.candidateFailure(scope, modelKey);
        const next = await this.requireModel(scope, modelKey);
        await this.syncModelReferences(scope, next);
        return modelView(scope, next);
    }

    /** 公开范围与授权方式不推进定义修订：在途读取允许结束，新请求按新值判定。 */
    async setModelAccess(input: { scope: ContentScope; modelKey: string; isPublic: unknown; accessMode?: unknown }): Promise<ContentModelView> {
        return this.mutate(() => this.updateModelAccess(input));
    }

    private async updateModelAccess(input: { scope: ContentScope; modelKey: string; isPublic: unknown; accessMode?: unknown }): Promise<ContentModelView> {
        this.ready();
        const { scope, modelKey } = input;
        await this.requireModel(scope, modelKey);
        if (typeof input.isPublic !== "boolean") throw invalid("CONTENT_INPUT_INVALID", "isPublic 必须是布尔值");
        const set: { isPublic: boolean; accessMode?: string } = { isPublic: input.isPublic };
        if (input.accessMode !== undefined) {
            if (scope.kind === "app") throw invalid("CONTENT_ACCESS_MODE_LOCKED", "应用模型的授权方式固定为显式授权");
            if (input.accessMode !== "inherit" && input.accessMode !== "explicit") throw invalid("CONTENT_INPUT_INVALID", "accessMode 只能是 inherit 或 explicit");
            set.accessMode = input.accessMode;
        }
        const written = await this.store.updateModel({ scope, modelKey, set });
        if (!written) throw await this.candidateFailure(scope, modelKey);
        const next = await this.requireModel(scope, modelKey);
        await this.syncModelReferences(scope, next);
        return modelView(scope, next);
    }

    private async candidateFailure(scope: ContentScope, modelKey: string): Promise<ManagedContentError> {
        const row = await this.store.findModel(scope, modelKey);
        if (!row) return missing("CONTENT_MODEL_NOT_FOUND", `内容模型不存在：${modelKey}`);
        return conflict("CONTENT_REVISION_CONFLICT", "候选定义或模型状态已变更，请刷新后重试", { candidateRevision: row.candidateRevision, definitionRevision: row.definitionRevision });
    }

    // ---- 授权 ----

    async saveGrant(input: { scope: ContentScope; modelKey: unknown; subjectType: unknown; subjectId: unknown; actions: unknown }): Promise<ManagedGrantRow[]> {
        this.ready();
        const { scope } = input;
        const modelKey = input.modelKey === "" ? "" : assertKey(input.modelKey, "modelKey");
        if (modelKey === "" && scope.kind === "site") {
            // 站内作用域的模型管理权限来自平台权限码，只有按模型的记录授权需要显式分配。
            throw invalid("CONTENT_INPUT_INVALID", "站内作用域不提供作用域级授权，请指定 modelKey");
        }
        if (modelKey !== "") {
            const model = await this.requireModel(scope, modelKey);
            if (scope.kind === "site" && model.accessMode !== "explicit") {
                throw conflict("CONTENT_GRANT_NOT_APPLICABLE", "站内模型未启用显式授权，记录权限跟随内容管理权限");
            }
        }
        const subjectType = input.subjectType;
        if (subjectType !== "role" && subjectType !== "user") throw invalid("CONTENT_INPUT_INVALID", "subjectType 只能是 role 或 user");
        const subjectId = assertKey(input.subjectId, "subjectId");
        const actions = this.grantActions(modelKey === "" ? "scope" : "model", input.actions);
        const saved = await this.store.upsertGrant({ scope, modelKey, subjectType, subjectId, actions: JSON.stringify(actions) });
        if (!saved) throw conflict("CONTENT_REVISION_CONFLICT", "授权已被并发修改，请刷新后重试");
        return this.store.listGrants(scope, modelKey === "" ? undefined : modelKey);
    }

    async removeGrant(scope: ContentScope, modelKey: string, id: number): Promise<ManagedGrantRow[]> {
        this.ready();
        if (modelKey === "" && scope.kind === "site") throw invalid("CONTENT_INPUT_INVALID", "站内作用域不提供作用域级授权，请指定 modelKey");
        if (modelKey !== "") await this.requireModel(scope, modelKey);
        const removed = await this.store.deleteGrant(scope, id);
        if (!removed) throw missing("CONTENT_GRANT_NOT_FOUND", "授权不存在或不属于该内容作用域");
        return this.store.listGrants(scope, modelKey === "" ? undefined : modelKey);
    }

    /** 作用域级授权只能分配定义与管理，模型级授权只能分配记录读写：两层各有自己的动作集合，不互相借用。 */
    private grantActions(level: "scope" | "model", value: unknown): ContentGrantAction[] {
        if (!Array.isArray(value) || value.length === 0) throw invalid("CONTENT_INPUT_INVALID", "actions 不能为空");
        const allowed: ContentGrantAction[] = level === "scope" ? ["define", "manage"] : ["read", "write"];
        if (value.some(action => !allowed.includes(action))) {
            throw invalid("CONTENT_INPUT_INVALID", level === "scope" ? "作用域级授权只支持 define 或 manage" : "模型级授权只支持 read 或 write");
        }
        return Array.from(new Set(value as ContentGrantAction[]));
    }

    // ---- 记录 ----

    /**
     * 保存字段补丁。读取当前记录只是为了校验和合并，写入本身是一条带
     * 「启用状态 + 定义修订 + 记录修订」条件的语句，所以读取之后发生的任何变更都会让保存落空。
     */
    async saveRecord(input: SaveRecordInput): Promise<{ model: ContentListModelView; outcome: "created" | "updated" | "unchanged"; record: ContentRecordView }> {
        return this.mutate(async () => this.save(input, await this.options.languages()));
    }

    private async save(input: SaveRecordInput, locales: ContentLocales): Promise<{ model: ContentListModelView; outcome: "created" | "updated" | "unchanged"; record: ContentRecordView }> {
        this.ready();
        const { scope, modelKey } = input;
        const expectedDefinition = revision(input.expectedDefinitionRevision, "expectedDefinitionRevision");
        const expected = input.expectedRevision === undefined ? null : revision(input.expectedRevision, "expectedRevision");
        const row = await this.requireModel(scope, modelKey);
        const definition = definitionOf(row.active, "生效");
        const recordKey = assertRecordKey(input.recordKey, definition.kind);
        if (row.status !== "active" || row.definitionRevision !== expectedDefinition) {
            throw await this.recordFailure(scope, modelKey, expectedDefinition, recordKey, expected === null);
        }
        const existing = await this.store.findRecord({ scope, modelKey, recordKey, definitionRevision: row.definitionRevision, requireActive: false });
        const live = existing && !existing.archived ? existing : null;
        if (existing && existing.archived) throw conflict("CONTENT_RECORD_ARCHIVED", "记录已归档，不能再修改", { recordKey });
        if (live && (expected === null || live.revision !== expected)) {
            // 省略 expectedRevision 只表示创建：记录已被别人填写时，不能拿引擎刚读到的修订替调用方续写。
            // 按请求对「记录是否存在」的假设划分：存在性不符统一是 CONTENT_RECORD_CONFLICT，修订前移才是 CONTENT_REVISION_CONFLICT。
            const details = { recordKey, revision: live.revision, definitionRevision: row.definitionRevision };
            if (expected === null) throw this.occupied(definition, recordKey, details);
            throw conflict("CONTENT_REVISION_CONFLICT", "记录已被更新，请重新加载后再保存", details);
        }
        const { content, changed } = applyRecordPatch({ definition, current: live ? live.content : null, patch: input.patch, locales,
            allowReferences: Boolean(this.options.trackReferences) });
        const model = listModel(row);
        const now = new Date().toISOString();
        if (live) {
            if (!changed) return { model, outcome: "unchanged", record: recordView(live) };
            const restoreSingleton = definition.kind === "singleton" && !live.visible && Object.hasOwn(live.content, "references");
            const affected = await this.store.updateRecord({ scope, modelKey, recordKey, expectedRevision: live.revision, expectedDefinitionRevision: expectedDefinition, content: JSON.stringify(content),
                ...(restoreSingleton && { visible: true }) });
            if (!affected) throw await this.recordFailure(scope, modelKey, expectedDefinition, recordKey, false);
            await this.syncReferences(scope, row, { recordKey, content, visible: live.visible || restoreSingleton, archived: false }, locales, live.content);
            await this.saveMedia(scope, definition, recordKey, content);
            return { model, outcome: "updated", record: recordView({ ...live, revision: live.revision + 1, visible: live.visible || restoreSingleton, content, updatedAt: now }) };
        }
        if (expected !== null) throw conflict("CONTENT_RECORD_CONFLICT", "记录不存在，请去掉 expectedRevision 后重新创建", { recordKey });
        if (!changed) throw invalid("CONTENT_INPUT_INVALID", "补丁没有包含任何可保存的字段");
        // 多条记录新建后默认隐藏，由运营逐条显示；单条没有显隐操作（保留键记录就是这一项的值），填写后即可见。
        const visible = definition.kind === "singleton";
        const affected = await this.store.insertRecord({ scope, modelKey, recordKey, visible, content: JSON.stringify(content), expectedDefinitionRevision: expectedDefinition });
        if (!affected) throw await this.recordFailure(scope, modelKey, expectedDefinition, recordKey, true);
        await this.syncReferences(scope, row, { recordKey, content, visible, archived: false }, locales);
        await this.saveMedia(scope, definition, recordKey, content);
        return { model, outcome: "created", record: recordView({ modelId: modelIdOf(scope, modelKey), recordKey, revision: 1, visible, archived: false, content, createdAt: now, updatedAt: now }) };
    }

    /**
     * 写入落空后读回原因：模型停用、定义变化、记录被并发修改、归档，或创建时键已被占用。
     * 同一种情况在写入前的预检和写入后的读回里必须给出同一个错误码。
     */
    private async recordFailure(scope: ContentScope, modelKey: string, expectedDefinition: number, recordKey: string, creating: boolean): Promise<ManagedContentError> {
        const model = await this.store.findModel(scope, modelKey);
        if (!model) return missing("CONTENT_MODEL_NOT_FOUND", `内容模型不存在：${modelKey}`);
        if (model.status !== "active") return conflict("CONTENT_MODEL_NOT_ACTIVE", "模型未启用，不能写入记录", { definitionRevision: model.definitionRevision });
        if (model.definitionRevision !== expectedDefinition) {
            return conflict("CONTENT_REVISION_CONFLICT", "生效定义已变化，请重新加载表单后再保存", { definitionRevision: model.definitionRevision });
        }
        const record = await this.store.findRecord({ scope, modelKey, recordKey, definitionRevision: model.definitionRevision, requireActive: true });
        if (record?.archived) return conflict("CONTENT_RECORD_ARCHIVED", "记录已归档，不能再修改", { recordKey });
        if (creating) return this.occupied(definitionOf(model.active, "生效"), recordKey, { recordKey, ...(record ? { revision: record.revision, definitionRevision: model.definitionRevision } : {}) });
        return conflict("CONTENT_REVISION_CONFLICT", "记录已被更新，请重新加载后再保存", { recordKey, ...(record ? { revision: record.revision } : {}) });
    }

    /**
     * 重复创建：多条记录的键已被占用，或单条已被别人填写（设计里「重复创建单例被拒绝」）。
     * 统一是 CONTENT_RECORD_CONFLICT；修订前移才是 CONTENT_REVISION_CONFLICT。带上当前修订，调用方可据此决定续写。
     */
    private occupied(definition: ContentModelDefinition, recordKey: string, details: Record<string, unknown>): ManagedContentError {
        const message = definition.kind === "singleton" ? "这一项已被别人保存过，请带上它的当前修订后再保存" : `记录键已被占用：${recordKey}。换一个键，或带上它的当前修订后再保存`;
        return conflict("CONTENT_RECORD_CONFLICT", message, details);
    }

    /** 显隐与归档都是带记录修订条件的标量更新；归档是软删除，记录保留。 */
    async markRecord(input: { scope: ContentScope; modelKey: string; recordKey: string; expectedRevision: number; visible?: boolean; archive?: boolean }): Promise<{ model: ContentListModelView; record: ContentRecordView }> {
        return this.mutate(async () => this.mark(input, await this.options.languages()));
    }

    private async mark(input: { scope: ContentScope; modelKey: string; recordKey: string; expectedRevision: number; visible?: boolean; archive?: boolean }, locales: ContentLocales): Promise<{ model: ContentListModelView; record: ContentRecordView }> {
        this.ready();
        const { scope, modelKey } = input;
        const expected = revision(input.expectedRevision, "expectedRevision");
        const row = await this.requireModel(scope, modelKey);
        const definition = definitionOf(row.active, "生效");
        const recordKey = assertRecordKey(input.recordKey, definition.kind);
        if (definition.kind !== "multiple") throw invalid("CONTENT_RECORD_STATE_LOCKED", "单条模型不提供显隐与归档");
        const record = await this.store.findRecord({ scope, modelKey, recordKey, definitionRevision: row.definitionRevision, requireActive: false });
        if (!record) throw missing("CONTENT_RECORD_NOT_FOUND", `记录不存在：${recordKey}`);
        if (record.revision !== expected) throw conflict("CONTENT_REVISION_CONFLICT", "记录已被更新，请重新加载后再操作", { recordKey, revision: record.revision });
        if (record.archived) throw conflict("CONTENT_RECORD_ARCHIVED", "记录已归档，不能再修改", { recordKey });
        if (!input.archive && input.visible && Object.hasOwn(record.content, "references")) {
            applyRecordPatch({ definition, current: record.content, patch: {}, locales });
        }
        const affected = await this.store.updateRecord({
            scope,
            modelKey,
            recordKey,
            expectedRevision: expected,
            expectedDefinitionRevision: row.definitionRevision,
            ...(input.archive ? { archived: true } : { visible: input.visible === true }),
        });
        if (!affected) throw await this.recordFailure(scope, modelKey, row.definitionRevision, recordKey, false);
        await this.syncReferences(scope, row, { ...record, visible: input.archive ? record.visible : input.visible === true, archived: input.archive === true }, locales);
        if (input.archive) await this.saveMedia(scope, definition, recordKey, null);
        return { model: listModel(row), record: recordView({ ...record, revision: record.revision + 1, visible: input.archive ? record.visible : input.visible === true, archived: input.archive === true, updatedAt: new Date().toISOString() }) };
    }

    async getRecord(input: { scope: ContentScope; modelKey: string; recordKey: string; locale?: string }): Promise<ContentRecordEnvelope | null> {
        return this.snapshot(() => this.readRecord(input));
    }

    private async readRecord(input: { scope: ContentScope; modelKey: string; recordKey: string; locale?: string }): Promise<ContentRecordEnvelope | null> {
        this.ready();
        const { scope, modelKey } = input;
        if (!(await this.store.findModel(scope, modelKey))) return null;
        return this.consistent(scope, modelKey, () => true, async row => {
            definitionOf(row.active, "生效");
            const recordKey = assertRecordKey(input.recordKey, row.active.kind);
            const record = await this.store.findRecord({ scope, modelKey, recordKey, definitionRevision: row.definitionRevision, requireActive: false });
            const model = listModel(row);
            if (!record) return { model, record: null };
            const view = recordView(record);
            if (!input.locale) return { model, record: view };
            const locales = await this.options.languages();
            const locale = this.locale(input.locale, locales);
            const reader = this.values(locales);
            const [references] = await this.resolveReferences(reader, scope, row.active, [record.content], locale, locales, false);
            const resolved = await reader.project(row.active, record.content, locale, false, references);
            return { model, record: view, resolved };
        });
    }

    /** 后台列表：按状态和共享枚举在库端筛选，按记录键稳定分页；停用模型保留的记录仍可查看。 */
    async listRecords(input: ListQueryInput): Promise<ContentRecordPage | null> {
        return this.snapshot(() => this.readRecordList(input));
    }

    private async readRecordList(input: ListQueryInput): Promise<ContentRecordPage | null> {
        this.ready();
        const { scope, modelKey, query } = input;
        if (!(await this.store.findModel(scope, modelKey))) return null;
        const state = this.recordState(query.state);
        const limit = this.pageLimit(query.limit);
        return this.consistent(scope, modelKey, () => true, async row => {
            const filters = this.parseFilters(definitionOf(row.active, "生效"), query, ["state", "cursor", "limit"], "CONTENT_FILTER_INVALID");
            if (row.active!.kind !== "multiple") throw invalid("CONTENT_KIND_MISMATCH", "单条模型没有记录列表，请通过保留键读取");
            const binding: CursorBinding = { modelId: modelIdOf(scope, modelKey), definitionRevision: row.definitionRevision, locale: "", filter: canonicalFilters(filters), state };
            const after = this.after(query.cursor, binding);
            const rows = await this.store.listRecords({
                scope,
                modelKey,
                definitionRevision: row.definitionRevision,
                requireActive: false,
                visible: state === "visible" ? true : state === "hidden" ? false : undefined,
                archived: state === "archived" ? true : state === "all" ? undefined : false,
                filters,
                ...(filters.length > 0 && this.options.resolveReferences && {
                    referenceProjection: { locale: (await this.options.languages()).defaultLanguage, publicOnly: false },
                }),
                after,
                limit: limit + 1,
            });
            const items = rows.slice(0, limit).map(recordView);
            const nextCursor = rows.length > limit && items.length > 0 ? this.seal(binding, items[items.length - 1].recordKey) : null;
            return { model: listModel(row), items, nextCursor };
        });
    }

    // ---- 公开读取 ----

    /** 返回空表示模型不存在；其余不可读情形都收敛为同一个缺省结果。 */
    async readPublic(input: { scope: ContentScope; modelKey: string; locale: string; recordKey?: string }): Promise<ContentPublicResult | null> {
        return this.snapshot(() => this.readPublicRecord(input));
    }

    private async readPublicRecord(input: { scope: ContentScope; modelKey: string; locale: string; recordKey?: string }): Promise<ContentPublicResult | null> {
        this.ready();
        const { scope, modelKey } = input;
        // 语言与分页参数先于模型存在性校验：无效取值对任何模型都是同一个 400，不成为探测私有模型的旁路。
        const locales = await this.options.languages();
        const locale = this.locale(input.locale, locales);
        if (input.recordKey !== undefined && input.recordKey.length > MAX_RECORD_KEY_LENGTH) return MISSING;
        if (!(await this.store.findModel(scope, modelKey))) return null;
        return this.consistent(scope, modelKey, publiclyReadable, async row => {
            const definition = row!.active!;
            const recordKey = input.recordKey === undefined ? (definition.kind === "singleton" ? SINGLETON_RECORD_KEY : "") : input.recordKey;
            if (!recordKey || definition.kind !== (input.recordKey === undefined ? "singleton" : "multiple")) return MISSING;
            const record = await this.store.findRecord({ scope, modelKey, recordKey, definitionRevision: row!.definitionRevision, requireActive: true });
            if (!record || !record.visible || record.archived) return MISSING;
            const reader = this.values(locales);
            const [references] = await this.resolveReferences(reader, scope, definition, [record.content], locale, locales, true);
            const projected = await reader.project(definition, record.content, locale, true, references);
            return { status: "ready" as const, data: projected.data, fieldLocales: projected.fieldLocales };
        });
    }

    async listPublic(input: ListPublicInput): Promise<ContentPublicPage | ContentPublicResult | null> {
        return this.snapshot(() => this.readPublicList(input));
    }

    private async readPublicList(input: ListPublicInput): Promise<ContentPublicPage | ContentPublicResult | null> {
        this.ready();
        const { scope, modelKey, query } = input;
        // 同上：语言与分页参数的校验不依赖模型是否存在。
        const locales = await this.options.languages();
        const locale = this.locale(query.locale === undefined || query.locale === "" ? input.locale : query.locale, locales);
        const limit = this.pageLimit(query.limit);
        if (!(await this.store.findModel(scope, modelKey))) return null;
        return this.consistent(scope, modelKey, publiclyReadable, async row => {
            const definition = definitionOf(row.active, "生效");
            if (definition.kind !== "multiple") return MISSING;
            const filters = this.parseFilters(definition, query, ["locale", "cursor", "limit"], "CONTENT_FILTER_INVALID");
            const binding: CursorBinding = { modelId: modelIdOf(scope, modelKey), definitionRevision: row.definitionRevision, locale, filter: canonicalFilters(filters), state: "public" };
            const after = this.after(query.cursor, binding);
            const rows = await this.store.listRecords({ scope, modelKey, definitionRevision: row.definitionRevision, requireActive: true,
                visible: true, archived: false, filters, after, limit: limit + 1,
                ...(this.options.resolveReferences && { referenceProjection: { locale, publicOnly: true } }) });
            const reader = this.values(locales);
            const page = rows.slice(0, limit);
            const references = await this.resolveReferences(reader, scope, definition, page.map(record => record.content), locale, locales, true);
            const items = await Promise.all(page.map(async (record, index) => {
                const projected = await reader.project(definition, record.content, locale, true, references[index]);
                return { recordKey: record.recordKey, data: projected.data, fieldLocales: projected.fieldLocales };
            }));
            const nextCursor = rows.length > limit && items.length > 0 ? this.seal(binding, items[items.length - 1].recordKey) : null;
            return { status: "ready" as const, items, nextCursor };
        });
    }

    // ---- 读取与游标 ----

    /**
     * 定义、记录分属两条语句。读完记录后复核定义修订和可读性，期间发生变化就重试，
     * 持续变化则返回冲突——不让一次响应拼出两个定义版本的内容。
     */
    private async consistent<T>(scope: ContentScope, modelKey: string, usable: (row: ManagedModelRow) => boolean, read: (row: ManagedModelRow) => Promise<T>): Promise<T | null> {
        for (let attempt = 0; attempt < MAX_READ_ATTEMPTS; attempt++) {
            const row = await this.store.findModel(scope, modelKey);
            if (!row || !usable(row)) return null;
            const value = await read(row);
            const again = await this.store.findModel(scope, modelKey);
            if (again && usable(again) && again.definitionRevision === row.definitionRevision) return value;
        }
        throw conflict("CONTENT_REVISION_CONFLICT", "定义在读取期间持续变化，请稍后重试");
    }

    /** 除保留键外的查询参数一律按筛选字段解释：未声明、不可筛选或未知枚举值都明确拒绝。 */
    private parseFilters(definition: ContentModelDefinition, query: Record<string, unknown>, reserved: string[], failureCode: string): RecordFilterClause[] {
        const filterable = new Map(definition.fields.filter(field => field.filterable).map(field => [field.key, field as ContentFieldDefinition]));
        const filters: RecordFilterClause[] = [];
        for (const key of Object.keys(query).sort()) {
            if (reserved.includes(key)) continue;
            const field = filterable.get(key);
            const value = query[key];
            if (!field || !isText(value) || !(field.options ?? []).some(option => option.key === value)) {
                throw invalid(failureCode, "查询包含不支持的筛选字段或取值", { field: key });
            }
            filters.push({ jsonPath: `$.shared.${key}`, value });
        }
        return filters;
    }

    /** 游标没有出现时不做任何解析；出现后必须与当前模型、定义修订、语言、筛选和状态完全一致。 */
    private after(cursor: unknown, binding: CursorBinding): string | undefined {
        if (cursor === undefined || cursor === "") return undefined;
        const rejected = (): ManagedContentError => invalid("CONTENT_CURSOR_INVALID", "分页游标无效或不属于当前查询，请从第一页重新开始");
        const rejectedValue = (error: unknown): ManagedContentError => (error instanceof ManagedContentError ? error : rejected());
        if (typeof cursor !== "string" || cursor.length > 2048) throw rejected();
        const separator = cursor.lastIndexOf(".");
        try {
            if (separator <= 0) throw rejected();
            const body: unknown = JSON.parse(Buffer.from(cursor.slice(0, separator), "base64").toString("utf8"));
            if (!isRecord(body) || typeof body.after !== "string") throw rejected();
            const given = Buffer.from(cursor.slice(separator + 1), "utf8");
            const expected = Buffer.from(this.signature(binding, body.after), "utf8");
            if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw rejected();
            return body.after;
        } catch (error) {
            throw rejectedValue(error);
        }
    }

    /** 游标 = base64url(绑定与起点) + "." + base64url(HMAC)；两段都只含 URL 安全字符。 */
    private seal(binding: CursorBinding, after: string): string {
        return `${encodeBase64Url(JSON.stringify({ ...binding, after }))}.${this.signature(binding, after)}`;
    }

    private signature(binding: CursorBinding, after: string): string {
        const text = [binding.modelId, binding.definitionRevision, binding.locale, binding.filter, binding.state, after].join("\n");
        return encodeBase64Url(createHmac("sha256", this.options.cursorSecret).update(text).digest("base64"));
    }

    private recordState(value: unknown): ContentRecordState {
        if (value === undefined || value === "") return "visible";
        if (value === "visible" || value === "hidden" || value === "archived" || value === "all") return value;
        throw invalid("CONTENT_INPUT_INVALID", "state 只能是 visible、hidden、archived 或 all");
    }

    private pageLimit(value: unknown): number {
        if (value === undefined || value === "") return DEFAULT_PAGE_SIZE;
        if (typeof value !== "string" || !/^[1-9]\d{0,2}$/.test(value) || Number(value) > MAX_PAGE_SIZE) {
            throw invalid("CONTENT_INPUT_INVALID", `limit 必须是 1–${MAX_PAGE_SIZE} 的整数`);
        }
        return Number(value);
    }

    private locale(value: unknown, locales: ContentLocales): string {
        if (typeof value !== "string" || !locales.enabledLanguages.includes(value)) throw invalid("CONTENT_LOCALE_INVALID", "语言未启用");
        return value;
    }
}

function assertKey(value: unknown, name: string): string {
    if (!isText(value) || value.length > 100) throw invalid("CONTENT_INPUT_INVALID", `${name} 无效`);
    return value;
}
