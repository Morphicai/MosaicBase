import "reflect-metadata";
import * as fc from "fast-check";
import { createConnection } from "typeorm";
import { createDatabaseConfig } from "@mosaic-base/database-config";
import { DatabaseInitializerService } from "./database-initializer.service";
import { RoleEntity } from "../../system/role/entities/role.entity";

/**
 * Feature: onboarding-seed-abstraction, Property 2: Installation_State 的判定
 * 只依赖 op_sys_database_info 表本身的状态（design.md「Correctness Properties」
 * 一节 Property 2，对应 Requirement 2.1）。
 *
 * *For any* 数据库状态（`op_sys_database_info` 表的存在性与其中记录的任意组合）
 * 与其它任意表内容的任意随机脏数据组合，只要 `op_sys_database_info` 表的存在性
 * 和"是否存在当前环境记录"这两个条件相同，`getInstallationState()` 的返回结果
 * （`null` 或具体记录）就相同——即该函数的返回值是 `op_sys_database_info` 表状态
 * 的纯函数，不受其它表内容影响。
 *
 * === 测试策略选择：单次运行 + 存在性/内容断言，而非双次运行对比 ===
 * 任务描述里提出了两种可选写法：(a) 单次运行，直接断言"结果的存在性只由
 * infoTableExists/hasEnvRecord 决定"；(b) 同一组 (infoTableExists, hasEnvRecord)
 * 参数配合两种不同的"其它表脏数据"输入，跑两次 `getInstallationState()`，断言
 * 两次结果相等。
 *
 * 本文件选择 (a)：每次迭代往 `op_sys_database_info` 插入的记录字段值是固定常量
 * （`schema_version`/`seed_version`/`environment` 均为测试内写死的值，不依赖任何
 * 随机输入），因此直接断言"返回值等于这个已知的固定期望值"比"两次运行结果互相相等"
 * 更严格——双次运行对比只能证明"两次输出一致"，即使 `getInstallationState()`
 * 内部真的读取了 `op_sys_role` 的内容并据此改变返回值，只要两次调用碰巧产出相同
 * 结果（例如某个 bug 版本里返回值固定为 `{}`，不管其它表内容如何都不变），双次
 * 对比也会误判为"通过"。而本文件对已知固定期望值的断言，配合 `fc.assert` 对
 * "其它表任意随机脏数据组合" 做 100 次不同迭代，等价于对"任意脏数据组合下都产出
 * 同一个正确答案"做了 100 次独立验证，统计意义上比双次对比更能捕捉"结果被脏数据
 * 污染"的回归。
 *
 * 使用 `@mosaic-base/database-config` 的 `createDatabaseConfig()` 组装 sqlite 连接
 * 配置（而不是手写 `{ type: "better-sqlite3", ... }`），因为 `RoleEntity.id` 是
 * `@PrimaryGeneratedColumn({ type: "bigint" })`，SQLite 建表需要先经过
 * `createDatabaseConfig()` sqlite 分支内部调用的
 * `fixupSqliteAutoIncrementPrimaryKeyTypes()` 修复（见
 * `packages/database-config/src/database-config.sqlite-primary-key-fixup.ts`
 * 头注释），否则 `synchronize: true` 建表会因为
 * "AUTOINCREMENT is only allowed on an INTEGER PRIMARY KEY" 直接失败。
 *
 * `op_sys_database_info` 表本身不是 entity（design.md 决策 3：用
 * `queryRunner.createTable()` 而不是 entity + synchronize 显式建表），本测试
 * 通过 `DatabaseInitializerService.ensureDatabaseInfoTable()` 按需建表。
 *
 * `DatabaseInitializerService` 的构造函数依赖 `ConfigService`/`SeedRunnerService`，
 * 但 `getInstallationState()`/`ensureDatabaseInfoTable()` 内部只使用了 `connection`/
 * `queryRunner` 参数与 TypeORM 的 `hasTable`/`createQueryBuilder`/`createTable` API，
 * 完全不引用 `this.configService`/`this.seedRunner`——因此可以安全地
 * `new DatabaseInitializerService(undefined as any, undefined as any)`，不需要
 * 搭建完整的 NestJS TestingModule。
 */
describe("Feature: onboarding-seed-abstraction, Property 2: Installation_State 的判定只依赖 op_sys_database_info 表本身的状态", () => {
    const TEST_ENV = "test-property-2";
    let connectionCounter = 0;

    afterEach(() => {
        delete process.env.DATABASE_PROVIDER;
        delete process.env.SQLITE_DATABASE_PATH;
    });

    it("getInstallationState() 的返回结果只由 infoTableExists/hasEnvRecord 决定，与 op_sys_role 表任意脏数据无关", async () => {
        await fc.assert(
            fc.asyncProperty(
                // "其它表任意随机脏数据组合"的简化生成器：往一张与
                // op_sys_database_info 无关的表（op_sys_role）插入任意内容。
                // 不显式生成 id 字段，避免与 RoleEntity 的自增主键策略冲突——
                // 这不改变测试意图，只是规避一个与 Property 2 无关的实现细节。
                fc.array(fc.record({ name: fc.string(), remark: fc.string() })),
                fc.boolean(), // infoTableExists
                fc.boolean(), // hasEnvRecord（infoTableExists 为 false 时，本测试内部忽略该值，不建表也不插记录）
                async (dirtyRoleRows, infoTableExists, hasEnvRecord) => {
                    process.env.DATABASE_PROVIDER = "sqlite";
                    process.env.SQLITE_DATABASE_PATH = ":memory:";

                    const connectionName = `installation-state-property-${connectionCounter++}`;
                    const config = createDatabaseConfig({ entities: [RoleEntity] });
                    const connection = await createConnection({ ...config, name: connectionName } as never);

                    try {
                        const service = new DatabaseInitializerService(undefined as any, undefined as any);

                        const setupQueryRunner = connection.createQueryRunner();
                        try {
                            if (infoTableExists) {
                                await service.ensureDatabaseInfoTable(setupQueryRunner);

                                if (hasEnvRecord) {
                                    await setupQueryRunner.manager.insert("op_sys_database_info", {
                                        schema_version: "test-schema-version",
                                        seed_version: "test-seed-version",
                                        environment: TEST_ENV,
                                    });
                                }
                            }
                            // infoTableExists 为 false 时：表都不存在，不可能有记录，
                            // 不管 hasEnvRecord 取值如何都跳过建表/插记录这两步。

                            // 往无关表（op_sys_role）插入本次迭代随机生成的脏数据，
                            // 模拟"其它表任意随机脏数据组合"。
                            // `fc.record()` 生成的对象在某些收缩路径下会是 null-prototype
                            // 对象（`Object.getPrototypeOf(row) === null`）。TypeORM 的
                            // `InsertQueryBuilder.getValueSets()` 用 `valuesSet instanceof
                            // Object` 判断是否传入了合法的插入值，null-prototype 对象没有
                            // 原型链，该判断为 false，导致误抛
                            // `InsertValuesMissingError`（"Cannot perform insert query
                            // because values are not defined"）——已用真实 SQLite 连接
                            // 复现确认。这与被测的 `getInstallationState()`/
                            // `ensureDatabaseInfoTable()` 逻辑本身无关，是测试数据构造方式
                            // 需要绕开的 fast-check/TypeORM 交互细节：展开成普通对象字面量
                            // （拥有正常的 `Object.prototype` 原型链）即可规避。
                            const roleRepository = connection.getRepository(RoleEntity);
                            for (const dirtyRow of dirtyRoleRows) {
                                await roleRepository.insert({ ...dirtyRow } as Partial<RoleEntity>);
                            }
                        } finally {
                            await setupQueryRunner.release();
                        }

                        const result = await service.getInstallationState(connection, TEST_ENV);

                        if (infoTableExists && hasEnvRecord) {
                            expect(result).not.toBeNull();
                            expect(result!.environment).toBe(TEST_ENV);
                            expect(result!.schema_version).toBe("test-schema-version");
                            expect(result!.seed_version).toBe("test-seed-version");
                        } else {
                            expect(result).toBeNull();
                        }
                    } finally {
                        await connection.close();
                    }
                },
            ),
            { numRuns: 100 },
        );
    });
});
