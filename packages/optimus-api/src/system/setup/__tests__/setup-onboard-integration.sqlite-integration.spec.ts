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

/** Fresh setup keeps deferred apps unregistered, even when a reachable service address is configured. */
const storageTestRoot = require("node:fs").realpathSync(require("node:fs").mkdtempSync(require("node:path").join(require("node:os").tmpdir(), "mosaic-test-media-")));

describe("Setup excludes deferred business apps (real SQLite and reachable endpoint)", () => {
    let app: INestApplication;
    let module: TestingModule;
    let sqliteDbPath: string;
    let partnerServer: http.Server;
    let partnerServerBaseUrl: string;
    let businessRequests = 0;

    const adminAccount = TEST_ADMIN_ACCOUNT;
    const adminPassword = TEST_ADMIN_PASSWORD;

    beforeAll(async () => {
        partnerServer = http.createServer((req, res) => {
            businessRequests++;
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
        process.env.CACHE_PROVIDER = "memory";
        process.env.STORAGE_PROVIDER = "local";
        process.env.STORAGE_DATA_DIR = storageTestRoot;
        process.env.PARTNER_SERVICE_BASE_URL = partnerServerBaseUrl;
        process.env.MARKETING_SERVICE_BASE_URL = partnerServerBaseUrl;
        process.env.ORDER_SERVICE_BASE_URL = partnerServerBaseUrl;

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
            require("node:fs").rmSync(storageTestRoot, { recursive: true, force: true });
        }
        await new Promise<void>((resolve) => partnerServer.close(() => resolve()));

        delete process.env.DATABASE_PROVIDER;
        delete process.env.SQLITE_DATABASE_PATH;
        delete process.env.NODE_ENV;
        delete process.env.TEST_MODE;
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

    it("initializes without registering or contacting deferred businesses", async () => {
        const response = await request(app.getHttpServer()).post("/api/setup/initialize")
            .send({ account: adminAccount, password: adminPassword }).expect(201);
        expect(response.body.code).toBe(200);
        expect(response.body.data.builtinSubapps).toEqual([]);
        const rows = await app.get(Connection).query("SELECT key FROM op_sys_service_registry");
        for (const key of ["partner-service", "marketing-service", "order-service"]) {
            expect(rows.map(row => row.key)).not.toContain(key);
        }
        expect(businessRequests).toBe(0);
    });

    it("初始化后再次 GET /api/setup/status 应返回 isInitialized: true(onboard 阶段的网络问题不影响安装向导本身成功)", async () => {
        const response = await request(app.getHttpServer()).get("/api/setup/status").expect(200);
        expect(response.body.data.isInitialized).toBe(true);
    });
});
