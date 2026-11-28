import { BadRequestException } from "@nestjs/common";
import { buildCacheKey, CacheGetResult, CacheSerializationError, ICacheService } from "@mosaic-base/cache-contract";
import { CacheServiceController } from "../cache-service.controller";
import { ServiceContext } from "../../../shared/decorators/current-service.decorator";

const mkService = (key: string): ServiceContext => ({ key, name: key, trustLevel: "first-party", grants: [] });

describe("CacheServiceController", () => {
    it("get() 的最终 namespace 是 buildCacheKey(调用方 serviceKey, body.namespace)——不是裸的 body.namespace", async () => {
        const cache: Partial<ICacheService> = { get: jest.fn().mockResolvedValue({ hit: false }) };
        const controller = new CacheServiceController(cache as ICacheService);

        await controller.get(mkService("partner-service"), { namespace: "route-table", key: "k1" });

        expect(cache.get).toHaveBeenCalledWith(buildCacheKey("partner-service", "route-table"), "k1");
    });

    // 回归测试：`ResultData` 的构造函数是 `data || null`，`has()` 一旦直接返回裸
    // boolean，命中为 false 时会被这个 `||` 坍缩成 null，客户端收到的就不是布尔值——
    // 这是端到端联调（examples/cache-demo）打真实 mosaic-core 才挖出来的真实 bug，
    // 之前 controller 单测和 cache-remote 单测各自用 mock，没有一处真的验证过
    // "命中为 false 时,`data` 字段确实是 false"这件事。
    it("has() 命中为 false 时，响应体的 data 字段必须是 { exists: false }，不能被 ResultData 坍缩成 null", async () => {
        const cache: Partial<ICacheService> = { has: jest.fn().mockResolvedValue(false) };
        const controller = new CacheServiceController(cache as ICacheService);

        const result = await controller.has(mkService("partner-service"), { namespace: "ns", key: "k" });

        expect(result.data).toEqual({ exists: false });
    });

    it("has() 命中为 true 时，响应体的 data 字段是 { exists: true }", async () => {
        const cache: Partial<ICacheService> = { has: jest.fn().mockResolvedValue(true) };
        const controller = new CacheServiceController(cache as ICacheService);

        const result = await controller.has(mkService("partner-service"), { namespace: "ns", key: "k" });

        expect(result.data).toEqual({ exists: true });
    });

    // 隔离机制本身：两个不同服务身份写同一个"调用方自定义 namespace + key"，
    // 不能互相读到——这是防止一个服务伪造/猜测别人前缀的核心断言。
    it("隔离：不同服务身份即使传相同的 namespace/key，也读不到对方写入的值", async () => {
        const store = new Map<string, unknown>();

        async function fakeSet(ns: string, key: string, value: unknown): Promise<void> {
            store.set(`${ns} ${key}`, value);
        }

        async function fakeGet(ns: string, key: string): Promise<CacheGetResult> {
            const k = `${ns} ${key}`;
            if (store.has(k)) {
                return { hit: true, value: store.get(k) };
            }
            return { hit: false };
        }

        const cache = {
            set: jest.fn(fakeSet),
            get: jest.fn(fakeGet),
        } as unknown as ICacheService;
        const controller = new CacheServiceController(cache as ICacheService);
        const partner = mkService("partner-service");
        const marketing = mkService("marketing-service");

        await controller.set(partner, { namespace: "shared-name", key: "k", value: "from-partner" });

        const marketingRead = await controller.get(marketing, { namespace: "shared-name", key: "k" });
        expect(marketingRead.data).toEqual({ hit: false });

        const partnerRead = await controller.get(partner, { namespace: "shared-name", key: "k" });
        expect(partnerRead.data).toEqual({ hit: true, value: "from-partner" });
    });

    it("set() 遇到不可序列化的值时，把 CacheSerializationError 映射成 400 而不是 500", async () => {
        const cache: Partial<ICacheService> = {
            set: jest.fn().mockRejectedValue(new CacheSerializationError("ns", "k", new Error("circular"))),
        };
        const controller = new CacheServiceController(cache as ICacheService);

        await expect(
            controller.set(mkService("partner-service"), { namespace: "ns", key: "k", value: {} }),
        ).rejects.toThrow(BadRequestException);
    });

    it("set-many() 对每条记录各自套用调用方前缀", async () => {
        const calls: Array<[string, string]> = [];

        async function fakeSet(ns: string, key: string): Promise<void> {
            calls.push([ns, key]);
        }

        const cache: Partial<ICacheService> = { set: jest.fn(fakeSet) };
        const controller = new CacheServiceController(cache as ICacheService);

        await controller.setMany(mkService("partner-service"), {
            entries: [
                { namespace: "ns1", key: "a", value: 1 },
                { namespace: "ns2", key: "b", value: 2 },
            ],
        });

        expect(calls).toEqual([
            [buildCacheKey("partner-service", "ns1"), "a"],
            [buildCacheKey("partner-service", "ns2"), "b"],
        ]);
    });
});
