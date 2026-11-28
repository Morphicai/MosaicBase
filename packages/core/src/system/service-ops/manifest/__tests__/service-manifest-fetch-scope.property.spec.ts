import "reflect-metadata";
import * as fc from "fast-check";
import { Brackets, createConnection } from "typeorm";
import { createDatabaseConfig } from "@mosaic-base/database-config";
import { ServiceRegistryEntity } from "../../service-registry.entity";

/**
 * Feature: subapp-lifecycle-protocol, Property 7: fetchAll 拉取范围与
 * entryType 无关，只取决于 enabled 与是否拉取过 manifest（design.md
 * "Correctness Properties" 一节 Property 7，对应 Requirement 3.1, 5.5）。
 *
 * *For any* 服务行集合（`entryType` 覆盖 `none`/`embed`/`zone` 的任意组合，
 * `enabled` 与 `manifestFetchedAt`（`null` 或非空）任意组合），`fetchAll()`
 * 实际发起拉取的服务子集，恰好等于满足
 * `enabled === true AND (entryType IN ("embed", "zone") OR manifestFetchedAt === null)`
 * 的子集，不多不少。
 *
 * === 测试策略：直接跑 fetchAll() 内部那条查询语句本身，不 mock QueryBuilder ===
 * `fetchAll()`（`service-manifest.service.ts`）在查完范围之后，会对每一行
 * 调用 `fetchOne()` 发真实 HTTP 请求，那一步依赖网络/mock fetch，与"谁被
 * 纳入了这一轮批量拉取"这个查询谓词本身是两件独立的事——同目录
 * `service-manifest.service.spec.ts` 已经用 mock QueryBuilder 覆盖了"协作
 * 调用是否发生"这一层，但那个 mock 是手写的假 `where`/`andWhere`/`getMany`
 * 链，只验证"代码调用了某些方法"，不能验证"SQL 语义是否真的等价于设计要求
 * 的谓词"（`Brackets` 组合 OR 条件的括号优先级、`entryType IN (...)` 与
 * `manifestFetchedAt IS NULL` 的组合方式，都可能在手写假实现里被无意改变
 * 语义却测不出来）。
 *
 * 本文件不 mock 任何东西：用与 `fetchAll()` 源码里完全相同的 TypeORM
 * `createQueryBuilder()` + `Brackets` 语句，在一个真实的内存 SQLite 引擎
 * 上执行，验证的是可信的 SQL 执行结果。
 *
 * 与 `installation-state.property.spec.ts`/`seed-runner.property.spec.ts`
 * 同样的建库方式：`createDatabaseConfig()` 组装 sqlite 连接配置 +
 * `typeorm` 的 `createConnection()`，`synchronize: true` 自动建表
 * （`ServiceRegistryEntity` 的主键是默认 int 自增，不需要 `RoleEntity`
 * 那种 `@PrimaryGeneratedColumn({type:"bigint"})` 自增列的 sqlite 修复）。
 */
describe("Feature: subapp-lifecycle-protocol, Property 7: fetchAll 拉取范围与 entryType 无关，只取决于 enabled 与是否拉取过 manifest", () => {
    let connectionCounter = 0;

    afterEach(() => {
        delete process.env.DATABASE_PROVIDER;
        delete process.env.SQLITE_DATABASE_PATH;
    });

    /** 与 service-manifest.service.ts 的 fetchAll() 内部完全相同的查询语句 */
    async function fetchScope(repo: ReturnType<typeof buildRepo>) {
        return repo
            .createQueryBuilder("r")
            .where("r.enabled = :enabled", { enabled: true })
            .andWhere(
                new Brackets((qb) =>
                    qb.where("r.entryType IN (:...types)", { types: ["embed", "zone"] }).orWhere("r.manifestFetchedAt IS NULL"),
                ),
            )
            .getMany();
    }

    function buildRepo(connection: import("typeorm").Connection) {
        return connection.getRepository(ServiceRegistryEntity);
    }

    it("实际被纳入拉取的服务子集恰好等于 enabled=true AND (entryType IN (embed,zone) OR manifestFetchedAt IS NULL)", async () => {
        await fc.assert(
            fc.asyncProperty(
                fc.array(
                    fc.record({
                        key: fc.uuid(),
                        entryType: fc.constantFrom("none", "embed", "zone"),
                        enabled: fc.boolean(),
                        hasFetchedBefore: fc.boolean(), // true → manifestFetchedAt 非空；false → null
                    }),
                    { minLength: 0, maxLength: 12 },
                ),
                async (specs) => {
                    process.env.DATABASE_PROVIDER = "sqlite";
                    process.env.SQLITE_DATABASE_PATH = ":memory:";

                    const connectionName = `service-manifest-fetch-scope-property-${connectionCounter++}`;
                    const config = createDatabaseConfig({ entities: [ServiceRegistryEntity] });
                    const connection = await createConnection({ ...config, name: connectionName } as never);

                    try {
                        const repo = buildRepo(connection);

                        // 同一批 fast-check 生成的 key 可能重复（uuid 碰撞概率极低但
                        // 唯一索引会导致插入失败）——按 key 去重，保留最后一条，这不
                        // 改变性质本身（性质是关于"任意服务行集合"，去重后仍然是一个
                        // 合法的任意集合）
                        const dedup = new Map<string, (typeof specs)[number]>();
                        for (const s of specs) dedup.set(s.key, s);
                        const rows = [...dedup.values()];

                        for (const s of rows) {
                            await repo.insert({
                                key: s.key,
                                name: s.key,
                                baseUrl: "http://svc",
                                enabled: s.enabled,
                                entryType: s.entryType as "none" | "embed" | "zone",
                                manifestFetchedAt: s.hasFetchedBefore ? new Date("2026-01-01T00:00:00Z") : null,
                            });
                        }

                        const actual = await fetchScope(repo);
                        const actualKeys = new Set(actual.map((r) => r.key));

                        const expectedKeys = new Set(
                            rows
                                .filter(
                                    (s) =>
                                        s.enabled === true &&
                                        (s.entryType === "embed" || s.entryType === "zone" || !s.hasFetchedBefore),
                                )
                                .map((s) => s.key),
                        );

                        expect(actualKeys).toEqual(expectedKeys);
                    } finally {
                        await connection.close();
                    }
                },
            ),
            { numRuns: 100 },
        );
    });
});
