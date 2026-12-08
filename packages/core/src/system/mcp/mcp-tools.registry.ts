import { Injectable } from "@nestjs/common";
import {
    assertContentContract, ContentModelDefinitionSchema, ContentModelKeySchema, ContentRecordKeySchema,
    ContentRecordValuesSchema, ContentRevisionSchema,
} from "../managed-content/managed-content.contract";
import { CONTENT_COMMAND_ID_SCHEMA } from "./content-provider.registry";

export interface McpTool {
    name: string;
    requiredScope?: string;
    requiredAnyScopes?: string[];
    description: string;
    inputSchema: Record<string, unknown>;
}

const modelKey = { ...ContentModelKeySchema, description: "内容模型键" } as const;
const recordKey = { ...ContentRecordKeySchema, description: "内容记录键" } as const;
const candidateRevision = { ...ContentRevisionSchema, description: "预期的候选定义版本" } as const;
const definitionRevision = { ...ContentRevisionSchema, description: "预期的生效定义版本" } as const;
const recordRevision = { ...ContentRevisionSchema, description: "预期的记录版本" } as const;
const nativeInput = { type: "object", description: "内置 provider 的原生输入；具体 schema 由 cms_get_model 返回" } as const;
const READ_SCOPES = ["platform:content:read", "platform:site:read"];
const WRITE_SCOPES = ["platform:content:write", "platform:site:write"];
const modelDefinition = (ContentModelDefinitionSchema.properties || {}) as Record<string, unknown>;
const schema = (properties: Record<string, unknown>, required: string[] = []): Record<string, unknown> => ({
    type: "object", additionalProperties: false, properties, required,
});
const branchedRecordSchema = (properties: Record<string, unknown>, baseRequired: string[], managedRequired: string[], builtInRequired: string[]): Record<string, unknown> => ({
    ...schema(properties, baseRequired),
    anyOf: [
        { required: managedRequired, not: { required: ["input"] } },
        { required: builtInRequired, not: { anyOf: [{ required: ["values"] }, { required: ["expectedDefinitionRevision"] }] } },
    ],
});

@Injectable()
export class McpToolsRegistry {
    readonly tools: McpTool[] = [
        { name: "cms_list_models", requiredAnyScopes: READ_SCOPES, description: "列出当前站点可见的自定义模型和内置 provider 模型。", inputSchema: schema({}) },
        { name: "cms_get_model", requiredAnyScopes: READ_SCOPES, description: "读取模型定义、候选版本、生效版本或内置 provider 的原生操作契约。", inputSchema: schema({ modelKey }, ["modelKey"]) },
        { name: "cms_create_model", requiredScope: "platform:content-model:define", description: "创建内容模型候选定义，之后必须激活。",
            inputSchema: schema(modelDefinition, ["kind", "modelKey", "label", "fields"]) },
        { name: "cms_replace_candidate", requiredScope: "platform:content-model:define", description: "替换模型候选定义，保留当前生效定义。",
            inputSchema: schema({ modelKey, definition: ContentModelDefinitionSchema, expectedCandidateRevision: candidateRevision }, ["modelKey", "definition", "expectedCandidateRevision"]) },
        { name: "cms_activate_model", requiredScope: "platform:content-model:activate", description: "按 expectedCandidateRevision 激活候选定义。",
            inputSchema: schema({ modelKey, expectedCandidateRevision: candidateRevision }, ["modelKey", "expectedCandidateRevision"]) },
        { name: "cms_deactivate_model", requiredScope: "platform:content-model:activate", description: "停用模型，保留既有记录。",
            inputSchema: schema({ modelKey }, ["modelKey"]) },
        { name: "cms_list_records", requiredAnyScopes: READ_SCOPES, description: "按稳定游标列出记录；cursor 必须原样使用上次响应的 nextCursor。",
            inputSchema: schema({
                modelKey,
                cursor: { type: "string", description: "上一次响应原样返回的 opaque nextCursor" },
                limit: { type: "integer", minimum: 1, maximum: 50, description: "每页 1–50 条，默认 20" },
                state: { type: "string", enum: ["visible", "hidden", "archived", "all"], description: "记录状态，默认 visible" },
                locale: { type: "string", description: "内置内容可选语言过滤" },
                input: { ...nativeInput, description: "内置列表过滤条件；具体 schema 由 cms_get_model 返回" },
            }, ["modelKey"]) },
        { name: "cms_get_record", requiredAnyScopes: READ_SCOPES, description: "读取一条自定义或内置记录的完整内容与 revision。",
            inputSchema: schema({ modelKey, recordKey, locale: { type: "string", description: "可选语言" } }, ["modelKey", "recordKey"]) },
        { name: "cms_create_record", requiredAnyScopes: WRITE_SCOPES, description: "创建自定义 values 记录或按模型描述创建内置 input 记录。",
            inputSchema: branchedRecordSchema(
                { modelKey, recordKey, values: ContentRecordValuesSchema, expectedDefinitionRevision: definitionRevision, input: nativeInput },
                ["modelKey"], ["recordKey", "values", "expectedDefinitionRevision"], ["input"]) },
        { name: "cms_update_record", requiredAnyScopes: WRITE_SCOPES, description: "按当前 revision 更新自定义 values 或内置 input；内置 revision 位于 input。",
            inputSchema: branchedRecordSchema(
                { modelKey, recordKey, values: ContentRecordValuesSchema, expectedRevision: recordRevision, expectedDefinitionRevision: definitionRevision, input: nativeInput },
                ["modelKey", "recordKey"], ["values", "expectedRevision", "expectedDefinitionRevision"], ["input"]) },
        { name: "cms_delete_record", requiredScope: "platform:content:write", description: "按 expectedRevision 软归档自定义记录或内置文章。",
            inputSchema: schema({ modelKey, recordKey, expectedRevision: recordRevision, commandId: CONTENT_COMMAND_ID_SCHEMA }, ["modelKey", "recordKey", "expectedRevision"]) },
        { name: "cms_set_record_visibility", requiredScope: "platform:content:write", description: "按 expectedRevision 设置记录可见性。",
            inputSchema: schema({ modelKey, recordKey, visible: { type: "boolean" }, expectedRevision: recordRevision }, ["modelKey", "recordKey", "visible", "expectedRevision"]) },
        { name: "cms_execute_record_action", requiredAnyScopes: WRITE_SCOPES, description: "执行目标模型描述中声明的通用记录动作。",
            inputSchema: schema({ modelKey, recordKey, action: { type: "string" }, input: nativeInput }, ["modelKey", "recordKey", "action", "input"]) },
        { name: "cms_get_guidance", requiredAnyScopes: READ_SCOPES, description: "获取指导作为 Agent 的指导。", inputSchema: schema({}) },
    ];

    filterByScopes(scopes: string[]): McpTool[] {
        return this.tools.filter(tool => this.allowsScopes(tool, scopes));
    }

    allowsScopes(tool: McpTool, scopes: string[]): boolean {
        if (tool.requiredScope) return scopes.includes(tool.requiredScope);
        return !!tool.requiredAnyScopes?.some(scope => scopes.includes(scope));
    }

    findByName(name: string): McpTool | undefined {
        return this.tools.find(tool => tool.name === name);
    }

    validateToolInput(tool: McpTool, params: unknown): void {
        assertContentContract(tool.inputSchema, params);
    }
}
