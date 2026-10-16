import { Inject, Injectable } from "@nestjs/common";
import { IAtomicCacheService } from "@mosaic-base/cache-contract";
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

    async getTransaction<T extends Record<string, unknown>>(transactionId: string): Promise<T | null> {
        await this.cache.requireHealthy();
        const result = await this.cache.get<T>("auth:transaction", transactionId);
        return result.hit ? result.value : null;
    }

    async updateTransaction(transactionId: string, payload: Record<string, unknown>, ttlSeconds: number): Promise<void> {
        await this.cache.set("auth:transaction", transactionId, payload, { ttlSeconds });
    }

    async claimTransaction(transactionId: string, ttlSeconds: number): Promise<boolean> {
        return this.cache.setIfAbsent("auth:transaction-operation", transactionId, true, { ttlSeconds });
    }

    async releaseTransaction(transactionId: string): Promise<void> {
        await this.cache.delete("auth:transaction-operation", transactionId);
    }

    async putCompletion(digest: string, payload: Record<string, unknown>, ttlSeconds: number): Promise<boolean> {
        return this.cache.setIfAbsent("auth:completion", digest, payload, { ttlSeconds });
    }

    async consumeCompletion<T extends Record<string, unknown>>(digest: string): Promise<T | null> {
        const result = await this.cache.consume<T>("auth:completion", digest);
        return result.hit ? result.value : null;
    }

    async discardCompletion(digest: string): Promise<void> {
        await this.cache.delete("auth:completion", digest);
    }

    async discardTransaction(transactionId: string): Promise<void> {
        await this.cache.delete("auth:transaction", transactionId);
    }

    async putChallenge(challengeId: string, payload: Record<string, unknown>, ttlSeconds: number): Promise<boolean> {
        return this.cache.setIfAbsent("auth:challenge", challengeId, payload, { ttlSeconds });
    }

    async getChallenge<T extends Record<string, unknown>>(challengeId: string): Promise<T | null> {
        await this.cache.requireHealthy();
        const result = await this.cache.get<T>("auth:challenge", challengeId);
        return result.hit ? result.value : null;
    }

    async setChallenge(challengeId: string, payload: Record<string, unknown>, ttlSeconds: number): Promise<void> {
        await this.cache.set("auth:challenge", challengeId, payload, { ttlSeconds });
    }

    async discardChallenge(challengeId: string): Promise<void> {
        await this.cache.delete("auth:challenge", challengeId);
    }

    async putIdentifierClaim(claimId: string, payload: Record<string, unknown>, ttlSeconds: number): Promise<boolean> {
        return this.cache.setIfAbsent("auth:identifier-claim", claimId, payload, { ttlSeconds });
    }

    async consumeIdentifierClaim<T extends Record<string, unknown>>(claimId: string): Promise<T | null> {
        const result = await this.cache.consume<T>("auth:identifier-claim", claimId);
        return result.hit ? result.value : null;
    }

    async discardIdentifierClaim(claimId: string): Promise<void> {
        await this.cache.delete("auth:identifier-claim", claimId);
    }

    async putPendingLink(linkId: string, payload: Record<string, unknown>, ttlSeconds: number): Promise<boolean> {
        return this.cache.setIfAbsent("auth:pending-link", linkId, payload, { ttlSeconds });
    }

    async consumePendingLink<T extends Record<string, unknown>>(linkId: string): Promise<T | null> {
        const result = await this.cache.consume<T>("auth:pending-link", linkId);
        return result.hit ? result.value : null;
    }

    async getPendingLink<T extends Record<string, unknown>>(linkId: string): Promise<T | null> {
        await this.cache.requireHealthy();
        const result = await this.cache.get<T>("auth:pending-link", linkId);
        return result.hit ? result.value : null;
    }

    async hasPendingLink(linkId: string): Promise<boolean> {
        await this.cache.requireHealthy();
        return this.cache.has("auth:pending-link", linkId);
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

    /** Short-lived server-side handoff for Provider Management OAuth grants. */
    async putManagementFlow(flowId: string, payload: Record<string, unknown>, ttlSeconds: number): Promise<boolean> {
        return this.cache.setIfAbsent("auth:management-flow", flowId, payload, { ttlSeconds });
    }

    async consumeManagementFlow<T extends Record<string, unknown>>(flowId: string): Promise<T | null> {
        const result = await this.cache.consume<T>("auth:management-flow", flowId);
        return result.hit ? result.value : null;
    }

    async getManagementFlow<T extends Record<string, unknown>>(flowId: string): Promise<T | null> {
        await this.cache.requireHealthy();
        const result = await this.cache.get<T>("auth:management-flow", flowId);
        return result.hit ? result.value : null;
    }

    async discardManagementFlow(flowId: string): Promise<void> {
        await this.cache.delete("auth:management-flow", flowId);
    }

    async reserveProviderProof(serviceKey: string, jti: string, ttlSeconds: number): Promise<boolean> {
        return this.cache.setIfAbsent("auth:provider-proof", serviceKey + ":" + jti, true, { ttlSeconds: Math.max(1, ttlSeconds) });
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
