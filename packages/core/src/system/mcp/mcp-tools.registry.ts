import { GRANT_CODES } from "../service-ops/service-trust.constants";
import { Injectable } from "@nestjs/common";
import { REPOSITORY_ONBOARDING_DESCRIPTORS, REPOSITORY_ONBOARDING_FLOW_VERSION } from "@mosaic-base/repository-provider";
import { OnboardingError } from "../deploy/onboarding/onboarding-flow.service";
import { AUTH_SETUP_SCOPES, BOOTSTRAP_SCOPES, DEPLOY_APPROVAL_SCOPE, DEPLOY_SCOPES } from "../oauth/oauth.service";
import { COOLIFY_TARGET_DRIVER_DESCRIPTOR } from "../deploy/drivers/coolify-descriptor";
import {
    assertContentContract, ContentModelDefinitionSchema, ContentModelKeySchema, ContentRecordKeySchema,
    ContentRecordValuesSchema, ContentRevisionSchema,
} from "../managed-content/managed-content.contract";
import { CONTENT_COMMAND_ID_SCHEMA } from "./content-provider.registry";

export interface McpTool {
    name: string;
    /** Execution domain selects the shared business services for this tool. */
    domain: "cms" | "deployment" | "setup" | "auth";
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
const approvalRelease = { ...runtimeInput, deploymentId };
const approvalScopeFields = Object.keys(runtimeInput);
const approvalReleaseFields = Object.keys(approvalRelease);
const [authRead, authWrite] = AUTH_SETUP_SCOPES;
const authKey = { type: "string", pattern: "^[a-z][a-z0-9-]{0,63}$" };
const authDisplayName = { type: "string", minLength: 1, maxLength: 100, pattern: "\\S" };
const approvalRevision = { type: "integer", minimum: 1, maximum: 2147483646 };
const [deployRead, deployWrite] = DEPLOY_SCOPES;
const [bootstrap] = BOOTSTRAP_SCOPES;
const setupReadScopes = [deployRead, bootstrap];
const setupFlowId = { ...commandId, description: "setup flow 标识" } as const;
const setupCommandId = { ...commandId, description: "当前 actor + OAuth client 唯一的小写 setup 命令 UUID" } as const;
const namespaceId = { type: "string", minLength: 1, maxLength: 64, pattern: "^[0-9A-Za-z_.:-]+$" } as const;
const remoteRepositoryId = { type: "string", pattern: "^[1-9][0-9]{0,19}$" } as const;
const catalogRevision = { type: "string", pattern: "^[a-f0-9]{64}$" } as const;
const setupResource = {
    oneOf: [...REPOSITORY_ONBOARDING_DESCRIPTORS.map(descriptor => descriptor.optionsSchema), COOLIFY_TARGET_DRIVER_DESCRIPTOR.optionsSchema],
};
const namespaceSelection = { ...schema({
    id: namespaceId,
    path: { type: "string", minLength: 1, maxLength: 255 },
    kind: { type: "string", pattern: "^[a-z][a-z0-9-]{0,31}$" },
}, ["kind"]), oneOf: [{ required: ["path"] }, { required: ["id"] }] };
const setupAdvanceInput = {
    ...schema({
        flowId: setupFlowId,
        commandId: setupCommandId,
        expectedRevision: { type: "integer", minimum: 0 },
        action: { type: "string" },
        input: schema({ namespaces: { type: "array", minItems: 1, maxItems: 32, items: namespaceSelection } }),
    }, ["flowId", "commandId", "expectedRevision", "action"]),
    oneOf: [
        { required: ["input"], properties: { action: { const: "configure" }, input: { required: ["namespaces"] } } },
        {
            properties: {
                action: { enum: ["external-authorization", "begin-installation", "verify", "configure", "complete", "finalize", "probe", "enable"] },
                input: schema({}),
            },
        },
    ],
};

@Injectable()
export class McpToolsRegistry {
    readonly tools: McpTool[] = [
        { name: "auth_list_setup", domain: "auth", requiredAnyScopes: [authRead, authWrite], description: "有界回读 C 端认证来源、Realm、发布状态和适配器字段。只使用已保存的探测结果。",
            inputSchema: schema({ sourceKey: authKey, realmKey: authKey, limit: { type: "integer", minimum: 1, maximum: 50 } }) },
        { name: "auth_register_source", domain: "auth", requiredScope: authWrite, description: "按 providerKind 登记或复用认证来源。公开字段由 auth_list_setup 返回。首版开放 hosted Supabase。",
            inputSchema: schema({ providerKind: authKey, displayName: authDisplayName, sourceKey: authKey,
                values: { type: "object", minProperties: 1, maxProperties: 16, additionalProperties: { type: "string", maxLength: 8192 } } }, ["providerKind", "displayName", "values"]) },
        { name: "auth_probe_source", domain: "auth", requiredScope: authWrite, description: "主动检查一个来源，区分供应商开关、驱动支持和历史登录证据。不会发布登录方式。",
            inputSchema: schema({ sourceKey: authKey }, ["sourceKey"]) },
        { name: "auth_create_client_realm", domain: "auth", requiredScope: authWrite, description: "创建有独立身份域的 C 端 Realm，或回读同一配置。",
            inputSchema: schema({ realmKey: authKey, displayName: authDisplayName }, ["realmKey", "displayName"]) },
        { name: "auth_set_method_publication", domain: "auth", requiredScope: authWrite, description: "启用、暂停或撤销指定 Realm 的登录方式。供应商使用 sourceKey 和 methodKey，已有内置用户名密码绑定使用 connectionKey。",
            inputSchema: {
                ...schema({ sourceKey: authKey, methodKey: { type: "string", pattern: "^[a-z][a-z0-9_-]{0,63}$" },
                    connectionKey: { type: "string", enum: ["username-password"] },
                    realmKey: authKey, action: { type: "string", enum: ["enable", "pause", "revoke"] }, commandId,
                    expectedRevision: { type: "integer", minimum: 0, maximum: 2147483646 } },
                    ["realmKey", "action", "commandId", "expectedRevision"]),
                anyOf: [
                    { required: ["sourceKey", "methodKey"], not: { required: ["connectionKey"] } },
                    { required: ["connectionKey"], not: { anyOf: [{ required: ["sourceKey"] }, { required: ["methodKey"] }] } },
                ],
            } },

        { name: "cms_list_models", domain: "cms", requiredAnyScopes: READ_SCOPES, description: "列出当前站点可见的自定义模型和内置 provider 模型。", inputSchema: schema({}) },
        { name: "cms_get_model", domain: "cms", requiredAnyScopes: READ_SCOPES, description: "读取模型定义、候选版本、生效版本或内置 provider 的原生操作契约。", inputSchema: schema({ modelKey }, ["modelKey"]) },
        { name: "cms_create_model", domain: "cms", requiredScope: "platform:content-model:define", description: "创建内容模型候选定义，之后必须激活。",
            inputSchema: schema(modelDefinition, ["kind", "modelKey", "label", "fields"]) },
        { name: "cms_replace_candidate", domain: "cms", requiredScope: "platform:content-model:define", description: "替换模型候选定义，保留当前生效定义。",
            inputSchema: schema({ modelKey, definition: ContentModelDefinitionSchema, expectedCandidateRevision: candidateRevision }, ["modelKey", "definition", "expectedCandidateRevision"]) },
        { name: "cms_activate_model", domain: "cms", requiredScope: "platform:content-model:activate", description: "按 expectedCandidateRevision 激活候选定义。",
            inputSchema: schema({ modelKey, expectedCandidateRevision: candidateRevision }, ["modelKey", "expectedCandidateRevision"]) },
        { name: "cms_deactivate_model", domain: "cms", requiredScope: "platform:content-model:activate", description: "停用模型，保留既有记录。",
            inputSchema: schema({ modelKey }, ["modelKey"]) },
        { name: "cms_list_records", domain: "cms", requiredAnyScopes: READ_SCOPES, description: "按稳定游标列出记录；cursor 必须原样使用上次响应的 nextCursor。",
            inputSchema: schema({
                modelKey,
                cursor: { type: "string", description: "上一次响应原样返回的 opaque nextCursor" },
                limit: { type: "integer", minimum: 1, maximum: 50, description: "每页 1–50 条，默认 20" },
                state: { type: "string", enum: ["visible", "hidden", "archived", "all"], description: "记录状态，默认 visible" },
                locale: { type: "string", description: "内置内容可选语言过滤" },
                input: { ...nativeInput, description: "内置列表过滤条件；具体 schema 由 cms_get_model 返回" },
            }, ["modelKey"]) },
        { name: "cms_get_record", domain: "cms", requiredAnyScopes: READ_SCOPES, description: "读取一条自定义或内置记录的完整内容与 revision。",
            inputSchema: schema({ modelKey, recordKey, locale: { type: "string", description: "可选语言" } }, ["modelKey", "recordKey"]) },
        { name: "cms_create_record", domain: "cms", requiredAnyScopes: WRITE_SCOPES, description: "创建自定义 values 记录或按模型描述创建内置 input 记录。",
            inputSchema: branchedRecordSchema(
                { modelKey, recordKey, values: ContentRecordValuesSchema, expectedDefinitionRevision: definitionRevision, input: nativeInput },
                ["modelKey"], ["recordKey", "values", "expectedDefinitionRevision"], ["input"]) },
        { name: "cms_update_record", domain: "cms", requiredAnyScopes: WRITE_SCOPES, description: "按当前 revision 更新自定义 values 或内置 input；内置 revision 位于 input。",
            inputSchema: branchedRecordSchema(
                { modelKey, recordKey, values: ContentRecordValuesSchema, expectedRevision: recordRevision, expectedDefinitionRevision: definitionRevision, input: nativeInput },
                ["modelKey", "recordKey"], ["values", "expectedRevision", "expectedDefinitionRevision"], ["input"]) },
        { name: "cms_delete_record", domain: "cms", requiredScope: "platform:content:write", description: "按 expectedRevision 软归档自定义记录或内置文章。",
            inputSchema: schema({ modelKey, recordKey, expectedRevision: recordRevision, commandId: CONTENT_COMMAND_ID_SCHEMA }, ["modelKey", "recordKey", "expectedRevision"]) },
        { name: "cms_set_record_visibility", domain: "cms", requiredScope: "platform:content:write", description: "按 expectedRevision 设置记录可见性。",
            inputSchema: schema({ modelKey, recordKey, visible: { type: "boolean" }, expectedRevision: recordRevision }, ["modelKey", "recordKey", "visible", "expectedRevision"]) },
        { name: "cms_execute_record_action", domain: "cms", requiredAnyScopes: WRITE_SCOPES, description: "执行目标模型描述中声明的通用记录动作。",
            inputSchema: schema({ modelKey, recordKey, action: { type: "string" }, input: nativeInput }, ["modelKey", "recordKey", "action", "input"]) },
        { name: "cms_get_guidance", domain: "cms", requiredAnyScopes: READ_SCOPES, description: "获取指导作为 Agent 的指导。", inputSchema: schema({}) },
        { name: "deploy_get_setup_catalog", domain: "setup", requiredAnyScopes: setupReadScopes, description: "读取空实例也可发现的版本化 Provider/Driver setup 目录。", inputSchema: schema({}) },
        { name: "deploy_start_setup", domain: "setup", requiredScope: bootstrap, description: "按目录中的严格 resource union 启动一个可恢复的 setup flow。", inputSchema: schema({
            commandId: setupCommandId, flowVersion: { type: "integer", const: REPOSITORY_ONBOARDING_FLOW_VERSION }, catalogRevision, resource: setupResource,
        }, ["commandId", "flowVersion", "catalogRevision", "resource"]) },
        { name: "deploy_get_setup", domain: "setup", requiredScope: bootstrap, description: "按 flowId 或当前 actor + OAuth client 的 commandId 读取 setup 状态与登记回执。", inputSchema: {
            ...schema({ flowId: setupFlowId, commandId: setupCommandId }),
            oneOf: [{ required: ["flowId"], not: { required: ["commandId"] } }, { required: ["commandId"], not: { required: ["flowId"] } }],
        } },
        { name: "deploy_advance_setup", domain: "setup", requiredScope: bootstrap, description: "以 commandId 和 expectedRevision 推进锁定的 setup 阶段。", inputSchema: setupAdvanceInput },
        { name: "deploy_list_repository_connections", domain: "setup", requiredAnyScopes: setupReadScopes, description: "列出当前可见仓库连接的安全状态，不与支持目录混淆。", inputSchema: schema({}) },
        { name: "deploy_list_repository_namespaces", domain: "setup", requiredAnyScopes: setupReadScopes, description: "按连接有界列出当前身份可访问的统一 namespace。", inputSchema: schema({
            connectionId: setupFlowId, page: { type: "integer", minimum: 1, maximum: 1000 },
        }, ["connectionId"]) },
        { name: "deploy_discover_repositories", domain: "setup", requiredAnyScopes: setupReadScopes, description: "在显式 namespace 内有界发现远端仓库并返回安全 handoff。", inputSchema: schema({
            connectionId: setupFlowId, namespaceId, page: { type: "integer", minimum: 1, maximum: 1000 },
        }, ["connectionId", "namespaceId"]) },
        { name: "deploy_bind_repository", domain: "setup", requiredAnyScopes: [deployWrite, bootstrap], description: "唯一 deploy write 例外：复核远端身份后恢复或创建仓库绑定。", inputSchema: schema({
            commandId: setupCommandId, connectionId: setupFlowId, remoteId: remoteRepositoryId, expectedNamespaceId: namespaceId,
        }, ["commandId", "connectionId", "remoteId", "expectedNamespaceId"]) },
        { name: "deploy_get_repository_connection", domain: "setup", requiredAnyScopes: setupReadScopes, description: "读取一个仓库连接的安全状态、授权 namespace、操作员和引用仓库数量。", inputSchema: schema({
            connectionId: setupFlowId,
        }, ["connectionId"]) },
        { name: "deploy_manage_repository_connection", domain: "setup", requiredScope: bootstrap, description: "连接就绪后的受治理管理：update、probe、disable、enable、reauthorize 或 archive，按 commandId 幂等。", inputSchema: {
            ...schema({ commandId: setupCommandId, connectionId: setupFlowId,
                action: { type: "string", enum: ["update", "probe", "disable", "enable", "reauthorize", "archive"] },
                input: { type: "object", additionalProperties: false, properties: {
                    namespaces: { type: "array", minItems: 1, maxItems: 32, items: { type: "string", minLength: 1, maxLength: 255 } },
                    operatorIds: { type: "array", maxItems: 100, items: { type: "string", minLength: 1, maxLength: 64 } },
                } } }, ["commandId", "connectionId", "action"]),
            allOf: [{ if: { properties: { action: { const: "update" } }, required: ["action"] }, then: { required: ["input"] } },
                { if: { properties: { action: { enum: ["probe", "disable", "enable", "reauthorize", "archive"] } }, required: ["action"] }, then: { not: { required: ["input"] } } }],
        } },
        { name: "deploy_manage_repository", domain: "setup", requiredAnyScopes: [deployWrite, bootstrap], description: "托管仓库的就绪后管理：refresh、update（描述）、unbind 或 revoke-grant（指定 Target），按 commandId 幂等。", inputSchema: {
            ...schema({ commandId: setupCommandId, repositoryId,
                action: { type: "string", enum: ["refresh", "update", "unbind", "revoke-grant"] },
                input: { type: "object", additionalProperties: false, properties: { description: { type: "string", maxLength: 500 }, targetId } } },
            ["commandId", "repositoryId", "action"]),
            allOf: [{ if: { properties: { action: { enum: ["update", "revoke-grant"] } }, required: ["action"] }, then: { required: ["input"] } },
                { if: { properties: { action: { enum: ["refresh", "unbind"] } }, required: ["action"] }, then: { not: { required: ["input"] } } }],
        } },
        { name: "deploy_list_repositories", domain: "deployment", requiredScope: deployRead, description: "列出当前用户可操作的已绑定仓库。", inputSchema: schema({ releaseOnly: { type: "boolean" } }) },
        { name: "deploy_list_branches", domain: "deployment", requiredScope: deployRead, description: "按页列出一个可见仓库的分支。", inputSchema: schema({ repositoryId, page: { type: "integer", minimum: 1, maximum: 1000 } }, ["repositoryId"]) },
        { name: "deploy_list_targets", domain: "deployment", requiredScope: deployRead, description: "列出部署目标的安全状态和能力摘要。", inputSchema: schema({}) },
        { name: "deploy_list_applications", domain: "deployment", requiredScope: deployRead, description: "列出可部署应用的安全声明摘要。", inputSchema: schema({}) },
        { name: "deploy_list_deployments", domain: "deployment", requiredScope: deployRead, description: "按应用、环境和目标有界列出部署尝试。", inputSchema: schema({ appId, envName, targetId, limit: { type: "integer", minimum: 1, maximum: 50 } }) },
        { name: "deploy_get_deployment", domain: "deployment", requiredScope: deployRead, description: "按部署标识或当前用户的 commandId 精确查询一次部署。", inputSchema: {
            ...schema({ deploymentId, commandId }),
            oneOf: [
                { required: ["deploymentId"], not: { required: ["commandId"] } },
                { required: ["commandId"], not: { required: ["deploymentId"] } },
            ],
        } },
        { name: "deploy_get_application_status", domain: "deployment", requiredScope: deployRead, description: "读取应用各环境的最新尝试、最近健康版本和集成摘要。", inputSchema: schema({ appId, envName, targetId }, ["appId"]) },
        { name: "deploy_get_origin_preview", domain: "deployment", requiredScope: deployRead, description: "预览已登记应用在指定 Target 和环境中的有效源站域名。", inputSchema: schema({ appId, envName, targetId }, ["appId", "envName", "targetId"]) },
        { name: "deploy_get_approval_candidate", domain: "deployment", requiredScope: deployRead, description: "读取指定应用环境和目标的集成审批及 Portal 候选。", inputSchema: schema(runtimeInput, approvalScopeFields) },
        { name: "deploy_approve_integration", domain: "deployment", requiredScope: DEPLOY_APPROVAL_SCOPE, description: "显式批准当前健康部署的集成域名。", inputSchema: schema({
            ...approvalRelease, expectedManifestDigest: manifestDigest,
        }, [...approvalReleaseFields, "expectedManifestDigest"]) },
        { name: "deploy_approve_application", domain: "deployment", requiredScope: DEPLOY_APPROVAL_SCOPE, description: "显式批准当前运行声明、Portal 路由及指定服务授权。", inputSchema: schema({
            ...approvalRelease, serviceId: resourceId, expectedServiceRevision: approvalRevision, expectedSourceRevision: approvalRevision,
            expectedFingerprint: manifestDigest, grants: { type: "array", uniqueItems: true, maxItems: GRANT_CODES.length, items: { enum: GRANT_CODES } },
        }, [...approvalReleaseFields, "serviceId", "expectedServiceRevision", "expectedSourceRevision", "expectedFingerprint", "grants"]) },
        { name: "deploy_preview_application", domain: "deployment", requiredScope: deployWrite, description: "读取并校验仓库分支上的应用声明安全摘要。", inputSchema: schema({ repositoryId, branch }, ["repositoryId", "branch"]) },
        { name: "deploy_register_application", domain: "deployment", requiredScope: deployWrite, description: "按预览确认的完整提交 SHA 注册应用。", inputSchema: schema({ repositoryId, branch, expectedCommitSha: commitSha }, ["repositoryId", "branch", "expectedCommitSha"]) },
        { name: "deploy_sync_application", domain: "deployment", requiredScope: deployWrite, description: "按绑定分支及确认的完整 SHA 同步已注册的应用声明。", inputSchema: schema({ appId, expectedCommitSha: commitSha, expectedManifestDigest: manifestDigest }, ["appId", "expectedCommitSha", "expectedManifestDigest"]) },
        { name: "deploy_get_environment_configuration", domain: "deployment", requiredScope: deployRead, description: "读取应用环境声明的非秘密配置、来源及版本。", inputSchema: schema({ appId, envName }, ["appId", "envName"]) },
        { name: "deploy_update_environment_configuration", domain: "deployment", requiredScope: deployWrite, description: "按声明与配置版本合并应用环境的非秘密配置。", inputSchema: schema({
            appId, envName, manifestDigest, expectedConfigRevision: manifestDigest,
            overrides: { type: "object", minProperties: 1, maxProperties: 100, propertyNames: { pattern: "^[A-Za-z_][A-Za-z0-9_]{0,63}$" },
                additionalProperties: { type: "string", maxLength: 8192 } },
        }, ["appId", "envName", "manifestDigest", "expectedConfigRevision", "overrides"]) },
        { name: "deploy_start_application_secret_enrollment", domain: "deployment", requiredScope: deployWrite, description: "为已声明密钥键发起一次性 Admin 浏览器登记。", inputSchema: schema({
            appId, envName, key: { type: "string", pattern: "^[A-Za-z_][A-Za-z0-9_]{0,63}$" },
        }, ["appId", "envName", "key"]) },
        { name: "deploy_get_application_secret_enrollment", domain: "deployment", requiredScope: deployRead, description: "读取当前发起人的应用密钥登记状态。", inputSchema: schema({
            enrollmentId: { ...commandId, description: "应用密钥登记回执标识" },
        }, ["enrollmentId"]) },
        { name: "deploy_grant_repository_target", domain: "deployment", requiredScope: deployWrite, description: "为仓库与 active Target 建立只读拉取授权。", inputSchema: schema({ repositoryId, targetId }, ["repositoryId", "targetId"]) },
        { name: "deploy_trigger_deployment", domain: "deployment", requiredScope: deployWrite, description: "提交可恢复的一次异步部署，不等待构建完成。", inputSchema: schema({ commandId, appId, envName, targetId, manifestDigest, expectedCommitSha: commitSha, confirmVolumesRemoved: { type: "boolean" } }, ["commandId", "appId", "envName", "targetId", "manifestDigest"]) },
        { name: "deploy_start_application", domain: "deployment", requiredScope: deployWrite, description: "启动精确匹配的已有应用实例，不创建部署。", inputSchema: schema(runtimeInput, ["appId", "envName", "targetId"]) },
        { name: "deploy_stop_application", domain: "deployment", requiredScope: deployWrite, description: "停止精确匹配的已有应用实例，不删除路由或授权。", inputSchema: schema(runtimeInput, ["appId", "envName", "targetId"]) },
        { name: "deploy_restart_application", domain: "deployment", requiredScope: deployWrite, description: "重启精确匹配的已有应用实例，不触发重新部署。", inputSchema: schema(runtimeInput, ["appId", "envName", "targetId"]) },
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
        try { assertContentContract(tool.inputSchema, params); }
        catch (error) {
            if (tool.domain === "setup") throw new OnboardingError("SETUP_INPUT_INVALID");
            throw error;
        }
    }
}
