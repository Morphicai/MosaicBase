import { Injectable, Optional } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { createHash } from "node:crypto";
import { EntityManager, In, Repository } from "typeorm";
import { databaseTransaction } from "../../../shared/database/transaction";
import { OnboardingError } from "./onboarding-flow.service";
import { OnboardingRateLimitBucketEntity } from "./onboarding.entity";

export const SETUP_WINDOW_MS = 60_000;
const limits = {
    setup: { actor: 60, client: 90, flow: 20, instance: 45 },
    discovery: { actor: 60, client: 90, instance: 30 },
    bind: { actor: 20, client: 30, instance: 12 },
    ticket: { actor: 30, client: 45, flow: 8, instance: 30 },
    callback: { actor: 35, client: 50, flow: 12, instance: 30 },
    ingress: { source: 120, ticket: 24 },
} as const;

type Budget = keyof typeof limits;
type Dimension = "actor" | "client" | "flow" | "instance" | "source" | "ticket";
export type SetupBudgetKeys = Partial<Record<Dimension, string>>;

export function setupEndpointKey(key: string, baseUrl: string): string {
    return JSON.stringify([key, baseUrl]);
}

@Injectable()
export class OnboardingRateLimitService {
    private cleanupAfter = 0;

    constructor(
        @InjectRepository(OnboardingRateLimitBucketEntity) private readonly buckets: Repository<OnboardingRateLimitBucketEntity>,
        @Optional() private readonly now: () => number = Date.now,
    ) {}

    async consume(budget: Budget, keys: SetupBudgetKeys, manager?: EntityManager): Promise<void> {
        const now = this.now();
        const window = Math.floor(now / SETUP_WINDOW_MS) * SETUP_WINDOW_MS;
        const expires = window + SETUP_WINDOW_MS;
        const rules = limits[budget] as Partial<Record<Dimension, number>>;
        const claims = (Object.entries(keys) as [Dimension, string | undefined][]).flatMap(([dimension, value]) => {
            const limit = rules[dimension];
            if (!value || limit === undefined) return [];
            const keyHash = createHash("sha256").update(JSON.stringify([budget, dimension, value, window])).digest("hex");
            return [{ keyHash, limit }];
        }).sort((a, b) => a.keyHash.localeCompare(b.keyHash));

        const charge = async (transaction: EntityManager) => {
            const store = transaction.getRepository(OnboardingRateLimitBucketEntity);
            const driver = transaction.connection.driver;
            const count = driver.escape("count");
            const hashColumn = driver.escape("key_hash");
            // All callers acquire the row locks in the same order. A rejection rolls back every claim.
            for (const { keyHash, limit } of claims) {
                await store.createQueryBuilder().insert().values({ keyHash, windowStartedAt: new Date(window), count: 0,
                    expiresAt: new Date(expires) }).orIgnore().execute();
                const result = await store.createQueryBuilder().update().set({ count: () => count + " + 1" })
                    .where(hashColumn + " = :keyHash", { keyHash }).andWhere(count + " < :limit", { limit }).execute();
                if (result.affected !== 1)
                    throw new OnboardingError("SETUP_RATE_LIMITED", { retryable: true, retryAfter: Math.ceil((expires - now) / 1000) });
            }
            if (now >= this.cleanupAfter) {
                this.cleanupAfter = now + 1_000;
                const cutoff = driver.preparePersistentValue(new Date(window - SETUP_WINDOW_MS),
                    store.metadata.findColumnWithPropertyName("expiresAt")!);
                const expired = await store.createQueryBuilder("bucket").select("bucket.keyHash")
                    .where("bucket.expiresAt <= :cutoff", { cutoff }).orderBy("bucket.keyHash").take(100).getMany();
                if (expired.length) await store.delete({ keyHash: In(expired.map(row => row.keyHash)) });
            }
        };
        if (manager) return charge(manager);
        await databaseTransaction(this.buckets.manager, charge);
    }
}
