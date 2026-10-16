import "reflect-metadata";
import { Test, TestingModule } from "@nestjs/testing";
import { ValidationPipe, INestApplication } from "@nestjs/common";
import request from "supertest";

// 同 `setup.sqlite-integration.spec.ts` 的教训：`shared/config/index.ts` 在模块顶层
// `const env = process.env.NODE_ENV || "production"` 读取一次 `NODE_ENV`，静态 `import`
// 会在 `beforeAll` 设置好环境变量之前就被提升执行。因此必须在 `beforeAll` 里用 `require()`
// 动态加载 `AppModule`，不能用文件顶层的 `import`（`import type` 仅用于类型标注）。
import type { AppModule as AppModuleType } from "../../app.module";

/**
 * Feature: onboarding-seed-abstraction, 任务 9.2（对应 Requirements 4.2）。
 *
 * 验证安装向导端到端流程（`GET /api/setup/status` → `POST /api/setup/initialize` →
 * 再次 `GET /api/setup/status` → `POST /api/login`）在真实 PostgreSQL 实例下同样跑通，
 * 是 `setup.sqlite-integration.spec.ts`（任务 9.1，Requirement 4.1）的引擎替换版——
 * 测试逻辑完全一致，唯一区别是环境变量组合（`DATABASE_PROVIDER=postgresql` 分支）。
 *
 * === 为什么文件名是 `.postgres-integration.ts` 而不是 `.spec.ts` ===
 * 沿用 `category.postgres-integration.ts` 建立的命名模式：这个测试依赖一个真实的
 * PostgreSQL 实例（本地/CI 用 Docker 临时起一个），不是纯内存/本地文件测试。如果这里也叫
 * `.spec.ts`，`npm run test`/CI 默认套件会在没有 PostgreSQL 实例的环境下报错，把"手动
 * 运行一次的验证"错误地变成"日常回归的硬依赖"。故意让文件名不匹配 Jest 默认 `testMatch`
 * 的 `.spec.ts$` 规则，同时**不加入** `jest.unit.config.js` 的 `testMatch` 白名单（该
 * 白名单是精确文件路径级别的，这个文件不在其中，Jest 文件发现阶段就不会捡到它），不需要
 * 额外的 `describe.skip`/环境变量判断逻辑兜底。
 *
 * === 环境变量组合（PostgreSQL 分支，变量名来自 @mosaic-base/database-config
 *     的 `database-config.postgresql.ts`） ===
 * - `DATABASE_PROVIDER=postgresql`
 * - `POSTGRES_HOST`（默认 localhost）
 * - `POSTGRES_PORT`（默认 5432）
 * - `POSTGRES_USERNAME`（默认 optimus）
 * - `POSTGRES_PASSWORD`
 * - `POSTGRES_DATABASE`（默认 optimus）
 *
 * === 关键调研结论：`synchronize` 通过现成的 `DB_SYNCHRONIZE` 环境变量间接传递，
 *     不需要放弃完整 AppModule 改用精简 TestingModule ===
 *
 * `app.module.ts` 的 `TypeOrmModule.forRootAsync` useFactory 逻辑：
 * ```
 * const dbConfig = config.get("db.mysql");                    // 只在 YAML 里配置的是 mysql 字段
 * const dbFactoryConfig = createDatabaseConfig({
 *     synchronize: dbConfig?.synchronize,                     // 来自 db.mysql.synchronize
 *     ...
 * });
 * const isMysql = dbFactoryConfig.type === "mysql";
 * return { ...dbFactoryConfig, ...(isMysql ? dbConfig : {}) }; // provider=postgresql 时 isMysql=false，
 *                                                                // dbFactoryConfig 不会被 dbConfig 覆盖
 * ```
 * 追查 `db.mysql.synchronize` 的取值来源（`packages/optimus-api/src/shared/config/e2e.yml`
 * 第 27 行）：`synchronize: ${DB_SYNCHRONIZE:false}`——这是一个**现成的环境变量开关**，
 * 与 `synchronize` 字段名字面上属于 "mysql" 配置段无关，它只是 YAML 里 `${VAR:default}`
 * 占位符语法读取的一个进程级环境变量，跟 provider 选择完全独立。本文件用
 * `NODE_ENV=e2e`（与任务 9.1 一致，见下方"环境判定"一节），因此配置加载器读取的是
 * `e2e.yml`，`db.mysql.synchronize` = `process.env.DB_SYNCHRONIZE`（未设置则为 `false`）。
 *
 * 于是：只要在本文件里设置 `DB_SYNCHRONIZE=true`，`dbConfig.synchronize` 就是 `true`，
 * 经过 `createDatabaseConfig({ synchronize: true, ... })` → `buildPostgresConfig(true)`
 * （`database-config.postgresql.ts`：`synchronize: synchronize ?? false`）→ 最终
 * `dbFactoryConfig.synchronize === true`；因为 `isMysql` 为 `false`，返回值末尾的
 * `...(isMysql ? dbConfig : {})` 展开空对象，不会把这个 `true` 覆盖回去。
 * **这条路径已经足够让完整 `AppModule` 在 PostgreSQL 分支下拿到 `synchronize: true`**，
 * 不需要放弃"用完整 AppModule + 环境变量"的方式去改用精简 TestingModule。因此本文件与
 * `setup.sqlite-integration.spec.ts` 一样引入完整 `AppModule`——这也是必要的，因为安装
 * 向导链路串联了 `InitializationGuard`（全局 APP_GUARD）、`SetupService`、
 * `DatabaseInitializerService`/`SeedRunnerService`、`UserService.login()`/
 * `BaseService.checkImgCaptcha()` 多个真实模块，精简 TestingModule（只注册
 * `TypeOrmModule.forRoot()` + 几个 feature module）没有办法覆盖 `InitializationGuard`
 * 这个全局 Guard 的注册方式（它是在 `AppModule` 的 `providers` 里以 `APP_GUARD` token
 * 注册的，不会随着单独 import 几个业务 module 而生效）。
 *
 * === 真实 PostgreSQL 实例，且必须是全新/空库 ===
 * 与 `category.postgres-integration.ts` 一样，这个测试需要真实 PostgreSQL 进程，
 * 不是 `:memory:`。但与该文件不同的是：本文件断言"初始化前 `isInitialized` 必须是
 * `false`"，因此**要求连接的 PostgreSQL 数据库是一个从未被本测试初始化过的全新库**
 * （`op_sys_database_info` 表不存在，或存在但没有 `environment='e2e'` 的记录）。
 * 如果针对同一个 PostgreSQL 实例反复运行本文件而不清空数据，第二次运行时"初始化前
 * 应为 false"这条断言会失败（上一次运行已经写入了 `environment='e2e'` 的记录）。
 * 推荐做法（同 `category.postgres-integration.ts` 头注释给出的模式）：每次验证前用
 * Docker 临时起一个全新容器，验证完成后销毁容器，而不是连接一个长期存在的实例。
 *
 * === 环境判定：`NODE_ENV=e2e`，`environment` 字段值不做定制 ===
 * `DatabaseInitializerService`/`SetupService` 里的私有 `getCurrentEnvironment()`
 * 固定逻辑：`NODE_ENV === "e2e"` 或 `TEST_MODE === "true"` 时返回字面量 `"e2e"`，
 * 不接受任何调用方定制——这意味着无论本文件想不想用一个专属字符串（例如
 * `"postgres-integration-test"`）区分 `op_sys_database_info.environment` 列的取值，
 * 只要走 `NODE_ENV=e2e`/`TEST_MODE=true` 这条已有路径，写入的值就一定是 `"e2e"`，
 * 与 `setup.sqlite-integration.spec.ts` 相同。改这段判定逻辑让它接受自定义环境名不在
 * 本任务范围内（会影响 `InitializationGuard`/`BackupSchedulerService` 等其它调用方，
 * 是一个跨越任务边界的改动）。这不构成"用专属字符串避免冲突"这条设计意图的落空：真正
 * 避免冲突的手段是上一节强调的"每次验证用全新/空的 PostgreSQL 库"，而不是
 * `environment` 字段的字面值——只要库是空的，`environment='e2e'` 这条记录在这个库里
 * 独此一份，不会与任何历史数据冲突。
 *
 * 验证码绕过 / DTO 占位值：与任务 9.1 完全一致，见该文件头注释，此处不重复。
 *
 * 环境变量隔离：`afterAll` 清理本文件设置的全部进程级环境变量（`DATABASE_PROVIDER`/
 * `POSTGRES_HOST`/`POSTGRES_PORT`/`POSTGRES_USERNAME`/`POSTGRES_PASSWORD`/
 * `POSTGRES_DATABASE`/`DB_SYNCHRONIZE`/`NODE_ENV`/`TEST_MODE`/`BYPASS_CAPTCHA`），
 * 避免污染同一个 Jest worker 里之后运行的其它测试文件（`jest.unit.config.js` 用
 * `--runInBand`）——不过本文件不会被 `--runInBand` 的常规套件捡到（不在 testMatch
 * 白名单里），这里仍然保留清理逻辑，是防御性写法：一旦本文件未来被显式加入某个手动
 * 运行的 testRegex，清理逻辑不能缺席。
 *
 * === 手动运行方式 ===
 * 1. 起一个临时 PostgreSQL 容器（示例同 `category.postgres-integration.ts`）：
 *      docker run -d --name optimus-pg-test \
 *        -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=optimus_verify \
 *        -p 15432:5432 postgres:15
 * 2. 运行本文件：
 *      DATABASE_PROVIDER=postgresql \
 *      POSTGRES_HOST=localhost POSTGRES_PORT=15432 \
 *      POSTGRES_USERNAME=postgres POSTGRES_PASSWORD=postgres \
 *      POSTGRES_DATABASE=optimus_verify \
 *      npx jest --config jest.unit.config.js \
 *        --testRegex '\.postgres-integration\.ts$' \
 *        --runInBand --forceExit
 * 3. 清理容器：
 *      docker rm -f optimus-pg-test
 */
describe("Setup 安装向导 PostgreSQL 集成测试（真实 PostgreSQL 实例，Requirement 4.2）", () => {
    let app: INestApplication;
    let module: TestingModule;

    const adminAccount = "pgadmin";
    const adminPassword = "test123456";

    const savedEnv: Record<string, string | undefined> = {};

    function setEnv(key: string, value: string): void {
        savedEnv[key] = process.env[key];
        process.env[key] = value;
    }

    beforeAll(async () => {
        setEnv("DATABASE_PROVIDER", "postgresql");
        setEnv("POSTGRES_HOST", process.env.POSTGRES_HOST || "localhost");
        setEnv("POSTGRES_PORT", process.env.POSTGRES_PORT || "5432");
        setEnv("POSTGRES_USERNAME", process.env.POSTGRES_USERNAME || "optimus");
        setEnv("POSTGRES_PASSWORD", process.env.POSTGRES_PASSWORD || "postgres");
        setEnv("POSTGRES_DATABASE", process.env.POSTGRES_DATABASE || "optimus_verify");
        // 见本文件头注释"关键调研结论"一节：这是让完整 AppModule 在 postgresql 分支下
        // 拿到 synchronize: true 的现成开关，来自 e2e.yml 的 `db.mysql.synchronize:
        // ${DB_SYNCHRONIZE:false}`。没有它，PostgreSQL 库不会被自动建表，
        // `ensureDatabaseInfoTable()`/`SeedRunnerService.run()` 建的表能建成，但
        // entity 对应的业务表（op_sys_user/op_sys_role 等）不会存在。
        setEnv("DB_SYNCHRONIZE", "true");
        setEnv("NODE_ENV", "e2e");
        setEnv("TEST_MODE", "true");
        setEnv("BYPASS_CAPTCHA", "true");

        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const { AppModule } = require("../../app.module") as { AppModule: typeof AppModuleType };

        module = await Test.createTestingModule({
            imports: [AppModule],
        }).compile();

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

        for (const key of Object.keys(savedEnv)) {
            if (savedEnv[key] === undefined) {
                delete process.env[key];
            } else {
                process.env[key] = savedEnv[key];
            }
        }
    }, 30000);

    it("初始化前 GET /api/setup/status 应返回 isInitialized: false", async () => {
        const response = await request(app.getHttpServer()).get("/api/setup/status").expect(200);

        expect(response.body.data.isInitialized).toBe(false);
    });

    it("POST /api/setup/initialize 用真实账号密码应初始化成功", async () => {
        // `SetupController.initialize()` 没有 `@HttpCode(200)` 装饰器，NestJS 对 POST
        // 请求的默认响应状态码是 201（业务层的 `ResultData.ok()` 仍然把 `code` 字段设为
        // 200，两者是独立的两层状态）。
        const response = await request(app.getHttpServer())
            .post("/api/setup/initialize")
            .send({ account: adminAccount, password: adminPassword })
            .expect(201);

        expect(response.body.code).toBe(200);
    });

    it("初始化后再次 GET /api/setup/status 应返回 isInitialized: true", async () => {
        const response = await request(app.getHttpServer()).get("/api/setup/status").expect(200);

        expect(response.body.data.isInitialized).toBe(true);
    });

    it("POST /api/login 用刚创建的账号密码应登录成功并返回 token", async () => {
        // 同上：`BaseController.login()` 也没有 `@HttpCode(200)`，POST 的 NestJS 默认
        // HTTP 状态码是 201。
        const response = await request(app.getHttpServer())
            .post("/api/login")
            .send({
                account: adminAccount,
                password: adminPassword,
                captchaId: "test-captcha-id",
                verifyCode: "1234",
            })
            .expect(201);

        expect(response.body.code).toBe(200);
        expect(response.body.data).toBeDefined();
        expect(response.body.data.accessToken).toBeDefined();
    });
});
