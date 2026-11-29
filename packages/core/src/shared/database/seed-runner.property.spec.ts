import "reflect-metadata";
import * as fc from "fast-check";
import { createConnection } from "typeorm";
import { createDatabaseConfig } from "@mosaic-base/database-config";
import { SeedRunnerService } from "./seed-runner.service";
import { roleSeed } from "./seed-definitions";
import { RoleEntity } from "../../system/role/entities/role.entity";
import { DocumentEntity } from "../../system/document/entities/document.entity";
import { DocumentPermEntity } from "../../system/document/entities/document-perm.entity";
import { RoleMenuEntity } from "../../system/role/entities/role-menu.entity";
import { CategoryEntity } from "../../system/category/entities/category.entity";
import { I18nEntryEntity } from "../../system/i18n/entities/i18n-entry.entity";
import { ArticleEntity } from "../../system/article/entities/article.entity";
import { ArticleVersionEntity } from "../../system/article-version/entities/article-version.entity";
import { DictionaryCollectionEntity } from "../../system/dictionary/entities/dictionary-collection.entity";
import { DictionaryEntity } from "../../system/dictionary/entities/dictionary.entity";
import { ServiceRegistryEntity } from "../../system/service-ops/service-registry.entity";
import { AuthConnectionEntity } from "../../system/client-auth/entities/auth-connection.entity";
import { AuthIdentityDomainEntity } from "../../system/client-auth/entities/auth-identity-domain.entity";
import { AuthRealmConnectionEntity } from "../../system/client-auth/entities/auth-realm-connection.entity";
import { AuthRealmEntity } from "../../system/client-auth/entities/auth-realm.entity";
import { AuthExternalIdentityEntity } from "../../system/client-auth/entities/auth-external-identity.entity";
import { ClientUserEntity } from "../../business/client-user/entities/client-user.entity";

/**
 * Feature: onboarding-seed-abstraction, Property 1: 种子写入对已存在记录是幂等的
 * （design.md「Correctness Properties」一节 Property 1，对应 Requirement 1.3）。
 *
 * *For any* `SeedTableDefinition` 与该表 `rows` 数组的任意非空子集 S，如果在调用
 * `SeedRunnerService.run()` 之前，数据库中已经存在 S 中全部记录（按 `uniqueBy`
 * 唯一键匹配），那么调用 `run()` 之后：(a) 不抛出任何唯一约束冲突错误；(b) S 中
 * 记录在数据库里的字段值保持不变；(c) `rows` 数组中不属于 S 的记录被正确写入。
 *
 * 本文件把测试范围收窄到 `SEED_DEFINITIONS[0]`（`roleSeed`，对应 `op_sys_role`
 * 表，3 行数据，没有任何 @ManyToOne/@OneToMany 关联，是全部 10 张通用种子表里最简单
 * 的一张——任务描述明确指出选它是为了让断言部分保持简单），只对这张表的记录做
 * 子集选取与断言。
 *
 * === 为什么测试环境仍需要注册全部通用种子表和 Auth baseline 的 entity ===
 * `SeedRunnerService.run()` 内部按 `SEED_DEFINITIONS` 顺序遍历全部 10 张表
 * （没有"只跑一张表"的接口），因此即便本测试只断言 `op_sys_role` 表的记录，
 * `run()` 执行时仍会依次尝试写入 `op_sys_document`/`op_sys_document_perm`/
 * `op_sys_role_menu`/`op_sys_category`/`op_sys_article`/`op_sys_article_version`/
 * `op_sys_dictionary_collection`/`op_sys_dictionary` 等其余表，并在最后解析
 * Auth baseline 的关联 ID。
 * `SeedRunnerService.runTable()` 的存在性判断/插入调用
 * （`queryRunner.manager.createQueryBuilder()...from(definition.table, "t")`/
 * `queryRunner.manager.insert(definition.table, row)`）都是按字符串表名操作，
 * 不要求该表名对应一个已注册的 entity class——但表本身必须真实存在于当前连接
 * 的数据库 schema 里，否则会报 "no such table"。这些表要在内存 SQLite 里
 * 被 `synchronize: true` 建出来，必须注册它们各自对应的 entity。
 *
 * 通用种子表 → entity 的映射（已逐一核对 .entity.ts 源码确认）：
 * - `op_sys_role`                  → `RoleEntity`（自包含，无关联）
 * - `op_sys_document`              → `DocumentEntity`（自包含，无关联）
 * - `op_sys_document_perm`         → `DocumentPermEntity`（自包含，无关联）
 * - `op_sys_role_menu`             → `RoleMenuEntity`（自包含，无关联）
 * - `op_sys_category`              → `CategoryEntity`（@ManyToOne 自关联 parent +
 *   @OneToMany 关联 `ArticleEntity`，因此必须与 `ArticleEntity` 一起注册）
 * - `op_sys_article`               → `ArticleEntity`（@ManyToOne 关联
 *   `CategoryEntity`/`ArticleVersionEntity`（current/published 两处），
 *   因此必须与这两者一起注册）
 * - `op_sys_article_version`       → `ArticleVersionEntity`（@ManyToOne 关联
 *   `ArticleEntity`，因此必须与 `ArticleEntity` 一起注册——`CategoryEntity`/
 *   `ArticleEntity`/`ArticleVersionEntity` 三者互相关联，缺一个都会在
 *   TypeORM 构建 metadata 时报 "Entity metadata ... was not found" 错误）
 * - `op_sys_dictionary_collection` → `DictionaryCollectionEntity`（自包含，
 *   `collection`/`name` 只是业务语义关联，不是 TypeORM 外键关联）
 * - `op_sys_dictionary`            → `DictionaryEntity`（自包含，同上）
 * - `op_sys_service_registry`      → `ServiceRegistryEntity`（自包含，无关联；
 *   2026-09-20 补充 `serviceRegistrySeed` 后第 10 张种子表）
 *
 * `RoleEntity` 源码里 import 了 `RoleLeaderEntity`，但检查其字段列表后确认
 * 没有任何 `@OneToMany`/`@ManyToOne` 使用它（死代码 import），因此不需要
 * 连带注册 `RoleLeaderEntity`。
 *
 * === 测试基建选择：直接用 `typeorm` 的 `createConnection()`，不搭建 NestJS TestingModule ===
 * 与同目录下 `installation-state.property.spec.ts`（Property 2）保持一致的
 * 性能优化选择：`fc.assert` 要求至少 100 次迭代，每次迭代都起一个完整 NestJS
 * TestingModule（DI 容器初始化 + `TypeOrmModule.forRoot()` 的模块编译开销）
 * 在 100 次量级下会明显拖慢测试；`SeedRunnerService` 本身没有构造函数依赖
 * （不注入任何其它 provider），可以安全地 `new SeedRunnerService()`，因此
 * 不需要 NestJS DI 容器来实例化它——直接用 `createDatabaseConfig()`
 * （来自 `@mosaic-base/database-config`）组装 sqlite 连接配置 + `typeorm` 的
 * `createConnection()` 建立一个真实的内存 SQLite 连接即可，拿到的
 * `Connection`/`QueryRunner` 与经过 NestJS `TypeOrmModule.forRoot()` 得到的
 * 完全等价（`TypeOrmModule.forRoot()` 内部本身就是调用 `createConnection()`）。
 *
 * 使用 `createDatabaseConfig()` 而不是手写 `{ type: "better-sqlite3", ... }`，
 * 是因为这些 entity 里多个自增主键列用 `@PrimaryGeneratedColumn({ type:
 * "bigint" })`，SQLite 建表需要 `createDatabaseConfig()` sqlite 分支内部调用
 * 的 `fixupSqliteAutoIncrementPrimaryKeyTypes()` 修复，否则 `synchronize: true`
 * 建表会因为 "AUTOINCREMENT is only allowed on an INTEGER PRIMARY KEY" 失败
 * （见 `packages/database-config/src/database-config.sqlite-primary-key-fixup.ts`
 * 头注释）。
 *
 * 每次迭代使用独立的 connection name + `:memory:` 数据库，`finally` 块无条件
 * `connection.close()`，避免跨迭代状态污染（任务描述要求）；`afterEach` 清理
 * `DATABASE_PROVIDER`/`SQLITE_DATABASE_PATH` 进程级环境变量，避免污染同一
 * Jest worker 里后续运行的其它测试文件。
 */

const ALL_SEED_TABLE_ENTITIES = [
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
    ServiceRegistryEntity,
    AuthIdentityDomainEntity,
    AuthConnectionEntity,
    AuthRealmEntity,
    AuthRealmConnectionEntity,
    AuthExternalIdentityEntity,
    ClientUserEntity,
];

describe("Feature: onboarding-seed-abstraction, Property 1: 种子写入对已存在记录是幂等的", () => {
    const ROLE_TABLE = roleSeed.table; // "op_sys_role"
    let connectionCounter = 0;

    afterEach(() => {
        delete process.env.DATABASE_PROVIDER;
        delete process.env.SQLITE_DATABASE_PATH;
    });

    it("预先写入 roleSeed.rows 任意非空子集 S 后调用 SeedRunnerService.run()：不抛错、S 中记录字段值不变、其余记录被正确写入", async () => {
        await fc.assert(
            fc.asyncProperty(fc.subarray(roleSeed.rows, { minLength: 1 }), async (existingSubset) => {
                process.env.DATABASE_PROVIDER = "sqlite";
                process.env.SQLITE_DATABASE_PATH = ":memory:";

                const connectionName = `seed-runner-property-${connectionCounter++}`;
                const config = createDatabaseConfig({ entities: ALL_SEED_TABLE_ENTITIES });
                const connection = await createConnection({ ...config, name: connectionName } as never);

                try {
                    // 预先写入被选中的子集 S：用与 SeedRunnerService 生产写入路径一致的
                    // `manager.insert(table, row)` 写法，不引入额外的写入语义差异。
                    const setupQueryRunner = connection.createQueryRunner();
                    try {
                        for (const row of existingSubset) {
                            await setupQueryRunner.manager.insert(ROLE_TABLE, row);
                        }
                    } finally {
                        await setupQueryRunner.release();
                    }

                    // 调用 SeedRunnerService.run()——(a) 断言不抛出任何唯一约束冲突错误：
                    // 若 run() 抛错，下面的 await 会直接 reject 整个 property 回调，
                    // fc.assert 会把本次迭代判定为失败并报告触发失败的具体输入。
                    const runQueryRunner = connection.createQueryRunner();
                    try {
                        await new SeedRunnerService().run(runQueryRunner);
                    } finally {
                        await runQueryRunner.release();
                    }

                    const repository = connection.getRepository(RoleEntity);

                    // (b) S 中记录字段值保持不变
                    for (const row of existingSubset) {
                        const found = await repository.findOne(row.id);
                        expect(found).toBeDefined();
                        expect(found!.name).toBe(row.name);
                        expect(found!.remark).toBe(row.remark);
                    }

                    // (c) rows 数组中不属于 S 的记录被正确写入
                    const existingIds = new Set(existingSubset.map((row) => row.id));
                    const notInSubset = roleSeed.rows.filter((row) => !existingIds.has(row.id));
                    for (const row of notInSubset) {
                        const found = await repository.findOne(row.id);
                        expect(found).toBeDefined();
                        expect(found!.name).toBe(row.name);
                        expect(found!.remark).toBe(row.remark);
                    }
                } finally {
                    await connection.close();
                }
            }),
            { numRuns: 100 },
        );
    });
});
