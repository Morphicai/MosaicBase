/**
 * DictionaryService 单测。
 *
 * 本次范围只覆盖 validateUniqueness() 私有方法的行为——它是 SQLite 迁移改写的
 * 那一处(原来的 MySQL JSON_EXTRACT(...) = :value 查询变成应用层全量拉取+过滤)。
 * 不走 any 强转访问私有方法,而是通过公开的 create()/update() 触发校验路径,
 * 与本仓库其它 service spec(如 service-registry.spec.ts)保持一致的风格。
 *
 * DictionaryService 的其它方法(findAll/getValue/setValue 等)本次改造未触及
 * 查询逻辑,风险低,不在本次范围内。
 */
import { BadRequestException } from "@nestjs/common";
import { DictionaryService } from "../dictionary.service";
import { AccessType, DictionaryCollectionEntity } from "../entities/dictionary-collection.entity";

/** where 里的等值条件在内存行里匹配,与真实 repo 行为对齐 */
const matches = (row: any, where: any) =>
    !where || Object.entries(where).every(([k, v]) => row[k] === v);

/**
 * 有状态的 dictionaryRepository mock:内存数组 + 自增 id。
 * create()/update() 会依次调用 find/findOne/count/create/save,
 * 需要真实的跨调用状态(比如"自己更新自己"要拿到真实的 id)。
 */
const mkDictionaryRepo = (rows: any[] = []) => {
    let idSeq = rows.reduce((max, r) => Math.max(max, r.id ?? 0), 0) + 1;
    return {
        find: jest.fn().mockImplementation(async (opts?: any) => rows.filter((r) => matches(r, opts?.where))),
        findOne: jest.fn().mockImplementation(async (opts?: any) => rows.find((r) => matches(r, opts?.where)) ?? null),
        count: jest.fn().mockImplementation(async (opts?: any) => rows.filter((r) => matches(r, opts?.where)).length),
        create: jest.fn().mockImplementation((dto: any) => ({ ...dto })),
        save: jest.fn().mockImplementation(async (entity: any) => {
            if (entity.id == null) {
                entity.id = idSeq++;
                rows.push(entity);
            } else {
                const idx = rows.findIndex((r) => r.id === entity.id);
                if (idx >= 0) rows[idx] = entity;
                else rows.push(entity);
            }
            return entity;
        }),
        remove: jest.fn(),
        delete: jest.fn(),
    };
};

/** collectionRepository mock:固定返回同一个集合配置(schema 不变) */
const mkCollectionRepo = (collection: Partial<DictionaryCollectionEntity>) => ({
    findOne: jest.fn().mockResolvedValue(collection),
});

const svc = (dictionaryRepo: any, collectionRepo: any) => new DictionaryService(dictionaryRepo as any, collectionRepo as any);

/** 表单协议分支的集合配置:code(text,unique) + qty(number,unique) */
const uniqueCollection = (): Partial<DictionaryCollectionEntity> => ({
    id: 1,
    name: "vendors",
    schema: {
        fields: [
            { key: "code", label: "编码", type: "text", unique: true },
            { key: "qty", label: "数量", type: "number", unique: true },
        ],
    } as any,
    maxItems: 1000,
    maxItemsPerUser: 100,
});

describe("DictionaryService.validateUniqueness (经 create/update 间接触发)", () => {
    it("字符串字段:第二条记录 value 相同 → 抛 BadRequestException(已存在)", async () => {
        const dictRepo = mkDictionaryRepo();
        const collRepo = mkCollectionRepo(uniqueCollection());
        const service = svc(dictRepo, collRepo);

        await service.create({ collection: "vendors", key: "v1", value: { code: "ABC" } } as any);

        await expect(
            service.create({ collection: "vendors", key: "v2", value: { code: "ABC" } } as any),
        ).rejects.toThrow(BadRequestException);
        await expect(
            service.create({ collection: "vendors", key: "v2", value: { code: "ABC" } } as any),
        ).rejects.toThrow(/已存在/);
    });

    it("字符串字段:第二条记录 value 不同 → 不抛异常,创建成功", async () => {
        const dictRepo = mkDictionaryRepo();
        const collRepo = mkCollectionRepo(uniqueCollection());
        const service = svc(dictRepo, collRepo);

        await service.create({ collection: "vendors", key: "v1", value: { code: "ABC" } } as any);
        const second = await service.create({ collection: "vendors", key: "v2", value: { code: "XYZ" } } as any);

        expect(second.value).toEqual({ code: "XYZ" });
    });

    it("更新场景:更新记录自身且 value 不变 → 不因为和自己重复而误报唯一性冲突", async () => {
        const dictRepo = mkDictionaryRepo();
        const collRepo = mkCollectionRepo(uniqueCollection());
        const service = svc(dictRepo, collRepo);

        const created = await service.create({ collection: "vendors", key: "v1", value: { code: "ABC" } } as any);

        // currentId 就是自己的 id,value[field] 值不变——不应该被自己的记录挡住
        await expect(service.update(created.id, { value: { code: "ABC" } } as any)).resolves.toMatchObject({
            id: created.id,
            value: { code: "ABC" },
        });
    });

    it("更新场景:更新为另一条记录已占用的值 → 仍然抛 BadRequestException", async () => {
        const dictRepo = mkDictionaryRepo();
        const collRepo = mkCollectionRepo(uniqueCollection());
        const service = svc(dictRepo, collRepo);

        await service.create({ collection: "vendors", key: "v1", value: { code: "ABC" } } as any);
        const second = await service.create({ collection: "vendors", key: "v2", value: { code: "XYZ" } } as any);

        await expect(service.update(second.id, { value: { code: "ABC" } } as any)).rejects.toThrow(
            BadRequestException,
        );
    });

    it("数字字段:=== 严格比较对 number 类型同样适用", async () => {
        const dictRepo = mkDictionaryRepo();
        const collRepo = mkCollectionRepo(uniqueCollection());
        const service = svc(dictRepo, collRepo);

        await service.create({ collection: "vendors", key: "v1", value: { qty: 5 } } as any);

        // 相同数值 → 冲突
        await expect(
            service.create({ collection: "vendors", key: "v2", value: { qty: 5 } } as any),
        ).rejects.toThrow(BadRequestException);

        // 不同数值 → 成功
        const ok = await service.create({ collection: "vendors", key: "v3", value: { qty: 6 } } as any);
        expect(ok.value).toEqual({ qty: 6 });
    });
});

describe("_key 附加只作用于对象值(字符串原样返回)", () => {
    const rows = () => [
        { id: 1, collection: "dynamic-content", key: "home.hero.title", value: "纯字符串标题", status: "active", sortOrder: 0 },
        { id: 2, collection: "dynamic-content", key: "home.intro.html", value: { type: "html", value: "<p>x</p>" }, status: "active", sortOrder: 1 },
    ];

    it("getValue:字符串值不被展开成字符索引对象", async () => {
        const service = svc(mkDictionaryRepo(rows()), mkCollectionRepo({}));
        await expect(service.getValue("dynamic-content", "home.hero.title")).resolves.toBe("纯字符串标题");
    });

    it("getValue:对象值附加 _key", async () => {
        const service = svc(mkDictionaryRepo(rows()), mkCollectionRepo({}));
        await expect(service.getValue("dynamic-content", "home.intro.html")).resolves.toEqual({ type: "html", value: "<p>x</p>", _key: "home.intro.html" });
    });

    it("findByCollection:列表同样只对对象值合并 _key", async () => {
        const service = svc(mkDictionaryRepo(rows()), mkCollectionRepo({}));
        const list = await service.findByCollection("dynamic-content");
        expect(list.items[0].value).toBe("纯字符串标题");
        expect(list.items[1].value).toEqual({ type: "html", value: "<p>x</p>", _key: "home.intro.html" });
    });
});

describe("公开字典读取权限", () => {
    it("用户私有集合不能通过公开入口读取", async () => {
        const service = svc(mkDictionaryRepo(), mkCollectionRepo({ accessType: AccessType.USER_PRIVATE }));
        await expect(service.checkPublicAccess("dynamic-content")).rejects.toMatchObject({ status: 403 });
    });
});
