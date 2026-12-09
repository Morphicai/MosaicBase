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
        it("注册 14 个 CMS 工具和 14 个部署工具", () => {
            expect(registry.tools.length).toBe(28);
            expect(registry.tools.filter(tool => tool.name.startsWith("deploy_")).map(tool => tool.name)).toEqual([
                "deploy_list_repositories", "deploy_list_branches", "deploy_list_targets", "deploy_list_applications",
                "deploy_list_deployments", "deploy_get_deployment", "deploy_get_application_status",
                "deploy_preview_application", "deploy_register_application", "deploy_grant_repository_target",
                "deploy_trigger_deployment", "deploy_start_application", "deploy_stop_application", "deploy_restart_application",
            ]);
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
                deploy_preview_application: { repositoryId, branch: "release/main" },
                deploy_register_application: { repositoryId, branch: "main", expectedCommitSha: "b".repeat(40) },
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

        it("部署 read/write 各发现 7 个工具且互不隐含", () => {
            const read = registry.filterByScopes(["platform:deploy:read"]);
            const write = registry.filterByScopes(["platform:deploy:write"]);
            expect(read.map(tool => tool.name)).toEqual([
                "deploy_list_repositories", "deploy_list_branches", "deploy_list_targets", "deploy_list_applications",
                "deploy_list_deployments", "deploy_get_deployment", "deploy_get_application_status",
            ]);
            expect(write.map(tool => tool.name)).toEqual([
                "deploy_preview_application", "deploy_register_application", "deploy_grant_repository_target",
                "deploy_trigger_deployment", "deploy_start_application", "deploy_stop_application", "deploy_restart_application",
            ]);
            expect(read.some(tool => write.includes(tool))).toBe(false);
        });

        it("空 scopes 返回空数组", () => {
            const tools = registry.filterByScopes([]);
            expect(tools.length).toBe(0);
        });
    });
});
