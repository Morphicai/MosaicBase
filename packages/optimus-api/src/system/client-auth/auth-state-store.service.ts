import { Inject, Injectable } from "@nestjs/common";
import { IAtomicCacheService } from "@optimus/cache-contract";
import { ATOMIC_CACHE_SERVICE } from "../cache/cache.constants";

/** Auth 领域状态存储；不感知 Redis/Valkey，只依赖 Cache contract 的原子能力。 */
@Injectable()
export class AuthStateStoreService {
    constructor(@Inject(ATOMIC_CACHE_SERVICE) private readonly cache: IAtomicCacheService) {}

    async putTransaction(transactionId: string, payload: Record<string, unknown>, ttlSeconds: number): Promise<boolean> {
        return this.cache.setIfAbsent("auth:transaction", transactionId, payload, { ttlSeconds });
    }

    async consumeTransaction<T extends Record<string, unknown>>(transactionId: string): Promise<T | null> {
        const result = await this.cache.consume<T>("auth:transaction", transactionId);
        return result.hit ? result.value : null;
    }

    async discardTransaction(transactionId: string): Promise<void> {
        await this.cache.delete("auth:transaction", transactionId);
    }

    /** OIDC callback only contains state, so keep a separate one-time state → transaction mapping. */
    async putProviderState(state: string, transactionId: string, ttlSeconds: number): Promise<boolean> {
        return this.cache.setIfAbsent("auth:provider-state", state, transactionId, { ttlSeconds });
    }

    async consumeProviderState(state: string): Promise<string | null> {
        const result = await this.cache.consume<string>("auth:provider-state", state);
        return result.hit && typeof result.value === "string" ? result.value : null;
    }

    async discardProviderState(state: string): Promise<void> {
        await this.cache.delete("auth:provider-state", state);
    }

    async revokeSession(sid: string, ttlSeconds: number): Promise<void> {
        await this.cache.set("auth:revoked", sid, 1, { ttlSeconds: Math.max(1, ttlSeconds) });
    }

    async isSessionRevoked(sid: string): Promise<boolean> {
        return this.cache.has("auth:revoked", sid);
    }

    async incrementRateLimit(bucket: string, windowSeconds: number): Promise<number> {
        return this.cache.increment("auth:rate", bucket, windowSeconds);
    }

    async healthCheck(): Promise<"healthy" | "degraded"> {
        try {
            await this.cache.requireHealthy();
            return "healthy";
        } catch {
            return "degraded";
        }
    }
}
