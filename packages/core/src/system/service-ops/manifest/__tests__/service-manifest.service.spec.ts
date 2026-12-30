/**
 * manifest 拉取与落库。
 *
 * 解析本身（版本分支 / 平台裁决字段 / 指纹 / 归属校验）在
 * `manifest.parser.spec.ts` 里钉住了，这里只测**落库那一层**——组 6 里标着
 * 「在落库那层，未做」的那几条：幂等、保留上一版、拉取失败不清现状、
 * 未登记不拉取。
 *
 * mock 形状 = op_sys_service_registry 与 op_sys_service_manifest_history 的实体行。
 */
import { ServiceManifestService, MANIFEST_PATH } from "../service-manifest.service";
import { SUPPORTED_MANIFEST_VERSIONS } from "../manifest.parser";

/** 一份最小的合法 manifest（自声明字段齐、命名空间正确） */
const validManifest = (over: Record<string, unknown> = {}) => ({
    manifestVersion: 1,
    name: "合伙人服务",
    healthPath: "/health",
    permissions: {
        partner: { purpose: "合伙人档案", actions: { read: { source: "explicit" } } },
    },
    ...over,
});

const mkRow = (over: Record<string, unknown> = {}) =>
    ({
        id: 1,
        configurationRevision: 1,
        key: "partner-service",
        name: "合伙人服务",
        baseUrl: "http://svc:8100",
        enabled: true,
        // 拉取范围按 entry_type 收窄后，默认值必须是真的会被拉的那一档；
        // partner-service 本来就是 embed
        entryType: "embed",
        manifest: null,
        manifestVersion: null,
        manifestFingerprint: null,
        manifestFetchedAt: null,
        manifestFailedAt: null,
        manifestError: null,
        manifestPending: null,
        manifestPendingFingerprint: null,
        manifestPendingFields: null,
        manifestPendingAt: null,
        ...over,
    }) as any;

/**
 * `where` 里可能出现 TypeORM 的 FindOperator（`In(...)` / `Not(In(...))`），
 * 不能只用 `===` 比。拉取范围收窄成 `entryType: In([...])` 之后，
 * 不认操作符的 mock 会把所有行都过滤掉——看着像"实现坏了"，实为 mock 太笨。
 */
const matchOne = (actual: any, cond: any): boolean => {
    if (cond && typeof cond === "object" && "_type" in cond) {
        if (cond._type === "isNull") return actual == null;
        if (cond._type === "in") return (cond._value as any[]).includes(actual);
        if (cond._type === "not") return !matchOne(actual, cond._value);
        throw new Error(`mock 未支持的 FindOperator: ${cond._type}`);
    }
    return actual === cond;
};

/**
 * `fetchAll()` 改为 `createQueryBuilder()` 之后（Requirement 3.1, 5.5：
 * `enabled=true AND (entryType IN (...) OR manifestFetchedAt IS NULL)`），
 * 这里给 `find()`（`fetchOne`/`clearStaleFailures`/`approvePending` 等仍在
 * 用）之外再补一个假 QueryBuilder，只实现被测代码链路里真正用到的那几个方法
 * （`where`/`andWhere`/`getMany`），按 `MANIFEST_ENTRY_TYPES` 常量语义在内存里
 * 复算同一个过滤条件——不去真的解析 SQL 字符串，只要谓词等价即可。
 */
const mkRepo = (rows: any[]) => ({
    find: jest.fn().mockImplementation(async (opts?: any) =>
        rows.filter((r) => !opts?.where || [opts.where].flat().some(where =>
            Object.entries(where).every(([k, v]) => matchOne(r[k], v)))),
    ),
    // fetchAll() 的 applied 分支重新 findOne() 拿最新落库的 row 交给 reconciler
    // （见 service-manifest.service.ts 的协作调用点注释）。这里按 key 在内存行里
    // 查——必须是 update() 打过补丁之后的最新内容，否则"重新 findOne() 拿到的是
    // 不是拉取前的旧 row"这条断言在测试里就没法体现（同 update 的实现取舍）
    findOne: jest.fn().mockImplementation(async (opts?: any) =>
        rows.find((r) => !opts?.where || Object.entries(opts.where).every(([k, v]) => matchOne(r[k], v))) ?? null,
    ),
    // 把补丁并进内存行，模拟真实 UPDATE 后再查到的效果（同
    // service-install-reconciler.property.spec.ts 的 mkRepo 取舍）——否则
    // findOne() 在 update() 之后查到的仍是更新前的旧对象
    update: jest.fn().mockImplementation(async (where: any, patch: Record<string, unknown>) => {
        let affected = 0;
        for (const r of rows) {
            const matches = Object.entries(where).every(([k, v]) => matchOne(r[k], v));
            if (matches) { Object.assign(r, patch); affected++; }
        }
        return { affected };
    }),
    createQueryBuilder: jest.fn().mockImplementation(() => {
        let entryTypes: string[] = [];
        const qb: any = {
            where: jest.fn().mockReturnThis(),
            andWhere: jest.fn().mockImplementation((builderOrSql: any) => {
                if (typeof builderOrSql === "function") {
                    // Brackets 回调：喂一个能记录 where/orWhere 的假 qb 进去，
                    // 只关心它调用 `entryType IN (:...types)` 时传入的 types
                    const inner = {
                        where: (sql: string, params: any) => {
                            if (params?.types) entryTypes = params.types;
                            return inner;
                        },
                        orWhere: () => inner,
                    };
                    builderOrSql(inner);
                }
                return qb;
            }),
            getMany: jest.fn().mockImplementation(async () =>
                rows.filter(
                    (r) => r.enabled === true && (entryTypes.includes(r.entryType) || r.manifestFetchedAt === null),
                ),
            ),
        };
        return qb;
    }),
});
/**
 * `rows` 是历史表里已有的行。`listStatus` 会按当前指纹去查它们的
 * `ignoredFields`，所以 `find` 得真的按 `In(...)` 过滤——否则「按当前指纹取，
 * 不是取最新一行」这个判断在测试里就没法体现。
 */
const mkHistory = (rows: any[] = []) => ({
    insert: jest.fn().mockResolvedValue({}),
    find: jest.fn().mockImplementation(async (opts?: any) => {
        const want = opts?.where?.fingerprint?._value;
        return want ? rows.filter((r) => want.includes(r.fingerprint)) : rows;
    }),
});

/**
 * reconciler 是第三个构造参数（Requirement 3.1）。多数既有用例不关心
 * install 协作调用本身，给一个默认的 no-op stub；需要断言协作调用的新用例
 * 自己传一个 `jest.fn()` 进来接管。
 */
const mkReconciler = () => ({
    reconcileOne: jest.fn().mockResolvedValue({ key: "x", status: "not_declared", triggered: false }),
});

/**
 * registryService 是新的第四个构造参数（Requirement 7.1，决策 7）。
 * 多数既有用例不关心 Builtin_Subapp 自动登记本身，给一个默认的 no-op
 * stub；需要断言"先登记再拉取"顺序的新用例自己传一个 `jest.fn()` 进来接管。
 */
const mkRegistryService = () => ({
    ensureBuiltinSubappsRegistered: jest.fn().mockResolvedValue(undefined),
});

const svc = (repo: any, history: any, reconciler: any = mkReconciler(), registryService: any = mkRegistryService()) =>
    new ServiceManifestService(repo, history, reconciler, registryService);

/** 把全局 fetch 换成给定的响应序列 */
function stubFetch(impl: (url: string) => Promise<any> | any) {
    (global as any).fetch = jest.fn().mockImplementation((url: string) => Promise.resolve(impl(url)));
}
const jsonOk = (body: unknown) => new Response(JSON.stringify(body),{status:200,headers:{"Content-Type":"application/json"}});

afterEach(() => {
    delete (global as any).fetch;
});

describe("拉取路径", () => {
    it('authenticates only Gateway-scoped manifest requests and refuses redirects instead of forwarding the platform credential', async () => {
        process.env.MOSAIC_INTERNAL_CALL_SECRET = 'owned-internal-fixture';
        process.env.GATEWAY_PUBLIC_ORIGIN = 'http://gateway-fixture:8084';
        try {
            stubFetch(() => jsonOk(validManifest()));
            await svc(mkRepo([]), mkHistory()).fetchOne(mkRow({ scope: 'partner' }));
            expect((global as any).fetch).toHaveBeenCalledWith('http://gateway-fixture:8084/internal/partner' + MANIFEST_PATH, expect.objectContaining({ headers: { 'X-Mosaic-Internal-Secret': 'owned-internal-fixture' }, redirect: 'error' }));
            (global as any).fetch.mockClear();
            await svc(mkRepo([mkRow()]), mkHistory()).fetchOne(mkRow());
            expect((global as any).fetch).toHaveBeenCalledWith('http://svc:8100' + MANIFEST_PATH, expect.objectContaining({ headers: undefined, redirect: 'error' }));
        } finally { delete process.env.MOSAIC_INTERNAL_CALL_SECRET; delete process.env.GATEWAY_PUBLIC_ORIGIN; }
    });
    it("按固定路径拉，且用字符串拼接（baseUrl 可含路径前缀）", async () => {
        stubFetch(() => jsonOk(validManifest()));
        const repo = mkRepo([]);
        await svc(repo, mkHistory()).fetchOne(mkRow({ baseUrl: "http://svc:8100/api/" }));
        // 尾斜杠被去掉，前缀 /api 保留——new URL 的绝对路径会把 /api 吃掉
        expect((global as any).fetch).toHaveBeenCalledWith(`http://svc:8100/api${MANIFEST_PATH}`, expect.anything());
    });

    it("只拉已登记且启用的服务——未登记的即使暴露合法 manifest 也不接入", async () => {
        stubFetch(() => jsonOk(validManifest()));
        const rows = [mkRow(), mkRow({ key: "off", enabled: false })];
        const repo = mkRepo(rows);
        await svc(repo, mkHistory()).fetchAll();
        // 只有 enabled 的那条被拉。拉取范围改为 QueryBuilder 之后（Requirement
        // 3.1, 5.5），不再是 `repo.find({ where })`，改断言查询构造链本身有没有
        // 表达 "enabled = true" 这条件
        expect((global as any).fetch).toHaveBeenCalledTimes(1);
        const qb = repo.createQueryBuilder.mock.results[0].value;
        expect(qb.where).toHaveBeenCalledWith("r.enabled = :enabled", { enabled: true });
    });

    it("不拉 entry_type=none —— 平台自身的目录在 platform-permissions 包里,走不到 manifest", async () => {
        stubFetch(() => jsonOk(validManifest()));
        // entryType=none 的两条要设置一个非空 manifestFetchedAt(表示"已经拉取过、
        // 从未真的需要拉"这一稳定态)才能落在拉取范围之外——manifestFetchedAt 为
        // null 现在会命中 Requirement 5.5 新增的 OR 分支(从未拉取过也纳入范围),
        // 这与"不拉 entry_type=none"这条既有断言测的是两件不同的事,不应该混在
        // 一起验证:这里测的是"entryType=none 且早就拉取过"的稳定态确实不再被拉
        const rows = [
            mkRow(),                                                            // embed → 拉
            mkRow({ key: "z", entryType: "zone", baseUrl: "http://zone:8088" }), // zone  → 拉
            mkRow({
                key: "mosaic-core",
                entryType: "none",
                baseUrl: "http://self:8084",
                manifestFetchedAt: new Date("2026-09-01T00:00:00Z"),
            }),
            mkRow({
                key: "optimus-ui",
                entryType: "none",
                baseUrl: "http://self:8082",
                manifestFetchedAt: new Date("2026-09-01T00:00:00Z"),
            }),
        ];
        const repo = mkRepo(rows);
        await svc(repo, mkHistory()).fetchAll();
        // 平台自身那两条一次请求都不发。它们的 404 是结构性的永久错误,
        // 长期躺在 manifest_error 里会把真正该有声明的子应用坏掉时的信号埋掉
        expect((global as any).fetch).toHaveBeenCalledTimes(2);
        const urls = (global as any).fetch.mock.calls.map((c: any[]) => c[0]);
        // 别拿 MANIFEST_PATH 里的 "mosaic" 当判据——那个路径自己就含这个词
        expect(urls.some((u: string) => u.includes("self:"))).toBe(false);
    });

    it("entryType=none 但从未拉取过(manifestFetchedAt=null)仍会被纳入拉取范围(Requirement 5.5)", async () => {
        stubFetch(() => jsonOk(validManifest()));
        const rows = [
            mkRow({ key: "new-subapp", entryType: "none", baseUrl: "http://sub:8102", manifestFetchedAt: null }),
        ];
        const repo = mkRepo(rows);
        await svc(repo, mkHistory()).fetchAll();
        expect((global as any).fetch).toHaveBeenCalledTimes(1);
    });
});

describe("收窄范围后清理僵尸失败态", () => {
    it("不再被拉的服务身上残留的 manifest_error 要被清掉", async () => {
        stubFetch(() => jsonOk(validManifest()));
        const rows = [
            mkRow(),
            // 收窄之前留下的失败记录:没人再更新它,留着就是一条永久红。
            // manifestFetchedAt 设为非空,确认它是"早就拉过、稳定在 none 档"的
            // 服务,不会因为 Requirement 5.5 新增的 OR 分支被重新纳入拉取范围
            mkRow({
                key: "mosaic-core",
                entryType: "none",
                manifestFetchedAt: new Date("2026-09-01T00:00:00Z"),
                manifestFailedAt: new Date("2026-09-07T00:00:00Z"),
                manifestError: "HTTP 404",
            }),
        ];
        const repo = mkRepo(rows);
        await svc(repo, mkHistory()).fetchAll();
        // 成功路径也会把这两列置 null(「成功时清空失败态」),所以不能只看值——
        // 清理那条的特征是 patch **只含**这两列,没有 manifestFetchedAt
        const clearing = repo.update.mock.calls.find(
            ([, patch]: any[]) => JSON.stringify(Object.keys(patch).sort()) === '["manifestError","manifestFailedAt"]',
        );
        expect(clearing).toBeDefined();
        expect(clearing[0]).toMatchObject({ key: "mosaic-core", configurationRevision: 1 });
    });

    it("没有僵尸时一次写都不发生", async () => {
        stubFetch(() => jsonOk(validManifest()));
        const rows = [
            mkRow(),
            mkRow({ key: "mosaic-core", entryType: "none", manifestFetchedAt: new Date("2026-09-01T00:00:00Z") }),
        ];
        const repo = mkRepo(rows);
        await svc(repo, mkHistory()).fetchAll();
        // 只应有拉取那条自己的写,没有清理写
        const clearing = repo.update.mock.calls.filter(
            ([, patch]: any[]) => JSON.stringify(Object.keys(patch).sort()) === '["manifestError","manifestFailedAt"]',
        );
        expect(clearing).toHaveLength(0);
    });
});

describe("幂等", () => {
    it("内容未变的重复拉取不产生新修订记录", async () => {
        const body = validManifest();
        stubFetch(() => jsonOk(body));
        const history = mkHistory();
        const row = mkRow();
        const repo = mkRepo([row]);
        const s = svc(repo, history);

        const first = await s.fetchOne({...row});
        expect(first.kind).toBe("applied");
        expect(history.insert).toHaveBeenCalledTimes(1);

        // 第二轮：目录行已带上首轮的指纹
        const fp = (first as any).fingerprint;
        const second = await s.fetchOne({...row});
        expect(second.kind).toBe("unchanged");
        expect(history.insert).toHaveBeenCalledTimes(1); // 没有新增
    });

    it("只改 revision 不改内容 → 仍算未变（判等不看子应用自报的号）", async () => {
        const base = validManifest();
        // 指纹要用真实落库时算出来的那一份：先跑一轮拿到它，
        // 而不是在测试里另算一遍——那样测的是我这边的算法，不是实现的
        stubFetch(() => jsonOk(base));
        const applied = await svc(mkRepo([mkRow()]), mkHistory()).fetchOne(mkRow());
        const realFp = (applied as any).fingerprint;
        expect(realFp).toMatch(/^[0-9a-f]{64}$/); // 真的是 SHA-256，不是空串蒙过

        stubFetch(() => jsonOk({ ...base, revision: "v99" }));
        const history = mkHistory();
        const row = mkRow({manifestFingerprint:realFp});
        const r = await svc(mkRepo([row]), history).fetchOne({...row});
        expect(r.kind).toBe("unchanged");
        expect(history.insert).not.toHaveBeenCalled();
    });

    it("内容变了 → 落新指纹并留一条历史", async () => {
        stubFetch(() => jsonOk(validManifest({ menuTitle: "改了标题" })));
        const row = mkRow({manifestFingerprint:"旧指纹"});
        const repo = mkRepo([row]);
        const history = mkHistory();
        const r = await svc(repo, history).fetchOne({...row});
        expect(r.kind).toBe("applied");
        expect(history.insert).toHaveBeenCalledTimes(1);
        expect(history.insert.mock.calls[0][0]).toMatchObject({ applied: true, serviceKey: "partner-service" });
    });
});

describe("失败不清现状", () => {
    const existing = {
        manifest: { name: "上一版" },
        manifestVersion: 1,
        manifestFingerprint: "已生效指纹",
    };

    it("拉取超时 → 保留上一个生效 manifest，只标失败", async () => {
        stubFetch(() => {
            const e: any = new Error("aborted");
            e.name = "AbortError";
            throw e;
        });
        const row = mkRow(existing);
        const repo = mkRepo([row]);
        const r = await svc(repo, mkHistory()).fetchOne({...row});
        expect(r.kind).toBe("failed");
        const patch = repo.update.mock.calls[0][1];
        // 只动状态列
        expect(Object.keys(patch).sort()).toEqual(["manifestError", "manifestFailedAt"]);
        expect(patch.manifestError).toContain("超时");
        // 关键：manifest / 指纹一个都没被碰
        expect(patch).not.toHaveProperty("manifest");
        expect(patch).not.toHaveProperty("manifestFingerprint");
    });

    it("子应用返回 5xx → 同样保留", async () => {
        stubFetch(() => ({ ok: false, status: 502, json: async () => ({}) }));
        const row = mkRow(existing);
        const repo = mkRepo([row]);
        const r = await svc(repo, mkHistory()).fetchOne({...row});
        expect(r.kind).toBe("failed");
        expect((r as any).error).toContain("502");
        expect(repo.update.mock.calls[0][1]).not.toHaveProperty("manifest");
    });

    it("协议版本高于支持范围 → 不生效、保留上一版、历史留 applied=0 且文案带支持区间", async () => {
        const tooNew = Math.max(...SUPPORTED_MANIFEST_VERSIONS) + 1;
        stubFetch(() => jsonOk(validManifest({ manifestVersion: tooNew })));
        const row = mkRow(existing);
        const repo = mkRepo([row]);
        const history = mkHistory();
        const r = await svc(repo, history).fetchOne({...row});
        expect(r.kind).toBe("rejected");
        expect(repo.update.mock.calls[0][1]).not.toHaveProperty("manifest");
        const recorded = history.insert.mock.calls[0][0];
        expect(recorded.applied).toBe(false);
        // 管理员看到「不支持」时必须知道支持到哪
        expect(recorded.rejectReason).toContain(String(Math.min(...SUPPORTED_MANIFEST_VERSIONS)));
    });

    it("命名空间越界 → 整份不生效，保留上一版", async () => {
        stubFetch(() =>
            jsonOk(
                validManifest({
                    permissions: {
                        partner: { purpose: "自己的", actions: { read: { source: "explicit" } } },
                        // 声明了别人命名空间下的资源名（带冒号）
                        "platform:backup": { purpose: "偷的", actions: { write: { source: "explicit" } } },
                    },
                }),
            ),
        );
        const row = mkRow(existing);
        const repo = mkRepo([row]);
        const history = mkHistory();
        const r = await svc(repo, history).fetchOne({...row});
        expect(r.kind).toBe("rejected");
        expect(repo.update.mock.calls[0][1]).not.toHaveProperty("manifest");
        expect(history.insert.mock.calls[0][0].applied).toBe(false);
    });
});

describe("被忽略的平台裁决字段要留痕", () => {
    it("自称 trustLevel / grants → 不进 manifest，进历史的 ignoredFields", async () => {
        stubFetch(() => jsonOk(validManifest({ trustLevel: "first-party", grants: ["points:grant"] })));
        const row = mkRow();
        const repo = mkRepo([row]);
        const history = mkHistory();
        await svc(repo, history).fetchOne({...row});

        const stored = repo.update.mock.calls[0][1].manifest;
        expect(stored).not.toHaveProperty("trustLevel");
        expect(stored).not.toHaveProperty("grants");

        // 拉取模式没有回给子应用的通道，不记在这里管理员就永远不知道
        const ignored = history.insert.mock.calls[0][0].ignoredFields as Array<{ field: string; reason: string }>;
        expect(ignored.map((x) => x.field).sort()).toEqual(["grants", "trustLevel"]);
        for (const x of ignored) expect(x.reason.length).toBeGreaterThan(0);
    });
});

describe("单个服务失败不掀翻整轮", () => {
    it("一个服务抛异常，其余照常拉", async () => {
        stubFetch((url) => {
            if (url.includes("bad")) throw new Error("boom");
            return jsonOk(validManifest());
        });
        const rows = [mkRow({ key: "bad", baseUrl: "http://bad" }), mkRow()];
        const repo = mkRepo(rows);
        const history = mkHistory();
        await expect(svc(repo, history).fetchAll()).resolves.toBeUndefined();
        // 好的那个仍然落库了
        expect(history.insert).toHaveBeenCalledTimes(1);
        expect(history.insert.mock.calls[0][0].serviceKey).toBe("partner-service");
    });
});

/**
 * `listStatus` —— 服务状态页的数据源。
 *
 * 这里测的都是**面板会不会把人误导**的点，不是字段搬运：
 * 「有声明但拉取失败」这个中间态能不能被分辨、停用与从未声明能不能分开、
 * 会不会把整份 manifest（带几千字 $comment）吐给面板。
 */
describe("listStatus:面板数据源", () => {
    const declared = {
        name: "合伙人服务",
        permissions: {
            partner: { purpose: "合伙人档案", actions: { read: {}, write: {} } },
            cache: { purpose: "积分缓存", actions: { write: {} } },
        },
    };

    it("拉取失败但留着旧 manifest —— 这个中间态必须能被分辨", async () => {
        // 拉不到时**故意**不清 manifest 列(一份半年前的声明被当成现状比拉不到更危险),
        // 所以面板不能只看 hasManifest 就判「一切正常」
        const repo = mkRepo([
            mkRow({
                manifest: declared,
                manifestVersion: 1,
                manifestFingerprint: "a".repeat(64),
                manifestFetchedAt: new Date("2026-09-01T00:00:00Z"),
                manifestFailedAt: new Date("2026-09-07T00:00:00Z"),
                manifestError: "HTTP 404",
            }),
        ]);
        const [s] = await svc(repo, mkHistory()).listStatus();
        expect(s.hasManifest).toBe(true);
        expect(s.error).toBe("HTTP 404");
        expect(s.failedAt).toEqual(new Date("2026-09-07T00:00:00Z"));
        // 上一次成功的时间也要留着,否则看不出这份声明有多旧
        expect(s.fetchedAt).toEqual(new Date("2026-09-01T00:00:00Z"));
    });

    it("资源摊平成 key:resource + 动作名清单", async () => {
        const repo = mkRepo([mkRow({ manifest: declared, manifestVersion: 1 })]);
        const [s] = await svc(repo, mkHistory()).listStatus();
        expect(s.resources).toEqual([
            { resource: "partner-service:partner", purpose: "合伙人档案", actions: ["read", "write"] },
            { resource: "partner-service:cache", purpose: "积分缓存", actions: ["write"] },
        ]);
    });

    it("不回整份 manifest —— $comment 有几千字,面板不需要", async () => {
        const repo = mkRepo([
            mkRow({ manifest: { ...declared, $comment: ["很长的说明"] }, manifestVersion: 1 }),
        ]);
        const [s] = await svc(repo, mkHistory()).listStatus();
        expect(JSON.stringify(s)).not.toContain("很长的说明");
        expect(s).not.toHaveProperty("manifest");
    });

    it("停用 / 无 API 根 / 从未声明是三种不同状态", async () => {
        const repo = mkRepo([
            mkRow({ key: "a", enabled: false, manifest: declared, manifestVersion: 1 }),
            mkRow({ key: "b", baseUrl: null }),
            mkRow({ key: "c" }),
        ]);
        const list = await svc(repo, mkHistory()).listStatus();
        const by = Object.fromEntries(list.map((s) => [s.key, s]));
        // 停用的服务不再被拉,但上一次的声明留着——面板要能说清是"停用了"而非"没声明"
        expect(by.a.enabled).toBe(false);
        expect(by.a.hasManifest).toBe(true);
        // 没 baseUrl 就无从拉起,「拉不到」不是它的问题
        expect(by.b.probed).toBe(false);
        expect(by.b.source).toBeNull();
        // 登记了、能拉、但从来没声明过
        expect(by.c.probed).toBe(true);
        expect(by.c.hasManifest).toBe(false);
        expect(by.c.resources).toEqual([]);
    });

    it("source 是固定路径拼出来的,不从登记里读", async () => {
        const repo = mkRepo([mkRow({ baseUrl: "http://svc:8100/" })]);
        const [s] = await svc(repo, mkHistory()).listStatus();
        // 尾斜杠要吃掉,否则拼出 //.well-known
        expect(s.source).toBe(`http://svc:8100${MANIFEST_PATH}`);
    });

    it("被忽略的平台裁决字段要透出来 —— 否则作者一直以为自己声明的 trustLevel 生效了", async () => {
        const fp = "b".repeat(64);
        const repo = mkRepo([mkRow({ manifest: declared, manifestVersion: 1, manifestFingerprint: fp })]);
        const history = mkHistory([
            {
                id: 1,
                serviceKey: "partner-service",
                fingerprint: fp,
                ignoredFields: [
                    { field: "trustLevel", reason: "自称信任级别等于自己发信任凭证" },
                    { field: "grants", reason: "自称 grants 等于自己给自己授权" },
                ],
            },
        ]);
        const [s] = await svc(repo, history).listStatus();
        expect(s.ignoredFields.map((x) => x.field)).toEqual(["trustLevel", "grants"]);
        for (const x of s.ignoredFields) expect(x.reason.length).toBeGreaterThan(0);
    });

    it("取的是**当前指纹**那一行,不是历史最新一行", async () => {
        const cur = "c".repeat(64);
        const repo = mkRepo([mkRow({ manifest: declared, manifestVersion: 1, manifestFingerprint: cur })]);
        // 最新一行是一次被拒的尝试(指纹空串),它的 ignored 不描述现在生效的这份
        const history = mkHistory([
            { id: 1, serviceKey: "partner-service", fingerprint: cur, ignoredFields: [{ field: "grants", reason: "r" }] },
            { id: 2, serviceKey: "partner-service", fingerprint: "", ignoredFields: [{ field: "baseUrl", reason: "r" }] },
        ]);
        const [s] = await svc(repo, history).listStatus();
        expect(s.ignoredFields.map((x) => x.field)).toEqual(["grants"]);
    });

    it("没有 manifest 时 ignoredFields 是空数组,不是 undefined", async () => {
        const [s] = await svc(mkRepo([mkRow()]), mkHistory()).listStatus();
        expect(s.ignoredFields).toEqual([]);
    });
});

describe("manifest 变更裁决", () => {
    it("路由前缀变化进入 pending,不直接改线上登记字段", async () => {
        stubFetch(() => jsonOk(validManifest({ pathPattern: "/new" })));
        const repo = mkRepo([]);
        const row = mkRow({
            pathPattern: "/old",
            manifest: { ...validManifest(), pathPattern: "/old" },
            manifestFingerprint: "old-fingerprint",
        });
        await svc(repo, mkHistory()).fetchOne(row);
        const patch = repo.update.mock.calls[0][1];
        expect(patch.pathPattern).toBeUndefined();
        expect(patch.manifestPending.pathPattern).toBe("/new");
        expect(patch.manifestPendingFields).toEqual([
            expect.objectContaining({ field: "pathPattern", from: "/old", to: "/new" }),
        ]);
    });

    it("批准 pending 后才把路由字段写入目录", async () => {
        const row = mkRow({
            pathPattern: "/old",
            manifest: { ...validManifest(), pathPattern: "/old" },
            manifestPending: { ...validManifest(), pathPattern: "/new" },
            manifestPendingFingerprint: "f".repeat(64),
        });
        const repo: any = {
            findOne: jest.fn().mockResolvedValue(row),
            update: jest.fn().mockResolvedValue({ affected: 1 }),
        };
        const history: any = { update: jest.fn().mockResolvedValue({ affected: 1 }) };
        const result = await svc(repo, history).approvePending("partner-service", {expectedServiceId:row.id,expectedRevision:row.configurationRevision,expectedFingerprint:row.manifestPendingFingerprint});
        expect(result.approved).toBe(true);
        expect(repo.update.mock.calls[0][1]).toEqual(expect.objectContaining({
            pathPattern: "/new",
            manifestPending: null,
        }));
        expect(history.update).toHaveBeenCalledWith(
            { serviceKey: "partner-service", fingerprint: "f".repeat(64), applied: false },
            { applied: true, rejectReason: null },
        );
    });

    it("新增权限资源立即进入授权清单,同时产生待处理提醒", async () => {
        const incoming = validManifest({
            permissions: {
                partner: { purpose: "合伙人档案", actions: { read: { source: "explicit" } } },
                cache: { purpose: "缓存刷新", actions: { write: { source: "explicit" } } },
            },
        });
        stubFetch(() => jsonOk(incoming));
        const repo = mkRepo([]);
        const row = mkRow({ manifest: validManifest() });
        await svc(repo, mkHistory()).fetchOne(row);
        const patch = repo.update.mock.calls[0][1];
        expect(patch.manifest.permissions.cache).toBeDefined();
        expect(patch.manifestPendingFields).toEqual([
            expect.objectContaining({ field: "permissions" }),
        ]);
    });
});

/**
 * `fetchAll()` 与 `ServiceInstallReconcilerService` 的协作调用点
 * （Architecture 决策 3；design.md "为什么 applied 分支要重新 findOne()"）。
 *
 * 这里只测"协作调用是否发生、调用时拿到的是不是新鲜的 row"这一层——
 * `reconcileOne()` 内部的判断表已经在
 * `__tests__/service-install-reconciler.property.spec.ts`（Property 3-6）
 * 钉住，不在这里重复。
 */
describe("fetchAll() 与 reconciler 的协作调用", () => {
    it("fetchOne 返回 applied 时,重新 findOne() 取最新落库的 row 交给 reconciler(不是拉取前的旧 row)", async () => {
        stubFetch(() => jsonOk(validManifest({ install: { required: true } })));
        const row = mkRow({ manifestFingerprint: "旧指纹" });
        const repo = mkRepo([row]);
        const reconciler = { reconcileOne: jest.fn().mockResolvedValue({ key: row.key, status: "installed", triggered: true }) };

        await svc(repo, mkHistory(), reconciler).fetchAll();

        expect(reconciler.reconcileOne).toHaveBeenCalledTimes(1);
        const passedRow = reconciler.reconcileOne.mock.calls[0][0];
        // 拉取前的旧 row.manifest 是 null;重新 findOne() 之后应该已经是刚落库的
        // effective manifest(含 install 声明),不是拉取前的旧值——否则
        // installFingerprint() 会算出滞后一拍的指纹
        expect(passedRow.manifest).toMatchObject({ install: { required: true } });
    });

    it("fetchOne 返回 unchanged 时,直接把旧 row 交给 reconciler,不重新查库", async () => {
        const body = validManifest();
        stubFetch(() => jsonOk(body));
        // 先跑一轮拿到真实指纹,第二轮用这个指纹让 fetchOne 判定为 unchanged
        const first = await svc(mkRepo([mkRow()]), mkHistory()).fetchOne(mkRow());
        const fp = (first as any).fingerprint;

        const row = mkRow({ manifestFingerprint: fp });
        const repo = mkRepo([row]);
        const reconciler = { reconcileOne: jest.fn().mockResolvedValue({ key: row.key, status: "not_declared", triggered: false }) };

        await svc(repo, mkHistory(), reconciler).fetchAll();

        expect(reconciler.reconcileOne).toHaveBeenCalledTimes(1);
        expect(reconciler.reconcileOne).toHaveBeenCalledWith(row);
        // unchanged 分支不应该多打一次 findOne(与 applied 分支的行为区分开)
        expect(repo.findOne).not.toHaveBeenCalled();
    });

    it("fetchOne 返回 rejected/failed 时,不调用 reconciler", async () => {
        stubFetch(() => ({ ok: false, status: 502, json: async () => ({}) }));
        const row = mkRow();
        const repo = mkRepo([row]);
        const reconciler = { reconcileOne: jest.fn() };

        await svc(repo, mkHistory(), reconciler).fetchAll();

        expect(reconciler.reconcileOne).not.toHaveBeenCalled();
    });

    it("reconciler.reconcileOne() 抛异常不掀翻整轮(与 fetchOne 的异常处理同一个 try/catch)", async () => {
        stubFetch(() => jsonOk(validManifest()));
        const rows = [mkRow(), mkRow({ key: "z", entryType: "zone", baseUrl: "http://zone:8088" })];
        const repo = mkRepo(rows);
        const reconciler = { reconcileOne: jest.fn().mockRejectedValue(new Error("install 端点炸了")) };
        const history = mkHistory();

        await expect(svc(repo, history, reconciler).fetchAll()).resolves.toBeUndefined();
        // 两个服务都各自落库成功(reconciler 异常不影响 manifest 本身已经落库这件事)
        expect(history.insert).toHaveBeenCalledTimes(2);
    });
});

describe("approvePending 入口校验与 permCodes 同步", () => {
    it("拒绝保留根与主域渲染器保留资源的 pathPattern,并同步 permCodes/permCode", async () => {
        const badRow = mkRow({
            id: 10,
            configurationRevision: 1,
            entryType: "zone",
            portalVisibility: "primary",
            manifestPending: { pathPattern: "/_next/static/*" },
            manifestPendingFingerprint: "a".repeat(64),
        });
        const mkApproveHistory = () => ({ ...mkHistory(), update: jest.fn() });
        await expect(
            svc(mkRepo([badRow]), mkApproveHistory()).approvePending("partner-service", {
                expectedServiceId: badRow.id,
                expectedRevision: badRow.configurationRevision,
                expectedFingerprint: badRow.manifestPendingFingerprint,
            }),
        ).rejects.toThrow(/mapped-only/);

        const reservedRow = mkRow({
            id: 11,
            configurationRevision: 1,
            entryType: "zone",
            portalVisibility: "primary",
            manifestPending: { pathPattern: "/api/*" },
            manifestPendingFingerprint: "b".repeat(64),
        });
        await expect(
            svc(mkRepo([reservedRow]), mkApproveHistory()).approvePending("partner-service", {
                expectedServiceId: reservedRow.id,
                expectedRevision: reservedRow.configurationRevision,
                expectedFingerprint: reservedRow.manifestPendingFingerprint,
            }),
        ).rejects.toThrow(/壳保留路由/);

        const permRow = mkRow({
            id: 12,
            configurationRevision: 1,
            manifestPending: { permCodes: ["partner-service:partner:read", "partner-service:partner:write"] },
            manifestPendingFingerprint: "c".repeat(64),
        });
        const repo = mkRepo([permRow]);
        const result = await svc(repo, mkApproveHistory()).approvePending("partner-service", {
            expectedServiceId: permRow.id,
            expectedRevision: permRow.configurationRevision,
            expectedFingerprint: permRow.manifestPendingFingerprint,
        });
        expect(result.approved).toBe(true);
        expect(repo.update.mock.calls[0][1]).toEqual(expect.objectContaining({
            permCode: "partner-service:partner:read",
            permCodes: ["partner-service:partner:read", "partner-service:partner:write"],
        }));
    });
});
