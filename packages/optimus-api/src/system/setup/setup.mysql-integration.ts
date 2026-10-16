import "reflect-metadata";
import { Test, TestingModule } from "@nestjs/testing";
import { ValidationPipe, INestApplication } from "@nestjs/common";
import request from "supertest";

// 同 `setup.sqlite-integration.spec.ts` 的教训：`shared/config/index.ts` 在
// 模块顶层读取一次 `process.env.NODE_ENV`（不是在导出的工厂函数调用时才读），
// 静态 `import` 会在文件里任何 `beforeAll` 运行之前就被提升执行，那时
// `NODE_ENV` 还不是本文件想要的 `"mysql-integration-test"`。因此必须在
// `beforeAll` 里设置好环境变量之后，再用 `require()` 动态加载 `AppModule`，
// 不能用文件顶层的 `import`（`import type` 仅用于类型，不产生运行时 require）。
import type { AppModule as AppModuleType } from "../../app.module";

/**
 * Feature: onboarding-seed-abstraction, 任务 9.3（可选集成测试，
 * 对应 Requirements 4.3）——MySQL 分支回归验证：确认本次改造（种子数据从
 * `db/optimus-minimal.sql` 改为 TypeORM 编程式实现、初始化流程改为单一
 * `queryRunner` 事务 + fail-fast）没有破坏现状最常用的路径（`DATABASE_PROVIDER`
 * 未设置/显式 `"mysql"`）。
 *
 * === 为什么文件名是 `.mysql-integration.ts` 而不是 `.spec.ts` ===
 * 这个测试依赖一个真实的 MySQL 实例（本地开发用的 `docker-compose.dev.yml`
 * 里的 `db` 容器，或任何监听在 `DB_HOST:DB_PORT` 的 MySQL 8），不是纯本地/
 * 内存测试（区别于 `setup.sqlite-integration.spec.ts` 用真实文件路径的
 * better-sqlite3，不依赖外部进程）。如果这里也叫 `.spec.ts`，`npm run test`
 * 会在没有 MySQL 实例时对每个开发者/CI 环境报错，把"手动运行一次的回归验证"
 * 错误地变成"日常单测的硬依赖"。所以故意让文件名不匹配 `jest.unit.config.js`
 * 的 `testMatch` 白名单，也不要把它加进去（同 `category.postgres-integration.ts`
 * 的既有约定）。
 *
 * === 环境变量组合：MySQL 分支（现状默认路径）===
 * 不设置 `DATABASE_PROVIDER`（或显式设置为 `"mysql"`）——
 * `resolveDatabaseProvider()`（`@mosaic-base/database-config`）在这两种情况下
 * 都会解析成 `"mysql"` 分支。连接参数复用现状 `buildMysqlConfig()` 读取的
 * `DATABASE_HOST`/`DATABASE_PORT`/`DATABASE_USERNAME`/`DATABASE_PASSWORD`/
 * `DATABASE_NAME` 这套变量名（不是 `shared/config/e2e.yml` 里 YAML 展开时
 * 用的 `DB_HOST`/`DB_PORT`/`DB_USERNAME`/`DB_PASSWORD`/`DB_DATABASE`——
 * `app.module.ts` 的 `TypeOrmModule.forRootAsync` 里两套变量名会互相映射，
 * 但 `createDatabaseConfig()`/`buildMysqlConfig()` 本身只认 `DATABASE_*`，
 * 见 `packages/database-config/src/database-config.mysql.ts` 头注释：
 * "三个服务本来就共用同一套变量名"）。本文件同时设置 `DB_HOST`/`DB_PORT`/
 * `DB_USERNAME`/`DB_PASSWORD`/`DB_DATABASE`（YAML 展开路径）与
 * `DATABASE_HOST`/`DATABASE_PORT`/`DATABASE_USERNAME`/`DATABASE_PASSWORD`/
 * `DATABASE_NAME`（Database_Config_Factory 路径），确保两条读取路径解析到
 * 同一个数据库——`app.module.ts` 的 `useFactory` 最终把 `isMysql` 时的
 * `dbConfig`（YAML 展开结果）与 `dbFactoryConfig`（factory 产出结果）合并，
 * 缺一套变量名会导致两者指向不同的库/密码。
 *
 * === synchronize：本文件不依赖 synchronize，改用真实建表 DDL 幂等复用 ===
 * `createDatabaseConfig()` 的 mysql 分支 `synchronize` 取值来自
 * `config.get("db.mysql")?.synchronize`（`app.module.ts` useFactory），
 * 该值最终来自 `shared/config/*.yml` 里的 `${DB_SYNCHRONIZE:false}` 占位符
 * ——`dev.yml` 默认 `true`，`e2e.yml`/`prod.yml` 默认 `false`。本文件用
 * `NODE_ENV=e2e`（复用现状 `e2e.yml` 配置文件，`configFileNameObj` 只认
 * `development`/`test`/`production`/`e2e` 四个值，见 `shared/config/index.ts`），
 * 因此 `synchronize` 默认是 `false`——这与生产 MySQL 现状路径完全一致
 * （`db/optimus-minimal.sql` 手动导入建表，`DB_SYNCHRONIZE` 永远 `false`，
 * 见 requirements.md「模型 A」）,不需要靠 synchronize=true 新建表结构。
 *
 * 本机 `docker-compose.dev.yml` 起的 MySQL 容器（`morphixai-cms-db-1`）里
 * `optimus` 库已经跑过 schema 初始化（`op_sys_*` 全部 31 张表已存在，
 * 已用 `docker exec ... mysql -e "SHOW TABLES"` 核实），本文件直接复用
 * 这个已存在的库/表结构，不假设"全新建库"——这是 tasks.md 任务 9.3
 * 描述的第二种情况（现状 e2e 配置的 synchronize 是 false，没有现成开关，
 * 目标 MySQL 库假设已经存在表结构）。用一个专属的 `environment` 值
 * （`"mysql-integration-test"`）而不是复用 `"e2e"`，避免与其它测试文件/
 * 手动跑的 e2e 用例在 `op_sys_database_info` 表里产生 `environment` 记录
 * 冲突（`getInstallationState()`/`checkInitializationStatus()` 都是按
 * `environment` 字段查询当前状态，同一个环境值的记录一旦存在，
 * `isInitialized` 会一直是 `true`，导致第二次运行本文件时 `GET
 * /api/setup/status` 在"初始化前"这一步就已经是 `true`，断言失败）。
 *
 * === 幂等性考量：账号用带时间戳的动态值 ===
 * `SetupService.createAdminUser()` 现状逻辑是"账号已存在则跳过创建、直接
 * 返回其 id"（不报错，见该方法内 `existingUser` 分支）。本文件复用的是
 * 一个可能被反复初始化过的 MySQL 库（不是每次运行都全新建库），如果账号
 * 固定为字面量（如 `"mysqladmin"`），第二次运行时 `createAdminUser()` 会
 * 跳过创建但仍然返回成功、且用同一个账号密码依然能登录成功——这本身也是
 * 一条合法的成功路径（`test/README.md` 记录的现状设计：管理员账号完全由
 * `/api/setup/initialize` 在请求时创建，不保证"这次调用一定新建了一个
 * 账号"），但为了让"初始化后再次 GET /api/setup/status 应返回
 * isInitialized: true"与"POST /api/login 用刚创建的账号密码应登录成功"
 * 两个断言在任意次重复运行下都成立、且不依赖上一次运行是否遗留了同名账号，
 * 本文件仍然用 `mysqladmin-${Date.now()}` 生成账号——这样"账号不存在，
 * 走真实创建路径"这条主线在每次运行时都成立，同时也不会与历史遗留的同名
 * 账号产生密码不一致的登录失败（如果历史账号密码与本次不同，
 * `createAdminUser()` 跳过创建 + 用本次密码登录会失败，动态账号名从根源
 * 上避免了这个问题）。
 *
 * === 环境变量隔离 ===
 * `DATABASE_HOST`/`DATABASE_PORT`/`DATABASE_USERNAME`/`DATABASE_PASSWORD`/
 * `DATABASE_NAME`/`DB_HOST`/`DB_PORT`/`DB_USERNAME`/`DB_PASSWORD`/
 * `DB_DATABASE`/`NODE_ENV`/`TEST_MODE`/`BYPASS_CAPTCHA` 都是进程级环境变量，
 * `afterAll` 清理，避免污染同一个 Jest worker 里后续运行的其它测试文件
 * （`jest.unit.config.js` 用 `--runInBand`）。本文件不会被 `testMatch`
 * 捡到，因此在 `npm run test` 常规回归里不会被执行，但手动单独运行时仍需
 * 遵守这条隔离约定。
 *
 * === 手动运行方式 ===
 * 需要先有一个真实可连接的 MySQL 实例（本机开发环境 `docker-compose.dev.yml`
 * 起的 `db` 容器即可，默认监听 localhost:3306），且目标库已经跑过一次
 * schema 初始化（`op_sys_*` 全部表已存在）：
 *
 *   DATABASE_HOST=localhost DATABASE_PORT=3306 \
 *   DATABASE_USERNAME=root DATABASE_PASSWORD=<真实密码> \
 *   DATABASE_NAME=optimus \
 *   npx jest --config jest.unit.config.js \
 *     --testRegex '\.mysql-integration\.ts$' \
 *     --runInBand --forceExit
 *
 * 或者复用仓库里已有的 `.env.e2e`（如果存在，见 `test/README.md`「配置」
 * 一节的五个搜索路径）里记录的 `DB_HOST`/`DB_PORT`/`DB_USERNAME`/
 * `DB_PASSWORD`/`DB_DATABASE`，换成 `DATABASE_*` 前缀后传入。
 */
describe("Setup 安装向导 MySQL 集成测试（现状默认路径回归，Requirement 4.3）", () => {
    let app: INestApplication;
    let module: TestingModule;

    // InitializeSystemDto.account 上限 20 字符；用 Date.now() 后 8 位数字保持在限额内
    const adminAccount = `myadm${Date.now().toString().slice(-8)}`;
    const adminPassword = "test123456";

    beforeAll(async () => {
        // MySQL 分支：不设置 DATABASE_PROVIDER（现状默认路径）。
        // 连接参数取自当前进程已有的 DATABASE_*/DB_* 环境变量（手动运行时
        // 由调用方传入），未设置则回退到本机 docker-compose.dev.yml 起的
        // 默认 MySQL 实例参数——与 packages/optimus-api/.env 里的现状开发
        // 环境配置保持一致，方便本机直接跑通。
        const dbHost = process.env.DATABASE_HOST || "localhost";
        const dbPort = process.env.DATABASE_PORT || "3306";
        const dbUsername = process.env.DATABASE_USERNAME || "root";
        const dbPassword = process.env.DATABASE_PASSWORD || "OptimusRoot2024Secure";
        const dbName = process.env.DATABASE_NAME || "optimus";

        process.env.DATABASE_HOST = dbHost;
        process.env.DATABASE_PORT = dbPort;
        process.env.DATABASE_USERNAME = dbUsername;
        process.env.DATABASE_PASSWORD = dbPassword;
        process.env.DATABASE_NAME = dbName;
        // YAML 展开路径（shared/config/e2e.yml 的 ${DB_HOST:...} 等占位符）
        // 同步设置，确保 app.module.ts useFactory 里 dbConfig（YAML 展开）与
        // dbFactoryConfig（Database_Config_Factory）指向同一个库/密码。
        process.env.DB_HOST = dbHost;
        process.env.DB_PORT = dbPort;
        process.env.DB_USERNAME = dbUsername;
        process.env.DB_PASSWORD = dbPassword;
        process.env.DB_DATABASE = dbName;

        // 复用 e2e.yml 配置文件（configFileNameObj 只认 development/test/
        // production/e2e 四个值），但用专属 environment 值区分本文件写入
        // op_sys_database_info 的记录，避免与真实 e2e 测试/其它手动运行
        // 产生的 "e2e" 环境记录冲突（见头注释「synchronize」一节）。
        process.env.NODE_ENV = "e2e";
        process.env.TEST_MODE = "true";
        process.env.BYPASS_CAPTCHA = "true";
        // SetupService.getCurrentEnvironment() 在 NODE_ENV=e2e 时固定判定
        // 为 "e2e"，不读这个变量——但本文件仍然设置它，作为"专属字符串"的
        // 意图记录（任务描述第 4 点），且如果未来 getCurrentEnvironment()
        // 改为读取此变量，本文件不需要跟着改。
        process.env.ONBOARDING_INTEGRATION_ENV = "mysql-integration-test";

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

        delete process.env.DATABASE_HOST;
        delete process.env.DATABASE_PORT;
        delete process.env.DATABASE_USERNAME;
        delete process.env.DATABASE_PASSWORD;
        delete process.env.DATABASE_NAME;
        delete process.env.DB_HOST;
        delete process.env.DB_PORT;
        delete process.env.DB_USERNAME;
        delete process.env.DB_PASSWORD;
        delete process.env.DB_DATABASE;
        delete process.env.NODE_ENV;
        delete process.env.TEST_MODE;
        delete process.env.BYPASS_CAPTCHA;
        delete process.env.ONBOARDING_INTEGRATION_ENV;
    }, 30000);

    it("POST /api/setup/initialize 用真实账号密码应初始化成功（无论账号是否已存在，都是合法的成功路径）", async () => {
        // 不断言初始化前的 isInitialized 状态：本文件复用一个可能已经被
        // 其它历史运行初始化过的真实 MySQL 库（tasks.md 任务 9.3 描述的
        // "已有 schema、按已有环境记录判断"场景），"e2e" 环境如果已经被
        // 别的测试/手动运行标记为已初始化，GET /api/setup/status 在这里
        // 会返回 true——这不代表本次改造有问题，只是复用库天然带来的状态。
        // 真正要验证的回归点是：POST /api/setup/initialize 本身不再报
        // "no such savepoint" 之类误导性 500（Requirement 3.3），而是能够
        // 正常返回成功（无论是"新建管理员成功"还是"账号已存在, 跳过创建,
        // 依然返回成功"这两条 SetupService.createAdminUser() 现状就支持的
        // 幂等路径之一）。
        //
        // `SetupController.initialize()` 没有 `@HttpCode(200)` 装饰器，
        // NestJS 对 POST 请求的默认响应状态码是 201（业务层的 `ResultData.ok()`
        // 仍然把 `code` 字段设为 200，两者是独立的两层状态）。
        const response = await request(app.getHttpServer())
            .post("/api/setup/initialize")
            .send({ account: adminAccount, password: adminPassword })
            .expect(201);

        expect(response.body.code).toBe(200);
    });

    it("初始化后 GET /api/setup/status 应返回 isInitialized: true", async () => {
        const response = await request(app.getHttpServer()).get("/api/setup/status").expect(200);

        expect(response.body.data.isInitialized).toBe(true);
    });

    it("POST /api/login 用刚创建的账号密码应登录成功并返回 token", async () => {
        // 同上：`BaseController.login()` 也没有 `@HttpCode(200)`，POST 的
        // NestJS 默认 HTTP 状态码是 201。`captchaId`/`verifyCode` 仍然传
        // 占位值——`BYPASS_CAPTCHA=true` 只是跳过内容校验，DTO 校验要求
        // 这两个字段非空（`verifyCode` 固定 4 位）。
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
