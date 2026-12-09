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

const repositoryId = { type: "string", pattern: "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$" } as const;
const resourceId = { type: "string", pattern: "^[1-9][0-9]{0,19}$" } as const;
const appId = { ...resourceId, description: "已注册应用标识" } as const;
const targetId = { ...resourceId, description: "部署目标标识" } as const;
const deploymentId = { ...resourceId, description: "部署尝试标识" } as const;
const envName = { type: "string", minLength: 1, maxLength: 64, pattern: "^[a-z0-9][a-z0-9-]{0,63}$" } as const;
const branch = {
    type: "string", minLength: 1, maxLength: 255,
    pattern: "^(?!/)(?!.*//)(?!.*\\.\\.)(?!.*@\\{)[^\\s~^:?*\\[\\]\\\\]+(?<![/.])(?<!\\.lock)$",
} as const;
const commitSha = { type: "string", pattern: "^[0-9a-fA-F]{40}$" } as const;
const commandId = { ...repositoryId, pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", description: "当前用户唯一的小写部署恢复命令 UUID" } as const;
const manifestDigest = { type: "string", pattern: "^[0-9a-f]{64}$" } as const;
const runtimeInput = { appId, envName, targetId };
const deployRead = "platform:deploy:read";
const deployWrite = "platform:deploy:write";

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
        { name: "deploy_list_repositories", requiredScope: deployRead, description: "列出当前用户可操作的已绑定仓库。", inputSchema: schema({ releaseOnly: { type: "boolean" } }) },
        { name: "deploy_list_branches", requiredScope: deployRead, description: "按页列出一个可见仓库的分支。", inputSchema: schema({ repositoryId, page: { type: "integer", minimum: 1, maximum: 1000 } }, ["repositoryId"]) },
        { name: "deploy_list_targets", requiredScope: deployRead, description: "列出部署目标的安全状态和能力摘要。", inputSchema: schema({}) },
        { name: "deploy_list_applications", requiredScope: deployRead, description: "列出可部署应用的安全声明摘要。", inputSchema: schema({}) },
        { name: "deploy_list_deployments", requiredScope: deployRead, description: "按应用、环境和目标有界列出部署尝试。", inputSchema: schema({ appId, envName, targetId, limit: { type: "integer", minimum: 1, maximum: 50 } }) },
        { name: "deploy_get_deployment", requiredScope: deployRead, description: "按部署标识或当前用户的 commandId 精确查询一次部署。", inputSchema: {
            ...schema({ deploymentId, commandId }),
            oneOf: [
                { required: ["deploymentId"], not: { required: ["commandId"] } },
                { required: ["commandId"], not: { required: ["deploymentId"] } },
            ],
        } },
        { name: "deploy_get_application_status", requiredScope: deployRead, description: "读取应用各环境的最新尝试、最近健康版本和集成摘要。", inputSchema: schema({ appId, envName, targetId }, ["appId"]) },
        { name: "deploy_preview_application", requiredScope: deployWrite, description: "读取并校验仓库分支上的应用声明安全摘要。", inputSchema: schema({ repositoryId, branch }, ["repositoryId", "branch"]) },
        { name: "deploy_register_application", requiredScope: deployWrite, description: "按预览确认的完整提交 SHA 注册应用。", inputSchema: schema({ repositoryId, branch, expectedCommitSha: commitSha }, ["repositoryId", "branch", "expectedCommitSha"]) },
        { name: "deploy_grant_repository_target", requiredScope: deployWrite, description: "为仓库与 active Target 建立只读拉取授权。", inputSchema: schema({ repositoryId, targetId }, ["repositoryId", "targetId"]) },
        { name: "deploy_trigger_deployment", requiredScope: deployWrite, description: "提交可恢复的一次异步部署，不等待构建完成。", inputSchema: schema({ commandId, appId, envName, targetId, manifestDigest, confirmVolumesRemoved: { type: "boolean" } }, ["commandId", "appId", "envName", "targetId", "manifestDigest"]) },
        { name: "deploy_start_application", requiredScope: deployWrite, description: "启动精确匹配的已有应用实例，不创建部署。", inputSchema: schema(runtimeInput, ["appId", "envName", "targetId"]) },
        { name: "deploy_stop_application", requiredScope: deployWrite, description: "停止精确匹配的已有应用实例，不删除路由或授权。", inputSchema: schema(runtimeInput, ["appId", "envName", "targetId"]) },
        { name: "deploy_restart_application", requiredScope: deployWrite, description: "重启精确匹配的已有应用实例，不触发重新部署。", inputSchema: schema(runtimeInput, ["appId", "envName", "targetId"]) },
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
