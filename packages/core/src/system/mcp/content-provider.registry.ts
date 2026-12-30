import { ConflictException, ForbiddenException } from "@nestjs/common";
import { matches } from "@mosaic-base/permission";
import { SITE_MENU_LABEL_LIMIT, SITE_MENU_LINK_LIMIT, SITE_MENU_LIMIT } from "@mosaic-base/site-contract";
import type { CONTENT_SCOPES, SITE_SCOPES } from "../oauth/oauth.service";

export type McpReadScope = typeof CONTENT_SCOPES[0] | typeof SITE_SCOPES[0];
export type McpWriteScope = typeof CONTENT_SCOPES[1] | typeof SITE_SCOPES[1];

export interface ContentActionDescriptor {
    inputSchema: Record<string, unknown>;
    description: string;
}

export interface BuiltInContentModelDescriptor {
    modelKey: "builtin.blog.category" | "builtin.blog.article" | "builtin.site.config" | "builtin.site.navigation";
    kind: "singleton" | "multiple";
    source: "builtin";
    label: Record<string, string>;
    readScope: McpReadScope;
    writeScope: McpWriteScope;
    readPermission: string;
    writePermission: string;
    capabilities: {
        list: boolean;
        get: boolean;
        create: boolean;
        update: boolean;
        archive: boolean;
        visibility: boolean;
        actions: string[];
    };
    recordKey: { required: boolean; singleton?: "_singleton"; description: string };
    pagination: "opaque-page";
    listInputSchema: Record<string, unknown>;
    createInputSchema?: Record<string, unknown>;
    updateInputSchema?: Record<string, unknown>;
    actions: Record<string, ContentActionDescriptor>;
}

const object = (properties: Record<string, unknown>, required: string[] = []): Record<string, unknown> => ({
    type: "object", additionalProperties: false, properties, required,
});
export const CONTENT_COMMAND_ID_SCHEMA = { type: "string", pattern: "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-4[0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$" };
const commandId = { ...CONTENT_COMMAND_ID_SCHEMA, description: "本次业务命令的 UUID；重复请求必须保持同一命令内容" };
const expectedRevision = { type: "integer", minimum: 1, description: "当前文章 editRevision" };
const revision = { type: "integer", minimum: 0 };
const categoryId = { type: "integer", minimum: 1 };
const language = { type: "string", description: "站点已启用的语言，如 zh-CN / en-US" };
const translationGroup = { type: "string", minLength: 1, maxLength: 36, description: "同一组译文共享的标识" };
const optionalRevision = { type: "integer", minimum: 0 };
const articleFields: Record<string, unknown> = {
    title: { type: "string", maxLength: 200 },
    slug: { type: "string", maxLength: 200 },
    summary: { type: "string" },
    content: { type: "string", description: "文章 HTML；由现有内容服务清理" },
    coverImages: { type: "array", items: { type: "string" } },
    sortWeight: { type: "number" },
    categoryId,
    seoTitle: { type: "string" },
    seoDescription: { type: "string" },
    seoKeywords: { type: "string" },
    scheduledAt: { anyOf: [{ type: "string", description: "ISO 日期时间，由业务 DTO 校验" }, { type: "null" }] },
    language,
    translationGroup,
};
const articleCreate = object({ commandId, ...articleFields }, ["commandId", "title", "content", "categoryId"]);
const articleUpdateFields = Object.fromEntries(Object.entries(articleFields).filter(([key]) => !["language", "translationGroup"].includes(key)));
const articleUpdate = object({ commandId, expectedRevision, ...articleUpdateFields }, ["commandId", "expectedRevision"]);
const publishInput = object({ commandId, expectedRevision, versionId: { type: "integer", minimum: 1 } }, ["commandId", "expectedRevision", "versionId"]);
const siteInput = object({
    config: { type: "object", description: "从当前站点读取并完整保留的 SiteConfig" },
    expectedRevision: revision,
    expectedPresentationRevision: optionalRevision,
    expectedPolicyRevision: optionalRevision,
    confirmation: { type: "string", description: "语言影响预览签发的确认证明" },
}, ["config"]);
const siteMenuInput = object({
    expectedRevision: { ...revision, maximum: 2147483646, description: "当前菜单版本，首次保存使用 0" },
    items: {
        type: "array", maxItems: SITE_MENU_LIMIT, description: "完整的有序菜单。空数组隐藏菜单链接。",
        items: object({
            href: { type: "string", minLength: 1, maxLength: SITE_MENU_LINK_LIMIT, description: "站内路径、Mosaic 入口地址或 HTTPS 链接" },
            zoneKey: { type: "string", pattern: "^[a-z][a-z0-9-]{0,49}$" },
            entry: object({ zoneKey: { type: "string", pattern: "^[a-z][a-z0-9-]{0,49}$" },
                id: { type: "integer", minimum: 1 } }, ["zoneKey", "id"]),
            label: { type: "string", maxLength: SITE_MENU_LABEL_LIMIT },
            labelReference: { type: "object", description: "可选的公开文本引用。从已有菜单复制可保留翻译。" },
        }, ["href", "label"]),
    },
}, ["expectedRevision", "items"]);
const articleList = object({
    categoryId,
    categoryCode: { type: "string" },
    keyword: { type: "string" },
    translationGroup,
    sortBy: { type: "string", enum: ["publishedAt", "updateDate", "sortWeight"] },
    sortOrder: { type: "string", enum: ["ASC", "DESC"] },
});
const emptyInput = object({});

export const BUILTIN_CONTENT_MODELS: BuiltInContentModelDescriptor[] = [
    {
        modelKey: "builtin.blog.category", kind: "multiple", source: "builtin",
        label: { "zh-CN": "内置博客分类", "en-US": "Built-in blog categories" },
        readScope: "platform:content:read", writeScope: "platform:content:write",
        readPermission: "platform:content:read", writePermission: "platform:content:write",
        capabilities: { list: true, get: true, create: false, update: false, archive: false, visibility: false, actions: [] },
        recordKey: { required: true, description: "分类 ID 的十进制字符串" }, pagination: "opaque-page",
        listInputSchema: emptyInput, actions: {},
    },
    {
        modelKey: "builtin.blog.article", kind: "multiple", source: "builtin",
        label: { "zh-CN": "内置博客文章", "en-US": "Built-in blog articles" },
        readScope: "platform:content:read", writeScope: "platform:content:write",
        readPermission: "platform:content:read", writePermission: "platform:content:write",
        capabilities: { list: true, get: true, create: true, update: true, archive: true, visibility: false, actions: ["publish"] },
        recordKey: { required: true, description: "创建后返回的文章 ID；创建时不提供" }, pagination: "opaque-page",
        listInputSchema: articleList, createInputSchema: articleCreate, updateInputSchema: articleUpdate,
        actions: { publish: { inputSchema: publishInput, description: "发布当前文章版本，不修改其他译文" } },
    },
    {
        modelKey: "builtin.site.config", kind: "singleton", source: "builtin",
        label: { "zh-CN": "内置站点配置", "en-US": "Built-in site configuration" },
        readScope: "platform:site:read", writeScope: "platform:site:write",
        readPermission: "platform:document:read", writePermission: "platform:document:write",
        capabilities: { list: false, get: true, create: false, update: true, archive: false, visibility: false, actions: ["preview-language-impact"] },
        recordKey: { required: true, singleton: "_singleton", description: "固定为 _singleton" }, pagination: "opaque-page",
        listInputSchema: emptyInput, updateInputSchema: siteInput,
        actions: { "preview-language-impact": { inputSchema: siteInput, description: "预览语言影响并获取确认证明，不保存配置" } },
    },
    {
        modelKey: "builtin.site.navigation", kind: "singleton", source: "builtin",
        label: { "zh-CN": "站点导航菜单", "en-US": "Site navigation menu" },
        readScope: "platform:site:read", writeScope: "platform:site:write",
        readPermission: "platform:document:read", writePermission: "platform:document:write",
        capabilities: { list: false, get: true, create: false, update: true, archive: false, visibility: false, actions: [] },
        recordKey: { required: true, singleton: "_singleton", description: "固定为 _singleton" }, pagination: "opaque-page",
        listInputSchema: emptyInput, updateInputSchema: siteMenuInput, actions: {},
    },
];

export function builtInModel(modelKey: unknown): BuiltInContentModelDescriptor | undefined {
    return typeof modelKey === "string" ? BUILTIN_CONTENT_MODELS.find(model => model.modelKey === modelKey) : undefined;
}

export function builtInModelsFor(scopes: string[], user: { perms?: string[] }): BuiltInContentModelDescriptor[] {
    return BUILTIN_CONTENT_MODELS.filter(model => canUse(model, false, scopes, user));
}

export function assertBuiltInAccess(model: BuiltInContentModelDescriptor, write: boolean, scopes: string[], user: { perms?: string[] }): void {
    if (!canUse(model, write, scopes, user)) {
        const scope = write ? model.writeScope : model.readScope;
        if (!scopes.includes(scope)) throw new Error("insufficient_scope");
        throw new ForbiddenException("content_access_denied");
    }
}

export function unsupportedCapability(modelKey: string, capability: string): never {
    throw new ConflictException({ failureCode: "CONTENT_CAPABILITY_UNSUPPORTED", message: `${modelKey} does not support ${capability}` });
}

function canUse(model: BuiltInContentModelDescriptor, write: boolean, scopes: string[], user: { perms?: string[] }): boolean {
    const scope = write ? model.writeScope : model.readScope;
    const permission = write ? model.writePermission : model.readPermission;
    return scopes.includes(scope) && (user.perms || []).some(held => matches(held, permission));
}
