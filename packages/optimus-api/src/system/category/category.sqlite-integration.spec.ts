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
 * database-resilience-abstraction 任务 5.2：验证 Database_Config_Factory
 * 的 sqlite 分支（Requirement 4.1/4.2/4.3）——真实起一个 NestJS
 * TestingModule，用 `better-sqlite3` 内存库跑一次完整的"新建 → 按主键读取 →
 * 更新 → 删除"，覆盖 `DictionaryCollectionEntity` 上两种 Portable_Column_Type
 * 字段：
 * - `schema`：`simple-json`（任务 4.1 从 `json` 迁移而来）
 * - `dataType`/`accessType`/`status`：`simple-enum`（任务 4.2 从 `enum` 迁移
 *   而来）
 *
 * 选用这个 entity（而不是 CategoryEntity）是因为它没有任何 @ManyToOne/
 * @OneToMany 关联——CategoryEntity 关联到 ArticleEntity，注册它需要连带
 * 注册整张关系图（ArticleEntity → ArticleVersionEntity），会让这个本应
 * 独立、轻量的集成测试变得臃肿。DictionaryCollectionEntity 是自包含的，
 * 且同时覆盖了 simple-json + simple-enum 两种改造过的列类型。
 *
 * 关键点：`DATABASE_PROVIDER`/`SQLITE_DATABASE_PATH` 是进程级环境变量，
 * 必须在 `afterAll` 里清理，否则会污染同一个 Jest worker 里后续运行的其它
 * 测试文件（这些文件可能假设 `DATABASE_PROVIDER` 未设置/默认 mysql）。
 */
describe("DictionaryCollectionEntity SQLite 集成测试（Database_Config_Factory sqlite 分支）", () => {
    let module: TestingModule;
    let repository: Repository<DictionaryCollectionEntity>;

    beforeAll(async () => {
        process.env.DATABASE_PROVIDER = "sqlite";
        process.env.SQLITE_DATABASE_PATH = ":memory:";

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
        delete process.env.DATABASE_PROVIDER;
        delete process.env.SQLITE_DATABASE_PATH;
    });

    it("完整增删改查流程：新建 → 按主键读取 → 更新 → 删除", async () => {
        // a. 新建一条记录
        const created = await repository.save(
            repository.create({
                name: "sqlite-integration-test-collection",
                displayName: "SQLite 集成测试集合",
                dataType: DataType.OBJECT,
                schema: { fields: [{ key: "title", type: "string" }], required: ["title"] },
                accessType: AccessType.PRIVATE,
                status: CollectionStatus.ACTIVE,
            }),
        );

        expect(created.id).toBeDefined();

        // b. 按主键读取，断言 simple-json / simple-enum 反序列化正确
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
