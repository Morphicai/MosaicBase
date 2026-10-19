/**
 * Discovery_Anchor 接入端点(`POST /system/services/discover`)单测。
 *
 * mock `registry`/`manifests`/`reconciler` 三个协作方,只钉住
 * `ServiceOpsController.discover()` 自己的编排逻辑——三个协作方各自的
 * 判断表已经在 service-registry.spec.ts / service-manifest.service.spec.ts /
 * service-install-reconciler.property.spec.ts 里钉住,这里不重复。
 */
import { ServiceOpsController } from "../service-ops.controller";

const mkReq = (account = "admin") => ({ user: { account } }) as any;

const mkRegistry = (row: any) => ({
    registerDiscoveryAnchor: jest.fn().mockResolvedValue(row),
    getRawByKey: jest.fn().mockResolvedValue(row),
});

const mkController = (opts: {
    row?: any;
    manifestOutcome?: any;
    installOutcome?: any;
    registry?: any;
}) => {
    const row = opts.row ?? { key: "new-svc", baseUrl: "http://svc:9000", manifest: null };
    const registry = opts.registry ?? mkRegistry(row);
    const manifests = { fetchOne: jest.fn().mockResolvedValue(opts.manifestOutcome ?? { kind: "applied", fingerprint: "fp" }) };
    const reconciler = { reconcileOne: jest.fn().mockResolvedValue(opts.installOutcome ?? { key: row.key, status: "installed", triggered: true }) };
    const controller = new ServiceOpsController(
        {} as any, // events,discover() 不用
        {} as any, // probe,discover() 不用
        registry as any,
        manifests as any,
        reconciler as any,
        {} as any, // applications, discover() 不用
    );
    return { controller, registry, manifests, reconciler, row };
};

describe("POST /system/services/discover:组合响应(Requirement 5.4)", () => {
    it("manifest 与 install 两个字段同时出现,不因其中一项缺失就误判另一项已完成", async () => {
        const { controller } = mkController({
            manifestOutcome: { kind: "applied", fingerprint: "fp-1" },
            installOutcome: { key: "new-svc", status: "installed", triggered: true },
        });
        const result: any = await controller.discover({ key: "new-svc", baseUrl: "http://svc:9000" }, mkReq());
        expect(result.data).toHaveProperty("manifest");
        expect(result.data).toHaveProperty("install");
        expect(result.data.manifest).toMatchObject({ kind: "applied" });
        expect(result.data.install).toMatchObject({ status: "installed", triggered: true });
    });

    it("manifest 拉取失败(rejected/failed)时不调用 reconciler,install 落回 not_declared 占位而不是误报已完成", async () => {
        const { controller, reconciler } = mkController({
            manifestOutcome: { kind: "failed", error: "HTTP 502" },
        });
        const result: any = await controller.discover({ key: "new-svc", baseUrl: "http://svc:9000" }, mkReq());
        expect(reconciler.reconcileOne).not.toHaveBeenCalled();
        expect(result.data.manifest).toMatchObject({ kind: "failed", error: "HTTP 502" });
        expect(result.data.install).toEqual({ status: "not_declared", triggered: false });
    });

    it("manifest rejected 时同样不调用 reconciler,且响应体带上 reason", async () => {
        const { controller, reconciler } = mkController({
            manifestOutcome: { kind: "rejected", reason: "协议版本不支持" },
        });
        const result: any = await controller.discover({ key: "new-svc", baseUrl: "http://svc:9000" }, mkReq());
        expect(reconciler.reconcileOne).not.toHaveBeenCalled();
        expect(result.data.manifest).toMatchObject({ kind: "rejected", reason: "协议版本不支持" });
        expect(result.data.install).toEqual({ status: "not_declared", triggered: false });
    });

    it("manifest unchanged 时同样触发 reconciler(不仅 applied 才触发)", async () => {
        const row = { key: "new-svc", baseUrl: "http://svc:9000", manifest: { install: { required: true } } };
        const { controller, reconciler, registry } = mkController({
            row,
            manifestOutcome: { kind: "unchanged", fingerprint: "fp-1" },
            installOutcome: { key: "new-svc", status: "not_declared", triggered: false },
        });
        await controller.discover({ key: "new-svc", baseUrl: "http://svc:9000" }, mkReq());
        expect(registry.getRawByKey).toHaveBeenCalledWith("new-svc");
        expect(reconciler.reconcileOne).toHaveBeenCalledWith(row);
    });

    it("registerDiscoveryAnchor 拿到的 row 被同步传给 fetchOne,不等 60s 节拍(Requirement 5.2)", async () => {
        const row = { key: "new-svc", baseUrl: "http://svc:9000", manifest: null };
        const { controller, manifests } = mkController({ row });
        await controller.discover({ key: "new-svc", baseUrl: "http://svc:9000" }, mkReq());
        expect(manifests.fetchOne).toHaveBeenCalledWith(row);
    });
});

describe("新服务首次拉取的裁决路径(Requirement 5.3)", () => {
    /**
     * 复用现有 REVIEW_FIELDS 既有测试模式(见 service-manifest.service.spec.ts
     * "manifest 变更裁决"):新登记服务(此前 entryType 默认 "none")首次
     * fetchOne() 拿到声明 entryType:"embed" 的 manifest 时,该字段命中
     * REVIEW_FIELDS,必须进入 manifestPending 等待管理员裁决,落地的 entryType
     * 仍是注册时的 "none",不会被一次拉取直接改变线上入口形态。
     */
    it("新登记服务声明 entryType:embed,落地值仍是 none,manifestPending 非空", async () => {
        // 直接构造一个最小的 ServiceManifestService 场景:mock repo/history,
        // row 是刚被 registerDiscoveryAnchor() 落库的最小记录(entryType: none,
        // manifest: null,从未拉取过)
        const { ServiceManifestService } = await import("../manifest/service-manifest.service");
        const row: any = {
            key: "new-svc",
            name: "new-svc",
            baseUrl: "http://svc:9000",
            enabled: true,
            entryType: "none",
            manifest: null,
            manifestVersion: null,
            manifestFingerprint: null,
            manifestFetchedAt: null,
            manifestFailedAt: null,
            manifestError: null,
            manifestPending: null,
            manifestPendingFingerprint: null,
            manifestPendingFields: null,
            manifestPendingAt: null,
        };
        const repo: any = {
            findOne: jest.fn().mockResolvedValue(row),
            update: jest.fn().mockImplementation(async (_where: any, patch: any) => {
                Object.assign(row, patch);
                return { affected: 1 };
            }),
        };
        const history: any = { insert: jest.fn().mockResolvedValue({}) };
        const reconciler: any = { reconcileOne: jest.fn().mockResolvedValue({ key: "new-svc", status: "not_declared", triggered: false }) };
        const registryService: any = { ensureBuiltinSubappsRegistered: jest.fn().mockResolvedValue(undefined) };

        (global as any).fetch = jest.fn().mockResolvedValue(new Response(JSON.stringify({
                manifestVersion: 1,
                name: "第三方子应用",
                entryType: "embed",
                embedUrl: "/embed/new-svc",
                healthPath: "/health",
                permissions: {},
            }),{status:200,headers:{"Content-Type":"application/json"}}));

        const svc = new ServiceManifestService(repo, history, reconciler, registryService);
        const outcome = await svc.fetchOne(row);

        expect(outcome.kind).toBe("applied");
        // entryType 落地值仍是注册时的 "none"——REVIEW_FIELDS 命中的字段
        // 不直接生效,必须先进 manifestPending 等裁决
        expect(repo.update.mock.calls[0][1].entryType).toBeUndefined();
        expect(row.entryType).toBe("none");
        expect(row.manifestPending).toBeTruthy();
        expect(row.manifestPendingFields.some((f: any) => f.field === "entryType")).toBe(true);

        delete (global as any).fetch;
    });
});
