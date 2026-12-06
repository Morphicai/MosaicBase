import { Injectable } from "@nestjs/common";

/**
 * MCP 工具注册表（12 个站点内容管理工具）。
 *
 * 每个工具声明：
 *   - name: 工具名（cms_*）
 *   - requiredScope: OAuth scope（tools/list 过滤 + tools/call 强制检查）
 *   - description: 工具描述（何时用、参数含义）
 *   - inputSchema: JSON Schema（共享 contract）
 */

export interface McpTool {
    name: string;
    requiredScope: string;
    description: string;
    inputSchema: Record<string, unknown>;
}

@Injectable()
export class McpToolsRegistry {
    /** 工具清单（12 个）。 */
    readonly tools: McpTool[] = [
        // ---- 模型管理 ----
        {
            name: "cms_list_models",
            requiredScope: "platform:content:read",
            description: "列出站点内容模型。用于了解当前有哪些内容类型（文章、页面、自定义模型）及其状态（草稿/生效/停用）。",
            inputSchema: { type: "object", properties: {}, required: [] },
        },
        {
            name: "cms_get_model",
            requiredScope: "platform:content:read",
            description: "获取指定内容模型的定义（字段、菜单、列表列）。用于创建记录前了解字段结构。",
            inputSchema: {
                type: "object",
                properties: { modelKey: { type: "string", description: "模型键（小写 slug，如 articles）" } },
                required: ["modelKey"],
            },
        },
        {
            name: "cms_create_model",
            requiredScope: "platform:content-model:define",
            description: "创建新的内容模型（候选定义）。创建后需调用 cms_activate_model 激活才能使用。用于定义新的内容类型（如文章、页面）。",
            inputSchema: {
                type: "object",
                properties: {
                    kind: { type: "string", enum: ["singleton", "multiple"], description: "singleton=单例，multiple=多条" },
                    modelKey: { type: "string", description: "模型键（小写 slug，创建后不可修改）" },
                    label: { type: "object", description: "模型标签（多语言）" },
                    fields: { type: "array", description: "字段定义数组（至少 1 个）", items: {
                        type: "object",
                        properties: {
                            key: { type: "string", description: "字段键（小写驼峰）" },
                            type: { type: "string", description: "字段类型（text/textarea/link/boolean/number/select/date/image/video/audio/file）" },
                            label: { type: "object", description: "字段标签（多语言）" },
                            localized: { type: "boolean", description: "是否按语言填写" },
                            required: { type: "boolean", description: "是否必填" },
                            public: { type: "boolean", description: "是否公开字段" },
                            options: { type: "array", description: "选项（select 类型必需）" },
                            filterable: { type: "boolean", description: "是否可筛选" },
                            maxLength: { type: "number", description: "最大长度（text/textarea/link）" },
                        },
                        required: ["key", "type", "label"],
                    } },
                },
                required: ["kind", "modelKey", "label", "fields"],
            },
        },
        {
            name: "cms_replace_candidate",
            requiredScope: "platform:content-model:define",
            description: "更新模型的候选定义（建模迭代：改字段→重激活）。需要 expectedCandidateRevision 乐观锁。",
            inputSchema: {
                type: "object",
                properties: {
                    modelKey: { type: "string", description: "模型键" },
                    definition: { type: "object", description: "新的候选定义（同 cms_create_model）" },
                    expectedCandidateRevision: { type: "number", description: "预期的候选版本号" },
                },
                required: ["modelKey", "definition", "expectedCandidateRevision"],
            },
        },
        {
            name: "cms_activate_model",
            requiredScope: "platform:content-model:activate",
            description: "激活内容模型（将候选定义设为生效定义）。激活后才能创建记录。需要 expectedCandidateRevision 乐观锁。",
            inputSchema: {
                type: "object",
                properties: {
                    modelKey: { type: "string", description: "模型键" },
                    expectedCandidateRevision: { type: "number", description: "预期的候选版本号" },
                },
                required: ["modelKey", "expectedCandidateRevision"],
            },
        },
        {
            name: "cms_deactivate_model",
            requiredScope: "platform:content-model:activate",
            description: "停用内容模型。停用后不能创建新记录，但已有记录保留。",
            inputSchema: {
                type: "object",
                properties: { modelKey: { type: "string", description: "模型键" } },
                required: ["modelKey"],
            },
        },

        // ---- 记录管理 ----
        {
            name: "cms_list_records",
            requiredScope: "platform:content:read",
            description: "列出指定模型的记录。用于查看已有内容。按记录键稳定分页（游标分页）。",
            inputSchema: {
                type: "object",
                properties: {
                    modelKey: { type: "string", description: "模型键" },
                    cursor: { type: "string", description: "游标（上一页的最后一条记录键）" },
                    limit: { type: "number", description: "每页条数（默认 20）" },
                    state: { type: "string", description: "状态筛选（active/archived）" },
                },
                required: ["modelKey"],
            },
        },
        {
            name: "cms_get_record",
            requiredScope: "platform:content:read",
            description: "获取指定记录的完整内容（含所有语言的字段值）。",
            inputSchema: {
                type: "object",
                properties: {
                    modelKey: { type: "string", description: "模型键" },
                    recordKey: { type: "string", description: "记录键" },
                    locale: { type: "string", description: "语言（可选，默认全部语言）" },
                },
                required: ["modelKey", "recordKey"],
            },
        },
        {
            name: "cms_create_record",
            requiredScope: "platform:content:write",
            description: "创建内容记录（如一篇文章）。需要模型已激活。values 分 shared（共享字段）和 localized（按语言字段）。",
            inputSchema: {
                type: "object",
                properties: {
                    modelKey: { type: "string", description: "模型键" },
                    recordKey: { type: "string", description: "记录键（小写 slug，创建后不可改）" },
                    values: {
                        type: "object",
                        description: "字段值",
                        properties: {
                            shared: { type: "object", description: "共享字段值（不分语言）" },
                            localized: { type: "object", description: "按语言字段值（如 {\"zh-CN\":{\"title\":\"你好\"}}）" },
                        },
                        required: ["shared", "localized"],
                    },
                    expectedDefinitionRevision: { type: "number", description: "预期的定义版本号" },
                },
                required: ["modelKey", "recordKey", "values", "expectedDefinitionRevision"],
            },
        },
        {
            name: "cms_update_record",
            requiredScope: "platform:content:write",
            description: "更新内容记录的字段值。需要 expectedRevision 和 expectedDefinitionRevision 乐观锁。",
            inputSchema: {
                type: "object",
                properties: {
                    modelKey: { type: "string", description: "模型键" },
                    recordKey: { type: "string", description: "记录键" },
                    values: { type: "object", description: "更新的字段值（同 cms_create_record）" },
                    expectedRevision: { type: "number", description: "预期的记录版本号" },
                    expectedDefinitionRevision: { type: "number", description: "预期的定义版本号" },
                },
                required: ["modelKey", "recordKey", "values", "expectedRevision", "expectedDefinitionRevision"],
            },
        },
        {
            name: "cms_delete_record",
            requiredScope: "platform:content:write",
            description: "归档内容记录（软删除）。需要 expectedRevision 乐观锁。归档后不可修改，但记录保留。",
            inputSchema: {
                type: "object",
                properties: {
                    modelKey: { type: "string", description: "模型键" },
                    recordKey: { type: "string", description: "记录键" },
                    expectedRevision: { type: "number", description: "预期的记录版本号" },
                },
                required: ["modelKey", "recordKey", "expectedRevision"],
            },
        },
        {
            name: "cms_set_record_visibility",
            requiredScope: "platform:content:write",
            description: "设置记录的可见性（显示/隐藏）。新建记录默认隐藏，需显式设为显示。需要 expectedRevision 乐观锁。",
            inputSchema: {
                type: "object",
                properties: {
                    modelKey: { type: "string", description: "模型键" },
                    recordKey: { type: "string", description: "记录键" },
                    visible: { type: "boolean", description: "true=显示，false=隐藏" },
                    expectedRevision: { type: "number", description: "预期的记录版本号" },
                },
                required: ["modelKey", "recordKey", "visible", "expectedRevision"],
            },
        },
    ];

    /** 按 scopes 过滤工具（tools/list）。 */
    filterByScopes(scopes: string[]): McpTool[] {
        return this.tools.filter(tool => scopes.includes(tool.requiredScope));
    }

    /** 按名称查找工具。 */
    findByName(name: string): McpTool | undefined {
        return this.tools.find(tool => tool.name === name);
    }
}
