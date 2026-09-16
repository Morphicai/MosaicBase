import { ICacheService } from "../interfaces/cache-service.interface";

export type CacheServiceFactory = (config?: unknown) => ICacheService;

/**
 * 开放注册表：任何模块（内置实现或第三方包）在被 import 时，
 * 都可以调用 register() 登记自己，不需要修改本文件或 CacheFactory。
 * 内置实现（MemoryCacheService）与外部实现走同一条注册路径，地位对等
 * （Requirement 9.3、9.4）。
 */
export class CacheProviderRegistry {
    private static providers = new Map<string, CacheServiceFactory>();

    /** 注册一个 Provider（Requirement 9.1）。同名重复注册以最后一次为准。 */
    static register(name: string, factory: CacheServiceFactory): void {
        CacheProviderRegistry.providers.set(name, factory);
    }

    /** 解析一个已注册的 Provider；未注册返回 undefined（Requirement 9.2）。 */
    static resolve(name: string): CacheServiceFactory | undefined {
        return CacheProviderRegistry.providers.get(name);
    }

    /** 仅供测试使用：清空注册表，避免测试间状态泄漏。 */
    static _resetForTests(): void {
        CacheProviderRegistry.providers.clear();
    }
}
