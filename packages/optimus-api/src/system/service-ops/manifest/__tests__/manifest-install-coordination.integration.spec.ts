import "reflect-metadata";
import * as http from "http";
import { createConnection, type Connection } from "typeorm";
import { createDatabaseConfig } from "@mosaic-base/database-config";
import { ServiceRegistryEntity } from "../../service-registry.entity";
import { ServiceManifestHistoryEntity } from "../../service-manifest-history.entity";
import { ServiceInstallReconcilerService } from "../../service-install-reconciler.service";
import { ServiceRegistryService } from "../../service-registry.service";
import { ServiceEventEntity } from "../../entities/service-event.entity";
import { ServiceEventService } from "../../service-event.service";
import { ServiceManifestService } from "../service-manifest.service";

/**
 * Feature: subapp-lifecycle-protocol, 任务 20（design.md Testing Strategy
 * "集成测试" 第三个场景，对应 Requirement 3.1，呼应 Architecture 决策 3）。
 *
 * 不等待真实 60 秒节拍：`@Interval(60_000)` 装饰器本身不参与本测试
 * （`ServiceManifestService.fetchAll()` 是一个普通的可直接调用的
 * `async` 方法，`@Interval` 只是让 Nest 的 `SchedulerRegistry` 额外注册
 * 一个定时触发，不影响直接 `await service.fetchAll()` 的语义），直接
 * "模拟 `@Interval` 的触发"就是直接调用 `fetchAll()` 本身。
 *
 * 验证目标（决策 3 的协作时序设计）：一次 `fetchOne()` 返回 `applied` 后，
 * 同一轮 `fetchAll()` 内 `reconcileOne()` 确实被调用，且拿到的是拉取后的
 * 最新 `manifest`（不是调用 `fetchAll()` 之前、`row` 还在内存里的旧值）——
 * 用真实内存 SQLite（不 mock repository，`fetchOne()`/`reconcileOne()` 的
 * 数据库读写全部走真实 TypeORM 连接）+ 真实 HTTP 服务（暴露声明了
 * `install.required:true` 的合法 manifest 与一个总是 2xx 的安装端点）
 * 组装完整协作链，断言：
 * (1) `reconcileOne()` 被调用时接收到的 `row.manifest` 深度等于 HTTP 服务
 *     响应的 manifest 内容（`fetchOne()` 拉取后的最新值），而不是调用
 *     `fetchAll()` 之前那个 `manifest: null` 的旧值；
 * (2) 落库结果上 `installStatus` 推进到 `installed`，证明 reconciler 确实
 *     在同一轮内被调用并完成了安装判断，不是"要等下一轮 60 秒节拍"。
 *
 * 建库方式与
 * `manifest/__tests__/service-manifest-fetch-scope.property.spec.ts`/
 * `manifest/__tests__/builtin-subapp-parity.property.spec.ts` 一致：
 * `createDatabaseConfig()` + `createConnection()`，不搭建完整 NestJS
 * `TestingModule`。`fetch` polyfill 说明见
 * `../../__tests__/discovery-anchor.integration.spec.ts` 头注释。
 */
describe("集成测试:60 秒节拍内 manifest 与 install 协同时序(Requirement 3.1)", () => {
    let connection: Connection;
    let registry: ServiceRegistryService;
    let manifestService: ServiceManifestService;
    let reconciler: ServiceInstallReconcilerService;
    let server: http.Server;
    let baseUrl: string;
    let reconcileOneSpy: jest.SpyInstance;

    const SERVICE_KEY = "coordination-it-svc";

    beforeAll(async () => {
        server = http.createServer((req, res) => {
            if (req.url === "/.well-known/optimus-manifest" && req.method === "GET") {
                res.writeHead(200, { "Content-Type": "application/json" });
                res.end(
                    JSON.stringify({
                        manifestVersion: 1,
                        name: "60s 节拍协同集成测试子应用",
                        healthPath: "/health",
                        install: { required: true, version: 1 },
                    }),
                );
                return;
            }
            if (req.url === "/.well-known/optimus-install" && req.method === "POST") {
                res.writeHead(200, { "Content-Type": "application/json" });
                res.end(JSON.stringify({ ok: true }));
                return;
            }
            res.writeHead(404);
            res.end();
        });
        await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
        const address = server.address();
        const port = typeof address === "object" && address ? address.port : 0;
        baseUrl = `http://127.0.0.1:${port}`;

        // fetch polyfill(见头注释):最小实现,覆盖 GET/POST + res.ok/status/json()
        const minimalFetchPolyfill = (
            url: string,
            init?: { method?: string; signal?: AbortSignal },
        ): Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }> => {
            return new Promise((resolve, reject) => {
                const req = http.request(url, { method: init?.method ?? "GET" }, (res) => {
                    const chunks: Buffer[] = [];
                    res.on("data", (chunk) => chunks.push(chunk));
                    res.on("end", () => {
                        const status = res.statusCode ?? 0;
                        const body = Buffer.concat(chunks).toString("utf8");
                        resolve({
                            ok: status >= 200 && status < 300,
                            status,
                            json: async () => (body ? JSON.parse(body) : null),
                        });
                    });
                });
                req.on("error", reject);
                if (init?.signal) {
                    init.signal.addEventListener("abort", () => req.destroy(new Error("aborted")));
                }
                req.end();
            });
        };
        (global as any).fetch = minimalFetchPolyfill;

        process.env.DATABASE_PROVIDER = "sqlite";
        process.env.SQLITE_DATABASE_PATH = ":memory:";

        const config = createDatabaseConfig({
            entities: [ServiceEventEntity, ServiceRegistryEntity, ServiceManifestHistoryEntity],
        });
        connection = await createConnection({ ...config, name: "manifest-install-coordination-integration" } as never);

        const eventRepo = connection.getRepository(ServiceEventEntity);
        const registryRepo = connection.getRepository(ServiceRegistryEntity);
        const historyRepo = connection.getRepository(ServiceManifestHistoryEntity);

        const events = new ServiceEventService(eventRepo as never);
        registry = new ServiceRegistryService(registryRepo as never, events);
        reconciler = new ServiceInstallReconcilerService(registryRepo as never);
        manifestService = new ServiceManifestService(registryRepo as never, historyRepo as never, reconciler, registry);

        // 预先登记一行:entryType="embed"(命中 fetchAll() 的拉取范围,不依赖
        // manifestFetchedAt IS NULL 分支),manifest 初始为 null——这个 null
        // 就是"调用 fetchAll() 之前、row 还在内存里的旧值",用来对照
        // reconcileOne() 实际拿到的内容是不是拉取后的新值
        await registryRepo.save(
            registryRepo.create({
                key: SERVICE_KEY,
                name: SERVICE_KEY,
                baseUrl,
                enabled: true,
                entryType: "embed",
                trustLevel: "third-party",
                grants: [],
                manifest: null,
                installStatus: "not_declared",
            }),
        );
    }, 60000);

    afterAll(async () => {
        await new Promise<void>((resolve) => server.close(() => resolve()));
        if (connection) await connection.close();
        delete process.env.DATABASE_PROVIDER;
        delete process.env.SQLITE_DATABASE_PATH;
        delete (global as any).fetch;
    }, 30000);

    afterEach(() => {
        if (reconcileOneSpy) reconcileOneSpy.mockRestore();
    });

    it("模拟 @Interval 触发(直接调用 fetchAll()):同一轮内 reconcileOne() 被调用且拿到拉取后的最新 manifest", async () => {
        reconcileOneSpy = jest.spyOn(reconciler, "reconcileOne");

        // "模拟 @Interval 的触发":@Interval 装饰器本身只是注册定时调用,
        // fetchAll() 是一个普通方法,直接调用即等价于模拟一次节拍触发
        await manifestService.fetchAll();

        expect(reconcileOneSpy).toHaveBeenCalledTimes(1);
        const rowPassedToReconciler = reconcileOneSpy.mock.calls[0][0] as ServiceRegistryEntity;

        // 关键断言(1):reconciler 拿到的 manifest 是拉取后的最新内容,
        // 不是调用 fetchAll() 之前那个 manifest:null 的旧值
        expect(rowPassedToReconciler.manifest).not.toBeNull();
        expect(rowPassedToReconciler.manifest).toMatchObject({ install: { required: true, version: 1 } });
        expect(rowPassedToReconciler.key).toBe(SERVICE_KEY);

        // 关键断言(2):同一轮内 reconciler 确实完成了安装判断,installStatus
        // 推进到 installed,不是"要等下一轮 60 秒节拍才处理"
        const registryRepo = connection.getRepository(ServiceRegistryEntity);
        const finalRow = await registryRepo.findOne({ where: { key: SERVICE_KEY } });
        expect(finalRow).toBeTruthy();
        expect(finalRow!.installStatus).toBe("installed");
        expect(finalRow!.installFingerprint).toBeTruthy();
        expect(finalRow!.installedAt).toBeInstanceOf(Date);
        expect(finalRow!.manifestFetchedAt).toBeInstanceOf(Date);
    });
});
