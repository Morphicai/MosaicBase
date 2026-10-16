import { Test, TestingModule } from "@nestjs/testing";
import { TypeOrmModule, getRepositoryToken } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import { createDatabaseConfig } from "@mosaic-base/database-config";
import {
    DictionaryCollectionEntity,
    DataType,
    AccessType,
    CollectionStatus,
} from "../dictionary/entities/dictionary-collection.entity";

/**
 * database-resilience-abstraction 任务 5.3：验证 Database_Config_Factory
 * 的 postgresql 分支（Requirement 4.4）——真实起一个 NestJS TestingModule，
 * 连接一个真实的 PostgreSQL 实例（本地/CI 用 Docker 临时起一个），跑一次
 * 完整的"新建 → 按主键读取 → 更新 → 删除"，覆盖 `DictionaryCollectionEntity`
 * 上两种 Portable_Column_Type 字段：
 * - `schema`：`simple-json`（PostgreSQL 有原生 json/jsonb 类型，但
 *   `simple-json` 强制走纯文本列，不使用原生类型）
 * - `dataType`/`accessType`/`status`：`simple-enum`（PostgreSQL 有原生
 *   enum 类型，但 `simple-enum` 同样强制走纯文本列）
 *
 * 选用这个 entity 的理由同任务 5.2：零关联，自包含，同时覆盖 simple-json +
 * simple-enum 两种改造过的列类型。
 *
 * `synchronize: true` 仅用于本次验证（临时建表证明 entity 能在 PostgreSQL
 * 下工作），不代表生产 PostgreSQL 场景的 schema 初始化方式——那是 design.md
 * Open Question 3 里明确留待"是否真的切换到 PostgreSQL"这个更大决策时才
 * 解决的问题，本任务不解决。
 *
 * === 为什么文件名是 `.postgres-integration.ts` 而不是 `.spec.ts` ===
 * 这个测试依赖一个真实的 PostgreSQL Docker 容器，不是纯本地/内存测试
 * （区别于同目录下 5.2 产出的 `category.sqlite-integration.spec.ts`——
 * SQLite 用 `:memory:`，不依赖外部进程，混进常规单测套件没有代价，所以它
 * 保留了 `.spec.ts` 后缀）。如果这里也叫 `.spec.ts`，`npm run test` 会在
 * 没有 PostgreSQL 容器时对每个开发者/CI 环境报错，把"手动运行一次的验证"
 * 错误地变成"日常回归的硬依赖"。所以故意让文件名不匹配 `.spec.ts$`，Jest
 * 的默认 testMatch 在文件发现阶段就不会捡到它，不需要额外的
 * `describe.skip`/环境变量判断逻辑兜底。
 *
 * 手动运行方式（需要先起一个 PostgreSQL 容器，见 tasks.md 任务 5.3 说明）：
 *   DATABASE_PROVIDER=postgresql \
 *   POSTGRES_HOST=localhost POSTGRES_PORT=15432 \
 *   POSTGRES_USERNAME=postgres POSTGRES_PASSWORD=postgres \
 *   POSTGRES_DATABASE=optimus_verify \
 *   npx jest --config jest.unit.config.js \
 *     --testRegex '\.postgres-integration\.ts$' \
 *     --runInBand --forceExit
 */
describe("DictionaryCollectionEntity PostgreSQL 集成测试（Database_Config_Factory postgresql 分支）", () => {
    let module: TestingModule;
    let repository: Repository<DictionaryCollectionEntity>;

    beforeAll(async () => {
        module = await Test.createTestingModule({
            imports: [
                TypeOrmModule.forRoot(
                    createDatabaseConfig({
                        entities: [DictionaryCollectionEntity],
                        synchronize: true,
                    }),
                ),
                TypeOrmModule.forFeature([DictionaryCollectionEntity]),
            ],
        }).compile();

        repository = module.get<Repository<DictionaryCollectionEntity>>(
            getRepositoryToken(DictionaryCollectionEntity),
        );
    });

    afterAll(async () => {
        if (module) {
            await module.close();
        }
    });

    it("完整增删改查流程：新建 → 按主键读取 → 更新 → 删除", async () => {
        // a. 新建一条记录
        const created = await repository.save(
            repository.create({
                name: "postgres-integration-test-collection",
                displayName: "PostgreSQL 集成测试集合",
                dataType: DataType.OBJECT,
                schema: { fields: [{ key: "title", type: "string" }], required: ["title"] },
                accessType: AccessType.PRIVATE,
                status: CollectionStatus.ACTIVE,
            }),
        );

        expect(created.id).toBeDefined();

        // b. 按主键读取，断言 simple-json / simple-enum 在 PostgreSQL 下
        //    正确序列化/反序列化
        const found = await repository.findOne(created.id);
        expect(found).toBeDefined();
        expect(found.schema).toEqual({ fields: [{ key: "title", type: "string" }], required: ["title"] });
        expect(typeof found.schema).toBe("object");
        expect(found.dataType).toBe(DataType.OBJECT);
        expect(found.accessType).toBe(AccessType.PRIVATE);
        expect(found.status).toBe(CollectionStatus.ACTIVE);

        // c. 更新记录
        found.schema = { fields: [{ key: "title", type: "string" }, { key: "body", type: "string" }] };
        found.status = CollectionStatus.INACTIVE;
        found.accessType = AccessType.PUBLIC_READ;
        await repository.save(found);

        const updated = await repository.findOne(created.id);
        expect(updated.schema).toEqual({
            fields: [{ key: "title", type: "string" }, { key: "body", type: "string" }],
        });
        expect(updated.status).toBe(CollectionStatus.INACTIVE);
        expect(updated.accessType).toBe(AccessType.PUBLIC_READ);

        // d. 删除记录
        await repository.delete(created.id);

        const afterDelete = await repository.findOne(created.id);
        expect(afterDelete).toBeUndefined();
    });
});
