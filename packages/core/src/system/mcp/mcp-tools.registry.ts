import { Injectable } from "@nestjs/common";
import {
    assertContentContract, ContentModelDefinitionSchema, ContentModelKeySchema, ContentRecordKeySchema,
    ContentRecordValuesSchema, ContentRevisionSchema,
} from "../managed-content/managed-content.contract";

export interface McpTool {
    name: string;
    requiredScope: string;
    description: string;
    inputSchema: Record<string, unknown>;
}

const modelKey = { ...ContentModelKeySchema, description: "内容模型键" } as const;
const recordKey = { ...ContentRecordKeySchema, description: "内容记录键" } as const;
const candidateRevision = { ...ContentRevisionSchema, description: "预期的候选定义版本" } as const;
const definitionRevision = { ...ContentRevisionSchema, description: "预期的生效定义版本" } as const;
const recordRevision = { ...ContentRevisionSchema, description: "预期的记录版本" } as const;
const modelDefinition = (ContentModelDefinitionSchema.properties || {}) as Record<string, unknown>;
const schema = (properties: Record<string, unknown>, required: string[] = []): Record<string, unknown> => ({
    type: "object", additionalProperties: false, properties, required,
});

@Injectable()
export class McpToolsRegistry {
    readonly tools: McpTool[] = [
        { name: "cms_list_models", requiredScope: "platform:content:read", description: "列出当前站点可见的内容模型。", inputSchema: schema({}) },
        { name: "cms_get_model", requiredScope: "platform:content:read", description: "读取模型定义、候选版本和生效版本。", inputSchema: schema({ modelKey }, ["modelKey"]) },
        { name: "cms_create_model", requiredScope: "platform:content-model:define", description: "创建内容模型候选定义，之后必须激活。",
            inputSchema: schema(modelDefinition, ["kind", "modelKey", "label", "fields"]) },
        { name: "cms_replace_candidate", requiredScope: "platform:content-model:define", description: "替换模型候选定义，保留当前生效定义。",
            inputSchema: schema({ modelKey, definition: ContentModelDefinitionSchema, expectedCandidateRevision: candidateRevision }, ["modelKey", "definition", "expectedCandidateRevision"]) },
        { name: "cms_activate_model", requiredScope: "platform:content-model:activate", description: "按 expectedCandidateRevision 激活候选定义。",
            inputSchema: schema({ modelKey, expectedCandidateRevision: candidateRevision }, ["modelKey", "expectedCandidateRevision"]) },
        { name: "cms_deactivate_model", requiredScope: "platform:content-model:activate", description: "停用模型，保留既有记录。",
            inputSchema: schema({ modelKey }, ["modelKey"]) },
        { name: "cms_list_records", requiredScope: "platform:content:read", description: "按稳定游标列出记录；cursor 必须原样使用上次响应的 nextCursor。",
            inputSchema: schema({
                modelKey,
                cursor: { type: "string", description: "上一次响应原样返回的 opaque nextCursor" },
                limit: { type: "integer", minimum: 1, maximum: 50, description: "每页 1–50 条，默认 20" },
                state: { type: "string", enum: ["visible", "hidden", "archived", "all"], description: "记录状态，默认 visible" },
            }, ["modelKey"]) },
        { name: "cms_get_record", requiredScope: "platform:content:read", description: "读取一条记录的完整内容与 revision。",
            inputSchema: schema({ modelKey, recordKey, locale: { type: "string", description: "可选语言" } }, ["modelKey", "recordKey"]) },
        { name: "cms_create_record", requiredScope: "platform:content:write", description: "创建记录；values 分 shared/localized，必须提供生效定义版本。",
            inputSchema: schema({ modelKey, recordKey, values: ContentRecordValuesSchema, expectedDefinitionRevision: definitionRevision },
                ["modelKey", "recordKey", "values", "expectedDefinitionRevision"]) },
        { name: "cms_update_record", requiredScope: "platform:content:write", description: "按记录与定义版本更新 values；两个 revision 均必需。",
            inputSchema: schema({ modelKey, recordKey, values: ContentRecordValuesSchema, expectedRevision: recordRevision, expectedDefinitionRevision: definitionRevision },
                ["modelKey", "recordKey", "values", "expectedRevision", "expectedDefinitionRevision"]) },
        { name: "cms_delete_record", requiredScope: "platform:content:write", description: "按 expectedRevision 软归档记录。",
            inputSchema: schema({ modelKey, recordKey, expectedRevision: recordRevision }, ["modelKey", "recordKey", "expectedRevision"]) },
        { name: "cms_set_record_visibility", requiredScope: "platform:content:write", description: "按 expectedRevision 设置记录可见性。",
            inputSchema: schema({ modelKey, recordKey, visible: { type: "boolean" }, expectedRevision: recordRevision }, ["modelKey", "recordKey", "visible", "expectedRevision"]) },
    ];

    filterByScopes(scopes: string[]): McpTool[] {
        return this.tools.filter(tool => scopes.includes(tool.requiredScope));
    }

    findByName(name: string): McpTool | undefined {
        return this.tools.find(tool => tool.name === name);
    }

    validateToolInput(tool: McpTool, params: unknown): void {
        assertContentContract(tool.inputSchema, params);
    }
}
