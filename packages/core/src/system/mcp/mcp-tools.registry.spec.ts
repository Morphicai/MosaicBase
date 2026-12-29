import { Test, TestingModule } from "@nestjs/testing";
import { McpToolsRegistry } from "./mcp-tools.registry";

describe("McpToolsRegistry", () => {
    let registry: McpToolsRegistry;

    beforeEach(async () => {
        const module: TestingModule = await Test.createTestingModule({
            providers: [McpToolsRegistry],
        }).compile();

        registry = module.get<McpToolsRegistry>(McpToolsRegistry);
    });

    describe("工具注册", () => {
        it("注册 14 个 CMS 工具、34 个部署工具、5 个认证工具和 18 个服务治理工具", () => {
            expect(registry.tools).toHaveLength(71);
            expect(new Set(registry.tools.map(tool => tool.name)).size).toBe(71);
            expect(registry.tools.filter(tool => tool.domain === "cms")).toHaveLength(14);
            expect(registry.tools.filter(tool => tool.domain === "auth").map(tool => tool.name)).toEqual([
                "auth_list_setup", "auth_register_source", "auth_probe_source", "auth_create_client_realm", "auth_set_method_publication",
            ]);
            expect(registry.filterByScopes(["platform:auth:read"]).filter(tool => tool.domain === "auth").map(tool => tool.name)).toEqual(["auth_list_setup"]);
            expect(registry.filterByScopes(["platform:auth:write"]).filter(tool => tool.domain === "auth")).toHaveLength(5);
            expect(registry.tools.filter(tool => tool.domain === "service").map(tool => tool.name)).toEqual([
                "service_list", "service_list_applications", "service_get_application", "service_upsert_manual",
                "service_remove_manual", "service_register_application", "service_approve_application",
                "service_set_application_enabled", "service_remove_application", "service_revoke_esmapp",
                "portal_domain_list", "portal_domain_history", "portal_domain_preview", "portal_domain_publish",
                "portal_domain_approve_request", "portal_domain_disable", "portal_domain_rollback", "portal_domain_set_identity",
            ]);
            expect(registry.filterByScopes(["platform:service:read"]).filter(tool => tool.domain === "service").map(tool => tool.name)).toEqual([
                "service_list", "service_list_applications", "service_get_application", "portal_domain_list", "portal_domain_history",
            ]);
            expect(registry.filterByScopes(["platform:service:write"]).filter(tool => tool.domain === "service")).toHaveLength(16);
            expect(registry.filterByScopes(["platform:service:admin"]).filter(tool => tool.domain === "service").map(tool => tool.name)).toEqual([
                "service_revoke_esmapp", "portal_domain_set_identity",
            ]);
            expect(registry.tools.filter(tool => tool.domain === "setup").map(tool => tool.name)).toEqual([
                "deploy_get_setup_catalog", "deploy_start_setup", "deploy_get_setup", "deploy_advance_setup",
                "deploy_list_repository_connections", "deploy_list_repository_namespaces", "deploy_discover_repositories", "deploy_bind_repository",
                "deploy_get_repository_connection", "deploy_manage_repository_connection", "deploy_manage_repository",
            ]);
            expect(registry.tools.filter(tool => tool.domain === "deployment").map(tool => tool.name)).toEqual([
                "deploy_list_repositories", "deploy_list_branches", "deploy_list_targets", "deploy_list_applications",
                "deploy_list_deployments", "deploy_get_deployment", "deploy_get_application_status", "deploy_get_origin_preview",
                "deploy_get_approval_candidate", "deploy_approve_integration", "deploy_approve_application",
                "deploy_preview_application", "deploy_register_application", "deploy_sync_application", "deploy_get_environment_configuration", "deploy_update_environment_configuration", "deploy_start_application_secret_enrollment", "deploy_get_application_secret_enrollment", "deploy_grant_repository_target",
                "deploy_trigger_deployment", "deploy_start_application", "deploy_stop_application", "deploy_restart_application",
            ]);
        });

        it("accepts either a supplier method or the existing built-in password binding", () => {
            const tool = registry.findByName("auth_set_method_publication")!;
            const command = { realmKey: "default-client", action: "enable", expectedRevision: 0,
                commandId: "b590c9be-e218-4760-8dd8-a58835e33c15" };
            const supplier = { sourceKey: "test-source", methodKey: "azure" };
            const builtIn = { connectionKey: "username-password" };
            expect(() => registry.validateToolInput(tool, { ...command, ...supplier })).not.toThrow();
            expect(() => registry.validateToolInput(tool, { ...command, ...builtIn })).not.toThrow();
            expect(() => registry.validateToolInput(tool, { ...command, ...supplier, ...builtIn })).toThrow();
            expect(() => registry.validateToolInput(tool, command)).toThrow();
        });

        it("每个工具声明 requiredScope 或 requiredAnyScopes", () => {
            registry.tools.forEach(tool => {
                const scopes = tool.requiredScope ? [tool.requiredScope] : tool.requiredAnyScopes;
                expect(scopes?.length).toBeGreaterThan(0);
                scopes?.forEach(scope => expect(scope).toMatch(/^platform:/));
            });
        });

        it("每个工具有 description 和 inputSchema", () => {
            registry.tools.forEach(tool => {
                expect(tool.description).toBeDefined();
                expect(tool.inputSchema).toBeDefined();
            });
        });
    });

    describe("契约执行", () => {
        it("在读写前拒绝缺失 revision、错误类型和非法分页 state", () => {
            const update = registry.findByName("cms_update_record")!;
            expect(() => registry.validateToolInput(update, {
                modelKey: "articles", recordKey: "hello", values: { shared: {}, localized: {} }, expectedDefinitionRevision: 1,
            })).toThrow("输入契约校验失败");
            const list = registry.findByName("cms_list_records")!;
            expect(() => registry.validateToolInput(list, { modelKey: "articles", state: "active" })).toThrow("输入契约校验失败");
            expect(() => registry.validateToolInput(list, { modelKey: "articles", limit: 1.5 })).toThrow("输入契约校验失败");
            expect(() => registry.validateToolInput(list, { modelKey: "articles", state: "visible", limit: 20 })).not.toThrow();
        });

        it("在业务调用前拒绝部署工具的未知字段和非法标识", () => {
            const repositoryId = "123e4567-e89b-42d3-a456-426614174000";
            const commandId = "123e4567-e89b-42d3-a456-426614174001";
            const manifestDigest = "a".repeat(64);
            const valid = {
                deploy_list_repositories: { releaseOnly: true },
                deploy_list_branches: { repositoryId, page: 1 },
                deploy_list_targets: {}, deploy_list_applications: {},
                deploy_list_deployments: { appId: "1", envName: "prod", targetId: "2", limit: 50 },
                deploy_get_deployment: { commandId },
                deploy_get_application_status: { appId: "1", envName: "prod", targetId: "2" },
                deploy_get_origin_preview: { appId: "1", envName: "prod", targetId: "2" },
                deploy_get_approval_candidate: { appId: "1", envName: "prod", targetId: "2" },
                deploy_approve_integration: { appId: "1", envName: "prod", targetId: "2", deploymentId: "3", expectedManifestDigest: manifestDigest },
                deploy_approve_application: { appId: "1", envName: "prod", targetId: "2", deploymentId: "3", serviceId: "4",
                    expectedServiceRevision: 1, expectedSourceRevision: 2, expectedFingerprint: manifestDigest, grants: [] },
                deploy_preview_application: { repositoryId, branch: "release/main" },
                deploy_register_application: { repositoryId, branch: "main", expectedCommitSha: "b".repeat(40) },
                deploy_sync_application: { appId: "1", expectedCommitSha: "b".repeat(40), expectedManifestDigest: manifestDigest },
                deploy_get_environment_configuration: { appId: "1", envName: "prod" },
                deploy_update_environment_configuration: { appId: "1", envName: "prod", manifestDigest, expectedConfigRevision: manifestDigest, overrides: { PAGE_SIZE: "50" } },
                deploy_start_application_secret_enrollment: { appId: "1", envName: "prod", key: "DATABASE_URL" },
                deploy_get_application_secret_enrollment: { enrollmentId: commandId },
                deploy_grant_repository_target: { repositoryId, targetId: "2" },
                deploy_trigger_deployment: { commandId, appId: "1", envName: "prod", targetId: "2", manifestDigest },
                deploy_start_application: { appId: "1", envName: "prod", targetId: "2" },
                deploy_stop_application: { appId: "1", envName: "prod", targetId: "2" },
                deploy_restart_application: { appId: "1", envName: "prod", targetId: "2" },
            };
            for (const [name, input] of Object.entries(valid)) {
                const tool = registry.findByName(name)!;
                expect(() => registry.validateToolInput(tool, input)).not.toThrow();
                expect(() => registry.validateToolInput(tool, { ...input, unexpected: true })).toThrow("输入契约校验失败");
            }
            const invalid = (name: string, input: Record<string, unknown>) =>
                expect(() => registry.validateToolInput(registry.findByName(name)!, input)).toThrow("输入契约校验失败");
            invalid("deploy_list_branches", { repositoryId: "not-a-uuid" });
            invalid("deploy_list_branches", { repositoryId, page: 0 });
            invalid("deploy_preview_application", { repositoryId, branch: "bad branch" });
            invalid("deploy_register_application", { repositoryId, branch: "main", expectedCommitSha: "abc123" });
            invalid("deploy_trigger_deployment", { commandId: "not-a-uuid", appId: "1", envName: "prod", targetId: "2", manifestDigest });
            invalid("deploy_trigger_deployment", { commandId: commandId.toUpperCase(), appId: "1", envName: "prod", targetId: "2", manifestDigest });
            invalid("deploy_trigger_deployment", { commandId, appId: "1", envName: "Prod", targetId: "2", manifestDigest });
            invalid("deploy_get_application_status", { appId: "1", envName: "prod name" });
            invalid("deploy_trigger_deployment", { commandId, appId: "1", envName: "prod", targetId: "2", manifestDigest: "ABC" });
            invalid("deploy_list_deployments", { limit: 0 });
            invalid("deploy_list_deployments", { limit: 51 });
            invalid("deploy_list_deployments", { limit: 1.5 });
            invalid("deploy_get_deployment", {});
            invalid("deploy_get_deployment", { deploymentId: "1", commandId });
        });

        it("验证 setup 资源、查询和动作的封闭输入契约", () => {
            const flowId = "123e4567-e89b-42d3-a456-426614174000";
            const commandId = "123e4567-e89b-42d3-a456-426614174001";
            const validate = (name: string, input: Record<string, unknown>) =>
                registry.validateToolInput(registry.findByName(name)!, input);
            const options = { name: "my-forge", baseUrl: "https://forge.example.com", operatorIds: [] };
            const resource = { provider: "gitea", strategy: "access-token", options };
            const start = { commandId, flowVersion: 1, catalogRevision: "a".repeat(64), resource };
            expect(() => validate("deploy_start_setup", start)).not.toThrow();
            expect(() => validate("deploy_start_setup", { ...start, resource: { ...resource, provider: "github" } })).toThrow();
            expect(() => validate("deploy_start_setup", { ...start, resource: { ...resource, options: { ...options, token: "test-only" } } })).toThrow();
            expect(() => validate("deploy_get_setup", { flowId })).not.toThrow();
            expect(() => validate("deploy_get_setup", { commandId })).not.toThrow();
            expect(() => validate("deploy_get_setup", {})).toThrow();
            expect(() => validate("deploy_get_setup", { flowId, commandId })).toThrow();
            const advance = { flowId, commandId, expectedRevision: 2 };
            const input = { namespaces: [{ path: "my-team", kind: "group" }] };
            expect(() => validate("deploy_advance_setup", { ...advance, action: "configure", input })).not.toThrow();
            expect(() => validate("deploy_advance_setup", { ...advance, action: "verify", input })).toThrow();
            expect(() => validate("deploy_advance_setup", { ...advance, action: "configure", input: { namespaces: [{ id: "7" }] } }))
                .toThrow("SETUP_INPUT_INVALID");
            expect(() => validate("deploy_advance_setup", { ...advance, action: "credential-stored" })).toThrow();
            expect(() => validate("deploy_advance_setup", { ...advance, action: "unknown" })).toThrow();
            expect(() => validate("deploy_advance_setup", { ...advance, action: "verify", input: { token: "test-only" } })).toThrow();
            expect(() => validate("deploy_advance_setup", { ...advance, action: "configure", input: { namespaces: [{ kind: "group" }] } })).toThrow();
            expect(() => validate("deploy_bind_repository", { commandId, connectionId: flowId, remoteId: "7", expectedNamespaceId: "9" })).not.toThrow();
            expect(() => validate("deploy_bind_repository", { commandId, connectionId: flowId, remoteId: "7" })).toThrow();
        });

        it("接受共享模型定义中的 menu 和 listColumns，并拒绝未知字段", () => {
            const create = registry.findByName("cms_create_model")!;
            const input = {
                kind: "multiple", modelKey: "articles", label: { "zh-CN": "文章" },
                menu: { group: "general", showInSidebar: true }, listColumns: ["title"],
                fields: [{ key: "title", type: "text", label: { "zh-CN": "标题" } }],
            };
            expect(() => registry.validateToolInput(create, input)).not.toThrow();
            expect(() => registry.validateToolInput(create, { ...input, unexpected: true })).toThrow("输入契约校验失败");
        });
    });

    describe("scopes 过滤", () => {
        it("platform:content:read 过滤出 4 个内容读取工具和指导工具", () => {
            const tools = registry.filterByScopes(["platform:content:read"]);
            expect(tools.length).toBe(5);
            expect(tools.map(t => t.name)).toEqual([
                "cms_list_models", "cms_get_model", "cms_list_records", "cms_get_record", "cms_get_guidance",
            ]);
        });

        it("platform:content:write 过滤出原 4 个写入工具和通用动作", () => {
            const tools = registry.filterByScopes(["platform:content:write"]);
            expect(tools.length).toBe(5);
            expect(tools.map(t => t.name)).toEqual([
                "cms_create_record", "cms_update_record", "cms_delete_record", "cms_set_record_visibility", "cms_execute_record_action",
            ]);
        });

        it("platform:content-model:define 过滤出 2 个定义工具", () => {
            const tools = registry.filterByScopes(["platform:content-model:define"]);
            expect(tools.length).toBe(2);
            expect(tools.map(t => t.name)).toEqual([
                "cms_create_model", "cms_replace_candidate",
            ]);
        });

        it("platform:content-model:activate 过滤出 2 个激活工具", () => {
            const tools = registry.filterByScopes(["platform:content-model:activate"]);
            expect(tools.length).toBe(2);
            expect(tools.map(t => t.name)).toEqual([
                "cms_activate_model", "cms_deactivate_model",
            ]);
        });

        it("按部署读、写和 bootstrap scopes 分别发现相应工具", () => {
            const read = registry.filterByScopes(["platform:deploy:read"]);
            const write = registry.filterByScopes(["platform:deploy:write"]);
            const bootstrap = registry.filterByScopes(["platform:deploy:bootstrap"]);
            expect(registry.filterByScopes(["platform:deploy:approve"]).map(tool => tool.name))
                .toEqual(["deploy_approve_integration", "deploy_approve_application"]);
            expect(read.map(tool => tool.name)).toEqual([
                "deploy_get_setup_catalog", "deploy_list_repository_connections", "deploy_list_repository_namespaces", "deploy_discover_repositories",
                "deploy_get_repository_connection", "deploy_list_repositories", "deploy_list_branches", "deploy_list_targets", "deploy_list_applications",
                "deploy_list_deployments", "deploy_get_deployment", "deploy_get_application_status", "deploy_get_origin_preview", "deploy_get_approval_candidate", "deploy_get_environment_configuration", "deploy_get_application_secret_enrollment",
            ]);
            expect(write.map(tool => tool.name)).toEqual([
                "deploy_bind_repository", "deploy_manage_repository", "deploy_preview_application", "deploy_register_application", "deploy_sync_application", "deploy_update_environment_configuration", "deploy_start_application_secret_enrollment", "deploy_grant_repository_target",
                "deploy_trigger_deployment", "deploy_start_application", "deploy_stop_application", "deploy_restart_application",
            ]);
            expect(bootstrap).toEqual(registry.tools.filter(tool => tool.domain === "setup"));
            expect(read.some(tool => write.includes(tool))).toBe(false);
        });

        it("空 scopes 返回空数组", () => {
            const tools = registry.filterByScopes([]);
            expect(tools.length).toBe(0);
        });
    });
});
