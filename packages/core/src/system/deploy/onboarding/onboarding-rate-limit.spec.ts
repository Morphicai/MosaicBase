import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { Connection, createConnection } from "typeorm";
import { RepositoryProviderOnboardingMcp1797300000000 } from "../../../migrations/1797300000000-RepositoryProviderOnboardingMcp";
import { OnboardingRateLimitBucketEntity } from "./onboarding.entity";
import { OnboardingRateLimitService, SETUP_WINDOW_MS } from "./onboarding-rate-limit.service";

describe("database onboarding rate limits", () => {
    let dir: string;
    let first: Connection;
    let second: Connection;
    let one: OnboardingRateLimitService;
    let two: OnboardingRateLimitService;
    let now: number;

    beforeEach(async () => {
        dir = await mkdtemp(join(tmpdir(), "onboarding-budget-"));
        const open = () => createConnection({ type: "better-sqlite3", database: join(dir, "budget.sqlite"), name: randomUUID(),
            entities: [OnboardingRateLimitBucketEntity], synchronize: false });
        first = await open();
        const runner = first.createQueryRunner();
        await new RepositoryProviderOnboardingMcp1797300000000().up(runner);
        await runner.release();
        second = await open();
        now = SETUP_WINDOW_MS + 15_000;
        one = new OnboardingRateLimitService(first.getRepository(OnboardingRateLimitBucketEntity), () => now);
        two = new OnboardingRateLimitService(second.getRepository(OnboardingRateLimitBucketEntity), () => now);
    });

    afterEach(async () => {
        await second?.close();
        await first?.close();
        if (dir) await rm(dir, { recursive: true, force: true });
    });

    it("shares instance buckets across database connections and leaves other dimensions untouched on rejection", async () => {
        for (let i = 0; i < 12; i++) {
            const limiter = i % 2 === 0 ? one : two;
            await limiter.consume("bind", { actor: "actor-" + i, client: "client-" + i, instance: "same-provider-instance" });
        }
        const table = first.getRepository(OnboardingRateLimitBucketEntity);
        const before = await table.count();
        await expect(two.consume("bind", { actor: "fresh-actor", client: "fresh-client", instance: "same-provider-instance" }))
            .rejects.toMatchObject({ code: "SETUP_RATE_LIMITED", options: { retryAfter: 45, retryable: true } });
        expect(await table.count()).toBe(before);
        expect(JSON.stringify(await table.find())).not.toMatch(/actor-|client-|same-provider-instance/);
        await expect(two.consume("bind", { actor: "fresh-actor", client: "fresh-client", instance: "other-instance" })).resolves.toBeUndefined();
        now += 45_000;
        await expect(one.consume("bind", { actor: "fresh-actor", client: "fresh-client", instance: "same-provider-instance" })).resolves.toBeUndefined();
        now += SETUP_WINDOW_MS;
        await two.consume("bind", { actor: "fresh-actor", client: "fresh-client", instance: "same-provider-instance" });
        expect((await table.find()).every(row => row.expiresAt.getTime() > 120_000)).toBe(true);
    });

    it.each([["actor", 20], ["client", 30]] as const)("rejects a saturated %s even with a fresh command and instance", async (key, max) => {
        for (let i = 0; i < max; i++) await one.consume("bind", { actor: "actor-" + i, client: "client-" + i, instance: "instance-" + i, [key]: "owner" });
        await expect(two.consume("bind", { actor: "new-actor", client: "new-client", instance: "new-instance", [key]: "owner" }))
            .rejects.toMatchObject({ code: "SETUP_RATE_LIMITED" });
    });

    it("admits only the available slots under concurrent calls and preserves independent source and ticket caps", async () => {
        const requests = await Promise.allSettled(Array.from({ length: 32 }, () => one.consume("ingress", { source: "peer", ticket: "ticket-hash" })));
        expect(requests.filter(result => result.status === "fulfilled")).toHaveLength(24);
        expect(requests.filter(result => result.status === "rejected")).toHaveLength(8);
        const counts = (await first.getRepository(OnboardingRateLimitBucketEntity).find()).map(row => row.count);
        expect(counts).toEqual([24, 24]);
        await expect(two.consume("ingress", { source: "other-peer", ticket: "ticket-hash" })).rejects.toThrow("SETUP_RATE_LIMITED");
        await expect(two.consume("ingress", { source: "peer", ticket: "other-ticket-hash" })).resolves.toBeUndefined();
    });
});
