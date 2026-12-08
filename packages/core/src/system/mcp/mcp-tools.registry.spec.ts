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
        it("注册 14 个工具", () => {
            expect(registry.tools.length).toBe(14);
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

        it("空 scopes 返回空数组", () => {
            const tools = registry.filterByScopes([]);
            expect(tools.length).toBe(0);
        });
    });
});
