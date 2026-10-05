import "reflect-metadata";
import * as http from "http";
import * as os from "os";
import * as path from "path";
import * as fs from "fs";
import { Connection } from "typeorm";
import { Test, TestingModule } from "@nestjs/testing";
import { ValidationPipe, INestApplication } from "@nestjs/common";
import request from "supertest";

// 同 `setup.sqlite-integration.spec.ts` 头注释的理由：`AppModule` 的传递
// 依赖里 `shared/config/index.ts` 在模块顶层读一次 `NODE_ENV`，必须在
// `beforeAll` 设置好环境变量之后再用 `require()` 动态加载，不能用文件
// 顶层的 `import`。
import type { AppModule as AppModuleType } from "../../../app.module";
import { TEST_ADMIN_ACCOUNT, TEST_ADMIN_PASSWORD } from "../../../shared/testing/credentials";

/**
 * Feature: subapp-lifecycle-protocol, 任务 19（design.md Testing Strategy
 * "集成测试" 第二个场景，对应 Requirement 8.1, 8.2）。
 *
 * 复用 `setup.sqlite-integration.spec.ts` 的完整 `AppModule` 模式（真实
 * SQLite 文件路径 + supertest + 环境变量隔离清理），验证
 * `POST /api/setup/initialize` 成功后响应体包含 `builtinSubapps` 处理
 * 摘要，且其中部分 `Builtin_Subapp` 的 `baseUrl` 指向未启动端口时，整个
 * 请求仍返回 200——这正是 `builtinSubapps()`（`builtin-subapps.config.ts`）
 * 默认配置的天然状态：`partner-service`/`marketing-service`/`order-service`
 * 默认指向 `localhost:8100`/`localhost:8102`/`localhost:8104`，测试环境
 * 没有真实服务监听这些端口，天然构成"未启动"场景，不需要额外构造。
 *
 * 与 `setup.sqlite-integration.spec.ts` 唯一的关键差异：`SetupService.
 * initializeSystem()` 尾部的 onboard best-effort 步骤（decision 8）会对
 * `PARTNER_SERVICE_BASE_URL`/`MARKETING_SERVICE_BASE_URL`/
 * `ORDER_SERVICE_BASE_URL` 指向的地址发起真实 `fetch()` 调用——本文件
 * 额外起一个真实 HTTP 服务，把其中一个 `Builtin_Subapp`（`partner-service`）
 * 的 baseUrl 环境变量指向它（验证"正常应答"分支），同时刻意不为另外两个
 * （`marketing-service`/`order-service`）起服务、保持其默认端口（验证
 * "未启动端口"分支）——一次测试同时覆盖两种子路径，且不需要修改任何
 * 生产代码。
 *
 * `fetch` polyfill 说明见 `discovery-anchor.integration.spec.ts` 头注释：
 * Jest 27 的 `testEnvironment: "node"` 用全新的 `vm` 沙箱 global，不会
 * 带上 Node 运行时自身的原生 `fetch`，`onboardBuiltinSubapps()` 内部
 * `fetchOne()`/`callInstallEndpoint()` 用的是裸 `fetch(...)`，因此本文件
 * 同样需要在 `beforeAll` 里用 Node `http` 模块手写的最小 polyfill 挂到
 * `global.fetch`。
 */
describe("Setup 安装向导 onboard 阶段真实调用链集成测试(完整 AppModule,Requirement 8.1, 8.2)", () => {
    let app: INestApplication;
    let module: TestingModule;
    let sqliteDbPath: string;
    let partnerServer: http.Server;
    let partnerServerBaseUrl: string;

    const adminAccount = TEST_ADMIN_ACCOUNT;
    const adminPassword = TEST_ADMIN_PASSWORD;

    beforeAll(async () => {
        // 真实起一个 HTTP 服务模拟 partner-service:暴露合法 manifest(不声明
        // install,验证"拉取成功但未声明安装"这条最常见路径),让"其中一个
        // Builtin_Subapp 正常应答"与"另一个未启动"两种情况同时出现在同一次
        // initialize() 调用里
        partnerServer = http.createServer((req, res) => {
            if (req.url === "/.well-known/optimus-manifest" && req.method === "GET") {
                res.writeHead(200, { "Content-Type": "application/json" });
                res.end(JSON.stringify({ manifestVersion: 1, name: "partner-service(集成测试替身)" }));
                return;
            }
            res.writeHead(404);
            res.end();
        });
        await new Promise<void>((resolve) => partnerServer.listen(0, "127.0.0.1", resolve));
        const address = partnerServer.address();
        const port = typeof address === "object" && address ? address.port : 0;
        partnerServerBaseUrl = `http://127.0.0.1:${port}`;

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

        sqliteDbPath = path.join(
            os.tmpdir(),
            `optimus-setup-onboard-test-${Date.now()}-${Math.random().toString(36).slice(2)}.sqlite`,
        );

        process.env.DATABASE_PROVIDER = "sqlite";
        process.env.SQLITE_DATABASE_PATH = sqliteDbPath;
        process.env.NODE_ENV = "e2e";
        process.env.TEST_MODE = "true";
        process.env.BYPASS_CAPTCHA = "true";
        process.env.CACHE_PROVIDER = "memory";
        process.env.STORAGE_PROVIDER = "memory";
        // partner-service 指向真实起的替身服务(验证"正常应答"分支);
        // marketing-service/order-service 刻意不设置,保持
        // builtin-subapps.config.ts 的默认值 http://localhost:8102 /
        // http://localhost:8104(验证"未启动端口"分支,测试环境没有任何
        // 服务监听这两个端口,天然构成"未启动"场景)
        process.env.PARTNER_SERVICE_BASE_URL = partnerServerBaseUrl;
        delete process.env.MARKETING_SERVICE_BASE_URL;
        delete process.env.ORDER_SERVICE_BASE_URL;

        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const { AppModule } = require("../../../app.module") as { AppModule: typeof AppModuleType };

        module = await Test.createTestingModule({
            imports: [AppModule],
        }).compile();

        // 与 setup.sqlite-integration.spec.ts 一致：迁移先于应用初始化，
        // 且缓存/存储走内存实现，避免测试依赖外部服务。
        await module.get(Connection).runMigrations({ transaction: "each" });

        app = module.createNestApplication();
        app.setGlobalPrefix("api");
        app.useGlobalPipes(
            new ValidationPipe({
                transform: true,
                enableDebugMessages: true,
                disableErrorMessages: false,
            }),
        );

        await app.init();
    }, 60000);

    afterAll(async () => {
        if (app) {
            await app.close();
        }
        await new Promise<void>((resolve) => partnerServer.close(() => resolve()));

        delete process.env.DATABASE_PROVIDER;
        delete process.env.SQLITE_DATABASE_PATH;
        delete process.env.NODE_ENV;
        delete process.env.TEST_MODE;
        delete process.env.BYPASS_CAPTCHA;
        delete process.env.CACHE_PROVIDER;
        delete process.env.STORAGE_PROVIDER;
        delete process.env.PARTNER_SERVICE_BASE_URL;
        delete process.env.MARKETING_SERVICE_BASE_URL;
        delete process.env.ORDER_SERVICE_BASE_URL;
        delete (global as any).fetch;

        for (const suffix of ["", "-shm", "-wal", "-journal"]) {
            const filePath = `${sqliteDbPath}${suffix}`;
            if (fs.existsSync(filePath)) {
                fs.unlinkSync(filePath);
            }
        }
    }, 30000);

    it("POST /api/setup/initialize 成功后响应体包含 builtinSubapps 处理摘要,其中一项 baseUrl 指向未启动端口时整体仍返回 200", async () => {
        const response = await request(app.getHttpServer())
            .post("/api/setup/initialize")
            .send({ account: adminAccount, password: adminPassword })
            .expect(201);

        // 业务层 ResultData.ok() 的 code 字段仍是 200(与 HTTP 状态码是两层
        // 独立状态,见 setup.sqlite-integration.spec.ts 头注释同样的说明)
        expect(response.body.code).toBe(200);
        expect(response.body.data).toBeDefined();

        const builtinSubapps = response.body.data.builtinSubapps;
        expect(Array.isArray(builtinSubapps)).toBe(true);
        expect(builtinSubapps).toHaveLength(3); // partner-service + marketing-service + order-service

        const byKey = new Map(builtinSubapps.map((item: any) => [item.key, item]));
        expect(byKey.has("partner-service")).toBe(true);
        expect(byKey.has("marketing-service")).toBe(true);
        expect(byKey.has("order-service")).toBe(true);

        // partner-service:真实替身服务应答成功,manifest 拉取应用成功
        // (不声明 install,onboard 处理摘要为 ok)
        expect((byKey.get("partner-service") as any).status).toBe("ok");

        // marketing-service/order-service:baseUrl 指向未启动端口
        // (localhost:8102/8104 无真实服务监听),fetchOne() 内部 fetch()
        // 连接失败,recordFailure() 记录失败但不抛异常——
        // onboardBuiltinSubapps() 的 try/catch 吞掉后仍标记为 ok
        // (design.md: fetchOne 的 failed/rejected 分支不算异常,只是不
        // 触发 reconciler;只有抛出未捕获异常或行不存在才标记 failed)。
        // 无论具体落在 ok 还是 failed,关键断言是:HTTP 请求本身不受影响
        expect(["ok", "failed"]).toContain((byKey.get("marketing-service") as any).status);
        expect(["ok", "failed"]).toContain((byKey.get("order-service") as any).status);
    });

    it("初始化后再次 GET /api/setup/status 应返回 isInitialized: true(onboard 阶段的网络问题不影响安装向导本身成功)", async () => {
        const response = await request(app.getHttpServer()).get("/api/setup/status").expect(200);
        expect(response.body.data.isInitialized).toBe(true);
    });
});
