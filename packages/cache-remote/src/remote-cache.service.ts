import { OptimusServerSdk } from "@mosaic-base/server-sdk";
import {
    ICacheService,
    CacheValue,
    CacheGetResult,
    CacheTtlResult,
    CacheSetOptions,
    CacheBatchEntry,
    CacheHealthStatus,
    CacheSerializationError,
    CacheProviderRegistry,
} from "@mosaic-base/cache-contract";

export interface RemoteCacheConfig {
    /** optimus-api 地址，如 http://optimus-api:8084/api */
    baseUrl: string;
    /** 本服务在服务目录里的 key（如 "marketing-service"），用于本地签发 service token */
    serviceKey: string;
    /** 服务身份主密钥，未传时读取 process.env.SERVICE_TOKEN_SECRET（与 OptimusServerSdk 一致） */
    serviceTokenSecret?: string;
    /** 单次请求超时（ms），默认 5s */
    timeoutMs?: number;
    /**
     * 未指定 TTL 时的默认存活秒数；未传时读取 CACHE_DEFAULT_TTL_SECONDS 环境变量，
     * 再退到 300——与 Memory_Cache_Service/Redis_Cache_Service 同名配置对齐。
     * 这个默认值由**调用方自己**决定并显式发给服务端，不依赖 optimus-api
     * 背后当前跑的是哪个实现、它自己的默认值是多少。
     */
    defaultTtlSeconds?: number;
}

const DEFAULT_TTL_SECONDS = 300;

function readEnvInt(name: string, fallback: number): number {
    const raw = process.env[name];
    if (raw === undefined) return fallback;
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

type ServerEnvelope<T> = { code?: number; data?: T; msg?: string };
type RequestResult<T> = { ok: true; data: T } | { ok: false; status: number; message?: string };

/**
 * `ICacheService` 的远程实现：把读写都转发到 optimus-api 的
 * `/service/cache/*`（跨服务能力，需要服务身份 + grant，见
 * `CacheServiceController`）。
 *
 * 与 `RedisCacheService` 走同一套"优雅退化"契约：网络失败/后端不可用时，
 * 读操作返回未命中、写操作静默失败，绝不向调用方抛出未处理异常——除了
 * `CacheSerializationError`（服务端明确判定"这个值本身不合法"，HTTP 400），
 * 这一种是调用方自己的问题，必须让它看见，不能吞掉。
 *
 * `namespace` 传给服务端的是调用方自己的命名空间；服务端会再套一层
 * "调用方服务身份"前缀做隔离（见 `CacheServiceController.scopedNamespace`），
 * 这一层隔离由服务端强制，本类不需要、也没有能力自己实现。
 */
export class RemoteCacheService implements ICacheService {
    private readonly sdk: OptimusServerSdk;
    private readonly baseUrl: string;
    private readonly timeoutMs: number;
    private readonly defaultTtlSeconds: number;

    constructor(private readonly config: RemoteCacheConfig) {
        this.baseUrl = config.baseUrl.replace(/\/$/, "");
        this.timeoutMs = config.timeoutMs ?? 5_000;
        this.defaultTtlSeconds = config.defaultTtlSeconds ?? readEnvInt("CACHE_DEFAULT_TTL_SECONDS", DEFAULT_TTL_SECONDS);
        this.sdk = new OptimusServerSdk({
            baseUrl: this.baseUrl,
            serviceKey: config.serviceKey,
            serviceTokenSecret: config.serviceTokenSecret,
            cacheTtlMs: 0, // 本类自己不缓存 introspect 结果；服务身份 token 本地签发，成本很低
        });
    }

    async set(namespace: string, key: string, value: CacheValue, options?: CacheSetOptions): Promise<void> {
        // 必须在这里先做一次客户端校验，不能指望服务端的 400 兜底：`value` 是嵌在
        // 整个请求体里一起 JSON.stringify 的，如果 value 本身不可序列化（如循环引用），
        // `request()` 内部序列化请求体那一步会先抛出，被下面笼统的 try/catch 当成
        // "网络失败"吞掉——那样 Requirement 8.2 要求的显式报错就丢了。
        try {
            const probe = JSON.stringify(value);
            if (probe === undefined) {
                throw new Error("value is undefined");
            }
        } catch (cause) {
            throw new CacheSerializationError(namespace, key, cause);
        }

        // 未指定 TTL 时，由本类应用自己的默认值并显式发给服务端（Requirement 2.2）——
        // 不依赖 optimus-api 背后当前跑的是哪个 Provider、它自己的默认值是什么。
        const ttlSeconds = options?.ttlSeconds ?? this.defaultTtlSeconds;

        try {
            const result = await this.request<null>("set", { namespace, key, value, ttlSeconds });
            if (!result.ok && result.status === 400) {
                // 服务端也判定值不合法（双重校验，服务端是权威判据）——同样必须抛出
                throw new CacheSerializationError(namespace, key, new Error(result.message ?? "invalid value"));
            }
            // 401/403/5xx：后端不可用或未授权，按"写入失败"静默处理
        } catch (err) {
            if (err instanceof CacheSerializationError) throw err;
            // 网络失败：静默视为写入失败（Requirement 7.2）
        }
    }

    async setMany(entries: CacheBatchEntry[]): Promise<void> {
        for (const entry of entries) {
            await this.set(entry.namespace, entry.key, entry.value, entry.options);
        }
    }

    async get<T = CacheValue>(namespace: string, key: string): Promise<CacheGetResult<T>> {
        try {
            const result = await this.request<CacheGetResult<T>>("get", { namespace, key });
            if (result.ok) {
                return result.data;
            }
            return { hit: false };
        } catch {
            return { hit: false };
        }
    }

    async has(namespace: string, key: string): Promise<boolean> {
        try {
            // 服务端把 `exists` 包在对象里返回（不是裸 boolean）——
            // `ResultData` 的构造函数是 `data || null`，裸的 `false` 会被坍缩成
            // `null`，包一层对象规避这个问题（见 CacheServiceController.has()）。
            const result = await this.request<{ exists: boolean }>("has", { namespace, key });
            return result.ok ? result.data.exists : false;
        } catch {
            return false;
        }
    }

    async delete(namespace: string, key: string): Promise<void> {
        try {
            await this.request<null>("delete", { namespace, key });
        } catch {
            // 同 set()：静默失败
        }
    }

    async ttl(namespace: string, key: string): Promise<CacheTtlResult> {
        try {
            const result = await this.request<CacheTtlResult>("ttl", { namespace, key });
            return result.ok ? result.data : { exists: false };
        } catch {
            return { exists: false };
        }
    }

    async healthCheck(): Promise<CacheHealthStatus> {
        try {
            // 没有专门的健康检查端点：直接调用底层 request()（不经过 get() 的吞异常包装），
            // 只要一次网络往返能完成（不管命中与否、甚至 403），就说明链路是通的。
            await this.request("get", { namespace: "__cache_remote_healthcheck__", key: "probe" });
            return "healthy";
        } catch {
            return "degraded";
        }
    }

    private async request<T>(path: string, body: unknown): Promise<RequestResult<T>> {
        const token = this.sdk.getServiceToken("optimus-internal");
        const res = await fetch(`${this.baseUrl}/service/cache/${path}`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(this.timeoutMs),
        });
        const parsed = (await res.json().catch(() => undefined)) as ServerEnvelope<T> | undefined;
        if (res.ok && parsed && parsed.code === 200) {
            return { ok: true, data: parsed.data as T };
        }
        return { ok: false, status: res.status, message: parsed?.msg };
    }
}

CacheProviderRegistry.register("remote", (config?: unknown) => new RemoteCacheService(config as RemoteCacheConfig));
