import { ConflictException, HttpException, Injectable, Logger, NotFoundException, OnModuleInit, Optional } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { createHash } from "node:crypto";
import { FileCatalog } from "../oss/file-catalog.service";
import { MetadataService } from "../metadata/metadata.service";
import type { ReferenceAudience } from "../metadata/content-reference-store";
import { ServiceRegistryService } from "../service-ops/service-registry.service";
import { SiteService } from "../site/site.service";
import { ContentAction, ContentPrincipal, denyContentAction, isSubject } from "./managed-content.access";
import { ManagedContentDatabase } from "./managed-content.database";
import { MODEL_KEY_RE, RECORD_KEY_RE, referenceField } from "./managed-content.definition";
import { validateContentModelDefinition, validateContentRecordValues } from "./managed-content.contract";
import { ManagedContentEngine } from "./managed-content.engine";
import { conflict, gone, invalid, ManagedContentError, missing, unavailable } from "./managed-content.errors";
import {
    ContentDeclarationResult,
    ContentLocales,
    ContentMenuGroup,
    ContentModelView,
    ContentPublicPage,
    ContentPublicResult,
    ContentRecordEnvelope,
    ContentRecordPage,
    ContentSaveResult,
    ContentScope,
    ContentScopeKind,
    ContentScopeView,
    ManagedGrantRow,
} from "./managed-content.types";

/** 应用键就是服务目录里的登记键，规则与 ServiceRegistryService 一致。 */
const APP_KEY_RE = /^[a-z][a-z0-9-]{0,49}$/;
/** 用户与角色的数字 id，统一以字符串作为授权主体标识。 */
const DIGITS_RE = /^[1-9]\d{0,24}$/;
const SITE: ContentScope = { kind: "site", key: "site" };
const MISSING: ContentPublicResult = { status: "missing" };

/** 请求体必须是对象，且只含列出的字段；字段取值留给引擎校验。 */
function bodyOf(value: unknown, allowed: readonly string[]): Record<string, unknown> {
    if (typeof value !== "object" || value === null || Array.isArray(value)) throw invalid("CONTENT_INPUT_INVALID", "请求体必须是 JSON 对象");
    const body = value as Record<string, unknown>;
    const extra = Object.keys(body).find(key => !allowed.includes(key));
    if (extra !== undefined) throw invalid("CONTENT_INPUT_INVALID", `请求体包含不支持的字段：${extra}`, { key: extra });
    return body;
}

function revision(value: unknown, name: string): number {
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw invalid("CONTENT_INPUT_INVALID", `${name} 必须是非负整数`);
    return value;
}

function positiveInt(value: unknown, name: string): number {
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) throw invalid("CONTENT_INPUT_INVALID", `${name} 必须是正整数`);
    return value;
}

function subjectIdOf(value: unknown): string {
    if (typeof value === "number" && Number.isSafeInteger(value) && DIGITS_RE.test(String(value))) return String(value);
    if (typeof value === "string" && DIGITS_RE.test(value)) return value;
    throw invalid("CONTENT_INPUT_INVALID", "subjectId 必须是用户或角色的 id");
}

/** 内部原因只进日志，不随响应离开进程；对外保留稳定的失败码、字段错误和调用方需要的状态。 */
function toHttp(error: ManagedContentError): HttpException {
    const { cause: _cause, ...details } = error.details ?? {};
    return new HttpException(
        {
            message: error.message,
            failureCode: error.failureCode,
            ...(error.fields ? { fields: error.fields } : {}),
            ...(Object.keys(details).length > 0 ? { details } : {}),
        },
        error.status,
    );
}

/**
 * 内容管理服务：把归属、登记状态、站点语言和请求主体解析成引擎调用。
 *
 * 顺序固定为先授权、后校验请求体、最后读写：没有可见性的主体得到 404，
 * 看得到但动作不足才是 403；任何值都不会在授权判定之前被读取。
 */
@Injectable()
export class ManagedContentService implements OnModuleInit {
    private readonly logger = new Logger(ManagedContentService.name);
    private instance?: ManagedContentEngine;

    constructor(
        private readonly database: ManagedContentDatabase,
        private readonly site: SiteService,
        private readonly registry: ServiceRegistryService,
        private readonly config: ConfigService,
        private readonly catalog: FileCatalog,
        @Optional() private readonly metadata?: MetadataService,
    ) {}

    onModuleInit() {
        this.metadata?.registerReferenceTargetAccess(async (user, appKey, modelKey, path) => this.run(async engine => {
            const scope = await this.managementScope(appKey ? "app" : "site", appKey);
            const key = this.pathModelKey(modelKey);
            await this.authorize(engine, "write", this.principalOf(user), scope, key);
            const model = await engine.lookup(scope, key);
            const fieldKey = path.split(".").at(-1);
            const field = model?.active?.fields.find(field => field.key === fieldKey);
            if (!field) throw missing("CONTENT_FIELD_NOT_FOUND", "内容字段不存在");
            const audience: ReferenceAudience = appKey && (!model.isPublic || !field.public) ? { appKey } : "public";
            return { audience, field: referenceField(field) };
        }));
    }

    // ---- 基础设施 ----

    private async languages(): Promise<ContentLocales> {
        const { defaultLanguage, enabledLanguages } = await this.database.transactionLanguages() ?? await this.site.get();
        return { defaultLanguage, enabledLanguages };
    }

    private engine(): ManagedContentEngine {
        const store = this.database.store;
        if (!store) throw new NotFoundException("MANAGED_CONTENT_DISABLED");
        if (!this.instance) {
            const secret = createHash("sha256").update("mosaic-managed-content-cursor-v1").update(String(this.config.get("jwt.secretkey"))).digest("hex");
            this.instance = new ManagedContentEngine({
                store, languages: () => this.languages(), cursorSecret: secret,
                mutate: work => this.database.mutate(work),
                snapshot: work => this.database.snapshot(work),
                ...(this.metadata?.available && {
                    resolveReferences: (plans, locales) => this.metadata.resolveContentPlans(plans, this.database.transaction, locales),
                    trackReferences: async (consumer, plans, locales) => {
                        const req = this.database.transaction;
                        if (!req) throw unavailable("内容引用事务不可用");
                        try {
                            await this.metadata.trackContentValues(consumer, plans, req, locales);
                        } catch (error) {
                            if (!(error instanceof ConflictException)) throw error;
                            const detail = error.getResponse() as Record<string, unknown>;
                            throw conflict("METADATA_REQUIRED_BINDING", "必填元数据引用无法解析", detail);
                        }
                    },
                }),
                readAsset: key => this.catalog.publicContentAsset(key, this.database.transaction),
                saveMedia: async (owner, files) => {
                    const req = this.database.transaction;
                    if (!req) throw unavailable("内容媒体事务不可用");
                    await this.catalog.lockContentReferences(req);
                    const assets = await Promise.all(files.map(async ({ key, kind }) => {
                        const asset = await this.catalog.publicContentAsset(key, req);
                        if (!asset || (kind !== "file" && !asset.mimeType.startsWith(kind + "/"))) {
                            throw invalid("CONTENT_MEDIA_INVALID", "请选择已就绪且类型匹配的公开媒体");
                        }
                        return asset.url;
                    }));
                    await this.catalog.replaceContentReferences(req, { kind: "managed-record", key: owner }, assets);
                },
            });
        }
        return this.instance;
    }

    /** 引擎错误按失败码原样翻译；其它一切错误都是「依赖不可用」，不降格为没有内容。 */
    private async run<T>(work: (engine: ManagedContentEngine) => Promise<T>): Promise<T> {
        const engine = this.engine();
        try {
            return await work(engine);
        } catch (error) {
            const failure = error instanceof ManagedContentError ? error : unavailable("内容引擎执行失败", error);
            if (failure.status >= 500) this.logger.error(`[managed-content] ${failure.failureCode}: ${failure.message}`, error instanceof Error ? error.stack : undefined);
            throw toHttp(failure);
        }
    }

    private async authorize(engine: ManagedContentEngine, action: ContentAction, principal: ContentPrincipal, scope: ContentScope, modelKey = ""): Promise<void> {
        const grants = await engine.grants(scope);
        const model = modelKey === "" ? null : await engine.lookup(scope, modelKey);
        if (modelKey !== "" && !model) {
            // 模型不存在：先按作用域可见性回应，再告知模型不存在。
            const hidden = denyContentAction({ principal, scope, modelKey: "", model: null, grants }, "scope");
            throw hidden ?? missing("CONTENT_MODEL_NOT_FOUND", `内容模型不存在：${modelKey}`);
        }
        const denied = denyContentAction({ principal, scope, modelKey, model, grants }, action);
        if (denied) throw denied;
    }

    /** 已认证的管理用户。 */
    principalOf(user: unknown): ContentPrincipal {
        const value = (user ?? {}) as { type?: unknown; id?: unknown; roleIds?: unknown; perms?: unknown };
        return {
            type: typeof value.type === "number" ? value.type : 1,
            id: value.id === undefined || value.id === null ? "" : String(value.id),
            roleIds: Array.isArray(value.roleIds) ? value.roleIds.map(String) : [],
            perms: Array.isArray(value.perms) ? value.perms.filter((perm): perm is string => typeof perm === "string") : [],
        };
    }

    private async registeredApp(appKey: unknown) {
        if (typeof appKey !== "string" || !APP_KEY_RE.test(appKey)) return null;
        if (!this.database.usesPostgres) return this.registry.getByKey(appKey);
        // 声明注册的主条目可停用且保留登记键。手工条目和路由投影可被删除，不能绑定内容归属。
        const entry = await this.registry.getRawByKey(appKey);
        return entry?.manifestVersion === 2 && entry.declarationOwnerId === null ? entry : null;
    }

    /** 管理路由的作用域：未登记的应用按不存在处理，已停用的应用明确告知。 */
    async managementScope(kind: ContentScopeKind, appKey?: string): Promise<ContentScope> {
        if (kind === "site") return SITE;
        const entry = await this.registeredApp(appKey);
        if (!entry) throw toHttp(missing("CONTENT_SCOPE_NOT_FOUND", "内容作用域不存在"));
        if (entry.enabled === false) throw toHttp(gone("CONTENT_APP_DISABLED", "应用已停用，内容管理不可用；记录保留"));
        return { kind: "app", key: entry.key };
    }

    /** 公开路由的作用域：未登记与已停用的应用不给匿名调用方任何区分。 */
    private async publicScope(kind: ContentScopeKind, appKey?: string): Promise<ContentScope | null> {
        if (kind === "site") return SITE;
        const entry = await this.registeredApp(appKey);
        return entry && entry.enabled !== false ? { kind: "app", key: entry.key } : null;
    }

    /** 路径里的模型键格式不合法时等同于模型不存在。 */
    private pathModelKey(modelKey: string): string {
        if (!MODEL_KEY_RE.test(modelKey)) throw missing("CONTENT_MODEL_NOT_FOUND", "内容模型不存在");
        return modelKey;
    }

    /** 查询参数值只接受出现一次的字符串；重复参数不猜测取哪一个。 */
    private queryOf(query: Record<string, unknown>): Record<string, string> {
        const params: Record<string, string> = {};
        for (const [key, value] of Object.entries(query)) {
            if (typeof value !== "string") throw invalid("CONTENT_INPUT_INVALID", `查询参数 ${key} 只能出现一次`);
            params[key] = value;
        }
        return params;
    }

    // ---- 后台：作用域发现 ----

    private async enabledApps(principal: ContentPrincipal, grants: ManagedGrantRow[]) {
        if (principal.type === 0) {
            return (await this.registry.list()).filter(entry => entry.enabled !== false &&
                (!this.database.usesPostgres || (entry.declarationManaged && entry.declarationOwnerId === null)));
        }
        const keys = new Set(grants.filter(grant => grant.ownerKind === "app" && isSubject(principal, grant)).map(grant => grant.ownerKey));
        const apps: { key: string; name: string }[] = [];
        for (const key of keys) {
            const entry = await this.registeredApp(key);
            if (entry && entry.enabled !== false) apps.push(entry);
        }
        return apps;
    }

    /** 目录和侧栏共用当前主体可读的已启用模型。侧栏按模型的展示配置选取入口。 */
    menus(principal: ContentPrincipal, locale?: unknown): Promise<ContentMenuGroup[]> {
        return this.run(async engine => {
            // 标签按语言整包返回，界面按自己的语言取用；locale 只做与其它读取一致的校验。
            if (locale !== undefined && locale !== "") {
                const languages = await this.languages();
                if (typeof locale !== "string" || !languages.enabledLanguages.includes(locale)) throw invalid("CONTENT_LOCALE_INVALID", "语言未启用");
            }
            const grants = principal.type === 0 ? [] : await engine.grants(null);
            const scopes: ContentScope[] = [SITE];
            const apps = await this.enabledApps(principal, grants);
            for (const { key } of apps.sort((a, b) => a.key.localeCompare(b.key))) scopes.push({ kind: "app", key });

            const groups = new Map<string, ContentMenuGroup>();
            for (const scope of scopes) {
                // 显式授权的模型（含站内）按模型级授权判定可见性；继承模型不受影响（走平台权限码分支）。
                const scopeGrants = grants.filter(grant => grant.ownerKind === scope.kind && grant.ownerKey === scope.key);
                for (const row of await engine.rows(scope)) {
                    const definition = row.active;
                    if (row.status !== "active" || !definition) continue;
                    const context = { principal, scope, modelKey: row.modelKey, model: row, grants: scopeGrants };
                    if (denyContentAction(context, "read")) continue;
                    const group = groups.get(definition.menu.group) ?? { group: definition.menu.group, label: {} as Record<string, string>, order: definition.menu.order, items: [] };
                    // 同一分组在不同模型上可以带不同语言的标签：合并后由界面按语言取用。
                    group.label = { ...definition.menu.groupLabel, ...group.label };
                    group.order = Math.min(group.order, definition.menu.order);
                    group.items.push({
                        scope,
                        modelKey: row.modelKey,
                        kind: definition.kind,
                        label: definition.label,
                        order: definition.menu.order,
                        canWrite: !denyContentAction(context, "write"),
                        showInSidebar: definition.menu.showInSidebar !== false,
                        ...(definition.menu.icon && { icon: definition.menu.icon }),
                    });
                    groups.set(group.group, group);
                }
            }
            const byOrder = (a: { order: number }, b: { order: number }) => a.order - b.order;
            return Array.from(groups.values())
                .sort((a, b) => byOrder(a, b) || a.group.localeCompare(b.group))
                .map(group => ({ ...group, items: group.items.sort((a, b) => byOrder(a, b) || a.scope.key.localeCompare(b.scope.key) || a.modelKey.localeCompare(b.modelKey)) }));
        });
    }

    private scopeView(principal: ContentPrincipal, scope: ContentScope, name: string | null, grants: ManagedGrantRow[]): ContentScopeView | null {
        const context = { principal, scope, modelKey: "", model: null, grants };
        const allow = (action: ContentAction): boolean => !denyContentAction(context, action);
        if (!allow("scope")) return null;
        return { scope, name, canDefine: allow("define"), canActivate: allow("activate"), canGrant: allow("grant") };
    }

    /** 当前主体可进入的内容作用域：站内作用域，加上有授权（超级管理员为全部）的已登记且启用的应用。 */
    scopes(principal: ContentPrincipal): Promise<ContentScopeView[]> {
        return this.run(async engine => {
            const grants = principal.type === 0 ? [] : await engine.grants(null);
            const own = new Map<string, ManagedGrantRow[]>();
            for (const grant of grants) {
                if (grant.ownerKind !== "app" || !isSubject(principal, grant)) continue;
                own.set(grant.ownerKey, [...(own.get(grant.ownerKey) ?? []), grant]);
            }
            const views: ContentScopeView[] = [];
            const site = this.scopeView(principal, SITE, null, grants.filter(grant => grant.ownerKind === "site"));
            if (site) views.push(site);
            const apps = await this.enabledApps(principal, grants);
            for (const { key, name } of apps.sort((a, b) => a.key.localeCompare(b.key))) {
                const view = this.scopeView(principal, { kind: "app", key }, name, own.get(key) ?? []);
                if (view) views.push(view);
            }
            return views;
        });
    }

    // ---- 后台：模型定义与启用 ----

    createModel(principal: ContentPrincipal, scope: ContentScope, definition: unknown): Promise<ContentModelView> {
        return this.run(async engine => {
            await this.authorize(engine, "define", principal, scope);
            validateContentModelDefinition(definition);
            return engine.createModel({ scope, definition });
        });
    }

    listModels(principal: ContentPrincipal, scope: ContentScope): Promise<ContentModelView[]> {
        return this.run(async engine => {
            const grants = await engine.grants(scope);
            const denied = denyContentAction({ principal, scope, modelKey: "", model: null, grants }, "scope");
            if (denied) throw denied;
            const models = await engine.listModels(scope);
            // 能发现某个作用域不代表能读取其中所有模型。列表和详情复用同一个检查。
            return models.filter(model => !denyContentAction({ principal, scope, modelKey: model.modelKey, model, grants }, "inspect"));
        });
    }

    getModel(principal: ContentPrincipal, scope: ContentScope, modelKey: string): Promise<ContentModelView> {
        return this.run(async engine => {
            const key = this.pathModelKey(modelKey);
            await this.authorize(engine, "inspect", principal, scope, key);
            return (await engine.getModel(scope, key))!;
        });
    }

    replaceCandidate(principal: ContentPrincipal, scope: ContentScope, modelKey: string, body: unknown): Promise<ContentModelView> {
        return this.run(async engine => {
            const key = this.pathModelKey(modelKey);
            await this.authorize(engine, "define", principal, scope, key);
            const input = bodyOf(body, ["definition", "expectedCandidateRevision"]);
            validateContentModelDefinition(input.definition);
            return engine.replaceCandidate({
                scope,
                modelKey: key,
                definition: input.definition,
                expectedCandidateRevision: revision(input.expectedCandidateRevision, "expectedCandidateRevision"),
            });
        });
    }

    activateModel(principal: ContentPrincipal, scope: ContentScope, modelKey: string, body: unknown): Promise<ContentModelView> {
        return this.run(async engine => {
            const key = this.pathModelKey(modelKey);
            await this.authorize(engine, "activate", principal, scope, key);
            const input = bodyOf(body, ["expectedCandidateRevision"]);
            return engine.activateModel({ scope, modelKey: key, expectedCandidateRevision: revision(input.expectedCandidateRevision, "expectedCandidateRevision") });
        });
    }

    deactivateModel(principal: ContentPrincipal, scope: ContentScope, modelKey: string): Promise<ContentModelView> {
        return this.run(async engine => {
            const key = this.pathModelKey(modelKey);
            await this.authorize(engine, "activate", principal, scope, key);
            return engine.deactivateModel({ scope, modelKey: key });
        });
    }

    setModelAccess(principal: ContentPrincipal, scope: ContentScope, modelKey: string, body: unknown): Promise<ContentModelView> {
        return this.run(async engine => {
            const key = this.pathModelKey(modelKey);
            await this.authorize(engine, "activate", principal, scope, key);
            const input = bodyOf(body, ["isPublic", "accessMode"]);
            return engine.setModelAccess({ scope, modelKey: key, isPublic: input.isPublic, accessMode: input.accessMode });
        });
    }

    // ---- 后台：记录权限 ----

    /** `modelKey` 为空串时列该作用域的全部授权。 */
    listGrants(principal: ContentPrincipal, scope: ContentScope, modelKey: string): Promise<ManagedGrantRow[]> {
        return this.run(async engine => {
            const key = modelKey === "" ? "" : this.pathModelKey(modelKey);
            await this.authorize(engine, "grant", principal, scope, key);
            return engine.grants(scope, key === "" ? null : key);
        });
    }

    saveGrant(principal: ContentPrincipal, scope: ContentScope, body: unknown): Promise<ManagedGrantRow[]> {
        return this.run(async engine => {
            const input = bodyOf(body, ["modelKey", "subjectType", "subjectId", "actions"]);
            const modelKey = input.modelKey === undefined || input.modelKey === "" ? "" : this.pathModelKey(String(input.modelKey));
            await this.authorize(engine, "grant", principal, scope, modelKey);
            return engine.saveGrant({ scope, modelKey, subjectType: input.subjectType, subjectId: subjectIdOf(input.subjectId), actions: input.actions });
        });
    }

    removeGrant(principal: ContentPrincipal, scope: ContentScope, modelKey: string, id: string): Promise<ManagedGrantRow[]> {
        return this.run(async engine => {
            const key = modelKey === "" ? "" : this.pathModelKey(modelKey);
            await this.authorize(engine, "grant", principal, scope, key);
            if (!DIGITS_RE.test(id)) throw missing("CONTENT_GRANT_NOT_FOUND", "授权不存在或不属于该内容作用域");
            return engine.removeGrant(scope, key, Number(id));
        });
    }

    // ---- 后台：记录 ----

    listRecords(principal: ContentPrincipal, scope: ContentScope, modelKey: string, query: Record<string, unknown>): Promise<ContentRecordPage> {
        return this.run(async engine => {
            const key = this.pathModelKey(modelKey);
            await this.authorize(engine, "read", principal, scope, key);
            return (await engine.listRecords({ scope, modelKey: key, query: this.queryOf(query) }))!;
        });
    }

    getRecord(principal: ContentPrincipal, scope: ContentScope, modelKey: string, recordKey: string, locale?: string): Promise<ContentRecordEnvelope> {
        return this.run(async engine => {
            const key = this.pathModelKey(modelKey);
            await this.authorize(engine, "read", principal, scope, key);
            return (await engine.getRecord({ scope, modelKey: key, recordKey, locale }))!;
        });
    }

    /** `recordKey` 来自路径；新建多条记录时来自请求体，省略则由服务端生成。 */
    saveRecord(principal: ContentPrincipal, scope: ContentScope, modelKey: string, recordKey: string | undefined, body: unknown): Promise<ContentSaveResult> {
        return this.run(async engine => {
            const key = this.pathModelKey(modelKey);
            await this.authorize(engine, "write", principal, scope, key);
            const input = bodyOf(body, recordKey === undefined ? ["recordKey", "values", "expectedDefinitionRevision", "expectedRevision"] : ["values", "expectedDefinitionRevision", "expectedRevision"]);
            validateContentRecordValues(input.values);
            return engine.saveRecord({
                scope,
                modelKey: key,
                recordKey: recordKey ?? input.recordKey,
                patch: input.values,
                expectedDefinitionRevision: revision(input.expectedDefinitionRevision, "expectedDefinitionRevision"),
                expectedRevision: input.expectedRevision === undefined ? undefined : revision(input.expectedRevision, "expectedRevision"),
            });
        });
    }

    private async markRecord(
        engine: ManagedContentEngine,
        action: "write",
        principal: ContentPrincipal,
        scope: ContentScope,
        modelKey: string,
        recordKey: string,
        change: { expectedRevision: unknown; visible?: boolean; archive?: boolean },
    ): Promise<ContentRecordEnvelope> {
        const key = this.pathModelKey(modelKey);
        await this.authorize(engine, action, principal, scope, key);
        return (await engine.markRecord({
            scope,
            modelKey: key,
            recordKey,
            expectedRevision: revision(change.expectedRevision, "expectedRevision"),
            visible: change.visible,
            archive: change.archive,
        }))!;
    }

    setRecordVisibility(principal: ContentPrincipal, scope: ContentScope, modelKey: string, recordKey: string, body: unknown): Promise<ContentRecordEnvelope> {
        return this.run(async engine => {
            const input = bodyOf(body, ["visible", "expectedRevision"]);
            if (typeof input.visible !== "boolean") throw invalid("CONTENT_INPUT_INVALID", "visible 必须是布尔值");
            return this.markRecord(engine, "write", principal, scope, modelKey, recordKey, { visible: input.visible, expectedRevision: input.expectedRevision });
        });
    }

    /** 归档是带修订条件的软删除：带着过期修订的请求不会归档别人刚改过的记录。 */
    archiveRecord(principal: ContentPrincipal, scope: ContentScope, modelKey: string, recordKey: string, body: unknown): Promise<ContentRecordEnvelope> {
        return this.run(async engine => {
            const input = bodyOf(body, ["expectedRevision"]);
            return this.markRecord(engine, "write", principal, scope, modelKey, recordKey, { archive: true, expectedRevision: input.expectedRevision });
        });
    }

    // ---- 应用凭据：服务身份只能作用于自己登记的应用键 ----

    /** grant 守卫已确认该服务已登记、启用并持有相应能力；归属即作用域。 */
    private async ownerScope(serviceKey: string): Promise<ContentScope> {
        if (this.database.usesPostgres) {
            const entry = await this.registeredApp(serviceKey);
            if (!entry || entry.enabled === false) throw missing("CONTENT_SCOPE_NOT_FOUND", "内容作用域不存在");
        }
        return { kind: "app", key: serviceKey };
    }

    listOwnModels(serviceKey: string): Promise<ContentModelView[]> {
        return this.run(async engine => engine.listModels(await this.ownerScope(serviceKey)));
    }

    getOwnModel(serviceKey: string, modelKey: string): Promise<ContentModelView> {
        return this.run(async engine => {
            const key = this.pathModelKey(modelKey);
            const model = await engine.getModel(await this.ownerScope(serviceKey), key);
            if (!model) throw missing("CONTENT_MODEL_NOT_FOUND", `内容模型不存在：${modelKey}`);
            return model;
        });
    }

    submitDeclaration(serviceKey: string, modelKey: string, body: unknown): Promise<ContentDeclarationResult> {
        return this.run(async engine => {
            const key = this.pathModelKey(modelKey);
            const input = bodyOf(body, ["version", "definition", "expectedCandidateRevision"]);
            return engine.submitDeclaration({
                scope: await this.ownerScope(serviceKey),
                modelKey: key,
                version: positiveInt(input.version, "version"),
                definition: input.definition,
                expectedCandidateRevision: input.expectedCandidateRevision === undefined ? undefined : revision(input.expectedCandidateRevision, "expectedCandidateRevision"),
            });
        });
    }

    listOwnRecords(serviceKey: string, modelKey: string, query: Record<string, unknown>): Promise<ContentRecordPage> {
        return this.run(async engine => {
            const key = this.pathModelKey(modelKey);
            const page = await engine.listRecords({ scope: await this.ownerScope(serviceKey), modelKey: key, query: this.queryOf(query) });
            if (!page) throw missing("CONTENT_MODEL_NOT_FOUND", `内容模型不存在：${key}`);
            return page;
        });
    }

    getOwnRecord(serviceKey: string, modelKey: string, recordKey: string): Promise<ContentRecordEnvelope> {
        return this.run(async engine => {
            const key = this.pathModelKey(modelKey);
            const result = await engine.getRecord({ scope: await this.ownerScope(serviceKey), modelKey: key, recordKey });
            if (!result) throw missing("CONTENT_MODEL_NOT_FOUND", `内容模型不存在：${key}`);
            return result;
        });
    }

    saveOwnRecord(serviceKey: string, modelKey: string, recordKey: string | undefined, body: unknown): Promise<ContentSaveResult> {
        return this.run(async engine => {
            const key = this.pathModelKey(modelKey);
            const input = bodyOf(body, recordKey === undefined ? ["recordKey", "values", "expectedDefinitionRevision", "expectedRevision"] : ["values", "expectedDefinitionRevision", "expectedRevision"]);
            return engine.saveRecord({
                scope: await this.ownerScope(serviceKey),
                modelKey: key,
                recordKey: recordKey ?? input.recordKey,
                patch: input.values,
                expectedDefinitionRevision: revision(input.expectedDefinitionRevision, "expectedDefinitionRevision"),
                expectedRevision: input.expectedRevision === undefined ? undefined : revision(input.expectedRevision, "expectedRevision"),
            });
        });
    }

    // ---- 公开读取：匿名，只读已启用、公开且可见的生效值 ----

    readPublic(kind: ContentScopeKind, appKey: string | undefined, modelKey: string, query: Record<string, unknown>, recordKey?: string): Promise<ContentPublicResult> {
        return this.run(async engine => {
            const params = this.queryOf(query);
            const unsupported = Object.keys(params).find(key => key !== "locale");
            if (unsupported !== undefined) throw invalid("CONTENT_QUERY_UNSUPPORTED", `不支持的查询参数：${unsupported}`, { key: unsupported });
            // 参数与语言校验不依赖模型是否存在：无效取值对任何模型都是同一个 400。
            const languages = await this.languages();
            const locale = params.locale === undefined || params.locale === "" ? languages.defaultLanguage : params.locale;
            const scope = await this.publicScope(kind, appKey);
            // 记录键只在路径里出现；不可能存在的键与不存在的记录是同一个结果，不成为探测模型的旁路。
            if (!scope || !MODEL_KEY_RE.test(modelKey) || (recordKey !== undefined && !RECORD_KEY_RE.test(recordKey))) return MISSING;
            return (await engine.readPublic({ scope, modelKey, locale, recordKey })) ?? MISSING;
        });
    }

    listPublic(kind: ContentScopeKind, appKey: string | undefined, modelKey: string, query: Record<string, unknown>): Promise<ContentPublicPage | ContentPublicResult> {
        return this.run(async engine => {
            const params = this.queryOf(query);
            const languages = await this.languages();
            if (params.locale === undefined || params.locale === "") params.locale = languages.defaultLanguage;
            const scope = await this.publicScope(kind, appKey);
            if (!scope || !MODEL_KEY_RE.test(modelKey)) return MISSING;
            return (await engine.listPublic({ scope, modelKey, locale: params.locale, query: params })) ?? MISSING;
        });
    }
}
