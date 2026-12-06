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
        it("注册 12 个工具", () => {
            expect(registry.tools.length).toBe(12);
        });

        it("每个工具有 requiredScope", () => {
            registry.tools.forEach(tool => {
                expect(tool.requiredScope).toBeDefined();
                expect(tool.requiredScope).toMatch(/^platform:/);
            });
        });

        it("每个工具有 description 和 inputSchema", () => {
            registry.tools.forEach(tool => {
                expect(tool.description).toBeDefined();
                expect(tool.inputSchema).toBeDefined();
            });
        });
    });

    describe("scopes 过滤", () => {
        it("platform:content:read 过滤出 4 个读取工具", () => {
            const tools = registry.filterByScopes(["platform:content:read"]);
            expect(tools.length).toBe(4);
            expect(tools.map(t => t.name)).toEqual([
                "cms_list_models", "cms_get_model", "cms_list_records", "cms_get_record",
            ]);
        });

        it("platform:content:write 过滤出 4 个写入工具", () => {
            const tools = registry.filterByScopes(["platform:content:write"]);
            expect(tools.length).toBe(4);
            expect(tools.map(t => t.name)).toEqual([
                "cms_create_record", "cms_update_record", "cms_delete_record", "cms_set_record_visibility",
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
