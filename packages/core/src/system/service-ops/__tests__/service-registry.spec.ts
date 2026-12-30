/**
 * 服务目录单测:钉住校验规则(URL 协议/用户信息段/字段联动/slug)、
 * 三个消费视图的过滤语义、事件旁路(发失败不影响登记)。
 * mock 形状 = op_sys_service_registry 专表实体行(平铺字段)。
 */
import { BadRequestException, NotFoundException } from "@nestjs/common";
import { ServiceRegistryService } from "../service-registry.service";

const rows = [
    { key: "api", sortOrder: 0, name: "API", baseUrl: "http://a/api", toolsPath: "/system/agent/tools" },
    {
        key: "app",
        sortOrder: 10,
        name: "APP",
        baseUrl: "http://b",
        entryType: "embed",
        embedUrl: "http://b/admin",
        permCode: "platform:service:read",
    },
    {
        key: "off",
        sortOrder: 20,
        name: "OFF",
        baseUrl: "http://c",
        enabled: false,
        toolsPath: "/t",
        entryType: "embed",
        embedUrl: "http://c/x",
    },
];

// find/findOne 都按 where 等值条件在内存行里查,与真实 repo 行为对齐——
// find 忽略 where 会让"查子节点"这类调用拿到全表,测试就测不出真实行为
const matches = (row: any, where: any) => !where || Object.entries(where).every(([k, v]) => row[k] === v);
const mkRepo = (input: any[] = rows) => {
    const r = input.map((value,index)=>({id:index+1,configurationRevision:1,...value}));
    const captured = new Map(r.map(value=>[value.key,{expectedServiceId:value.id,expectedRevision:value.configurationRevision}]));
    const mutation=jest.fn();
    return {
    baseline: (key:string)=>captured.get(key) || {expectedRevision:0},
    mutation,
    find: jest.fn().mockImplementation(async (opts?: any) => r.filter((row) => matches(row, opts?.where))),
    findOne: jest
        .fn()
        .mockImplementation(
            async ({ where }: any) =>
                r.find((row) => Object.entries(where).every(([k, v]) => (row as any)[k] === v)) ?? null,
        ),
    save: jest.fn().mockImplementation(async (x) => {mutation(x);return x;}),
    insert: jest.fn().mockImplementation(async value=>{const row={id:r.length+1,...value};r.push(row);mutation(row);return {identifiers:[{id:row.id}]};}),
    update: jest.fn().mockImplementation(async (where,patch)=>{const row=r.find(value=>matches(value,where));if(!row)return {affected:0};Object.assign(row,patch);mutation({...row});return {affected:1};}),
    delete: jest.fn().mockImplementation(async where=>{const index=r.findIndex(value=>matches(value,where));if(index<0)return {affected:0};r.splice(index,1);return {affected:1};}),
    create: jest.fn().mockImplementation((x) => x),
    remove: jest.fn(),
};};
const mkEvents = () => ({ emit: jest.fn().mockResolvedValue({ id: 1 }) });
const svc = (repo: any = mkRepo(), events: any = mkEvents()) => new ServiceRegistryService(repo, events);

describe("ServiceRegistryService 校验", () => {
    const ok = { name: "X", baseUrl: "http://x:1/api" };

    it("requires explicit service grants for content management even for first-party applications", async () => {
        const service = svc(mkRepo([]));
        const grants = ["content-model:define", "content-record:read", "content-record:write"];
        await service.upsert("default-grants", { ...ok, trustLevel: "first-party" }, "admin", { expectedRevision: 0 });
        const defaults = (await service.getByKey("default-grants"))?.grants;
        expect(defaults).toContain("cache:read");
        for (const grant of grants) expect(defaults).not.toContain(grant);

        await service.upsert("explicit-grants", { ...ok, trustLevel: "first-party", grants }, "admin", { expectedRevision: 0 });
        expect((await service.getByKey("explicit-grants"))?.grants).toEqual(grants);
    });

    it("key 需为小写 slug", async () => {
        await expect(svc().upsert("Bad Key", ok, "admin", { expectedRevision: 0 })).rejects.toThrow(BadRequestException);
    });

    it("baseUrl/embedUrl 仅 http(s),禁用户信息段", async () => {
        const s = svc();
        await expect(s.upsert("a", { name: "X", baseUrl: "file:///etc" }, "u", { expectedRevision: 0 })).rejects.toThrow(BadRequestException);
        await expect(s.upsert("a", { name: "X", baseUrl: "http://root:pw@x" }, "u", { expectedRevision: 0 })).rejects.toThrow(
            BadRequestException,
        );
        await expect(s.upsert("a", { ...ok, entryType: "embed", embedUrl: "gopher://x" }, "u", { expectedRevision: 0 })).rejects.toThrow(
            BadRequestException,
        );
    });

    it("entryType=embed 时 embedUrl 必填;path 字段需以 / 开头", async () => {
        const s = svc();
        await expect(s.upsert("a", { ...ok, entryType: "embed" }, "u", { expectedRevision: 0 })).rejects.toThrow(BadRequestException);
        await expect(s.upsert("a", { ...ok, toolsPath: "system/x" }, "u", { expectedRevision: 0 })).rejects.toThrow(BadRequestException);
    });

    it("permCode 必须是具体三段权限码", async () => {
        const s = svc();
        await expect(s.upsert("a", { ...ok, permCode: "PartnerManagement" }, "u", { expectedRevision: 0 })).rejects.toThrow(/具体三段权限码/);
        await expect(s.upsert("a", { ...ok, permCode: "partner-service:partner:read" }, "u", { expectedRevision: 0 })).resolves.toHaveProperty("configurationRevision");
    });

    it("拒绝统一后的 8 项平台保留 scope", async () => {
        const s = svc(mkRepo([]));
        for (const scope of ["site-oidc", "metrics-lite", "login", "register", "captcha", "update", "m", "oss"]) {
            await expect(s.upsert("svc-" + scope, { ...ok, scope }, "admin", { expectedRevision: 0 })).rejects.toThrow(BadRequestException);
        }
    });

    it("主域渲染器保留资源仅允许 mapped-only zone,且禁止省略 pathPattern 升级为 primary", async () => {
        const repo = mkRepo([]);
        const s = svc(repo);
        await expect(
            s.upsert("primary-next", { ...ok, entryType: "zone", pathPattern: "/_next/static/*" }, "admin", { expectedRevision: 0 }),
        ).rejects.toThrow(/mapped-only/);
        await expect(
            s.upsert("primary-icon", { ...ok, entryType: "zone", pathPattern: "/favicon.ico" }, "admin", { expectedRevision: 0 }),
        ).rejects.toThrow(/mapped-only/);

        const created = await s.upsert(
            "mapped-next",
            { ...ok, entryType: "zone", pathPattern: "/_next/static/*", portalVisibility: "mapped-only" },
            "admin",
            { expectedRevision: 0 },
        );
        await s.upsert(
            "mapped-icon",
            { ...ok, entryType: "zone", pathPattern: "/favicon.ico", portalVisibility: "mapped-only" },
            "admin",
            { expectedRevision: 0 },
        );

        const partial = await s.upsert(
            "mapped-next",
            { ...ok, name: "Updated Mapped Assets", entryType: "zone", pathPattern: "/_next/static/*" },
            "admin",
            { expectedServiceId: created.id, expectedRevision: created.configurationRevision },
        );
        expect(partial.configurationRevision).toBe(created.configurationRevision + 1);

        await expect(
            s.upsert(
                "mapped-next",
                { ...ok, portalVisibility: "primary" },
                "admin",
                { expectedServiceId: partial.id, expectedRevision: partial.configurationRevision },
            ),
        ).rejects.toThrow(/mapped-only/);
    });

    it("permCodes 支持入口权限并集,并把首项同步为旧字段", async () => {
        const data: any[] = [];
        const repo = mkRepo(data);
        await svc(repo).upsert(
            "a",
            {
                ...ok,
                permCodes: ["order-service:order:read", "order-service:product:read"],
            },
            "u", repo.baseline("a"));
        expect(repo.mutation).toHaveBeenCalledWith(
            expect.objectContaining({
                permCode: "order-service:order:read",
                permCodes: ["order-service:order:read", "order-service:product:read"],
            }),
        );
    });

    it("显式null权限可登记无入口服务，不制造空权限数组", async () => {
        const repo = mkRepo([]);
        await svc(repo).upsert("a", { ...ok, permCode: null, permCodes: null } as any, "admin", repo.baseline("a"));
        expect(repo.mutation).toHaveBeenCalledWith(expect.objectContaining({ permCode: null, permCodes: null }));
    });

    it("显式null清空已配置权限，省略仍保留原配置", async () => {
        const repo = mkRepo([
            { key: "a", ...ok, permCode: "platform:service:read", permCodes: ["platform:service:read"] },
        ]);
        await svc(repo).upsert("a", { ...ok, permCode: null, permCodes: null } as any, "admin", repo.baseline("a"));
        expect(repo.mutation).toHaveBeenCalledWith(expect.objectContaining({ permCode: null, permCodes: null }));
    });

    it("拒绝入口权限并集中的通配码和非法码", async () => {
        const s = svc();
        await expect(s.upsert("a", { ...ok, permCodes: ["order-service:order:*"] }, "u", { expectedRevision: 0 })).rejects.toThrow(/非法权限码/);
        await expect(s.upsert("a", { ...ok, permCodes: ["not-a-permission"] }, "u", { expectedRevision: 0 })).rejects.toThrow(/非法权限码/);
    });

    it("合法登记走通,新建发 service.registered,更新发 service.updated", async () => {
        const data: any[] = [];
        const repo = mkRepo(data);
        const events = mkEvents();
        const s = svc(repo, events);
        const created = await s.upsert("new-svc", ok, "admin", { expectedRevision: 0 });
        expect(events.emit).toHaveBeenLastCalledWith(
            "mosaic-core",
            "service.registered",
            expect.objectContaining({ key: "new-svc" }),
            "admin",
        );

        await s.upsert("new-svc", { ...ok, name: "Updated" }, "admin", { expectedRevision: created.configurationRevision, expectedServiceId: created.id });
        expect(events.emit).toHaveBeenLastCalledWith("mosaic-core", "service.updated", expect.anything(), "admin");
    });

    it("事件发失败不影响登记(旁路)", async () => {
        const events = { emit: jest.fn().mockRejectedValue(new Error("db down")) };
        await expect(svc(mkRepo([]), events).upsert("a", ok, "u", { expectedRevision: 0 })).resolves.toHaveProperty("configurationRevision");
    });

    it("删除不存在的服务抛 404", async () => {
        await expect(svc().remove("nope", "u", { expectedRevision: 0 })).rejects.toThrow(NotFoundException);
    });
});

describe("ServiceRegistryService zone 校验", () => {
    const ok = { name: "Z", baseUrl: "http://z:1" };

    it("zone 必填 pathPattern,且需为合法命名空间 pattern", async () => {
        const s = svc();
        await expect(s.upsert("z", { ...ok, entryType: "zone" } as any, "u", { expectedRevision: 0 })).rejects.toThrow(BadRequestException);
        for (const p of ["blog", "/Blog", "/blog/*/x", "/blog/", "/a//b"]) {
            await expect(s.upsert("z", { ...ok, entryType: "zone", pathPattern: p } as any, "u", { expectedRevision: 0 })).rejects.toThrow(
                BadRequestException,
            );
        }
        // 多段、参数与结尾通配都是合法 pattern(spec: 语法子集);形状互不相同
        for (const p of ["/a/b", "/blog/*", "/products/:id", "/:locale/blog/*", "/"]) {
            const key = `z${p.replace(/\W+/g, "") || "root"}`;
            await expect(s.upsert(key, { ...ok, entryType: "zone", pathPattern: p } as any, "u", { expectedRevision: 0 })).resolves.toHaveProperty(
                "configurationRevision",
            );
        }
    });

    it("壳保留路由不可登记为根;通配与参数 pattern 不特殊、可注册", async () => {
        const s = svc();
        for (const p of ["/api", "/auth", "/embed", "/profile", "/auth/*", "/api/foo"]) {
            await expect(s.upsert("z", { ...ok, entryType: "zone", pathPattern: p } as any, "u", { expectedRevision: 0 })).rejects.toThrow(
                /保留/,
            );
        }
        for (const p of ["/*", "/:id"]) {
            const key = `w${p.replace(/\W+/g, "")}`;
            await expect(s.upsert(key, { ...ok, entryType: "zone", pathPattern: p } as any, "u", { expectedRevision: 0 })).resolves.toHaveProperty(
                "configurationRevision",
            );
        }
    });

    it("pathPattern 全域唯一(含同形拒绝),撞车报被谁占用", async () => {
        const taken = [
            { key: "other", sortOrder: 0, name: "O", baseUrl: "http://o", entryType: "zone", pathPattern: "/activity/*" },
            { key: "shaped", sortOrder: 1, name: "S", baseUrl: "http://s", entryType: "zone", pathPattern: "/:a/x/*" },
        ];
        const repo = mkRepo(taken), s = svc(repo);
        await expect(s.upsert("z", { ...ok, entryType: "zone", pathPattern: "/activity/*" } as any, "u", { expectedRevision: 0 })).rejects.toThrow(
            /other/,
        );
        // 同形状(参数仅按位置计)是同一请求集合,同样拒绝
        await expect(s.upsert("z", { ...ok, entryType: "zone", pathPattern: "/:b/x/*" } as any, "u", { expectedRevision: 0 })).rejects.toThrow(
            /shaped/,
        );
        // 同 key 更新自己不算撞车
        await expect(
            s.upsert("other", { ...ok, entryType: "zone", pathPattern: "/activity/*" } as any, "u", repo.baseline("other")),
        ).resolves.toHaveProperty("configurationRevision");
    });

    it("listZoneRoutes 只出 enabled 的 zone 条目", async () => {
        const mixed = [
            { key: "z1", sortOrder: 0, name: "Z1", baseUrl: "http://z1", entryType: "zone", pathPattern: "/activity/*" },
            {
                key: "z2",
                sortOrder: 1,
                name: "Z2",
                baseUrl: "http://z2",
                entryType: "zone",
                pathPattern: "/blog/*",
                enabled: false,
            },
            {
                key: "z3",
                sortOrder: 2,
                name: "Z3",
                baseUrl: "http://z3",
                entryType: "zone",
                pathPattern: "/standalone/*",
                portalVisibility: "mapped-only",
            },
            { key: "e1", sortOrder: 2, name: "E1", baseUrl: "http://e1", entryType: "embed", embedUrl: "http://e1" },
        ];
        const out = await svc(mkRepo(mixed)).listZoneRoutes();
        expect(out).toEqual([{ key: "z1", pathPattern: "/activity/*", menuTitle: null, sortOrder: 0 }]);
    });

    it("excludes mapped-only zones from primary matchZonePage while keeping portalZone and portalDirectory().zones resolvable", async () => {
        const repo = mkRepo([
            {
                key: "primary-app",
                id: 1,
                sortOrder: 0,
                name: "Primary App",
                baseUrl: "http://primary:3000",
                enabled: true,
                entryType: "zone",
                pathPattern: "/blog/*",
                portalVisibility: "primary",
            },
            {
                key: "subdomain-app",
                id: 2,
                sortOrder: 1,
                name: "Subdomain App",
                scope: "subapp",
                baseUrl: "http://sub:3000",
                enabled: true,
                entryType: "zone",
                pathPattern: "/subapp/*",
                portalVisibility: "mapped-only",
                gatewayTargets: {
                    page: { serviceKey: "subdomain-app", basePath: "" },
                    publicApi: { serviceKey: "subdomain-app", basePath: "/api" },
                },
            },
        ]);
        const service = svc(repo);
        expect(await service.matchZonePage("/blog/post")).toMatchObject({ key: "primary-app" });
        expect(await service.matchZonePage("/subapp/hello")).toBeNull();
        expect(await service.resolveGatewayTarget("subapp", "page")).toBeNull();
        expect(await service.hasGatewayScope("subapp", "page")).toBe(false);
        expect(await service.resolveGatewayTarget("subapp", "publicApi")).toMatchObject({
            serviceKey: "subdomain-app",
            basePath: "/api",
        });
        expect(await service.hasGatewayScope("subapp", "publicApi")).toBe(true);
        expect(await service.portalZone("subdomain-app")).toMatchObject({
            row: expect.objectContaining({ key: "subdomain-app", portalVisibility: "mapped-only" }),
        });
        const directory = await service.portalDirectory();
        expect(directory.entries.map((entry) => entry.key)).toEqual(["primary-app"]);
        expect(directory.zones.has("subdomain-app")).toBe(true);
    });

    it("validates portalVisibility and resets it to primary when switching away from zone", async () => {
        const repo = mkRepo([]);
        const service = svc(repo);
        await expect(
            service.upsert(
                "bad-vis",
                { name: "Bad", baseUrl: "http://bad:3000", entryType: "zone", pathPattern: "/bad/*", portalVisibility: "hidden" as any },
                "u",
                { expectedRevision: 0 },
            ),
        ).rejects.toThrow(/portalVisibility/);

        const created = await service.upsert(
            "sub-only",
            { name: "Sub Only", baseUrl: "http://sub:3000", entryType: "zone", pathPattern: "/sub-only/*", portalVisibility: "mapped-only" },
            "u",
            { expectedRevision: 0 },
        );
        expect(await service.getByKey("sub-only")).toMatchObject({ portalVisibility: "mapped-only" });

        await service.upsert(
            "sub-only",
            { name: "Sub Only", baseUrl: "http://sub:3000", entryType: "none" },
            "u",
            { expectedServiceId: created.id, expectedRevision: created.configurationRevision },
        );
        expect((await service.getRawByKey("sub-only"))?.portalVisibility).toBe("primary");
    });
    it("keeps a managed entry's menu override separate from its registered route", async () => {
        const repo = mkRepo([{ key: "z1", id: 1, configurationRevision: 1, name: "Z1", baseUrl: "http://z1",
            enabled: true, entryType: "zone", pathPattern: "/activity/*", menuTitle: "Declared", declarationOwnerId: 2 }]);
        const service = svc(repo);
        const reference = { kind: "text", parts: ["Custom"] };
        const updated = await service.updateMenuTitle("z1", reference, "operator", repo.baseline("z1"));
        expect(await service.listZoneRoutes()).toEqual([expect.objectContaining({
            key: "z1", pathPattern: "/activity/*", menuTitle: "Declared", menuTitleReference: reference,
        })]);
        await service.updateMenuTitle("z1", null, "operator", { expectedServiceId: 1, expectedRevision: updated.configurationRevision });
        expect((await service.listZoneRoutes())[0].menuTitleReference).toBeUndefined();
    });
});

describe("ServiceRegistryService 旧 API 前缀迁移", () => {
    it("拒绝继续登记 apiPathPrefixes，避免出现第二套路由事实源", async () => {
        await expect(
            svc().upsert(
                "p",
                {
                    name: "P",
                    baseUrl: "http://p:1",
                    apiPathPrefixes: ["/biz/partner"],
                } as any,
                "u", { expectedRevision: 0 }),
        ).rejects.toThrow(/已废弃/);
    });
});

describe("ServiceRegistryService 消费视图", () => {
    it("getByKey 只查询指定服务,不存在时返回 null", async () => {
        const repository = mkRepo();
        const service = svc(repository);
        await expect(service.getByKey("api")).resolves.toMatchObject({ key: "api", name: "API" });
        await expect(service.getByKey("missing")).resolves.toBeNull();
        expect(repository.findOne).toHaveBeenCalledWith({ where: { key: "missing" } });
    });

    it("listToolProviders 只出 enabled 且有 toolsPath 的,最小披露三字段", async () => {
        // rows() 现在是数据库行 + Builtin_Core_Service 配置声明的合并视图,
        // 后者(mosaic-core)同样声明了 toolsPath,断言时用 key 过滤掉配置声明项,
        // 只钂数据库行(key: "api")本身的过滤/披露语义,不断言配置声明项的存在
        // (那是 builtin-services-merge.property.spec.ts / 7.2 单测的职责)
        const out = await svc().listToolProviders();
        expect(out.find((p) => p.key === "api")).toEqual({
            key: "api",
            baseUrl: "http://a/api",
            toolsPath: "/system/agent/tools",
        });
    });

    it("listEmbedEntries 只出 enabled 且 entryType=embed 的,menuTitle 缺省用 name", async () => {
        const out = await svc().listEmbedEntries();
        expect(out).toHaveLength(1);
        expect(out[0]).toMatchObject({
            key: "app",
            menuTitle: "APP",
            permCode: "platform:service:read",
            embedUrl: "http://b/admin",
        });
    });

    it("无分组条目不带 children——向后兼容,形状与改动前一致", async () => {
        const out = await svc().listEmbedEntries();
        expect(out[0].children).toBeUndefined();
    });
});

describe("ServiceRegistryService Gateway scope", () => {
    it("按 scope 和 plane 解析 target,未配置 plane 时默认使用 scope 所属服务", async () => {
        const data = [
            {
                key: "marketing-service",
                scope: "marketing",
                sortOrder: 0,
                name: "Marketing",
                baseUrl: "http://marketing",
                enabled: true,
                gatewayTargets: {
                    page: { serviceKey: "marketing-zone", basePath: "/marketing" },
                },
            },
            { key: "marketing-zone", sortOrder: 1, name: "Zone", baseUrl: "http://zone", enabled: true },
        ];
        const service = svc(mkRepo(data));
        await expect(service.resolveGatewayTarget("marketing", "publicApi")).resolves.toMatchObject({
            serviceKey: "marketing-service",
            basePath: "",
        });
        await expect(service.resolveGatewayTarget("marketing", "page")).resolves.toMatchObject({
            serviceKey: "marketing-zone",
            basePath: "/marketing",
        });
    });

    it("禁用 scope 所属服务或 target 时不返回 Gateway target", async () => {
        const data = [
            {
                key: "order-service",
                scope: "order",
                sortOrder: 0,
                name: "Order",
                baseUrl: "http://order",
                enabled: false,
            },
        ];
        await expect(svc(mkRepo(data)).resolveGatewayTarget("order", "publicApi")).resolves.toBeNull();
    });

    it("拒绝保留 scope 和不存在的 Gateway target", async () => {
        const service = svc(mkRepo([]));
        await expect(
            service.upsert("order-service", { name: "O", baseUrl: "http://o", scope: "api" }, "u", { expectedRevision: 0 }),
        ).rejects.toThrow(/scope/);
        // 内容模型管理面占用 /api/manage 前缀;子应用登记这个 scope 会被直接拒绝。
        await expect(
            service.upsert("content-squatter", { name: "S", baseUrl: "http://s", scope: "manage" }, "u", { expectedRevision: 0 }),
        ).rejects.toThrow(/scope/);
        await expect(
            service.upsert(
                "order-service",
                {
                    name: "O",
                    baseUrl: "http://o",
                    gatewayTargets: { internal: { serviceKey: "missing" } },
                },
                "u", { expectedRevision: 0 }),
        ).rejects.toThrow(/目标服务不存在/);
    });

    it("Gateway 配置变更递增版本并支持单步受控回滚", async () => {
        const data: any[] = [
            {
                key: "order-service",
                scope: "order",
                name: "Order",
                baseUrl: "http://order",
                enabled: true,
                gatewayConfigVersion: 1,
                gatewayTargets: { publicApi: { serviceKey: "order-service", basePath: "" } },
            },
        ];
        const repo = mkRepo(data);
        const service = svc(repo);
        await service.upsert(
            "order-service",
            {
                name: "Order",
                baseUrl: "http://order",
                scope: "order",
                gatewayTargets: { publicApi: { serviceKey: "order-service", basePath: "/v2" } },
            },
            "u", repo.baseline("order-service"));
        expect(repo.mutation).toHaveBeenLastCalledWith(
            expect.objectContaining({
                gatewayConfigVersion: 2,
                gatewayConfigPrevious: expect.objectContaining({ version: 1 }),
            }),
        );
        await service.rollbackGatewayConfig("order-service", "u", {expectedRevision:2,expectedServiceId:1});
        expect(repo.mutation).toHaveBeenLastCalledWith(
            expect.objectContaining({
                gatewayConfigVersion: 3,
                gatewayTargets: { publicApi: { serviceKey: "order-service", basePath: "" } },
            }),
        );
    });
});

describe("ServiceRegistryService embed 菜单分组", () => {
    const embed = (key: string, extra: any = {}) => ({
        key,
        sortOrder: 0,
        name: key.toUpperCase(),
        baseUrl: `http://${key}`,
        entryType: "embed",
        embedUrl: `http://${key}/admin`,
        ...extra,
    });

    it("单层分组:子条目挂到父的 children 下,不再出现在顶层", async () => {
        const out = await svc(
            mkRepo([
                embed("partner"),
                embed("partner-admin", { parentKey: "partner" }),
                embed("partner-task", { parentKey: "partner" }),
            ]),
        ).listEmbedEntries();
        expect(out.map((n) => n.key)).toEqual(["partner"]);
        expect(out[0].children?.map((c) => c.key)).toEqual(["partner-admin", "partner-task"]);
    });

    it("父节点可以是纯分组条目(没有 embedUrl,因此点击不跳转)", async () => {
        const out = await svc(
            mkRepo([
                {
                    key: "grp",
                    sortOrder: 0,
                    name: "合伙人",
                    baseUrl: "http://g",
                    entryType: "none",
                    menuIcon: "TeamOutlined",
                },
                embed("grp-a", { parentKey: "grp" }),
            ]),
        ).listEmbedEntries();
        expect(out).toHaveLength(1);
        expect(out[0]).toMatchObject({ key: "grp", menuTitle: "合伙人", menuIcon: "TeamOutlined" });
        expect(out[0].embedUrl).toBeUndefined();
        expect(out[0].children?.map((c) => c.key)).toEqual(["grp-a"]);
    });

    it("没有可见子节点的纯分组条目不出现——不留点不动的空壳", async () => {
        const out = await svc(
            mkRepo([{ key: "grp", sortOrder: 0, name: "空组", baseUrl: "http://g", entryType: "none" }]),
        ).listEmbedEntries();
        expect(out).toEqual([]);
    });

    // 让一条 enabled 的记录静默不可达是更糟的失败——会以为服务坏了
    it("父被禁用时,子节点提升到顶层而不是一起消失", async () => {
        const out = await svc(
            mkRepo([embed("partner", { enabled: false }), embed("partner-admin", { parentKey: "partner" })]),
        ).listEmbedEntries();
        expect(out.map((n) => n.key)).toEqual(["partner-admin"]);
        expect(out[0].children).toBeUndefined();
    });

    it("parentKey 指向不存在的记录时同样提升到顶层(直接改库能造出这种数据)", async () => {
        const out = await svc(mkRepo([embed("orphan", { parentKey: "ghost" })])).listEmbedEntries();
        expect(out.map((n) => n.key)).toEqual(["orphan"]);
    });

    it("子节点自身被禁用时只是它消失,父与兄弟不受影响", async () => {
        const out = await svc(
            mkRepo([embed("p"), embed("c1", { parentKey: "p" }), embed("c2", { parentKey: "p", enabled: false })]),
        ).listEmbedEntries();
        expect(out[0].children?.map((c) => c.key)).toEqual(["c1"]);
    });

    it("findEmbedNode 能在树里递归找到子节点", async () => {
        const tree = await svc(mkRepo([embed("p"), embed("c", { parentKey: "p" })])).listEmbedEntries();
        expect(ServiceRegistryService.findEmbedNode(tree, "c")?.embedUrl).toBe("http://c/admin");
        expect(ServiceRegistryService.findEmbedNode(tree, "p")?.key).toBe("p");
        expect(ServiceRegistryService.findEmbedNode(tree, "nope")).toBeUndefined();
    });
});

describe("ServiceRegistryService 父子关系校验", () => {
    const base = { name: "X", baseUrl: "http://x/api" };
    const row = (key: string, extra: any = {}) => ({
        key,
        sortOrder: 0,
        name: key,
        baseUrl: `http://${key}`,
        ...extra,
    });

    it("parentKey 指向不存在的记录 → 拒绝", async () => {
        await expect(svc(mkRepo([])).upsert("a", { ...base, parentKey: "ghost" }, "u", { expectedRevision: 0 })).rejects.toThrow(
            /parentKey 指向的服务不存在/,
        );
    });

    it("parentKey 指向自己 → 拒绝", async () => {
        await expect(svc(mkRepo([row("a")])).upsert("a", { ...base, parentKey: "a" }, "u", { expectedRevision: 1, expectedServiceId: 1 })).rejects.toThrow(
            /不能指向自己/,
        );
    });

    // A→B 且 B→A 的环:因为 B 自己有 parentKey,它当不了父,这一条就把环挡住了
    it("父自己已归组 → 拒绝(同时挡住循环引用与三层嵌套)", async () => {
        const repo = mkRepo([row("a"), row("b", { parentKey: "a" })]);
        await expect(svc(repo).upsert("a", { ...base, parentKey: "b" }, "u", repo.baseline("a"))).rejects.toThrow(/只支持两层/);
    });

    it("自己已有子节点 → 不能再认父", async () => {
        const repo = mkRepo([row("p"), row("c", { parentKey: "p" }), row("top")]);
        await expect(svc(repo).upsert("p", { ...base, parentKey: "top" }, "u", repo.baseline("p"))).rejects.toThrow(
            /已有子菜单.*不能同时是别人的子节点/,
        );
    });

    it("合法归组写入成功,parentKey 落库", async () => {
        const repo = mkRepo([row("p")]);
        await svc(repo).upsert("c", { ...base, entryType: "embed", embedUrl: "http://c/x", parentKey: "p" }, "u", repo.baseline("c"));
        expect(repo.mutation).toHaveBeenCalledWith(expect.objectContaining({ key: "c", parentKey: "p" }));
    });

    it("不传 parentKey = 顶层,落库为 null", async () => {
        const repo = mkRepo([]);
        await svc(repo).upsert("a", base, "u", repo.baseline("a"));
        expect(repo.mutation).toHaveBeenCalledWith(expect.objectContaining({ parentKey: null }));
    });

    // 后台表单用空串表达"不归组",不归一就会存进一个非 NULL 又指不到任何记录的空字符串
    it.each(["", "   "])("parentKey 为空串/空白(%p)也落库为 null", async (blank) => {
        const repo = mkRepo([]);
        await svc(repo).upsert("a", { ...base, parentKey: blank }, "u", repo.baseline("a"));
        expect(repo.mutation).toHaveBeenCalledWith(expect.objectContaining({ parentKey: null }));
    });

    it("parentKey 两侧空白被去掉后仍能正确归组", async () => {
        const repo = mkRepo([row("p")]);
        await svc(repo).upsert("c", { ...base, entryType: "embed", embedUrl: "http://c/x", parentKey: " p " }, "u", repo.baseline("c"));
        expect(repo.mutation).toHaveBeenCalledWith(expect.objectContaining({ parentKey: "p" }));
    });

    // 级联删除会在删一条父记录时静默带走几条子记录,误伤不可撤销
    it("存在子节点时拒绝删除,并报出子节点 key", async () => {
        const repo = mkRepo([row("p"), row("c", { parentKey: "p" })]);
        await expect(svc(repo).remove("p", "u", repo.baseline("p"))).rejects.toThrow(/还有子菜单\(c\)/);
        expect(repo.delete).not.toHaveBeenCalled();
    });

    it("没有子节点时正常删除", async () => {
        const repo = mkRepo([row("solo")]);
        await svc(repo).remove("solo", "u", repo.baseline("solo"));
        expect(repo.delete).toHaveBeenCalled();
    });
});

describe("ServiceRegistryService.registerDiscoveryAnchor (Discovery_Anchor 最小接入)", () => {
    const anchorService = (repo: ReturnType<typeof mkRepo>, events = mkEvents()) => {
        const service = svc(repo, events);
        // This fixture exercises the legacy anchor's default fields and validation;
        // origin guards are verified against a real database in application discovery.
        jest.spyOn(service, "upsertManual").mockImplementation((...args) => service.upsert(...args));
        return service;
    };
    it("不传 name/trustLevel/grants,落库结果 trustLevel=third-party、grants=[]、enabled=true(Requirement 5.1)", async () => {
        // mkRepo 的 save() 不会自动把新行并回 mkRepo 的内存数组(与既有"合法登记走通"
        // 用例同样的取舍),registerDiscoveryAnchor() 内部在 upsert() 之后还要
        // findOne() 一次落库结果——这里让 save 顺手把新行推进数组,模拟真实持久化
        const data: any[] = [];
        const repo = mkRepo(data);
        repo.save.mockImplementation(async (x: any) => {
            data.push(x);
            return x;
        });
        const row = await anchorService(repo).registerDiscoveryAnchor("new-anchor", "http://anchor:9000", "admin");
        expect(row).toMatchObject({
            key: "new-anchor",
            baseUrl: "http://anchor:9000",
            trustLevel: "third-party",
            enabled: true,
        });
        expect(row.grants).toEqual([]);
    });

    it("内部复用 upsert():KEY_RE 校验/内置 key 拦截/审计事件一个不少", async () => {
        const events = mkEvents();
        await expect(anchorService(mkRepo([]), events).registerDiscoveryAnchor("Bad Key", "http://x:1", "u")).rejects.toThrow(
            BadRequestException,
        );
        await expect(anchorService(mkRepo([]), events).registerDiscoveryAnchor("mosaic-core", "http://x:1", "u")).rejects.toThrow(
            /内置核心服务/,
        );

        await anchorService(mkRepo([]), events).registerDiscoveryAnchor("third-svc", "http://x:1", "admin");
        expect(events.emit).toHaveBeenLastCalledWith(
            "mosaic-core",
            "service.registered",
            expect.objectContaining({ key: "third-svc" }),
            "admin",
        );
    });
});

describe("ServiceRegistryService.getRawByKey", () => {
    it("返回原始实体(未经 toEntry() 转换),不存在时返回 null", async () => {
        const repo = mkRepo([
            { key: "api", sortOrder: 0, name: "API", baseUrl: "http://a", installStatus: "installed" },
        ]);
        await expect(svc(repo).getRawByKey("api")).resolves.toMatchObject({ key: "api", installStatus: "installed" });
        await expect(svc(repo).getRawByKey("missing")).resolves.toBeNull();
    });
});

describe("ServiceRegistryService.list (治理视角扩展)", () => {
    it("透出 Observed_Install_State 五个新列(Requirement 5.4)", async () => {
        const repo = mkRepo([
            {
                key: "api",
                sortOrder: 0,
                name: "API",
                baseUrl: "http://a/api",
                toolsPath: "/system/agent/tools",
                installStatus: "installed",
                installFingerprint: "fp-1",
                installedAt: new Date("2026-01-01T00:00:00Z"),
                installFailedAt: null,
                installError: null,
            },
        ]);
        const list = await svc(repo).list();
        const api = list.find((r) => r.key === "api")!;
        expect(api).toMatchObject({
            installStatus: "installed",
            installFingerprint: "fp-1",
            installedAt: new Date("2026-01-01T00:00:00Z"),
            installFailedAt: null,
            installError: null,
        });
    });

    it("未设置观测字段的行,安装状态列取安全默认值(not_declared/null)", async () => {
        const list = await svc(mkRepo([{ key: "api", sortOrder: 0, name: "API", baseUrl: "http://a/api" }])).list();
        const api = list.find((r) => r.key === "api")!;
        expect(api.installFingerprint).toBeNull();
        expect(api.installedAt).toBeNull();
        expect(api.installFailedAt).toBeNull();
        expect(api.installError).toBeNull();
    });
});

/**
 * 2026-09-21 修复:upsert() 对 entryType/embedUrl/menuTitle/menuIcon/
 * permCode/permCodes 六个字段的省略处理,原先永远回退到硬编码默认值
 * ("none"/null),与 scope/gatewayTargets/trustLevel/grants 四个字段"省略
 * 回退到 existing"的语义不一致——一次只传部分字段的 PUT 会把 manifest
 * 拉取协议已经生效的字段静默清空复位。这里钉住修复后的行为:省略即保留
 * 原值,传了才覆盖,零字段差异地对齐另外四个字段。
 */
describe("ServiceRegistryService upsert() 部分字段更新不清空既有值", () => {
    const existingRow = {
        key: "order-service",
        sortOrder: 0,
        name: "订单服务(order-service)",
        baseUrl: "http://localhost:8104",
        enabled: true,
        entryType: "embed",
        embedUrl: null,
        menuTitle: "订单管理",
        menuIcon: "ShoppingCartOutlined",
        scope: "order",
        permCode: "order-service:order:read",
        permCodes: ["order-service:order:read", "order-service:product:read"],
        gatewayTargets: { admin: { serviceKey: "order-service", basePath: "/admin" } },
        gatewayConfigVersion: 1,
        trustLevel: "first-party",
        grants: ["cache:read"],
        parentKey: null,
    };

    it("只传 name/baseUrl/scope/gatewayTargets,entryType/menuTitle/menuIcon/permCode/permCodes 原样保留", async () => {
        const repo = mkRepo([{ ...existingRow }]);
        await svc(repo).upsert(
            "order-service",
            {
                name: "订单服务(order-service)",
                baseUrl: "http://localhost:8104",
                scope: "order",
                gatewayTargets: { admin: { serviceKey: "order-service", basePath: "/admin" } },
            },
            "admin", repo.baseline("order-service"));

        expect(repo.mutation).toHaveBeenCalledWith(
            expect.objectContaining({
                entryType: "embed",
                menuTitle: "订单管理",
                menuIcon: "ShoppingCartOutlined",
                permCode: "order-service:order:read",
                permCodes: ["order-service:order:read", "order-service:product:read"],
            }),
        );
    });

    it("显式传 entryType:'none' 才会真的清空(不是省略等价于清空)", async () => {
        const repo = mkRepo([{ ...existingRow }]);
        await svc(repo).upsert(
            "order-service",
            {
                name: "订单服务(order-service)",
                baseUrl: "http://localhost:8104",
                entryType: "none",
            },
            "admin", repo.baseline("order-service"));

        expect(repo.mutation).toHaveBeenCalledWith(expect.objectContaining({ entryType: "none" }));
    });

    it("显式传 menuTitle 为新值,只覆盖这一个字段,其它字段仍保留", async () => {
        const repo = mkRepo([{ ...existingRow }]);
        await svc(repo).upsert(
            "order-service",
            {
                name: "订单服务(order-service)",
                baseUrl: "http://localhost:8104",
                menuTitle: "订单中心",
            },
            "admin", repo.baseline("order-service"));

        expect(repo.mutation).toHaveBeenCalledWith(
            expect.objectContaining({
                menuTitle: "订单中心",
                entryType: "embed",
                menuIcon: "ShoppingCartOutlined",
                permCode: "order-service:order:read",
            }),
        );
    });

    it("只传 permCodes 不传 permCode,permCode 同步取 permCodes 首项(不回退到 existing.permCode)", async () => {
        const repo = mkRepo([{ ...existingRow }]);
        await svc(repo).upsert(
            "order-service",
            {
                name: "订单服务(order-service)",
                baseUrl: "http://localhost:8104",
                permCodes: ["order-service:product:write", "order-service:product:read"],
            },
            "admin", repo.baseline("order-service"));

        expect(repo.mutation).toHaveBeenCalledWith(
            expect.objectContaining({
                permCode: "order-service:product:write",
                permCodes: ["order-service:product:write", "order-service:product:read"],
            }),
        );
    });

    it("新建(existing 为空)时六个字段仍然是硬编码默认值,不受这次修复影响", async () => {
        const repo = mkRepo([]);
        await svc(repo).upsert("brand-new", { name: "New", baseUrl: "http://n:1" }, "admin", repo.baseline("brand-new"));

        expect(repo.mutation).toHaveBeenCalledWith(
            expect.objectContaining({
                entryType: "none",
                embedUrl: null,
                menuTitle: null,
                menuIcon: null,
                permCode: null,
                permCodes: null,
            }),
        );
    });

    it("省略 entryType 更新一个已是 zone 的行,pathPattern 冲突检查仍然生效", async () => {
        const zoneRow = {
            key: "z1",
            sortOrder: 0,
            name: "Z1",
            baseUrl: "http://z1",
            entryType: "zone",
            pathPattern: "/activity",
        };
        const clashRow = {
            key: "z2",
            sortOrder: 0,
            name: "Z2",
            baseUrl: "http://z2",
            entryType: "zone",
            pathPattern: "/other",
        };
        const repo = mkRepo([{ ...zoneRow }, { ...clashRow }]);
        // 省略 entryType,但现有行本来就是 zone,resolvedPathPattern 取 existing 的 "/activity"
        // 不会撞上 clashRow 的 "/other",应正常写入成功
        await expect(svc(repo).upsert("z1", { name: "Z1", baseUrl: "http://z1" }, "admin", repo.baseline("z1"))).resolves.toHaveProperty("configurationRevision");
        expect(repo.mutation).toHaveBeenCalledWith(expect.objectContaining({ entryType: "zone", pathPattern: "/activity" }));
    });
});

describe("ServiceRegistryService.onApplicationBootstrap (database-migration-mechanism 止血层)", () => {
    beforeEach(() => {
        jest.spyOn(require("../builtin-subapps.config"), "builtinSubapps").mockReturnValue([
            {
                key: "audit-builtin",
                baseUrl: "http://audit.internal",
                scope: "audit",
                menuTitle: "Audit",
                permCodes: [],
                gatewayTargets: {},
            },
        ]);
    });
    afterEach(() => jest.restoreAllMocks());
    // 模拟 op_sys_service_registry 表不存在时的真实数据库异常——迁移机制
    // 落地前（或任何未来因疏漏未执行迁移的场景），findOne() 会抛出这类错误。
    // 这里直接模拟异常本身，不依赖真实数据库连接，验证的是"这一层有没有
    // try/catch"，不是"数据库驱动的具体报错格式"。
    const mkFailingRepo = () => ({
        find: jest.fn(),
        findOne: jest.fn().mockRejectedValue(new Error("Table 'optimus.op_sys_service_registry' doesn't exist")),
        save: jest.fn(),
        create: jest.fn(),
        remove: jest.fn(),
    });

    it("ensureBuiltinSubappsRegistered() 内部查询失败时,onApplicationBootstrap() 不向上抛错(不阻断应用启动)", async () => {
        const repo = mkFailingRepo();
        const service = svc(repo as any);
        await expect(service.onApplicationBootstrap()).resolves.toBeUndefined();
        expect(repo.findOne).toHaveBeenCalled();
    });

    it("表存在、查询正常时,onApplicationBootstrap() 正常完成登记(不因为加了 try/catch 而改变正常路径行为)", async () => {
        const repo = mkRepo([]); // 空表:所有内置服务都是"不存在"分支
        const service = svc(repo as any);
        await expect(service.onApplicationBootstrap()).resolves.toBeUndefined();
        // 用显式 fixture 验证通用登记机制，不依赖延期业务的默认清单。
        expect(repo.save).toHaveBeenCalled();
    });
});
