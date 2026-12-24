import { CONTENT_SCOPES, MCP_SCOPES, SITE_SCOPES } from "../oauth/oauth.service";
import { assertBuiltInAccess, BUILTIN_CONTENT_MODELS, builtInModel, builtInModelsFor, unsupportedCapability } from "./content-provider.registry";
import { McpToolsRegistry } from "./mcp-tools.registry";

const contentReader = { perms: ["platform:content:read"] };
const documentWriter = { perms: ["platform:document:write"] };

describe("built-in content provider registry", () => {
    it("declares unique built-in models with native schemas and actions", () => {
        expect(BUILTIN_CONTENT_MODELS.map(model => model.modelKey)).toEqual(["builtin.blog.category", "builtin.blog.article", "builtin.site.config", "builtin.site.navigation"]);
        expect(new Set(BUILTIN_CONTENT_MODELS.map(model => model.modelKey)).size).toBe(4);
        for (const model of BUILTIN_CONTENT_MODELS) {
            expect(model.source).toBe("builtin");
            expect(model.listInputSchema.type).toBe("object");
            expect(Object.keys(model)).not.toContain("definitionRevision");
        }
        expect(builtInModel("builtin.blog.article")?.actions.publish.inputSchema.required).toEqual(["commandId", "expectedRevision", "versionId"]);
        expect(builtInModel("builtin.site.config")?.recordKey.singleton).toBe("_singleton");
        expect(builtInModel("managed.unknown")).toBeUndefined();
        expect(() => unsupportedCapability("builtin.site.config", "create")).toThrow(expect.objectContaining({ response: expect.objectContaining({ failureCode: "CONTENT_CAPABILITY_UNSUPPORTED" }) }));
    });

    it("filters provider discovery by both current scopes and current permissions", () => {
        expect(builtInModelsFor(["platform:content:read"], contentReader).map(model => model.modelKey)).toEqual(["builtin.blog.category", "builtin.blog.article"]);
        expect(builtInModelsFor(["platform:site:read"], { perms: ["platform:document:read"] }).map(model => model.modelKey)).toEqual(["builtin.site.config", "builtin.site.navigation"]);
        expect(builtInModelsFor(["platform:content:read"], { perms: [] })).toEqual([]);
        expect(builtInModelsFor([...MCP_SCOPES], { perms: ["*"] })).toHaveLength(4);
    });

    it("distinguishes missing scope from missing current business permission", () => {
        const site = builtInModel("builtin.site.config")!;
        expect(() => assertBuiltInAccess(site, true, ["platform:site:write"], documentWriter)).not.toThrow();
        expect(() => assertBuiltInAccess(site, true, ["platform:site:write"], { perms: [] })).toThrow(expect.objectContaining({ status: 403 }));
        expect(() => assertBuiltInAccess(site, true, [], { perms: ["*"] })).toThrow("insufficient_scope");
    });
});

describe("generic MCP tool contracts", () => {
    const registry = new McpToolsRegistry();
    const create = registry.findByName("cms_create_record")!;
    const update = registry.findByName("cms_update_record")!;
    const custom = { modelKey: "articles", recordKey: "first", values: { shared: {}, localized: {} }, expectedDefinitionRevision: 1 };
    const native = { modelKey: "builtin.blog.article", input: { commandId: "0b0c6cf2-5f62-4d4b-a30d-6c4f26ee16d1", title: "Title", content: "<p>Body</p>", categoryId: 1 } };

    it("registers fourteen CMS tools with any-scope discovery and the guidance contract", () => {
        const cmsTools = registry.tools.filter(tool => tool.name.startsWith("cms_"));
        expect(cmsTools).toHaveLength(14);
        expect(new Set(cmsTools.map(tool => tool.name)).size).toBe(14);
        expect(registry.filterByScopes([...CONTENT_SCOPES, ...SITE_SCOPES])).toHaveLength(14);
        expect(registry.findByName("cms_get_guidance")?.description).toBe("获取指导作为 Agent 的指导。");
        expect(registry.filterByScopes([...MCP_SCOPES]).filter(tool => tool.domain !== "setup")).toHaveLength(42);
        expect(registry.filterByScopes(["platform:content:read"]).map(tool => tool.name)).toEqual([
            "cms_list_models", "cms_get_model", "cms_list_records", "cms_get_record", "cms_get_guidance",
        ]);
        expect(registry.filterByScopes(["platform:site:write"]).map(tool => tool.name)).toEqual([
            "cms_create_record", "cms_update_record", "cms_execute_record_action",
        ]);
        expect(CONTENT_SCOPES).toHaveLength(4);
        expect(SITE_SCOPES).toHaveLength(2);
    });

    it("preserves the managed create/update requirements and accepts native input", () => {
        expect(() => registry.validateToolInput(create, custom)).not.toThrow();
        expect(() => registry.validateToolInput(create, native)).not.toThrow();
        expect(() => registry.validateToolInput(create, { modelKey: "articles", recordKey: "first", expectedDefinitionRevision: 1 })).toThrow();
        expect(() => registry.validateToolInput(create, { ...custom, input: {} })).toThrow();
        expect(() => registry.validateToolInput(create, { ...native, values: { shared: {}, localized: {} } })).toThrow();
        expect(() => registry.validateToolInput(update, { ...custom, expectedRevision: 1 })).not.toThrow();
        expect(() => registry.validateToolInput(update, { modelKey: "builtin.blog.article", recordKey: "1", input: { commandId: "0b0c6cf2-5f62-4d4b-a30d-6c4f26ee16d1", expectedRevision: 1 } })).not.toThrow();
    });

    it("declares generic action and built-in archive inputs", () => {
        const action = registry.findByName("cms_execute_record_action")!;
        expect(() => registry.validateToolInput(action, { modelKey: "builtin.blog.article", recordKey: "1", action: "publish", input: {} })).not.toThrow();
        const remove = registry.findByName("cms_delete_record")!;
        expect(() => registry.validateToolInput(remove, { modelKey: "builtin.blog.article", recordKey: "1", expectedRevision: 1, commandId: "0b0c6cf2-5f62-4d4b-a30d-6c4f26ee16d1" })).not.toThrow();
        expect(() => registry.validateToolInput(remove, { modelKey: "builtin.blog.article", recordKey: "1", expectedRevision: 1, commandId: "not-uuid" })).toThrow();
    });
});
