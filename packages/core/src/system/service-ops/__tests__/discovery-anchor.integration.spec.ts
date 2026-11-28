import "reflect-metadata";
import * as http from "http";
import { createConnection, type Connection } from "typeorm";
import { createDatabaseConfig } from "@mosaic-base/database-config";
import { ServiceEventEntity } from "../entities/service-event.entity";
import { ServiceRegistryEntity } from "../service-registry.entity";
import { ServiceManifestHistoryEntity } from "../service-manifest-history.entity";
import { ApplicationDeclarationEntity } from "../manifest/application-declaration.entity";
import { ServiceEventService } from "../service-event.service";
import { ServiceRegistryService } from "../service-registry.service";
import { ServiceManifestService } from "../manifest/service-manifest.service";
import { ServiceInstallReconcilerService } from "../service-install-reconciler.service";
import { ServiceOpsController } from "../service-ops.controller";

/**
 * Feature: subapp-lifecycle-protocol, 任务 18（design.md Testing Strategy
 * "集成测试" 第一个场景，对应 Requirement 5.2）。
 *
 * 与 `discovery-anchor.controller.spec.ts`（mock 三个协作方，只钉住
 * `ServiceOpsController.discover()` 自己的编排逻辑）不同，本文件起一个
 * *真实* Node `http.createServer()` 暴露 `.well-known/mosaic-manifest`
 * 与 `.well-known/mosaic-install` 两个端点，并把 `ServiceRegistryService`/
 * `ServiceManifestService`/`ServiceInstallReconcilerService`/
 * `ServiceOpsController` 这条真实协作链直接 `new` 出来接到一个真实的内存
 * SQLite 连接上——与
 * `manifest/__tests__/builtin-subapp-parity.property.spec.ts`/
 * `manifest/__tests__/service-manifest-fetch-scope.property.spec.ts` 同样
 * 的建库方式：`createDatabaseConfig()`（来自 `@mosaic-base/database-config`）
 * 组装 sqlite 连接配置 + `typeorm` 的 `createConnection()`，不搭建完整
 * NestJS `TestingModule`——这条链路的 4 个 provider 都没有复杂的 Nest
 * 特性依赖（`@Interval`/`OnApplicationBootstrap` 均不会被触发，见下），
 * 直接 `new` 出来即可，减少一层模块编译开销。
 *
 * 验证目标：一次 `discover()` 调用（`ServiceOpsController.discover()` 方法
 * 本身不做任何 HTTP 框架相关的转换，直接调用它语义等价于过 HTTP 层）后，
 * 该服务的 `manifestFetchedAt`/`installStatus` 均已就位，不需要等待 60 秒
 * 节拍——`ServiceManifestService`/`ServiceInstallReconcilerService` 的
 * `@Interval`/`OnApplicationBootstrap` 均未被触发（本文件不调用
 * `app.init()`，不启动 Nest 生命周期），落库结果完全来自 `discover()`
 * 内部同步调用的 `fetchOne()`+`reconcileOne()` 快路径。
 */
describe("集成测试:Discovery_Anchor 端到端(真实 HTTP 服务,Requirement 5.2)", () => {
    let connection: Connection;
    let controller: ServiceOpsController;
    let registry: ServiceRegistryService;
    let server: http.Server;
    let baseUrl: string;

    const SERVICE_KEY = "discovery-anchor-it-svc";

    beforeAll(async () => {
        // 真实 HTTP 服务:暴露合法 manifest(声明 install.required:true)与
        // 一个总是 2xx 的 install 端点
        server = http.createServer((req, res) => {
            if (req.url === "/.well-known/mosaic-manifest" && req.method === "GET") {
                res.writeHead(200, { "Content-Type": "application/json" });
                res.end(
                    JSON.stringify({
                        manifestVersion: 1,
                        name: "Discovery Anchor 集成测试子应用",
                        healthPath: "/health",
                        install: { required: true, version: 1 },
                    }),
                );
                return;
            }
            if (req.url === "/.well-known/mosaic-install" && req.method === "POST") {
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

        // Exercise native response streams and abort behavior, as in the production runtime.
        (global as any).fetch = require("node:vm").runInThisContext("fetch");

        process.env.DATABASE_PROVIDER = "sqlite";
        process.env.SQLITE_DATABASE_PATH = ":memory:";

        const config = createDatabaseConfig({
            entities: [ServiceEventEntity, ServiceRegistryEntity, ServiceManifestHistoryEntity, ApplicationDeclarationEntity],
        });
        connection = await createConnection({ ...config, name: "discovery-anchor-integration" } as never);

        const eventRepo = connection.getRepository(ServiceEventEntity);
        const registryRepo = connection.getRepository(ServiceRegistryEntity);
        const historyRepo = connection.getRepository(ServiceManifestHistoryEntity);

        const events = new ServiceEventService(eventRepo as never);
        registry = new ServiceRegistryService(registryRepo as never, events);
        const reconciler = new ServiceInstallReconcilerService(registryRepo as never);
        const manifests = new ServiceManifestService(registryRepo as never, historyRepo as never, reconciler, registry);

        // ServiceOpsController 构造函数第二个参数是 ServiceProbeService,
        // discover() 不使用它,用一个占位对象即可,不需要真实探测逻辑
        controller = new ServiceOpsController(events, {} as never, registry, manifests, reconciler, {} as never);
    }, 60000);

    afterAll(async () => {
        await new Promise<void>((resolve) => server.close(() => resolve()));
        if (connection) await connection.close();
        delete process.env.DATABASE_PROVIDER;
        delete process.env.SQLITE_DATABASE_PATH;
        (global as any).fetch = require("node:vm").runInThisContext("fetch");
    }, 30000);

    it("一次 discover() 调用后 manifestFetchedAt/installStatus 均已就位,不等 60s 节拍", async () => {
        const result: any = await controller.discover(
            { key: SERVICE_KEY, baseUrl },
            { user: { account: "it-tester" } } as any,
        );

        // 响应体组合结果(Requirement 5.4):manifest 与 install 两部分都要有
        expect(result.data.manifest.kind).toBe("applied");
        expect(result.data.install.status).toBe("installed");
        expect(result.data.install.triggered).toBe(true);

        // 落库结果:直接查 Discovery_Anchor 注册的原始行,不经过 toEntry() 转换
        const row = await registry.getRawByKey(SERVICE_KEY);
        expect(row).toBeTruthy();
        expect(row!.manifestFetchedAt).toBeInstanceOf(Date);
        expect(row!.manifestFailedAt).toBeNull();
        expect(row!.manifest).toMatchObject({ install: { required: true, version: 1 } });

        // installStatus 已从初始 not_declared 推进到 installed(manifest 声明了
        // install.required:true,且真实 HTTP install 端点返回了 2xx)
        expect(row!.installStatus).toBe("installed");
        expect(row!.installFingerprint).toBeTruthy();
        expect(row!.installedAt).toBeInstanceOf(Date);
        expect(row!.installFailedAt).toBeNull();
    });
});
