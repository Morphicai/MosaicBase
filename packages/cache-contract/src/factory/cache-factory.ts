import { CacheProviderRegistry } from "../registry/cache-provider-registry";
import { ICacheService } from "../interfaces/cache-service.interface";
import { ConfigurationException } from "../errors";

export interface CacheFactoryConfig {
    /** 对应环境变量 CACHE_PROVIDER；缺省 "memory" */
    provider?: string;
    /** 传递给具体 Provider 工厂函数的原始配置（如 Redis 连接参数） */
    providerConfig?: unknown;
    /** 认证状态等安全关键能力禁止 provider 构造失败时静默回退 memory。 */
    fallbackOnConstructionError?: boolean;
}

/**
 * 按配置解析并返回当前生效的 ICacheService 单例。
 *
 * 不对 provider 名称做 switch 枚举——所有"名称 → 构造逻辑"的映射都通过
 * 查询 CacheProviderRegistry 完成（Requirement 9.6），这是与
 * `StorageFactory` 封闭 switch 的本质区别（见
 * docs/history/research/INFRASTRUCTURE_ABSTRACTION.md §10.3）。
 *
 * 三种失败模式互相独立，不合并处理：
 * 1. 配置值格式不合法（空/非字符串）→ warn 日志 + 静默回退 memory（Req 6.2）
 * 2. 配置值合法但未注册 → 抛 ConfigurationException，不静默回退（Req 9.7）
 * 3. 配置值已注册但构造时抛异常（如 Redis 连接失败）→ error 日志 +
 *    降级创建 Memory 实例（Req 7.1）
 */
export class CacheFactory {
    private instance?: ICacheService;

    constructor(private readonly config: CacheFactoryConfig = {}) {}

    create(): ICacheService {
        if (this.instance) {
            return this.instance; // Requirement 6.3：同一进程内单例，不重复创建
        }

        const providerName = this.resolveProviderName();

        const factory = CacheProviderRegistry.resolve(providerName);
        if (!factory) {
            // Requirement 9.7：名称格式合法，但没有对应的注册记录 —— 抛错，
            // 不静默回退，与 Requirement 6.2 的"格式不合法"是两种独立失败模式。
            throw new ConfigurationException(
                `Cache provider "${providerName}" is not registered in CacheProviderRegistry`,
            );
        }

        try {
            this.instance = factory(this.config.providerConfig);
        } catch (error) {
            // Requirement 7.1：名称已注册，但工厂函数执行时抛异常（如 Redis
            // 初次连接失败）—— 降级到 memory，不让整个宿主应用启动失败。
            if (this.config.fallbackOnConstructionError === false) throw error;
            this.instance = this.createFallback(error);
        }

        return this.instance;
    }

    /** 读取并校验 provider 名称的格式（Requirement 6.1、6.2） */
    private resolveProviderName(): string {
        const raw = this.config.provider ?? process.env.CACHE_PROVIDER;
        if (typeof raw !== "string" || raw.trim().length === 0) {
            console.warn(
                `[cache-contract] Invalid CACHE_PROVIDER value: ${JSON.stringify(raw)}, falling back to "memory"`,
            );
            return "memory";
        }
        return raw;
    }

    private createFallback(originalError: unknown): ICacheService {
        console.error(
            "[cache-contract] Failed to construct configured cache provider, falling back to memory",
            originalError,
        );
        const memoryFactory = CacheProviderRegistry.resolve("memory");
        if (!memoryFactory) {
            // 契约包保证 "memory" 始终已注册（自注册于包加载时）；真实触发这条
            // 分支说明宿主应用没有 import 到 MemoryCacheService 所在模块。
            throw new ConfigurationException(
                'Fallback to memory failed: "memory" provider is not registered. ' +
                    "Ensure @mosaic-base/cache-contract's memory provider module has been imported.",
            );
        }
        return memoryFactory(undefined);
    }

    /** 清空缓存的单例引用，仅供测试使用，避免测试间状态泄漏 */
    reset(): void {
        this.instance = undefined;
    }
}
