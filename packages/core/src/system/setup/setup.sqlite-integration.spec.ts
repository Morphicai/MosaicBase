import "reflect-metadata";
import * as os from "os";
import * as path from "path";
import * as fs from "fs";
import { Test, TestingModule } from "@nestjs/testing";
import { ValidationPipe, INestApplication } from "@nestjs/common";
import request from "supertest";
import { Connection } from "typeorm";
import { AuthConnectionEntity } from "../client-auth/entities/auth-connection.entity";
import { AuthIdentityDomainEntity } from "../client-auth/entities/auth-identity-domain.entity";
import { AuthRealmConnectionEntity } from "../client-auth/entities/auth-realm-connection.entity";
import { AuthRealmEntity } from "../client-auth/entities/auth-realm.entity";
import { UserEntity } from "../user/user.entity";
import { RoleEntity } from "../role/entities/role.entity";
import { CategoryEntity } from "../category/entities/category.entity";
import { SiteEntity } from "../site/site.entity";

// `AppModule` 的传递依赖里，`shared/config/index.ts` 在模块顶层
// `const env = process.env.NODE_ENV || "production"` 读取一次
// `NODE_ENV`（不是在导出的工厂函数调用时才读）。静态 `import` 会在文件里
// 任何 `beforeAll` 运行之前就被提升执行，那时 `NODE_ENV` 还是 Jest 默认
// 设置的 `"test"`（对应不存在的 `test.yml`），不是本文件想要的 `"e2e"`。
// 因此必须在 `beforeAll` 里设置好环境变量之后，再用 `require()` 动态加载
// `AppModule`，不能用文件顶层的 `import`（`import type` 仅用于类型，不
// 产生运行时 require）。
import type { AppModule as AppModuleType } from "../../app.module";
import { TEST_ADMIN_ACCOUNT, TEST_ADMIN_PASSWORD } from "../../shared/testing/credentials";

/**
 * Feature: onboarding-seed-abstraction, 任务 9.1（可选属性测试之外的补充集成测试，
 * 对应 Requirements 4.1）。
 *
 * 与 `category.sqlite-integration.spec.ts`（起一个只包含单个 entity 的最小
 * `TypeOrmModule.forRoot()`）不同，本文件需要验证的是"真实安装向导端到端流程在
 * SQLite 下跑通"——`GET /api/setup/status` → `POST /api/setup/initialize` →
 * 再次 `GET /api/setup/status` → `POST /api/login`，这条链路串联了
 * `InitializationGuard`（全局 APP_GUARD）、`SetupService`、
 * `DatabaseInitializerService`/`SeedRunnerService`、`UserService.login()`/
 * `LoginProtectionService` 多个真实模块，因此必须引入完整的
 * `AppModule`（`Test.createTestingModule({ imports: [AppModule] }).compile()`），
 * 不能像 `category.sqlite-integration.spec.ts` 那样只注册单个 entity。
 *
 * 真实文件路径而非 `:memory:`：`SQLITE_DATABASE_PATH` 指向 `os.tmpdir()` 下一个
 * 带随机后缀的文件（避免并发测试互相踩踏），`afterAll` 删除该文件及其可能生成的
 * `-shm`/`-wal` 附属文件（better-sqlite3 默认 journal 模式不是 WAL，但即使切换到
 * WAL 也不会遗留资源——一并清理是防御性写法，不依赖具体 journal 模式假设）。
 *
 * 环境变量在 afterAll 恢复。正常账号密码登录使用真实保护策略，
 * 安装后的登录阈值与转发头检查使用真实保护策略，无测试直通。
 *
 * `SetupService.getCurrentEnvironment()` 在 `NODE_ENV=e2e` 时把当前环境固定
 * 判定为 `"e2e"`——这与 `initialize-system-rollback.property.spec.ts` 每次迭代
 * 换用不同 `NODE_ENV` 字符串（`property3-${counter}`）的做法不同：本文件只跑
 * 一次完整流程（不是 100 次属性测试迭代），且每次运行使用独立的临时 SQLite
 * 文件（全新数据库，不会有残留的 `environment='e2e'` 记录），因此不需要担心
 * 和其它同时跑的测试文件共享同一个数据库/`environment` 冲突。
 */
const storageTestRoot = require("node:fs").realpathSync(require("node:fs").mkdtempSync(require("node:path").join(require("node:os").tmpdir(), "mosaic-test-media-")));

describe("Setup 安装向导 SQLite 集成测试（真实文件路径，非 :memory:，Requirement 4.1）", () => {
    let app: INestApplication;
    let module: TestingModule;
    let sqliteDbPath: string;

    const adminAccount = TEST_ADMIN_ACCOUNT;
    const adminPassword = TEST_ADMIN_PASSWORD;

    beforeAll(async () => {
        sqliteDbPath = path.join(os.tmpdir(), `mosaic-setup-test-${Date.now()}-${Math.random().toString(36).slice(2)}.sqlite`);

        process.env.DATABASE_PROVIDER = "sqlite";
        process.env.SQLITE_DATABASE_PATH = sqliteDbPath;
        process.env.NODE_ENV = "e2e";
        process.env.TEST_MODE = "true";
        process.env.CACHE_PROVIDER = "memory";
        process.env.STORAGE_PROVIDER = "local";
        process.env.STORAGE_DATA_DIR = storageTestRoot;

        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const { AppModule } = require("../../app.module") as { AppModule: typeof AppModuleType };

        module = await Test.createTestingModule({
            imports: [AppModule],
        }).compile();

        // Match the production entrypoint: migrations run before application
        // initialization. Automatic synchronize is not an installation path.
        await module.get(Connection).runMigrations({ transaction: 'each' });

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

        delete process.env.DATABASE_PROVIDER;
        delete process.env.SQLITE_DATABASE_PATH;
        delete process.env.NODE_ENV;
        delete process.env.TEST_MODE;
        delete process.env.CACHE_PROVIDER;
        delete process.env.STORAGE_PROVIDER;

        for (const suffix of ["", "-shm", "-wal", "-journal"]) {
            const filePath = `${sqliteDbPath}${suffix}`;
            if (fs.existsSync(filePath)) {
                fs.unlinkSync(filePath);
            }
        }
    }, 30000);

    it("初始化前 GET /api/setup/status 应返回 isInitialized: false", async () => {
        const response = await request(app.getHttpServer()).get("/api/setup/status").expect(200);

        expect(response.body.data.isInitialized).toBe(false);
    });

    it("POST /api/setup/initialize 用真实账号密码应初始化成功", async () => {
        // `SetupController.initialize()` 没有 `@HttpCode(200)` 装饰器，
        // NestJS 对 POST 请求的默认响应状态码是 201（业务层的 `ResultData.ok()`
        // 仍然把 `code` 字段设为 200，两者是独立的两层状态——HTTP 状态码由
        // NestJS 路由处理器决定，`code` 字段是 `ResultData` 自己的业务约定）。
        const responses = await Promise.all([0, 1].map(() => request(app.getHttpServer())
            .post("/api/setup/initialize").send({ account: adminAccount, password: adminPassword })));
        expect(responses.map(response => response.status).sort()).toEqual([201,409]);
        const response = responses.find(response => response.status === 201);
        expect(response.body.code).toBe(200);
        const created = await app.get(Connection).getRepository(UserEntity).findOne({ account: adminAccount });
        expect(created.fullName).toBe('System administrator');
        expect((await app.get(Connection).getRepository(RoleEntity).find({ order: { id: "ASC" } })).map(role => role.name)).toEqual([
            "Administrator", "Content editor", "Read-only reviewer", "Operations", "Developer", "Product manager", "Growth marketer",
        ]);
        const categories = await app.get(Connection).getRepository(CategoryEntity).find({ order: { sortWeight: "DESC" } });
        expect(categories.map(row => row.code)).toEqual(["blog", "announcements", "product", "research", "safety", "case-studies"]);
        expect(categories.some(row => row.isBuiltIn)).toBe(false);
        const site = await app.get(Connection).getRepository(SiteEntity).findOne({ key: 'main' });
        expect(site.config.defaultLanguage).toBe('en-US');
    });

    it("初始化后再次 GET /api/setup/status 应返回 isInitialized: true", async () => {
        const response = await request(app.getHttpServer()).get("/api/setup/status").expect(200);

        expect(response.body.data.isInitialized).toBe(true);
    });

    it("已安装后匿名初始化另一账号必须被拒绝，不能新增管理员", async () => {
        const before = await app.get(Connection).getRepository('op_sys_user').count();
        const response = await request(app.getHttpServer()).post('/api/setup/initialize')
            .send({ account: 'secondadmin', password: 'test-only-password' });
        expect(response.status).toBe(409);
        expect(await app.get(Connection).getRepository('op_sys_user').count()).toBe(before);
    });

    it("初始化事务写入默认 Auth 边界，迁移预留的登录路径保持停用", async () => {
        const connection = app.get(Connection);
        const domains = await connection.getRepository(AuthIdentityDomainEntity).find();
        const connections = await connection.getRepository(AuthConnectionEntity).find();
        const realms = await connection.getRepository(AuthRealmEntity).find();
        const bindings = await connection.getRepository(AuthRealmConnectionEntity).find();

        expect(domains).toHaveLength(1);
        expect(connections.every(connection => !connection.enabled)).toBe(true);
        expect(realms).toHaveLength(1);
        expect(bindings.every(binding => !binding.enabled || connections.some(connection =>
            connection.connectionId === binding.connectionId && !connection.enabled))).toBe(true);
    });

    it("POST /api/login 用刚创建的账号密码应登录成功并返回 token", async () => {
        // 同上：`BaseController.login()` 也没有 `@HttpCode(200)`，POST 的
        // NestJS 默认 HTTP 状态码是 201。
        const response = await request(app.getHttpServer())
            .post("/api/login")
            .send({
                account: adminAccount,
                password: adminPassword,
            })
            .expect(201);

        expect(response.body.code).toBe(200);
        expect(response.body.data).toBeDefined();
        expect(response.body.data.accessToken).toBeDefined();
    });

    it("管理员登录按真实策略触发挑战，伪造转发头不能绕过账号限流", async () => {
        for (let i = 0; i < 10; i++) {
            const response = await request(app.getHttpServer()).post("/api/login")
                .set("X-Forwarded-For", `203.0.113.${i + 1}`)
                .send({ account: "not-installed-limit", password: "incorrect-password" });
            expect(response.body.code).toBe(i < 3 ? 200002 : 200005);
            expect(response.body.data.protection.challengeRequired).toBe(i >= 2);
        }
        const blocked = await request(app.getHttpServer()).post("/api/login")
            .set("X-Forwarded-For", "198.51.100.1")
            .send({ account: "not-installed-limit", password: "incorrect-password" });
        expect(blocked.body.code).toBe(200006);
        expect(blocked.body.data.protection.retryAfterSeconds).toBeGreaterThan(0);
        expect(blocked.body.data.protection.retryAfterSeconds).toBeLessThanOrEqual(60);
        const challenge = await request(app.getHttpServer()).post("/api/login/challenge").send({ account: "not-installed-limit" });
        expect(challenge.body.code).toBe(200);
        expect(challenge.body.data.parameters.algorithm).toBe("PBKDF2/SHA-256");
        await request(app.getHttpServer()).get("/api/captcha/img").expect(404);
    });
});
