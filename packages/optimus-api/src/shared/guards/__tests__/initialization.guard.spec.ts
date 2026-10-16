/**
 * `InitializationGuard` 从手写 5 秒 TTL 布尔缓存迁移到 `CACHE_SERVICE`
 * 之后的回归测试。核心是三件事：命中缓存不查库、未命中查库并写缓存、
 * `clearCache()` 真的让下一次判定重新查库——这条以前是有 bug 的（见下方
 * "跨实例可见性"一节），迁移顺带修掉了。
 */
import { ExecutionContext, ForbiddenException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { MemoryCacheService } from "@mosaic-base/cache-contract";
import { InitializationGuard } from "../initialization.guard";
import { ALLOW_BEFORE_INITIALIZATION } from "../../decorators/allow-before-initialization.decorator";

describe("InitializationGuard", () => {
    const makeContext = (allowBeforeInit = false) => {
        const reflector = new Reflector();
        jest.spyOn(reflector, "getAllAndOverride").mockImplementation((key: any) =>
            key === ALLOW_BEFORE_INITIALIZATION ? allowBeforeInit : undefined,
        );
        return reflector;
    };

    const makeExecutionContext = () =>
        ({
            switchToHttp: () => ({
                getRequest: () => ({ method: "GET", path: "/api/whatever" }),
            }),
            getHandler: () => ({}),
            getClass: () => ({}),
        } as unknown as ExecutionContext);

    it("标了 @AllowBeforeInitialization 的接口不查缓存、不查库，直接放行", async () => {
        const databaseInitializer = { getDatabaseInitializationStatus: jest.fn() };
        const cache = new MemoryCacheService();
        const guard = new InitializationGuard(
            makeContext(true),
            {} as any,
            databaseInitializer as any,
            cache,
        );

        await expect(guard.canActivate(makeExecutionContext())).resolves.toBe(true);
        expect(databaseInitializer.getDatabaseInitializationStatus).not.toHaveBeenCalled();
    });

    it("缓存未命中时查库一次，并把结果写入缓存", async () => {
        const databaseInitializer = {
            getDatabaseInitializationStatus: jest.fn().mockResolvedValue({ id: 1 }),
        };
        const cache = new MemoryCacheService();
        const guard = new InitializationGuard(
            makeContext(false),
            {} as any,
            databaseInitializer as any,
            cache,
        );

        await expect(guard.canActivate(makeExecutionContext())).resolves.toBe(true);
        expect(databaseInitializer.getDatabaseInitializationStatus).toHaveBeenCalledTimes(1);

        const cached = await cache.get("system-guard", "initialization-status");
        expect(cached).toEqual({ hit: true, value: true });
    });

    it("缓存命中时不再查库，直接用缓存值判定", async () => {
        const databaseInitializer = {
            getDatabaseInitializationStatus: jest.fn().mockResolvedValue({ id: 1 }),
        };
        const cache = new MemoryCacheService();
        await cache.set("system-guard", "initialization-status", true);
        const guard = new InitializationGuard(
            makeContext(false),
            {} as any,
            databaseInitializer as any,
            cache,
        );

        await expect(guard.canActivate(makeExecutionContext())).resolves.toBe(true);
        expect(databaseInitializer.getDatabaseInitializationStatus).not.toHaveBeenCalled();
    });

    it("未初始化（数据库查询返回 null）时拒绝访问，抛 ForbiddenException", async () => {
        const databaseInitializer = {
            getDatabaseInitializationStatus: jest.fn().mockResolvedValue(null),
        };
        const cache = new MemoryCacheService();
        const guard = new InitializationGuard(
            makeContext(false),
            {} as any,
            databaseInitializer as any,
            cache,
        );

        await expect(guard.canActivate(makeExecutionContext())).rejects.toThrow(ForbiddenException);
    });

    it("查库失败时按未初始化处理，且不把这次失败结果写进缓存（下次应立刻重新查库）", async () => {
        const databaseInitializer = {
            getDatabaseInitializationStatus: jest.fn().mockRejectedValue(new Error("db down")),
        };
        const cache = new MemoryCacheService();
        const guard = new InitializationGuard(
            makeContext(false),
            {} as any,
            databaseInitializer as any,
            cache,
        );

        await expect(guard.canActivate(makeExecutionContext())).rejects.toThrow(ForbiddenException);
        const cached = await cache.get("system-guard", "initialization-status");
        expect(cached).toEqual({ hit: false });
    });

    // 迁移前：`initializationStatusCache`/`cacheTimestamp` 是每个 `InitializationGuard`
    // 实例自己的字段。`AppModule` 用 `{provide: APP_GUARD, useClass: InitializationGuard}`
    // 注册了一份实例用于真正拦请求，`InitializationModule` 又用 `providers:
    // [InitializationGuard]` 注册了另一份实例给 `SetupService` 注入调用
    // `clearCache()`——这是两个不同的实例，各自的私有字段互不可见，
    // `SetupService` 调 `clearCache()` 清的是它自己那份从未被拦截请求读过的缓存，
    // 对拦请求的那个实例毫无影响。迁移到 `CACHE_SERVICE` 后，两个 guard 实例
    // 共享同一个注入进来的 `ICacheService` 单例，`clearCache()` 才能真正生效。
    it("跨实例可见性：一个 guard 实例调用 clearCache() 后，另一个持有同一个 cache 单例的实例立刻重新查库", async () => {
        const sharedCache = new MemoryCacheService();
        const databaseInitializer = {
            getDatabaseInitializationStatus: jest.fn().mockResolvedValue({ id: 1 }),
        };

        const requestServingGuard = new InitializationGuard(
            makeContext(false),
            {} as any,
            databaseInitializer as any,
            sharedCache,
        );
        const setupServiceGuard = new InitializationGuard(
            makeContext(false),
            {} as any,
            databaseInitializer as any,
            sharedCache,
        );

        await requestServingGuard.canActivate(makeExecutionContext());
        expect(databaseInitializer.getDatabaseInitializationStatus).toHaveBeenCalledTimes(1);

        await setupServiceGuard.clearCache();

        await requestServingGuard.canActivate(makeExecutionContext());
        expect(databaseInitializer.getDatabaseInitializationStatus).toHaveBeenCalledTimes(2);
    });
});
