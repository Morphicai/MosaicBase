import { GatewayService } from "./gateway.service";

describe("GatewayService", () => {
    const resolveGatewayTarget = jest.fn();
    const hasGatewayScope = jest.fn();
    const matchZonePage = jest.fn();
    let gateway: GatewayService;

    beforeEach(() => {
        jest.clearAllMocks();
        process.env.GATEWAY_CONTEXT_SECRET = "gateway-test-secret";
        gateway = new GatewayService({ resolveGatewayTarget, hasGatewayScope, matchZonePage } as any);
        hasGatewayScope.mockResolvedValue(false);
        matchZonePage.mockResolvedValue(null);
    });

    afterAll(() => {
        delete process.env.GATEWAY_CONTEXT_SECRET;
    });

    it("按 plane/scope 去除入口前缀并保留 query", async () => {
        resolveGatewayTarget.mockResolvedValue({
            scope: "order",
            plane: "publicApi",
            serviceKey: "order-service",
            baseUrl: "http://order:8104",
            basePath: "",
        });

        await expect(gateway.resolve("/api/order/list?page=2", "client.req-1")).resolves.toMatchObject({
            plane: "publicApi",
            scope: "order",
            serviceKey: "order-service",
            localPath: "/list?page=2",
            requestId: "client.req-1",
        });
        expect(resolveGatewayTarget).toHaveBeenCalledWith("order", "publicApi");
    });

    it("页面与管理入口可指向不同 target", async () => {
        resolveGatewayTarget.mockImplementation(async (_scope: string, plane: string) =>
            plane === "page"
                ? { scope: "marketing", plane, serviceKey: "marketing-zone", baseUrl: "http://zone", basePath: "/activity", entryType: "zone" }
                : { scope: "marketing", plane, serviceKey: "marketing-service", baseUrl: "http://service", basePath: "/biz", entryType: "none" },
        );

        await expect(gateway.resolve("/marketing/invite")).resolves.toMatchObject({
            plane: "page",
            serviceKey: "marketing-zone",
            localPath: "/activity/invite",
        });
        await expect(gateway.resolve("/marketing")).resolves.toMatchObject({
            plane: "page",
            serviceKey: "marketing-zone",
            localPath: "/activity",
        });
        await expect(gateway.resolve("/admin/marketing/activity")).resolves.toMatchObject({
            plane: "admin",
            serviceKey: "marketing-service",
            localPath: "/biz/activity",
        });
    });

    it("带 Gateway 前缀的未知 scope fail-closed，普通未知页面交给主站", async () => {
        resolveGatewayTarget.mockResolvedValue(null);
        await expect(gateway.resolve("/api/unknown/list")).resolves.toMatchObject({
            kind: "unavailable",
            reason: "unknown-scope",
            plane: "publicApi",
        });
        await expect(gateway.resolve("/login")).resolves.toBeNull();
    });

    it("已登记但无 target 的 scope 不回落到主站", async () => {
        resolveGatewayTarget.mockResolvedValue(null);
        hasGatewayScope.mockResolvedValue(true);
        await expect(gateway.resolve("/marketing/invite")).resolves.toMatchObject({
            kind: "unavailable",
            reason: "disabled",
            plane: "page",
            scope: "marketing",
        });
    });

    it("拒绝非法本地路径和保留 scope", async () => {
        expect(gateway.parse("/api/order/../admin")).toBeNull();
        expect(gateway.parse("/api/admin/list")).toBeNull();
        expect(gateway.parse("/api/order/%2Fsecret")).toBeNull();
    });

    it("平台自身的登录与验证码接口不进入子应用 Gateway", () => {
        for (const path of [
            "/api/site",
            "/api/site?mode=read",
            "/api/login",
            "/api/register",
            "/api/login/challenge",
            "/api/update/token",
            "/api/m/contact",
            "/api/metrics-lite",
            "/api/manage/content/site/models",
            "/api/manage/content/app/events/models/speakers/records",
            "/api/manage/content/self/models",
            "/api/manage/messaging/self/messages",
            "/api/messaging/receipts/connection-id",
            "/api/messaging/hooks/hook-id",
        ]) {
            expect(gateway.parse(path)).toBeNull();
        }
    });

    it("内容模型管理面的路径不查服务目录，直接交给平台路由", async () => {
        resolveGatewayTarget.mockResolvedValue(null);
        await expect(gateway.resolve("/api/manage/content/site/models")).resolves.toBeNull();
        await expect(gateway.resolve("/api/manage/content/app/events/grants")).resolves.toBeNull();
        expect(resolveGatewayTarget).not.toHaveBeenCalled();
        expect(hasGatewayScope).not.toHaveBeenCalled();
        expect(matchZonePage).not.toHaveBeenCalled();
    });

    it("生产环境的 Internal Plane 必须先通过服务身份或内部共享密钥", async () => {
        const previousEnv = process.env.NODE_ENV;
        process.env.NODE_ENV = "production";
        const verify = jest.fn().mockReturnValue(null);
        const guarded = new GatewayService({ resolveGatewayTarget, hasGatewayScope } as any, { verify } as any);
        resolveGatewayTarget.mockResolvedValue({
            scope: "order",
            plane: "internal",
            serviceKey: "order-service",
            baseUrl: "http://order:8104",
            basePath: "",
        });
        await expect(guarded.resolve("/internal/order/health", undefined, undefined, {})).resolves.toMatchObject({
            kind: "unavailable",
            reason: "forbidden",
            plane: "internal",
        });

        process.env.MOSAIC_INTERNAL_CALL_SECRET = "test-internal-secret";
        await expect(guarded.resolve("/internal/order/health", undefined, undefined, {
            internalSecret: "test-internal-secret",
        })).resolves.toMatchObject({ plane: "internal", scope: "order" });
        delete process.env.MOSAIC_INTERNAL_CALL_SECRET;
        if (previousEnv === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = previousEnv;
    });

    it("context 包含 audience/plane/scope 且签名随 context 变化", async () => {
        resolveGatewayTarget.mockResolvedValue({
            scope: "order",
            plane: "internal",
            serviceKey: "order-service",
            baseUrl: "http://order",
            basePath: "/internal",
        });
        const first = await gateway.resolve("/internal/order/create", "request-1", undefined, { loopback: true });
        const second = await gateway.resolve("/internal/order/create", "request-2", undefined, { loopback: true });
        expect(first && "context" in first ? JSON.parse(Buffer.from(first.context, "base64url").toString()) : null).toEqual(
            expect.objectContaining({ plane: "internal", scope: "order", audience: "order-service", requestId: "request-1" }),
        );
        expect(first && "signature" in first ? first.signature : "").not.toBe(second && "signature" in second ? second.signature : "");
    });

    it("同一 localPath 在 Public/Admin/Service 入口保持独立的 plane context", async () => {
        resolveGatewayTarget.mockResolvedValue({
            scope: "order",
            serviceKey: "order-service",
            baseUrl: "http://order",
            basePath: "",
        });
        const publicRoute = await gateway.resolve("/api/order/create");
        const adminRoute = await gateway.resolve("/admin/order/create");
        const serviceRoute = await gateway.resolve("/internal/order/create", undefined, undefined, { loopback: true });
        expect([publicRoute, adminRoute, serviceRoute].map((route) => route && "localPath" in route ? route.localPath : null)).toEqual([
            "/create",
            "/create",
            "/create",
        ]);
        expect([publicRoute, adminRoute, serviceRoute].map((route) => route && "plane" in route ? route.plane : null)).toEqual([
            "publicApi",
            "admin",
            "internal",
        ]);
    });
});

describe("GatewayService 页面命名空间(pattern 优先)", () => {
    const resolveGatewayTarget = jest.fn();
    const hasGatewayScope = jest.fn();
    const matchZonePage = jest.fn();
    let gateway: GatewayService;

    beforeEach(() => {
        jest.clearAllMocks();
        process.env.GATEWAY_CONTEXT_SECRET = "gateway-test-secret";
        gateway = new GatewayService({ resolveGatewayTarget, hasGatewayScope, matchZonePage } as any);
        hasGatewayScope.mockResolvedValue(false);
    });

    it("首段非 scope 的路径(/:locale/blog/*)按 pattern 命中并透传全路径", async () => {
        matchZonePage.mockResolvedValue({
            key: "zone-content", scope: "content", entryType: "zone", serviceKey: "zone-content",
            baseUrl: "http://blog:8108", basePath: "", mountRoot: "", rest: "/en-US/blog/x",
        });
        await expect(gateway.resolve("/en-US/blog/x?q=1", "req-1")).resolves.toMatchObject({
            plane: "page", scope: "content", serviceKey: "zone-content",
            localPath: "/en-US/blog/x?q=1", externalPrefix: "",
        });
    });

    it("静态头 + basePath 的行按 joinPath 重建(/activity 行约定)", async () => {
        matchZonePage.mockResolvedValue({
            key: "zone-content-docs", scope: "docs-zone", entryType: "zone", serviceKey: "zone-content",
            baseUrl: "http://content:8108", basePath: "/docs", mountRoot: "/docs", rest: "/guide",
        });
        await expect(gateway.resolve("/docs/guide")).resolves.toMatchObject({
            localPath: "/docs/guide", targetBasePath: "/docs", externalPrefix: "/docs",
        });
    });

    it("停用行 fail-closed 为 404,不落平台回退", async () => {
        matchZonePage.mockResolvedValue("disabled");
        await expect(gateway.resolve("/pricing")).resolves.toMatchObject({ kind: "unavailable", reason: "disabled" });
    });

    it("未命中 pattern 时回落 scope 首段模型", async () => {
        matchZonePage.mockResolvedValue(null);
        resolveGatewayTarget.mockResolvedValue({
            scope: "marketing", plane: "page", serviceKey: "marketing-service",
            baseUrl: "http://service", basePath: "/biz", entryType: "none",
        });
        await expect(gateway.resolve("/marketing/invite")).resolves.toMatchObject({ scope: "marketing", serviceKey: "marketing-service" });
    });
});
