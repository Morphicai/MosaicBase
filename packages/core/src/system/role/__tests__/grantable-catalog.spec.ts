/**
 * 授权界面(PermissionModal)的数据源 —— `subapp-manifest-registration` 9.1。
 *
 * 旧实现从前端静态菜单树推导,子应用没有对应管理页的资源(如
 * `partner-service:cache`,只有一个 POST 接口)永远进不了授权界面,
 * 只能作为「不认识的孤儿码」原样带走。这里测的是新数据源本身——
 * 平台目录 + 各子应用 manifest 汇总——而不是前端怎么消费它。
 */
import { DeployableAppEntity } from "../../deploy/entities/deployable-app.entity";
import { RoleService } from "../role.service";

jest.mock("@mosaic-base/platform-permissions", () => ({
    PLATFORM_CATALOG: {
        content: { purpose: "文章与分类", actions: { read: "derived", write: "derived" } },
        permission: { purpose: "给角色配置权限码", actions: { write: "explicit" } },
    },
}));

const mkService = (manifestResources: any[] = [], deployableApps: Array<Pick<DeployableAppEntity, "name" | "manifestJson">> = []) => {
    const serviceManifest = { listStatus: jest.fn().mockResolvedValue(manifestResources) } as any;
    const roleRepo = { manager: { getRepository: (entity: typeof DeployableAppEntity) => {
        expect(entity).toBe(DeployableAppEntity);
        return { find: async () => deployableApps };
    } } };
    // 本测试只用到 grantableCatalog,其余依赖用不到的构造参数留空
    return new RoleService(roleRepo as any, {} as any, {} as any, {} as any, {} as any, serviceManifest);
};

describe("grantableCatalog", () => {
    it("平台资源来自 PLATFORM_CATALOG,dynamic=false", async () => {
        const svc = mkService([]);
        const result = await svc.grantableCatalog();
        const content = result.find((r) => r.resource === "platform:content");
        expect(content).toEqual({
            resource: "platform:content",
            purpose: "文章与分类",
            actions: ["read", "write"],
            dynamic: false,
        });
    });

    it("子应用资源来自 manifest 拉取结果,dynamic=true —— 这是本次要修的缺口本身", async () => {
        const svc = mkService([
            {
                key: "partner-service",
                resources: [
                    { resource: "partner-service:partner", purpose: "合伙人档案", actions: ["read", "write"] },
                    // 这条没有任何管理页、没有独立菜单 requires——旧实现(从菜单树推导)
                    // 永远看不见它,只能在角色已持有时显示成"不认识的孤儿码"
                    { resource: "partner-service:cache", purpose: "积分缓存刷新", actions: ["write"] },
                ],
            },
        ]);
        const result = await svc.grantableCatalog();
        const cache = result.find((r) => r.resource === "partner-service:cache");
        expect(cache).toEqual({
            resource: "partner-service:cache",
            purpose: "积分缓存刷新",
            actions: ["write"],
            dynamic: true,
        });
    });

    it("子应用没写 purpose 时不留空——授权界面不能一行解释都没有", async () => {
        const svc = mkService([
            { key: "x", resources: [{ resource: "x:foo", purpose: null, actions: ["read"] }] },
        ]);
        const result = await svc.grantableCatalog();
        expect(result.find((r) => r.resource === "x:foo")?.purpose).toBe("(子应用未写用途)");
    });

    it("停用服务的资源仍然出现——停用是运维状态,不是授权决定", async () => {
        // listStatus 本身就不按 enabled 过滤(与 grantableNamespaces 用 list() 全量
        // 同一个理由,见该方法注释),这里钉住 grantableCatalog 不会自己加一层过滤
        const svc = mkService([
            { key: "off", resources: [{ resource: "off:thing", purpose: "已停用服务的资源", actions: ["read"] }] },
        ]);
        const result = await svc.grantableCatalog();
        expect(result.some((r) => r.resource === "off:thing")).toBe(true);
    });

    it("按资源名排序,平台与子应用混排", async () => {
        const svc = mkService([
            { key: "a-service", resources: [{ resource: "a-service:x", purpose: "p", actions: ["read"] }] },
        ]);
        const result = await svc.grantableCatalog();
        const names = result.map((r) => r.resource);
        expect(names).toEqual([...names].sort());
    });

    it("多个子应用的资源都被摊平进同一份清单", async () => {
        const svc = mkService([
            { key: "svc1", resources: [{ resource: "svc1:a", purpose: "p1", actions: ["read"] }] },
            { key: "svc2", resources: [{ resource: "svc2:b", purpose: "p2", actions: ["write"] }] },
        ]);
        const result = await svc.grantableCatalog();
        expect(result.map((r) => r.resource)).toEqual(
            expect.arrayContaining(["svc1:a", "svc2:b"]),
        );
    });

    it("只在应用声明的环境里列出其部署权限", async () => {
        const svc = mkService([], [
            { name: "journal", manifestJson: '{"domains":{"prod":"journal.example.test","preview":"preview.example.test"}}' },
            { name: "blog", manifestJson: '{"domains":{"prod":"blog.example.test"}}' },
        ]);
        const result = await svc.grantableCatalog();
        expect(result.filter((item) => item.resource.startsWith("deploy:"))).toMatchObject([
            { resource: "deploy:preview", actions: ["journal"], dynamic: true },
            { resource: "deploy:prod", actions: ["blog", "journal"], dynamic: true },
        ]);
    });
});
