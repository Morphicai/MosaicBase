import "reflect-metadata";
import * as fc from "fast-check";
import { createConnection } from "typeorm";
import { createDatabaseConfig } from "@mosaic-base/database-config";
import { DatabaseInitializerService } from "../../../shared/database/database-initializer.service";
import { SeedRunnerService } from "../../../shared/database/seed-runner.service";
import { SetupService } from "../setup.service";
import { RoleEntity } from "../../role/entities/role.entity";
import { DocumentEntity } from "../../document/entities/document.entity";
import { DocumentPermEntity } from "../../document/entities/document-perm.entity";
import { RoleMenuEntity } from "../../role/entities/role-menu.entity";
import { CategoryEntity } from "../../category/entities/category.entity";
import { I18nEntryEntity } from "../../i18n/entities/i18n-entry.entity";
import { ArticleEntity } from "../../article/entities/article.entity";
import { ArticleVersionEntity } from "../../../system/article-version/entities/article-version.entity";
import { DictionaryCollectionEntity } from "../../dictionary/entities/dictionary-collection.entity";
import { DictionaryEntity } from "../../dictionary/entities/dictionary.entity";
import { UserEntity } from "../../user/user.entity";
import { UserRoleEntity } from "../../user/user-role.entity";
import { ServiceRegistryEntity } from "../../service-ops/service-registry.entity";
import { SiteEntity } from "../../site/site.entity";
import { AuthConnectionEntity } from "../../client-auth/entities/auth-connection.entity";
import { AuthExternalIdentityEntity } from "../../client-auth/entities/auth-external-identity.entity";
import { AuthIdentityDomainEntity } from "../../client-auth/entities/auth-identity-domain.entity";
import { AuthRealmConnectionEntity } from "../../client-auth/entities/auth-realm-connection.entity";
import { AuthRealmEntity } from "../../client-auth/entities/auth-realm.entity";
import { ClientUserEntity } from "../../../business/client-user/entities/client-user.entity";

/**
 * Feature: onboarding-seed-abstraction, Property 3: 初始化流程在任意步骤失败时都
 * 完全回滚，失败后可安全重试（design.md「Correctness Properties」一节 Property 3，
 * 对应 Requirements 3.1, 3.2, 3.4）。
 *
 * *For any* 初始化流程中的失败注入点（种子数据写入失败、`createAdminUser()` 失败、
 * `setSystemInfo()` 失败、`recordInitializationInfo()` 失败），调用
 * `SetupService.initializeSystem()` 遭遇该失败注入点后：(a) 该失败点之后的所有
 * 步骤都没有被执行；(b) 数据库状态与调用前完全一致（完全回滚）；(c) 修复失败原因后
 * 重新调用 `initializeSystem()`，能够从 `not_installed` 状态重新开始一次完整的
 * 初始化并成功。
 *
 * === 复现过程中发现并修复的两个真实生产 bug（不是本文件的测试代码问题）===
 *
 * 1. `DatabaseInitializerService.ensureDatabaseInfoTable()` 的 `id`/`metadata`
 *    两列类型选择在 `queryRunner.createTable()`（裸 `Table`/`TableColumn`，
 *    不经过 entity 装饰器）路径下不成立：
 *    - `id` 原写 `type: "bigint"`，SQLite 建表阶段报
 *      `AUTOINCREMENT is only allowed on an INTEGER PRIMARY KEY`（SQLite
 *      的 AUTOINCREMENT 只允许加在字面类型正好是 INTEGER 的主键列上）。
 *    - `metadata` 原写 `type: "simple-json"`——这是仅对 entity 装饰器列
 *      （`ColumnMetadata` 实例）生效的 TypeORM 便利类型，只有走
 *      `AbstractSqliteDriver.normalizeType()` 才会被翻译成真正的 SQL 类型；
 *      裸 `TableColumn` 改走 `createFullType()`，该函数把 `column.type`
 *      原样拼进 DDL 字符串，`"simple-json"` 内含短横线被 SQLite 解析成
 *      减法表达式，报 `near "-": syntax error`。
 *    已修正为 `id: "integer"`、`metadata: "text"`（详见
 *    `database-initializer.service.ts` 内对应代码注释）。
 *
 * 2. `op_sys_article.current_version_id`/`published_version_id` 与
 *    `op_sys_article_version.article_id` 构成循环外键引用——现状生产 MySQL
 *    的原始 DDL（`db/mosaic-minimal.sql`）从未声明这两处外键约束，但 SQLite
 *    分支下 `synchronize: true`（SQLite 场景固定行为）由 entity 的
 *    `@ManyToOne`/`@JoinColumn` 关联自动生成真实外键约束，且
 *    `BetterSqlite3Driver` 连接时固定执行 `PRAGMA foreign_keys = ON`，
 *    导致任意插入顺序都会撞上 `FOREIGN KEY constraint failed`。这是
 *    Requirement 1.4"三引擎行为一致"下必须处理的跨引擎新增差异，已通过给
 *    `SeedTableDefinition` 新增 `deferredFields` 字段、`SeedRunnerService.run()`
 *    改为两阶段写入（先插入 null，全部表写完后统一补写真实值）解决，见
 *    `seed-definitions.ts`/`seed-runner.service.ts` 内对应代码注释。
 *
 * 3. 本文件直接暴露的第三个真实 bug：`SetupService.recordInitializationInfo()`
 *    原来用 `queryRunner.manager.createQueryBuilder().select("1").from(...).
 *    where(...).getCount()` 判断 `op_sys_database_info` 记录是否已存在——
 *    `getCount()`/`computeCountExpression()` 内部要读
 *    `this.expressionMap.mainAlias.metadata.primaryColumns`，这要求传入的
 *    表名对应一个已注册的 entity；`op_sys_database_info` 没有注册 entity
 *    （与 `setSystemInfo()`/`getInstallationState()` 操作该表时的情况相同），
 *    因此任何一次成功执行到 `recordInitializationInfo()` 的初始化流程都会在
 *    该步骤抛出 `TypeORMError: Cannot get entity metadata for the given
 *    alias "info"`——这不是本属性测试注入的模拟失败，是改造后从未被验证过的
 *    真实路径缺陷，会导致**所有**初始化请求都失败在第四步，已用真实内存
 *    SQLite 连接跑通整条 `/api/setup/initialize` 流程复现确认。已改用
 *    `getRawOne()`（与 `getInstallationState()`/`setSystemInfo()` 读取该表
 *    当前行时的方式一致，不依赖 entity metadata）判断是否存在，语义完全
 *    等价，详见 `setup.service.ts` 内对应代码注释。
 *
 * === 测试基建选择 ===
 *
 * 直接 `new SetupService(...)`/`new DatabaseInitializerService(...)`/
 * `new SeedRunnerService()`，不搭建 NestJS TestingModule——与同目录风格的
 * `installation-state.property.spec.ts`/`seed-runner.property.spec.ts` 保持
 * 一致的性能优化选择：`fc.assert` 要求至少 100 次迭代，每次迭代都起一个完整
 * NestJS TestingModule 在这个量级下会明显拖慢测试。`SetupService` 构造函数
 * 依赖的 `Connection`/`ConfigService`/`DatabaseInitializerService`/
 * `InitializationGuard` 四者中，只有 `Connection` 与
 * `DatabaseInitializerService` 在 `initializeSystem()` 执行路径上被真正
 * 使用到（`ConfigService.get()` 只在 `recordInitializationInfo()`/
 * `validateInitializationSafety()` 里被调用，`InitializationGuard.clearCache()`
 * 只在成功路径末尾调用一次），因此 mock 掉 `ConfigService`/
 * `InitializationGuard` 即可，不需要它们的真实实现。
 *
 * 每次迭代使用独立的 connection name + `:memory:` 数据库 + 独立的
 * `NODE_ENV`（作为当前环境标识，避免与其它迭代/其它测试文件的环境值冲突），
 * `finally` 块无条件 `connection.close()`，避免跨迭代状态污染；`afterEach`
 * 清理 `DATABASE_PROVIDER`/`SQLITE_DATABASE_PATH`/`NODE_ENV` 进程级环境变量。
 *
 * === 失败注入方式 ===
 *
 * 直接替换 `service`/`seedRunner` 实例上对应方法为一个抛错的 mock 函数，
 * 断言完毕后恢复原方法再重新调用——这是 mock 单个方法而不是 mock 整个
 * `SetupService`/`SeedRunnerService`，因为 Property 3 要验证的正是
 * "真实的 `initializeSystem()` 事务流程遇到某一步失败时，是否正确回滚且
 * 不影响其它步骤"，如果连 `initializeSystem()` 本身也被 mock 掉就无法验证
 * 这一点。
 */

const ALL_ENTITIES = [
    RoleEntity,
    DocumentEntity,
    DocumentPermEntity,
    RoleMenuEntity,
    CategoryEntity,
    I18nEntryEntity,
    ArticleEntity,
    ArticleVersionEntity,
    DictionaryCollectionEntity,
    DictionaryEntity,
    UserEntity,
    UserRoleEntity,
    ServiceRegistryEntity,
    SiteEntity,
    AuthIdentityDomainEntity,
    AuthConnectionEntity,
    AuthRealmEntity,
    AuthRealmConnectionEntity,
    AuthExternalIdentityEntity,
    ClientUserEntity,
];

/** 与被测流程实际读写的表保持一致，用于建立"数据库全表快照"。 */
const ALL_TABLES = [
    "op_sys_role",
    "op_sys_document",
    "op_sys_document_perm",
    "op_sys_role_menu",
    "op_sys_category",
    "op_sys_article",
    "op_sys_article_version",
    "op_sys_dictionary_collection",
    "op_sys_dictionary",
    "op_sys_user",
    "op_sys_user_role",
    "op_sys_database_info",
    "op_sys_site",
    "op_auth_identity_domain",
    "op_auth_connection",
    "op_auth_realm",
    "op_auth_realm_connection",
];

type FailurePoint = "seed" | "createAdminUser" | "setSystemInfo" | "recordInitializationInfo";

const FAILURE_POINTS: FailurePoint[] = ["seed", "createAdminUser", "setSystemInfo", "recordInitializationInfo"];

// 尝试对齐 database-initializer.service.spec.ts 的做法静音 console.log——
// 实测本版本 NestJS Logger 走的是 process.stdout.write，不经过 console.log，
// 这个 mock 对本文件的输出量没有实际效果，但保留它不影响测试正确性
// （100 次迭代下终端输出量大是已知的可接受噪音，不是本文件要解决的问题）。
const originalConsoleLog = console.log;
beforeAll(() => {
    console.log = jest.fn();
});
afterAll(() => {
    console.log = originalConsoleLog;
});

async function snapshotAllTables(connection: import("typeorm").Connection): Promise<Record<string, unknown>> {
    const queryRunner = connection.createQueryRunner();
    try {
        const snapshot: Record<string, unknown> = {};
        for (const table of ALL_TABLES) {
            const hasTable = await queryRunner.hasTable(table);
            if (!hasTable) {
                snapshot[table] = null;
                continue;
            }
            snapshot[table] = await queryRunner.manager
                .createQueryBuilder()
                .select("*")
                .from(table, "t")
                .getRawMany();
        }
        return snapshot;
    } finally {
        await queryRunner.release();
    }
}

/**
 * 在 `service`/`seedRunner` 上按 `failurePoint` 替换对应方法为一个抛错的
 * mock，返回一个恢复函数（把原方法放回去）。
 */
function injectFailure(
    service: SetupService,
    seedRunner: SeedRunnerService,
    failurePoint: FailurePoint,
): () => void {
    if (failurePoint === "seed") {
        const original = seedRunner.run.bind(seedRunner);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (seedRunner as any).run = async () => {
            throw new Error("模拟种子数据写入失败");
        };
        return () => {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            (seedRunner as any).run = original;
        };
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const target = service as any;
    const methodName =
        failurePoint === "createAdminUser"
            ? "createAdminUser"
            : failurePoint === "setSystemInfo"
              ? "setSystemInfo"
              : "recordInitializationInfo";
    const original = target[methodName].bind(target);
    target[methodName] = async () => {
        throw new Error(`模拟${methodName}失败`);
    };
    return () => {
        target[methodName] = original;
    };
}

describe("Feature: onboarding-seed-abstraction, Property 3: 初始化流程在任意步骤失败时都完全回滚，失败后可安全重试", () => {
    let connectionCounter = 0;

    afterEach(() => {
        delete process.env.DATABASE_PROVIDER;
        delete process.env.SQLITE_DATABASE_PATH;
        delete process.env.NODE_ENV;
    });

    it(
        "任意失败注入点：失败后完全回滚（数据库快照与调用前一致），修复后重试能成功完成初始化",
        async () => {
            await fc.assert(
                fc.asyncProperty(fc.constantFrom(...FAILURE_POINTS), async (failurePoint) => {
                    process.env.DATABASE_PROVIDER = "sqlite";
                    process.env.SQLITE_DATABASE_PATH = ":memory:";
                    process.env.NODE_ENV = `property3-${connectionCounter}`;

                    const connectionName = `initialize-system-rollback-property-${connectionCounter++}`;
                    const config = createDatabaseConfig({ entities: ALL_ENTITIES });
                    const connection = await createConnection({ ...config, name: connectionName } as never);

                    try {
                        const configServiceMock = {
                            get: () => "property3-test-db",
                            // eslint-disable-next-line @typescript-eslint/no-explicit-any
                        } as any;
                        const initializationGuardMock = {
                            clearCache: async () => undefined,
                            // eslint-disable-next-line @typescript-eslint/no-explicit-any
                        } as any;
                        const seedRunner = new SeedRunnerService();
                        const databaseInitializer = new DatabaseInitializerService(configServiceMock, seedRunner);
                        // onboard 阶段 best-effort 触发(design.md 决策 8)新增的三个
                        // 依赖——本属性测试只验证事务回滚/重试语义,不关心 onboard 阶段
                        // 行为,mock 成"查不到任何行"即可(getRawByKey 返回 null 会被
                        // onboardBuiltinSubapps() 当成边界情况记录为 failed,不抛异常,
                        // 不影响本文件的断言)。
                        const serviceRegistryMock = {
                            getRawByKey: async () => null,
                            // eslint-disable-next-line @typescript-eslint/no-explicit-any
                        } as any;
                        const serviceManifestMock = {
                            fetchOne: async () => ({ kind: "unchanged", fingerprint: "" }),
                            // eslint-disable-next-line @typescript-eslint/no-explicit-any
                        } as any;
                        const installReconcilerMock = {
                            reconcileOne: async () => ({ key: "", status: "not_declared", triggered: false }),
                            // eslint-disable-next-line @typescript-eslint/no-explicit-any
                        } as any;
                        const service = new SetupService(
                            connection,
                            configServiceMock,
                            databaseInitializer,
                            initializationGuardMock,
                            serviceRegistryMock,
                            serviceManifestMock,
                            installReconcilerMock,
                        );

                        const dto = { account: "property3admin", password: "password123" };

                        // 记录调用前的数据库快照（此时应该是全空——新建的内存
                        // SQLite 连接，还没有任何 op_sys_database_info 表）。
                        const beforeSnapshot = await snapshotAllTables(connection);

                        const restore = injectFailure(service, seedRunner, failurePoint);

                        // (a)/(b)：注入的失败点会让 initializeSystem() 抛出异常，
                        // 且该失败点之后的所有步骤都不会被执行，已执行的变更全部
                        // 回滚——用"抛出异常"+"数据库快照与调用前完全一致"共同验证。
                        let threw = false;
                        try {
                            // eslint-disable-next-line @typescript-eslint/no-explicit-any
                            await service.initializeSystem(dto as any);
                        } catch {
                            threw = true;
                        }
                        expect(threw).toBe(true);

                        const afterFailureSnapshot = await snapshotAllTables(connection);
                        expect(afterFailureSnapshot).toEqual(beforeSnapshot);

                        // (c)：移除失败注入，重新调用 initializeSystem()，应该能够
                        // 从 not_installed 状态重新开始一次完整的初始化并成功——
                        // 验证失败点之前的失败回滚没有留下会导致第二次调用也失败
                        // 的脏数据（例如唯一约束冲突）。
                        restore();
                        // eslint-disable-next-line @typescript-eslint/no-explicit-any
                        await service.initializeSystem(dto as any);

                        const afterSuccessSnapshot = await snapshotAllTables(connection);
                        expect(afterSuccessSnapshot["op_sys_database_info"]).not.toBeNull();
                        expect((afterSuccessSnapshot["op_sys_database_info"] as unknown[]).length).toBe(1);
                        expect((afterSuccessSnapshot["op_sys_user"] as unknown[]).length).toBe(1);
                        expect((afterSuccessSnapshot["op_auth_identity_domain"] as unknown[]).length).toBe(1);
                        // Fresh installations define the default identity boundary
                        // but no mandatory local-password Provider. Operators add
                        // and bind username-password explicitly through Auth Console.
                        expect((afterSuccessSnapshot["op_auth_connection"] as unknown[]).length).toBe(0);
                        expect((afterSuccessSnapshot["op_auth_realm"] as unknown[]).length).toBe(1);
                        expect((afterSuccessSnapshot["op_auth_realm_connection"] as unknown[]).length).toBe(0);
                    } finally {
                        await connection.close();
                    }
                }),
                { numRuns: 100 },
            );
        },
        // 100 次迭代 × 每次迭代 2 次完整 initializeSystem() 调用（失败路径 +
        // 成功重试路径，均含建表/种子写入/管理员创建/系统信息设置/记录初始化
        // 信息共 4-5 步真实 SQLite 操作），实测单次迭代约 200ms 量级，100 次
        // 迭代需要的时间超过 Jest 默认的 10000ms 单测超时——显式放宽到 60000ms，
        // 与 `test/setup.ts` 里 e2e 集成测试的 `jest.setTimeout(60000)` 同量级。
        60000,
    );
});
